import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import type { Browser, BrowserContextOptions, BrowserType, Page } from 'playwright';
import { hashKeyFile, readSample, referenceDecrypt, referenceEncrypt, samplePassword, sampleText } from '../reference.ts';
import { dist, startServer } from './server.ts';

const password = 'Їжак 1';
const text = 'First line\n\tПривіт 😀\nlast';

function toFile(name: string, content: string | Buffer) {
    return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) };
}

// Warnings of WebKit
const expectedWarnings = [
    'AES-CBC and AES-CTR do not provide authentication by default', // the files have an authentication code, it is checked before the decryption
    'Viewport argument key "interactive-widget" not recognized' // it is for Chrome on Android
];

/** Every browser has its own file, so they are tested at the same time */
export function testApp(engine: BrowserType): void {
    describe(engine.name(), { concurrency: false }, () => {
        let browser: Browser;
        let server: Awaited<ReturnType<typeof startServer>>;
        const problems: string[] = [];

        before(async () => {
            server = await startServer();
            browser = await engine.launch();
        });
        after(async () => {
            await browser.close();
            server.close();
        });

        async function openApp(url = server.url, options: BrowserContextOptions = {}, useFileSystem = false): Promise<Page> {
            const context = await browser.newContext(options);
            context.setDefaultTimeout(10_000);
            await context.addInitScript((useFileSystem) => {
                if (!useFileSystem) {
                    // As in the browsers that can't save to the same file
                    Reflect.deleteProperty(window, 'showOpenFilePicker');
                    Reflect.deleteProperty(window, 'showSaveFilePicker');
                }
            }, useFileSystem);
            const page = await context.newPage();
            page.on('console', (message) => { if (['error', 'warning'].includes(message.type()) && !expectedWarnings.some((text) => message.text().startsWith(text))) problems.push(message.text()); });
            page.on('pageerror', (error) => problems.push(error.message));
            page.on('request', (request) => { if (!/^(blob|data|file):/.test(request.url()) && !request.url().startsWith(server.url)) problems.push(`request to ${request.url()}`); });
            await page.goto(url);
            return page;
        }

        /** Selects a file in the dialog that is opened by the button */
        async function select(page: Page, button: string, file: ReturnType<typeof toFile>) {
            const chooser = page.waitForEvent('filechooser');
            await page.click(button);
            await (await chooser).setFiles(file);
        }

        async function open(page: Page, content: string | Buffer, notePassword: string, name = 'note.cnp') {
            await select(page, '#open-button', toFile(name, content));
            await page.fill('#open-dialog [name=password]', notePassword);
            await page.click('#open-dialog .primary');
        }

        async function download(page: Page, action: () => Promise<unknown>) {
            const event = page.waitForEvent('download');
            await action();
            const result = await event;
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Downloaded');
            return { name: result.suggestedFilename(), content: readFileSync(await result.path(), 'utf8') };
        }

        const getText = (page: Page) => page.inputValue('#editor');
        const isChanged = (page: Page) => page.isVisible('#changed-mark');

        async function close(page: Page) {
            await page.context().close();
            assert.deepEqual(problems.splice(0), []);
        }

        test('opens a file of the Windows app', async () => {
            const page = await openApp();
            await open(page, readSample('v2.0.0.cnp'), 'wrong');
            await page.waitForSelector('#open-dialog .error:not(:empty)');
            assert.equal(await page.textContent('#open-dialog .error'), 'Invalid password!');
            await page.fill('#open-dialog [name=password]', samplePassword);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            assert.equal(await page.title(), 'note.cnp – Crypto Notepad');
            assert.equal(await isChanged(page), false);
            assert.equal(await page.textContent('#lines'), 'Lines: 4');
            assert.equal(await page.inputValue('#open-dialog [name=password]'), '');
            await close(page);
        });

        test('opens a file with a key file', async () => {
            const page = await openApp();
            await open(page, readSample('v2.0.0 key file.cnp'), samplePassword);
            await page.waitForSelector('#open-dialog .error:not(:empty)');
            assert.equal(await page.textContent('#open-dialog .error'), 'Select the key file of this note.');
            await select(page, '#open-dialog .select-key-file', toFile('wrong.bin', 'wrong'));
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#open-dialog .key-file input')!.value === 'wrong.bin');
            await page.click('#open-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#open-dialog .error')!.textContent === 'Invalid password or key file!');
            await select(page, '#open-dialog .select-key-file', toFile('key.bin', readSample('v2.0.0 key file.bin')));
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#open-dialog .key-file input')!.value === 'key.bin');
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            // The key file is used again when the note is saved
            const saved = await download(page, () => page.click('#save-button'));
            assert.equal(referenceDecrypt(saved.content, samplePassword, hashKeyFile(readSample('v2.0.0 key file.bin'))), sampleText);
            await close(page);
        });

        test('creates, saves and opens a note', async () => {
            const page = await openApp();
            await page.fill('#editor', text);
            assert.equal(await isChanged(page), true);
            await page.click('#save-button');
            await page.fill('#new-password-dialog [name=name]', 'My/note');
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', 'other');
            await page.click('#new-password-dialog .primary');
            await page.waitForSelector('#new-password-dialog .error:not(:empty)');
            assert.equal(await page.textContent('#new-password-dialog .error'), 'Passwords do not match.');
            await page.fill('#new-password-dialog [name=confirmation]', password);
            const saved = await download(page, () => page.click('#new-password-dialog .primary'));
            assert.match(saved.name, /^My[ _]note\.cnp$/); // WebKit on Linux replaces spaces
            assert.equal(referenceDecrypt(saved.content, password, null), text);
            assert.equal(await isChanged(page), false);
            // The password is not asked again
            await page.locator('#editor').press('End');
            await page.locator('#editor').pressSequentially('!');
            assert.equal(await isChanged(page), true);
            const again = await download(page, () => page.keyboard.press('ControlOrMeta+s'));
            assert.equal(referenceDecrypt(again.content, password, null), await getText(page));
            await open(page, again.content, password);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.ok((await getText(page)).includes('!'));
            await close(page);
        });

        test('locks and unlocks a note', async () => {
            const page = await openApp();
            await page.click('#lock-button');
            assert.match((await page.textContent('#message-text'))!, /Save the note/);
            await page.click('#message-dialog .primary');
            await open(page, referenceEncrypt(text, password, null), password);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await page.fill('#editor', 'changed secret');
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            assert.equal(await page.evaluate(() => document.querySelectorAll('textarea').length), 1);
            assert.equal(await getText(page), '');
            assert.equal(await page.isVisible('#editor'), false);
            assert.ok(!(await page.content()).includes('secret'));
            assert.equal(await isChanged(page), true);
            for (const button of ['save', 'save-as', 'password', 'lock']) {
                assert.equal(await page.isDisabled(`#${button}-button`), true, button);
            }
            await page.keyboard.press('ControlOrMeta+s'); // must do nothing
            await page.fill('#lock-panel [name=password]', 'wrong');
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel .error:not(:empty)');
            await page.fill('#lock-panel [name=password]', password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            assert.equal(await getText(page), 'changed secret');
            assert.equal(await isChanged(page), true);
            const saved = await download(page, () => page.click('#save-button'));
            assert.equal(referenceDecrypt(saved.content, password, null), 'changed secret');
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            assert.equal(await isChanged(page), false);
            await close(page);
        });

        test('changes the password', async () => {
            const page = await openApp();
            await open(page, referenceEncrypt(text, password, null), password);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await page.click('#password-button');
            await page.fill('#change-password-dialog [name=old]', 'wrong');
            await page.fill('#change-password-dialog [name=password]', 'new');
            await page.fill('#change-password-dialog [name=confirmation]', 'new');
            await page.click('#change-password-dialog .primary');
            await page.waitForSelector('#change-password-dialog .error:not(:empty)');
            await page.fill('#change-password-dialog [name=old]', password);
            await select(page, '#change-password-dialog .select-key-file', toFile('key.bin', 'key'));
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#change-password-dialog .key-file input')!.value === 'key.bin');
            await page.click('#change-password-dialog .primary');
            await page.waitForSelector('#changed-mark');
            const saved = await download(page, () => page.click('#save-button'));
            assert.equal(referenceDecrypt(saved.content, 'new', hashKeyFile(Buffer.from('key'))), text);
            assert.equal(await isChanged(page), false);
            await close(page);
        });

        test('asks to save changes', async () => {
            const page = await openApp();
            await page.fill('#editor', text);
            await page.click('#new-button');
            await page.click('#message-dialog button:nth-child(1)'); // Cancel
            assert.equal(await getText(page), text);
            await select(page, '#open-button', toFile('other.cnp', referenceEncrypt('other', password, null)));
            await page.waitForSelector('#message-dialog');
            await page.keyboard.press('Escape');
            await page.waitForSelector('#message-dialog', { state: 'hidden' });
            assert.equal(await getText(page), text);
            await page.click('#new-button');
            await page.click('#message-dialog button:nth-child(3)'); // Save
            await page.click('#new-password-dialog .cancel');
            assert.equal(await getText(page), text, 'the note must stay if it is not saved');
            await page.click('#new-button');
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === '');
            await close(page);
        });

        test('refuses other files', async () => {
            const page = await openApp();
            const file = readSample('v2.0.0.cnp').toString();
            for (const [content, message] of [
                [readSample('v1.8.0.cnp'), /older than 2\.0\.0/], [file.slice(0, -8), /damaged/], [file.replace('CNP2', 'CNP3'), /newer version/], ['Hello', /not a Crypto Notepad file/], ['', /not a Crypto Notepad file/]
            ] as const) {
                await select(page, '#open-button', toFile('note.cnp', content));
                await page.waitForSelector('#message-dialog');
                assert.match((await page.textContent('#message-text'))!, message);
                await page.click('#message-dialog .primary');
            }
            await close(page);
        });

        test('opens a dropped file', async () => {
            const page = await openApp();
            await page.evaluate((content) => {
                const data = new DataTransfer();
                data.items.add(new File([content], 'dropped.cnp'));
                document.querySelector('main')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
            }, readSample('v2.0.0.cnp').toString());
            await page.fill('#open-dialog [name=password]', samplePassword);
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            await close(page);
        });

        test('one HTML file works from the disk', async () => {
            const page = await openApp(new URL('crypto-notepad.html', dist).href);
            await open(page, readSample('v2.0.0.cnp'), samplePassword);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            await page.fill('#editor', text);
            const saved = await download(page, () => page.click('#save-button'));
            assert.equal(referenceDecrypt(saved.content, samplePassword, null), text);
            await close(page);
        });

        test('works on a phone in the dark theme', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 }, colorScheme: 'dark', hasTouch: true });
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
            for (const [button, dialog] of [['settings', 'settings'], ['save', 'new-password']]) {
                await page.click(`#${button}-button`);
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360, dialog);
                await page.click(`#${dialog}-dialog .cancel`);
            }
            await page.click('#settings-button');
            // A list with the focus is opened by iPhone
            assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2');
            await page.selectOption('#theme-select', 'light');
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
            await page.reload();
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
            await close(page);
        });

        test('works offline and offers updates', async () => {
            const changes = new Map<string, string>();
            const ownServer = await startServer(changes);
            const page = await openApp(ownServer.url);
            problems.length = 0; // the address of the server is different
            await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
            await page.reload();
            assert.equal(await page.evaluate(() => navigator.serviceWorker.controller !== null), true);
            assert.equal(await page.isVisible('#update-bar'), false);

            const worker = readFileSync(new URL('service-worker.js', dist), 'utf8');
            const newPage = readFileSync(new URL('index.html', dist), 'utf8').replace('>alpha<', '>new version<');
            const update = () => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update().catch(() => undefined); });
            // Only a part of the new files is on the server yet
            const newWorker = worker.replace(/crypto-notepad-[0-9a-f]{16}/, 'crypto-notepad-new')
                .replace(/("\.\/",\s*")[^"]+/, `$1sha256-${createHash('sha256').update(newPage).digest('base64')}`);
            changes.set('service-worker.js', newWorker);
            await update();
            await page.waitForTimeout(500);
            assert.equal(await page.isVisible('#update-bar'), false);
            changes.set('index.html', newPage);
            await update();
            await page.waitForSelector('#update-bar');
            assert.equal(await page.textContent('.tag'), 'alpha');
            await page.fill('#editor', text);
            await page.click('#update-button');
            assert.match((await page.textContent('#message-text'))!, /Save the note/);
            await page.click('#message-dialog .primary');
            assert.equal(await getText(page), text);
            await page.fill('#editor', '');
            await page.click('#update-button');
            await page.waitForFunction(() => document.querySelector('.tag')?.textContent === 'new version');
            assert.deepEqual(await page.evaluate(() => caches.keys()), ['crypto-notepad-new']);

            ownServer.close();
            await page.reload();
            await open(page, readSample('v2.0.0.cnp'), samplePassword);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            await page.context().close();
            problems.length = 0;
        });

        test('saves to the same file', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp(server.url, {}, true);
            // The windows for selecting files belong to the system, so the files of the test are in the storage of the browser
            await page.evaluate(async (content) => {
                const folder = await navigator.storage.getDirectory();
                const getHandle = (name: string) => folder.getFileHandle(name, { create: true });
                const write = async (name: string, text: string) => {
                    const stream = await (await getHandle(name)).createWritable();
                    await stream.write(text);
                    await stream.close();
                };
                const test = { write, read: async (name: string) => (await (await getHandle(name)).getFile()).text(), names: [] as string[], error: '' };
                Object.assign(window, {
                    test,
                    showOpenFilePicker: async () => [await getHandle('opened.cnp')],
                    showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
                        test.names.push(suggestedName);
                        const error = test.error;
                        test.error = '';
                        if (error) {
                            throw new DOMException(error, error);
                        }
                        return getHandle(`saved ${test.names.length}.cnp`);
                    }
                });
                await write('opened.cnp', content);
            }, referenceEncrypt(text, password, null));
            const read = (name: string) => page.evaluate((name) => (window as any).test.read(name), name) as Promise<string>;
            const waitForState = (state: string) => page.waitForFunction((state) => document.querySelector('#state')!.textContent === state && !document.querySelector<HTMLButtonElement>('#open-button')!.disabled, state);

            await page.click('#open-button');
            await page.fill('#open-dialog [name=password]', password);
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await page.fill('#editor', 'changed');
            await page.click('#save-button');
            await waitForState('Saved');
            const saved = await read('opened.cnp');
            assert.equal(referenceDecrypt(saved, password, null), 'changed');

            // Another program has changed the file
            await page.evaluate(() => (window as any).test.write('opened.cnp', 'other'));
            await page.fill('#editor', 'changed again');
            await page.click('#save-button');
            await page.click('#message-dialog button:nth-child(1)');
            await waitForState('Ready');
            assert.equal(await read('opened.cnp'), 'other');
            assert.equal(await isChanged(page), true);
            await page.click('#save-button');
            await page.click('#message-dialog button:nth-child(2)');
            await waitForState('Saved');
            assert.equal(referenceDecrypt(await read('opened.cnp'), password, null), 'changed again');

            // Canceled, then too much time has passed since the click
            await page.evaluate(() => { (window as any).test.error = 'AbortError'; });
            await page.fill('#editor', 'third');
            await page.click('#save-as-button');
            await waitForState('Not saved');
            assert.equal(await isChanged(page), true);
            await page.evaluate(() => { (window as any).test.error = 'SecurityError'; });
            await page.click('#save-as-button');
            await page.click('#message-dialog .primary');
            await waitForState('Saved');
            assert.equal(await page.textContent('#file-name'), 'saved 3.cnp');
            assert.equal(referenceDecrypt(await read('saved 3.cnp'), password, null), 'third');
            assert.equal(referenceDecrypt(await read('opened.cnp'), password, null), 'changed again', 'Save As must not change the first file');

            // The disk is full: the text stays, the note can be downloaded
            await page.fill('#editor', 'fourth');
            await page.evaluate(() => { FileSystemFileHandle.prototype.createWritable = async () => { throw new DOMException('No space', 'QuotaExceededError'); }; });
            await page.click('#save-button');
            await page.waitForSelector('#message-dialog');
            assert.match((await page.textContent('#message-text'))!, /No space/);
            await page.click('#message-dialog button:nth-child(1)');
            await waitForState('Not saved');
            assert.equal(await isChanged(page), true);
            await page.click('#save-button');
            const downloaded = await download(page, () => page.click('#message-dialog button:nth-child(2)'));
            assert.equal(referenceDecrypt(downloaded.content, password, null), 'fourth');
            assert.equal(referenceDecrypt(await read('saved 3.cnp'), password, null), 'third');
            await page.evaluate(() => { Reflect.deleteProperty(FileSystemFileHandle.prototype, 'createWritable'); });
            await close(page);
        });

        test('creates a note in a new file', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp(server.url, {}, true);
            await page.evaluate(() => {
                const getHandle = async () => (await navigator.storage.getDirectory()).getFileHandle('new.cnp', { create: true });
                Object.assign(window, { showSaveFilePicker: getHandle, read: async () => (await (await getHandle()).getFile()).text() });
            });
            await page.fill('#editor', 'new note');
            await page.click('#save-button');
            await page.waitForSelector('#new-password-dialog');
            assert.equal(await page.isVisible('#new-password-dialog .name-field'), false);
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', password);
            await page.click('#new-password-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved');
            assert.equal(referenceDecrypt(await page.evaluate(() => (window as any).read()), password, null), 'new note');
            assert.equal(await page.textContent('#file-name'), 'new.cnp');
            await close(page);
        });
    });
}
