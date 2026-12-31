import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, test as addTest } from 'node:test';
import type { Browser, BrowserContextOptions, BrowserType, Page } from 'playwright';
import { hashKeyFile, readSample, referenceDecrypt, referenceEncrypt, samplePassword, sampleText } from '../reference.ts';
import { dist, startServer } from './server.ts';
import { openSection } from './settings.ts';

const password = 'Їжак 1';
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const text = 'First line\n\tПривіт 😀\nlast';

function toFile(name: string, content: string | Buffer) {
    return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) };
}

// Warnings of WebKit
const expectedWarnings = [
    'AES-CBC and AES-CTR do not provide authentication by default', // the files have an authentication code, it is checked before the decryption
    'Viewport argument key "interactive-widget" not recognized' // it is for Chrome on Android
];

/** The tests are divided into parts, every part has its own browser and server, so they run at the same time */
export function testApp(engine: BrowserType, part: number, parts: number): void {
    describe(`${engine.name()} app, part ${part + 1} of ${parts}`, { concurrency: false }, () => {
        let count = 0;
        const test = ((...parameters: Parameters<typeof addTest>) => { if (count++ % parts === part) addTest(...parameters); }) as typeof addTest;
        let browser: Browser;
        let server: Awaited<ReturnType<typeof startServer>>;
        const problems: string[] = [];
        const ownServers: (typeof server)[] = [];

        before(async () => {
            server = await startServer();
            browser = await engine.launch();
        });
        after(async () => {
            await browser.close();
            [server, ...ownServers].forEach((server) => server.close()); // an open server keeps the process running
        });

        async function openApp(url = server.url, options: BrowserContextOptions = {}, useFileSystem = false, isFirstStart = false): Promise<Page> {
            const context = await browser.newContext(options);
            context.setDefaultTimeout(10_000);
            await context.addInitScript((useFileSystem) => {
                if (!useFileSystem) {
                    // As in the browsers that can't save to the same file
                    Reflect.deleteProperty(window, 'showOpenFilePicker');
                    Reflect.deleteProperty(window, 'showSaveFilePicker');
                }
            }, useFileSystem);
            if (!isFirstStart) {
                await context.addInitScript(() => { localStorage.getItem('crypto-notepad-check-updates') ?? localStorage.setItem('crypto-notepad-check-updates', 'no'); });
            }
            // The message about downloaded notes is shown only after the first one, it is tested separately
            await context.addInitScript(() => {
                localStorage.getItem('crypto-notepad-download-info') ?? localStorage.setItem('crypto-notepad-download-info', 'shown');
                localStorage.getItem('crypto-notepad-password-tip') ?? localStorage.setItem('crypto-notepad-password-tip', 'shown');
            });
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
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved to Downloads');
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
            await page.fill('#editor', 'changed text');
            await page.click('#password-button');
            await page.fill('#change-password-dialog [name=old]', 'wrong');
            await page.fill('#change-password-dialog [name=password]', 'new');
            await page.fill('#change-password-dialog [name=confirmation]', 'new');
            await page.click('#change-password-dialog .primary');
            await page.waitForSelector('#change-password-dialog .error:not(:empty)');
            await page.fill('#change-password-dialog [name=old]', password);
            await select(page, '#change-password-dialog .select-key-file', toFile('key.bin', 'key'));
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#change-password-dialog .key-file input')!.value === 'key.bin');
            // The note is saved at once, together with the changes of the text
            const event = page.waitForEvent('download');
            await page.click('#change-password-dialog .primary');
            const saved = readFileSync(await (await event).path(), 'utf8');
            assert.equal(referenceDecrypt(saved, 'new', hashKeyFile(Buffer.from('key'))), 'changed text');
            await page.waitForSelector('#message-dialog');
            assert.match((await page.textContent('#message-text'))!, /The old file still has the old password/);
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Password changed');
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
                [file.slice(0, -8), /damaged/], [file.replace('CNP2', 'CNP3'), /newer version/], ['Hello', /not a Crypto Notepad file/], ['', /is empty, its saving was not finished/]
            ] as const) {
                await select(page, '#open-button', toFile('note.cnp', content));
                await page.waitForSelector('#message-dialog');
                assert.match((await page.textContent('#message-text'))!, message);
                await page.click('#message-dialog .primary');
            }
            await close(page);
        });

        test('opens files of the versions before 2.0.0, and saves them in the new format', async () => {
            const page = await openApp();
            await open(page, readSample('v1.8.0.cnp'), 'wrong');
            await page.waitForFunction(() => document.querySelector('#open-dialog .error')!.textContent!.startsWith('Invalid password, or the file is damaged.'));
            assert.equal(await page.isVisible('#salt-field'), false);
            assert.equal(await page.isVisible('#open-dialog .key-file'), false);
            await page.fill('#open-dialog [name=password]', samplePassword);
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /older version.*converted to the new format/s);
            await page.click('#message-dialog .primary');
            assert.equal(await getText(page), sampleText);
            assert.equal(await isChanged(page), false);
            // It is remembered as any other note
            await page.reload();
            await page.waitForSelector('#lock-panel');
            await page.fill('#lock-panel [name=password]', samplePassword);
            await page.click('#lock-panel .primary');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            const saved = await download(page, () => page.click('#save-button'));
            assert.equal(referenceDecrypt(saved.content, samplePassword, null), sampleText);

            // The oldest files have no salt inside
            await open(page, readSample('v1.1.2.cnp'), samplePassword);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await page.isVisible('#message-dialog'), false, 'the message is shown once');
            assert.equal(await getText(page), sampleText);
            await select(page, '#open-button', toFile('own salt.cnp', readSample('v1.1.2 own salt.cnp')));
            await page.waitForSelector('#salt-field');
            await page.fill('#open-dialog [name=password]', samplePassword);
            await page.click('#open-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#open-dialog .error')!.textContent !== '');
            await page.fill('#open-dialog [name=salt]', '001122AABBCC');
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            await page.reload(); // the salt is never kept, so neither is the note until it is saved
            await page.waitForTimeout(400);
            assert.equal(await page.isVisible('#lock-panel'), false);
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

        /** Selects a text file with the button, or with a shortcut if it is given */
        async function selectText(page: Page, name: string, content: string | Buffer, shortcut?: string) {
            const chooser = page.waitForEvent('filechooser');
            if (shortcut) {
                await page.keyboard.press(shortcut);
            } else {
                await page.click('#open-button');
            }
            await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
        }

        const messageText = async (page: Page) => {
            await page.waitForSelector('#message-dialog[open]');
            return (await page.textContent('#message-text'))!;
        };

        test('opens a text file as a new note and reminds to delete it after saving', async () => {
            const page = await openApp();
            await selectText(page, 'my.notes.txt', '\uFEFFFirst\r\nПривіт 😀\r\n\tlast');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value.startsWith('First'));
            assert.equal(await getText(page), 'First\nПривіт 😀\n\tlast');
            assert.equal(await page.textContent('#file-name'), 'my.notes.cnp');
            assert.equal(await page.title(), '• my.notes.cnp – Crypto Notepad');
            assert.equal(await isChanged(page), true);
            assert.equal(await page.textContent('#state'), 'Ready');
            assert.equal(await page.textContent('#lines'), 'Lines: 3');
            // There is no password yet, so it is asked
            const saved = await download(page, async () => {
                await page.click('#save-button');
                await page.fill('#new-password-dialog [name=password]', password);
                await page.fill('#new-password-dialog [name=confirmation]', password);
                await page.click('#new-password-dialog .primary');
            });
            assert.match(saved.name, /^my\.notes\.cnp$/);
            assert.equal(referenceDecrypt(saved.content, password, null), 'First\nПривіт 😀\n\tlast');
            assert.equal(await messageText(page), 'The note is saved, but "my.notes.txt" is still not encrypted. Delete it when you don\'t need it.');
            assert.equal(await isChanged(page), false);
            await page.click('#message-dialog .primary');
            await page.waitForSelector('#message-dialog', { state: 'hidden' });
            // Only once
            await page.fill('#editor', 'again');
            await download(page, () => page.click('#save-button'));
            assert.equal(await page.isVisible('#message-dialog'), false);
            await close(page);
        });

        test('a text file is asked about the changes of the note, and a note has no reminder', async () => {
            const page = await openApp();
            await page.fill('#editor', 'my text');
            await selectText(page, 'other.txt', 'other');
            assert.equal(await messageText(page), 'Do you want to save changes to "Unnamed.cnp"?');
            await page.click('#message-dialog button:nth-child(1)'); // Cancel
            assert.equal(await getText(page), 'my text');
            await selectText(page, 'other.txt', 'other');
            await messageText(page);
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'other');
            await page.click('#new-button');
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === '');
            await page.fill('#editor', 'plain');
            await download(page, async () => {
                await page.click('#save-button');
                await page.fill('#new-password-dialog [name=password]', password);
                await page.fill('#new-password-dialog [name=confirmation]', password);
                await page.click('#new-password-dialog .primary');
            });
            assert.equal(await page.isVisible('#message-dialog'), false);
            await close(page);
        });

        test('opens text files in Unicode and tells if the encoding is a guess', async () => {
            const page = await openApp(server.url, { locale: 'en-US' });
            const utf16le = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('Привіт\r\n你好 😀', 'utf16le')]);
            const utf16be = Buffer.concat([Buffer.from([0xFE, 0xFF]), Buffer.from('Привіт\r\n你好 😀', 'utf16le').swap16()]);
            for (const content of [utf16le, utf16be, Buffer.from('Привіт\r\n你好 😀')]) {
                await selectText(page, 'unicode.txt', content);
                await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value.startsWith('Привіт'));
                assert.equal(await getText(page), 'Привіт\n你好 😀');
                assert.equal(await page.isVisible('#message-dialog'), false, 'Unicode is certain');
                assert.equal(await page.textContent('#state'), 'Ready');
                await page.click('#new-button');
                await page.click('#message-dialog button:nth-child(2)'); // Don't save
                await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === '');
            }
            // A note with the same name is not a problem, and the text is not shown before the user agrees
            const ansi = Buffer.from([0xCF, 0xF0, 0xE8, 0xE2, 0xB3, 0xF2]); // windows-1251
            await selectText(page, 'ansi.txt', ansi);
            assert.match(await messageText(page), /^"ansi\.txt" is not in Unicode\. It was read as windows-1252.*may be wrong/s);
            await page.click('#message-dialog button:nth-child(1)'); // Cancel
            assert.equal(await getText(page), '');
            assert.equal(await page.textContent('#file-name'), 'Unnamed.cnp');
            await selectText(page, 'ansi.txt', ansi);
            await messageText(page);
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value !== '');
            assert.equal(await getText(page), 'Ïðèâ³ò');
            assert.equal(await page.textContent('#state'), 'Opened as windows-1252');
            assert.equal(await isChanged(page), true);
            await close(page);

            // The encoding of the language of the device
            const ukrainian = await openApp(server.url, { locale: 'uk-UA' });
            await selectText(ukrainian, 'ansi.txt', ansi);
            assert.match(await messageText(ukrainian), /It was read as windows-1251/);
            await ukrainian.click('#message-dialog .primary');
            await ukrainian.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value !== '');
            assert.equal(await getText(ukrainian), 'Привіт');
            assert.equal(await ukrainian.textContent('#state'), 'Opened as windows-1251');
            await close(ukrainian);
        });

        test('refuses files that are not text, and keeps the note', async () => {
            const page = await openApp();
            await page.fill('#editor', text);
            const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52]);
            const utf16 = Buffer.from('\uFEFFtext', 'utf16le'); // without a mark it is not text
            for (const [name, content, message] of [
                ['image.png', png, /is not a text file/], ['no-mark.txt', utf16.subarray(2), /is not a text file/],
                ['broken.txt', Buffer.from([0xFF, 0xFE, 0x61, 0x00, 0x62]), /UTF-16 LE.*damaged/],
                ['utf32.txt', Buffer.from([0xFF, 0xFE, 0, 0, 0x61, 0, 0, 0]), /UTF-32/]
            ] as const) {
                await selectText(page, name, content);
                assert.match(await messageText(page), message, name);
                assert.match(await messageText(page), /^Unable to open the file\./);
                await page.click('#message-dialog .primary');
                await page.waitForSelector('#message-dialog', { state: 'hidden' });
                assert.equal(await getText(page), text, 'there is no question about the changes, and the text stays');
            }
            // A note is never opened as a text
            const sample = readSample('v2.0.0.cnp').toString();
            for (const [name, content, message] of [
                ['damaged.cnp', sample.slice(0, -8), /damaged/], ['plain.cnp', 'Hello', /not a Crypto Notepad file/],
                ['renamed.txt', sample.slice(0, -8), /damaged/], ['renamed.txt', sample.replace('CNP2', 'CNP3'), /newer version/], ['UPPER.CNP', 'Text', /not a Crypto Notepad file/]
            ] as const) {
                await selectText(page, name, content);
                assert.match(await messageText(page), message, name);
                await page.click('#message-dialog .primary');
                await page.waitForSelector('#message-dialog', { state: 'hidden' });
                assert.equal(await getText(page), text);
            }
            // A text file with a name of a note is opened with the password
            await selectText(page, 'renamed.txt', sample);
            assert.match(await messageText(page), /Do you want to save changes/);
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await page.waitForSelector('#open-dialog[open]');
            await close(page);
        });

        test('opens a dropped text file and with the shortcut', async () => {
            const page = await openApp();
            await page.evaluate(() => {
                const data = new DataTransfer();
                data.items.add(new File(['dropped\r\ntext'], 'dropped.md', { type: 'text/markdown' }));
                document.querySelector('main')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
            });
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'dropped\ntext');
            assert.equal(await page.textContent('#file-name'), 'dropped.cnp');
            await page.fill('#editor', 'dropped');
            await download(page, async () => {
                await page.click('#save-button');
                await page.fill('#new-password-dialog [name=password]', password);
                await page.fill('#new-password-dialog [name=confirmation]', password);
                await page.click('#new-password-dialog .primary');
            });
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#open-button')!.disabled);
            await selectText(page, 'shortcut.txt', 'with a shortcut', 'ControlOrMeta+o');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'with a shortcut');
            assert.equal(await page.textContent('#file-name'), 'shortcut.cnp');
            await close(page);
        });

        test('exports the note to a text file after a warning', async () => {
            const page = await openApp();
            const waitForExport = () => page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Exported to a text file');
            await page.fill('#editor', 'First\nПривіт 😀\n');
            assert.equal(await page.getAttribute('#export-button', 'title'), 'Export to a text file (not encrypted)');
            await page.click('#export-button');
            assert.equal(await messageText(page), 'The text file will not be encrypted. Anyone who gets it can read the note.');
            await page.click('#message-dialog button:nth-child(1)'); // Cancel
            await page.waitForSelector('#message-dialog', { state: 'hidden' });
            assert.equal(await page.textContent('#state'), 'Ready');
            await page.click('#export-button');
            await messageText(page);
            const event = page.waitForEvent('download');
            await page.click('#message-dialog .primary');
            const exported = await event;
            await waitForExport();
            assert.equal(exported.suggestedFilename(), 'Unnamed.txt');
            // As in the Windows app, a new note has Windows line breaks
            assert.equal(readFileSync(await exported.path()).toString('hex'), Buffer.from('First\r\nПривіт 😀\r\n').toString('hex'), 'UTF-8 without a mark');
            // The note is not changed
            assert.equal(await isChanged(page), true);
            assert.equal(await page.textContent('#file-name'), 'Unnamed.cnp');
            assert.equal(await getText(page), 'First\nПривіт 😀\n');

            // A saved note stays saved, and the name follows the name of the note
            await download(page, async () => {
                await page.click('#save-button');
                await page.fill('#new-password-dialog [name=name]', 'secret');
                await page.fill('#new-password-dialog [name=password]', password);
                await page.fill('#new-password-dialog [name=confirmation]', password);
                await page.click('#new-password-dialog .primary');
            });
            await page.click('#export-button');
            await messageText(page);
            const second = page.waitForEvent('download');
            await page.click('#message-dialog .primary');
            assert.equal((await second).suggestedFilename(), 'secret.txt');
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Exported to a text file');
            assert.equal(await isChanged(page), false);

            // It is not possible while the note is locked
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            assert.equal(await page.isDisabled('#export-button'), true);
            await page.click('#export-button', { force: true, timeout: 1000 }).catch(() => undefined);
            assert.equal(await page.isVisible('#message-dialog'), false);
            await page.fill('#lock-panel [name=password]', password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            assert.equal(await page.isDisabled('#export-button'), false);
            await close(page);
        });

        test('exports the text with the line breaks of the file that was opened', async () => {
            const page = await openApp();
            for (const [content, newLine] of [['a\nb\nc', '\n'], ['a\rb\rc', '\r'], ['a\r\nb\nc', '\r\n']]) {
                await selectText(page, 'lines.txt', content!);
                await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'a\nb\nc');
                await page.click('#export-button');
                await messageText(page);
                const event = page.waitForEvent('download');
                await page.click('#message-dialog .primary');
                const exported = await event;
                assert.equal(exported.suggestedFilename(), 'lines.txt');
                assert.equal(readFileSync(await exported.path(), 'utf8'), `a${newLine}b${newLine}c`);
                await page.click('#new-button');
                await page.click('#message-dialog button:nth-child(2)'); // Don't save
                await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === '');
            }
            await close(page);
        });

        test('export is in the More menu of a phone', async () => {
            const page = await openApp(server.url, { viewport: { width: 393, height: 700 }, hasTouch: true });
            assert.equal(await page.isVisible('#export-button'), false);
            await page.click('#more-button');
            assert.equal(await page.isVisible('#export-button'), true);
            await page.click('#export-button');
            assert.equal(await page.isVisible('#more-menu'), false);
            assert.match(await messageText(page), /will not be encrypted/);
            await close(page);
        });

        test('an empty note on a phone has a large button that opens a file', async () => {
            const page = await openApp(server.url, { viewport: { width: 393, height: 700 }, hasTouch: true, isMobile: engine.name() !== 'firefox' });
            const isShown = () => page.isVisible('#open-empty-button');
            assert.equal(await isShown(), true);
            // Any other place of the text starts typing
            await page.tap('#editor', { position: { x: 60, y: 60 } });
            assert.equal(await page.evaluate(() => document.activeElement?.id), 'editor');
            assert.equal(await isShown(), false);
            await page.keyboard.type('a');
            await page.evaluate(() => (document.activeElement as HTMLElement).blur());
            assert.equal(await isShown(), false, 'the note is not empty');
            await page.fill('#editor', '');
            await page.evaluate(() => (document.activeElement as HTMLElement).blur());
            assert.equal(await isShown(), true);
            const chooser = page.waitForEvent('filechooser');
            await page.tap('#open-empty-button');
            await (await chooser).setFiles(toFile('note.cnp', readSample('v2.0.0.cnp')));
            await page.fill('#open-dialog [name=password]', samplePassword);
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            assert.equal(await isShown(), false);
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel:not([hidden])');
            assert.equal(await isShown(), false);
            await close(page);

            const computer = await openApp(server.url);
            assert.equal(await computer.isVisible('#open-empty-button'), false, 'a computer stays as it was');
            await close(computer);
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
            await page.click('#save-button');
            const edges = await page.evaluate(() => [...document.querySelectorAll('#new-password-dialog .field, #new-password-dialog .buttons')].map((element) => {
                const buttons = element.matches('.buttons') ? [...element.children] : [element];
                return `${buttons[0].getBoundingClientRect().left} ${buttons.at(-1)!.getBoundingClientRect().right}`;
            }));
            assert.ok(edges.length > 3 && new Set(edges).size === 1, `the edges of the fields and buttons are different: ${edges}`);
            await page.click('#new-password-dialog .cancel');
            await page.click('#settings-button');
            // A list with the focus is opened by iPhone
            assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2');
            await openSection(page, 'general');
            await page.selectOption('#theme-select', 'light');
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
            await page.reload();
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
            await close(page);
        });

        test('themes with own colors are made, renamed, remembered and deleted', async () => {
            const page = await openApp(server.url, { viewport: { width: 1000, height: 640 }, colorScheme: 'dark' });
            const other = await page.context().newPage();
            await other.goto(server.url);
            const getColors = (target = page) => target.evaluate(() => ['#toolbar', '#toolbar', '#more-menu', '#editor', '#find-panel', 'footer', '#theme-dialog'].map((selector) => {
                const element = document.querySelector(selector === '#editor' ? 'main' : selector)!;
                return [getComputedStyle(element).backgroundColor, getComputedStyle(document.querySelector(selector)!).color].map((color) => color === 'rgba(0, 0, 0, 0)' ? '' : color).join(' ');
            }));
            const getOptions = () => page.locator('#theme-select option').allTextContents();
            const setCode = async (label: string, code: string) => {
                await page.getByLabel(`${label}, code of the color`).fill(code);
                await page.getByLabel(`${label}, code of the color`).press('Tab');
            };
            const standard = await getColors();
            await page.click('#settings-button');
            await openSection(page, 'general');
            await page.click('#theme-edit');
            assert.equal(await page.isVisible('#settings-dialog'), false, 'the page is seen');
            assert.equal(await page.inputValue('#theme-name'), 'Dark');
            assert.equal(await page.isDisabled('#theme-name'), true);
            assert.equal(await page.isDisabled('#theme-delete'), true);
            // A standard theme is not changed, the user gets a copy
            await setCode('Editor, background', 'rgb(1, 2, 3)');
            assert.equal(await page.inputValue('#theme-name'), 'My theme');
            await setCode('Editor, text', '#ABC');
            await setCode('Toolbar, background', '#102030');
            await setCode('Search, background', '#FFFFFF');
            assert.match((await page.textContent('#theme-info'))!, /hard to read/);
            await setCode('Search, text', '#000001');
            assert.equal(await page.textContent('#theme-info'), '');
            await page.getByLabel('Status, background', { exact: true }).fill('#405060');
            await setCode('Windows, background', 'not a color');
            assert.match((await page.textContent('#theme-info'))!, /^Enter a color like/);
            assert.equal(await page.getByLabel('Windows, background, code of the color').inputValue(), '#2B2B2B');
            const own = await getColors();
            assert.deepEqual(own, ['rgb(16, 32, 48) rgb(220, 220, 220)', 'rgb(16, 32, 48) rgb(220, 220, 220)', 'rgb(43, 43, 43) rgb(220, 220, 220)', 'rgb(1, 2, 3) rgb(170, 187, 204)',
                'rgb(255, 255, 255) rgb(0, 0, 1)', 'rgb(64, 80, 96) rgb(220, 220, 220)', 'rgb(43, 43, 43) rgb(220, 220, 220)']);
            await other.waitForFunction(() => document.documentElement.hasAttribute('data-custom-theme'));
            assert.deepEqual(await getColors(other), own, 'other windows follow');
            // Names
            const rename = async (name: string) => { await page.fill('#theme-name', name); await page.press('#theme-name', 'Tab'); };
            await rename('dark');
            assert.equal(await page.textContent('#theme-dialog .error'), 'This name is already used.');
            await rename('<b>Ніч</b> / 1:2');
            assert.equal(await page.textContent('#theme-dialog .error'), '');
            await page.click('#theme-new');
            await page.click('#theme-new');
            assert.equal(await page.isDisabled('#theme-new'), true);
            await page.click('#theme-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]'); // back in the settings
            assert.deepEqual(await getOptions(), ['Light', 'Paper', 'Dark', 'Midnight', 'Black', '<b>Ніч</b> / 1:2', 'My theme', 'My theme 2']);
            // With three themes the standard ones can only be selected
            await page.selectOption('#theme-select', 'light');
            assert.equal(await page.evaluate(() => document.documentElement.getAttribute('style')?.includes('--panel') ?? false), false);
            await page.click('#theme-edit');
            assert.equal(await page.getByLabel('Editor, background', { exact: true }).isDisabled(), true);
            assert.match((await page.textContent('#theme-info'))!, /already have 3/);
            await page.keyboard.press('Escape');
            await page.waitForSelector('#settings-dialog[open]');
            await page.selectOption('#theme-select', '<b>Ніч</b> / 1:2');
            await page.reload();
            assert.deepEqual(await getColors(), own, 'remembered');
            // The reset returns to the standard theme, and doesn't delete the themes
            await page.click('#settings-button');
            await openSection(page, 'all');
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => !document.documentElement.hasAttribute('data-custom-theme'));
            assert.deepEqual(await getColors(), standard);
            await openSection(page, 'general');
            await page.selectOption('#theme-select', 'My theme 2');
            await page.click('#theme-edit');
            await page.click('#theme-delete');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#theme-name')!.value === 'Dark');
            await page.click('#theme-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            assert.deepEqual(await getOptions(), ['Light', 'Paper', 'Dark', 'Midnight', 'Black', '<b>Ніч</b> / 1:2', 'My theme']);
            assert.deepEqual(await getColors(), standard);
            // Damaged settings do no harm
            await page.evaluate(() => { localStorage.setItem('crypto-notepad-themes', 'x:1/%E0:2'); localStorage.setItem('crypto-notepad-theme', 'x'); });
            await page.reload();
            assert.deepEqual(await getColors(), standard);
            await close(page);
        });

        test('the theme is the same as on the device until the user selects one', async () => {
            const page = await openApp(server.url, { colorScheme: 'dark' });
            const getThemes = async () => [await page.inputValue('#theme-select'), await page.evaluate(() => document.documentElement.dataset.theme)];
            assert.deepEqual(await getThemes(), ['dark', 'dark']);
            await page.emulateMedia({ colorScheme: 'light' });
            await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
            assert.deepEqual(await getThemes(), ['light', 'light']);
            await page.click('#settings-button');
            await openSection(page, 'general');
            await page.selectOption('#theme-select', 'dark');
            await page.reload();
            assert.deepEqual(await getThemes(), ['dark', 'dark']);
            await page.click('#settings-button');
            await openSection(page, 'all');
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
            assert.deepEqual(await getThemes(), ['light', 'light']);
            await close(page);
        });

        test('the additional themes are remembered, are not mixed with the themes of the user, and can be copied', async () => {
            const page = await openApp();
            const getBack = () => page.evaluate(() => getComputedStyle(document.querySelector('main')!).backgroundColor);
            const codes = 'FFFFFF,000000,FFFFFF,F0F0F0,ABCDEF,000000,F0F0F0,000000,F0F0F0,000000,F0F0F0,000000';
            await page.evaluate((codes) => localStorage.setItem('crypto-notepad-themes', `Paper:${codes}`), codes);
            await page.reload();
            await page.click('#settings-button');
            await openSection(page, 'general');
            for (const [name, color, scheme] of [['paper', 'rgb(252, 246, 232)', 'light'], ['midnight', 'rgb(18, 25, 41)', 'dark'], ['black', 'rgb(0, 0, 0)', 'dark']] as const) {
                await page.selectOption('#theme-select', `standard-${name}`);
                assert.equal(await getBack(), color);
                assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), scheme);
            }
            await page.selectOption('#theme-select', { value: 'Paper' });
            assert.equal(await getBack(), 'rgb(171, 205, 239)', 'the theme of the user');
            await page.selectOption('#theme-select', 'standard-black');
            await page.reload();
            assert.equal(await getBack(), 'rgb(0, 0, 0)');
            await page.click('#settings-button');
            await page.click('#theme-edit');
            assert.equal(await page.inputValue('#theme-name'), 'Black');
            assert.equal(await page.isDisabled('#theme-delete'), true);
            await page.getByLabel('Editor, text, code of the color').fill('#00FF00');
            await page.getByLabel('Editor, text, code of the color').press('Tab');
            assert.equal(await page.inputValue('#theme-name'), 'My theme');
            assert.equal(await getBack(), 'rgb(0, 0, 0)');
            await page.fill('#theme-name', 'midnight');
            await page.press('#theme-name', 'Tab');
            assert.equal(await page.textContent('#theme-dialog .error'), 'This name is already used.');
            await page.click('#theme-dialog .cancel');
            await page.selectOption('#theme-select', 'light');
            assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-custom-theme')), false);
            await close(page);
        });

        test('sets of icons have every icon of the page, and are remembered', async () => {
            const page = await openApp();
            const getIcons = () => page.evaluate(() => [...document.querySelectorAll('svg')].map((icon) => `${icon.getAttribute('data-icon')} ${icon.getAttribute('viewBox')} ${icon.firstElementChild!.getAttribute('d')}`));
            const standard = await getIcons();
            assert.ok(standard.length > 30);
            const seen = [standard];
            await page.click('#settings-button');
            for (const set of ['line', 'tabler']) {
                await page.selectOption('#icons-select', set);
                const icons = await getIcons();
                seen.forEach((other) => icons.forEach((icon, i) => assert.notEqual(icon, other[i], `${set} is not complete`)));
                assert.ok(await page.evaluate(() => [...document.querySelectorAll<SVGGraphicsElement>('#toolbar button:not([hidden]) path')].filter((path) => path.closest('button')!.offsetParent).every((path) => path.getBBox().width > 5)), set);
                seen.push(icons);
            }
            await page.reload();
            assert.deepEqual(await getIcons(), seen[2]);
            await page.click('#settings-button');
            await openSection(page, 'all');
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.documentElement.dataset.icons === 'color');
            assert.deepEqual(await getIcons(), standard);
            await close(page);
        });

        test('the settings are moved to another device with a file', async () => {
            const page = await openApp();
            await page.fill('#editor', text);
            await page.click('#settings-button');
            await openSection(page, 'general');
            await page.click('#theme-edit');
            await page.getByLabel('Editor, background, code of the color').fill('#010203');
            await page.keyboard.press('Tab');
            await page.click('#theme-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            await page.selectOption('#icons-select', 'tabler');
            await openSection(page, 'editor');
            await page.selectOption('#editor-size', '24');
            await openSection(page, 'security');
            await page.selectOption('#lock-idle', '15');
            await openSection(page, 'files');
            await page.uncheck('#keep-note');
            await openSection(page, 'about');
            await page.check('#check-updates');
            await openSection(page, 'all');
            const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export-settings')]);
            assert.equal(file.suggestedFilename(), 'Crypto Notepad settings.json');
            const content = readFileSync(await file.path(), 'utf8');
            // Without the text, and without the settings that need the answer of the user on every device
            assert.deepEqual(Object.keys(JSON.parse(content).settings).sort(), ['editor-size', 'icons', 'lock-idle', 'theme', 'themes']);

            const other = await openApp();
            await other.fill('#editor', text);
            await other.click('#settings-button');
            await openSection(other, 'security');
            await other.selectOption('#lock-hidden', '60');
            await openSection(other, 'all');
            const importFile = async (content: string) => {
                await select(other, '#import-settings', { name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(content) });
                await other.waitForSelector('#message-dialog[open]');
                return (await other.textContent('#message-text'))!;
            };
            assert.match(await importFile('{"app": "Other"}'), /This is not a file with settings of Crypto Notepad/);
            await other.click('#message-dialog .primary');
            assert.match(await importFile(content), /^Replace all settings/);
            await other.click('#message-dialog button:first-child');
            assert.equal(await other.inputValue('#theme-select'), 'light', 'as on the device');
            await importFile(content);
            await other.click('#message-dialog .primary');
            await other.waitForFunction(() => document.querySelector<HTMLSelectElement>('#icons-select')!.value === 'tabler');
            const getState = (target: Page) => target.evaluate(() => [...document.querySelectorAll<HTMLSelectElement>('#settings-dialog select')].map((element) => element.value).join());
            const state = await getState(other);
            assert.equal(state, 'My theme,tabler,system,24,key,8,12,15,off,0');
            assert.equal(await other.evaluate(() => getComputedStyle(document.querySelector('main')!).backgroundColor), 'rgb(1, 2, 3)');
            assert.equal(await other.isChecked('#keep-note'), true);
            assert.equal(await other.isChecked('#check-updates'), false);
            assert.equal(await getText(other), text);
            // Wrong values are the same as a damaged storage: the standard ones are used
            await importFile(JSON.stringify({ app: 'Crypto Notepad Web', settings: { theme: '<b>', themes: '%', icons: '../x', 'editor-size': '1e9', 'lock-idle': '-1', generator: '{', 'check-updates': 'yes', other: 'x' } }));
            await other.click('#message-dialog .primary');
            await other.waitForFunction(() => document.querySelector<HTMLSelectElement>('#icons-select')!.value === 'color');
            assert.equal(await getState(other), 'light,color,system,16,key,8,12,0,off,0');
            assert.deepEqual(await other.evaluate(() => [localStorage.getItem('crypto-notepad-other'), localStorage.getItem('crypto-notepad-check-updates')]), [null, 'no']);
            await close(other);
            await close(page);
        });

        const getToolbar = (page: Page) => page.evaluate(() => ['#toolbar > button', '#more-menu button'].map((selector) => [...document.querySelectorAll<HTMLElement>(selector)].filter((button) => !button.hidden && !button.hasAttribute('data-off')).map((button) => button.id.replace('-button', '')).join()));
        const openToolbarSettings = async (page: Page) => {
            await page.click('#settings-button');
            await openSection(page, 'general');
            await page.click('#toolbar-edit');
            await page.waitForSelector('#toolbar-dialog[open]');
        };

        test('the buttons of the toolbar are selected and moved with a mouse and keys', async () => {
            const page = await openApp(server.url, { viewport: { width: 1980, height: 800 } });
            const standard = await getToolbar(page);
            assert.deepEqual(standard, ['new,open,save,save-as,password,generator,export,undo,redo,date,read-only,lock,find,settings', '']);
            await openToolbarSettings(page);
            const row = (name: string) => page.locator(`#toolbar-items [data-name="${name}"]`);
            assert.equal(await row('recent').isVisible(), false, 'recent files are off');
            for (const name of ['password', 'generator', 'export', 'undo', 'redo', 'date', 'new']) {
                await row(name).locator('input').uncheck();
            }
            assert.deepEqual(await getToolbar(page), ['open,save,save-as,read-only,lock,find,settings', ''], 'the ones that are off are not in the menu');
            // With the keys, and the focus stays on the row
            await row('find').locator('.handle').focus();
            for (let i = 0; i < 20; i++) {
                await page.keyboard.press('ArrowUp');
            }
            await page.keyboard.press('ArrowDown');
            assert.equal(await page.evaluate(() => document.activeElement!.getAttribute('aria-label')), 'Move Find, 2 of 21');
            // With the mouse, further than the window shows
            await row('read-only').locator('.handle').evaluate((element) => element.scrollIntoView({ block: 'center' }));
            const handle = (await row('read-only').locator('.handle').boundingBox())!;
            await page.mouse.move(handle.x + 10, handle.y + 10);
            await page.mouse.down();
            await page.mouse.move(handle.x + 10, 1, { steps: 5 });
            await page.waitForFunction(() => document.querySelector('#toolbar-items')!.firstElementChild!.getAttribute('data-name') === 'read-only');
            await page.mouse.up();
            const own = ['read-only,find,open,save,save-as,lock,settings', ''];
            assert.deepEqual(await getToolbar(page), own);
            await page.click('#toolbar-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            await page.reload();
            assert.deepEqual(await getToolbar(page), own, 'remembered');
            await page.click('#read-only-button');
            assert.equal(await page.isVisible('#read-only-tag'), true, 'the commands work');
            await page.keyboard.press('ControlOrMeta+p');
            await page.click('#generator-dialog .cancel'); // the hotkeys of hidden commands work
            // The last ones don't fit in a narrow window
            await openToolbarSettings(page);
            for (const name of ['generator', 'export', 'undo']) {
                await row(name).locator('input').check();
            }
            await page.click('#toolbar-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            await page.click('#settings-dialog .cancel');
            await page.setViewportSize({ width: 660, height: 800 });
            await page.waitForFunction(() => document.querySelector('#more-menu #lock-button'));
            const [toolbar, menu] = await getToolbar(page);
            assert.ok(toolbar!.startsWith('read-only,find,open') && toolbar!.endsWith(',more,settings'), toolbar);
            assert.ok(menu!.endsWith(',lock') && !/password|redo|new/.test(menu!), menu);
            await page.click('#more-button');
            assert.equal(await page.isVisible('#lock-button'), true);
            assert.equal(await page.isVisible('#new-button'), false);
            await page.keyboard.press('Escape');
            await page.setViewportSize({ width: 1980, height: 800 });
            await openToolbarSettings(page);
            await page.click('#toolbar-reset');
            assert.deepEqual(await getToolbar(page), standard);
            assert.equal(await page.evaluate(() => localStorage.getItem('crypto-notepad-commands')), null);
            // The setting of 0.9.3-beta, where the commands that were off stayed in the menu
            await page.evaluate(() => localStorage.setItem('crypto-notepad-toolbar', '-new,open,save,-recent,-save-as,-password,-generator,-export,-undo,-redo,-date,-read-only,find,lock'));
            await page.reload();
            assert.deepEqual(await getToolbar(page), ['open,save,find,lock,new,save-as,password,generator,export,undo,redo,date,read-only,settings', '']);
            assert.equal(await page.evaluate(() => localStorage.getItem('crypto-notepad-toolbar')), null);
            await close(page);
        });

        test('the other commands of the Windows app are off until the user turns them on', async () => {
            const page = await openApp(server.url, { viewport: { width: 1980, height: 800 } }, engine.name() === 'chromium');
            const isWithFiles = engine.name() === 'chromium';
            await page.evaluate(() => {
                const state = Object.assign(window, { copied: 'from\r\nanother app', isRefused: false }) as any;
                const check = () => { if (state.isRefused) throw new Error('refused'); };
                Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { check(); state.copied = text; }, readText: async () => { check(); return state.copied; } } });
            });
            const names = ['save-close', 'cut', 'copy', 'paste', 'select-all', 'clear-text', 'word-wrap', 'clear-clipboard', ...isWithFiles ? ['delete-file'] : []];
            for (const name of names) {
                assert.equal(await page.isVisible(`#${name}-button`), false, name);
            }
            await openToolbarSettings(page);
            assert.equal(await page.isVisible('#toolbar-items [data-name="delete-file"]'), isWithFiles);
            for (const name of names) {
                await page.locator(`#toolbar-items [data-name="${name}"] input`).check();
            }
            await page.click('#toolbar-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            await page.click('#settings-dialog .cancel');
            const getState = () => page.textContent('#state');
            const getCopied = () => page.evaluate(() => (window as any).copied as string);
            const waitForState = (state: string) => page.waitForFunction((state) => document.querySelector('#state')!.textContent === state, state);
            assert.equal(await page.isDisabled('#save-close-button'), true, 'nothing to save');

            await page.fill('#editor', 'one two three');
            await page.evaluate(() => { const editor = document.querySelector<HTMLTextAreaElement>('#editor')!; editor.focus(); editor.setSelectionRange(4, 7); });
            await useMenu(page, 'copy-button');
            await waitForState('Copied');
            assert.equal(await getCopied(), 'two');
            await useMenu(page, 'cut-button');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'one  three');
            await useMenu(page, 'copy-button');
            await waitForState('Nothing is selected');
            await useMenu(page, 'paste-button');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'one two three');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), 'one  three', 'every command is one step');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), 'one two three');
            await page.evaluate(() => { (window as any).copied = 'a\r\nb'; });
            await useMenu(page, 'select-all-button');
            await useMenu(page, 'paste-button');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'a\nb');
            await useMenu(page, 'clear-text-button');
            assert.equal(await getText(page), '');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), 'a\nb');
            await useMenu(page, 'clear-clipboard-button');
            await waitForState('Clipboard cleared');
            assert.equal(await getCopied(), '');
            await page.evaluate(() => { (window as any).isRefused = true; });
            await useMenu(page, 'paste-button');
            await page.waitForFunction(() => document.querySelector('#state')!.textContent!.startsWith('The browser doesn\'t allow it'));
            await page.evaluate(() => { (window as any).isRefused = false; });

            assert.equal(await page.getAttribute('#word-wrap-button', 'aria-pressed'), 'true');
            await useMenu(page, 'word-wrap-button');
            assert.equal(await page.getAttribute('#word-wrap-button', 'aria-pressed'), 'false');
            assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#editor')!).whiteSpace), 'pre');
            assert.equal(await page.isChecked('#editor-wrap'), false);
            await useMenu(page, 'read-only-button');
            assert.deepEqual(await Promise.all(['cut', 'paste', 'clear-text', 'copy', 'select-all'].map((name) => page.isDisabled(`#${name}-button`))), [true, true, true, false, false]);
            await useMenu(page, 'read-only-button');

            if (isWithFiles) {
                await page.evaluate(() => Object.assign(window, { showSaveFilePicker: async () => (await navigator.storage.getDirectory()).getFileHandle('saved.cnp', { create: true }) }));
                const getFiles = () => page.evaluate(async () => { const names: string[] = []; for await (const name of (await navigator.storage.getDirectory() as any).keys()) names.push(name); return names; });
                const saveWithPassword = async () => {
                    await page.fill('#new-password-dialog [name=password]', password);
                    await page.fill('#new-password-dialog [name=confirmation]', password);
                    await page.click('#new-password-dialog .primary');
                };
                assert.equal(await page.isDisabled('#delete-file-button'), true, 'there is no file');
                await useMenu(page, 'save-close-button');
                await saveWithPassword();
                await waitForState('Saved and closed');
                assert.deepEqual([await getText(page), await page.textContent('#file-name'), await getFiles()], ['', 'Unnamed.cnp', ['saved.cnp']]);
                await page.fill('#editor', 'second');
                await page.click('#save-button');
                await saveWithPassword();
                await waitForState('Saved');
                await useMenu(page, 'delete-file-button');
                await page.click('#message-dialog button:first-child');
                assert.deepEqual([await getText(page), await getFiles()], ['second', ['saved.cnp']]);
                await useMenu(page, 'delete-file-button');
                await page.click('#message-dialog .primary');
                await waitForState('File deleted');
                assert.deepEqual([await getText(page), await page.textContent('#file-name'), await getFiles(), await page.isDisabled('#delete-file-button')], ['', 'Unnamed.cnp', [], true]);
            }
            assert.ok(await getState());
            await close(page);
        });

        test('the buttons of the toolbar are moved with a finger on a phone', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 }, hasTouch: true });
            const session = await page.context().newCDPSession(page);
            await openToolbarSettings(page);
            await page.locator('[data-name="undo"] .handle').evaluate((element) => element.scrollIntoView({ block: 'center' }));
            const box = (await page.locator('[data-name="undo"] .handle').boundingBox())!;
            const touch = (type: string, y?: number) => session.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: y === undefined ? [] : [{ x: box.x + 15, y }] });
            await touch('touchStart', box.y + 15);
            const top = (await page.locator('#toolbar-dialog').boundingBox())!.y + 5;
            for (let y = box.y; y > top; y -= 20) {
                await touch('touchMove', y);
            }
            await touch('touchMove', top);
            await page.waitForFunction(() => document.querySelector('#toolbar-items')!.firstElementChild!.getAttribute('data-name') === 'undo');
            await touch('touchEnd');
            assert.deepEqual(await getToolbar(page), ['undo,new,open,save,lock,find,more,settings', 'save-as,password,generator,export,redo,date,read-only']);
            for (const name of ['find', 'redo']) {
                await page.locator(`[data-name="${name}"] input`).uncheck();
            }
            assert.deepEqual(await getToolbar(page), ['undo,new,open,save,lock,save-as,more,settings', 'password,generator,export,date,read-only']);
            assert.ok(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#toolbar > button:not([hidden])')].every((button) => button.offsetWidth >= 44)));
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
            await close(page);
        });

        test('a text can not become a script or a part of the page', async () => {
            const page = await openApp(server.url);
            const results = await page.evaluate(() => {
                if (!window.trustedTypes) {
                    return null; // an old browser
                }
                const attempts = [
                    () => { document.createElement('div').innerHTML = '<b>text</b>'; },
                    () => { document.createElement('script').src = 'main.js'; },
                    () => new Worker('main.js'),
                    () => window.trustedTypes!.createPolicy('other', { createScriptURL: (url) => url }),
                    () => window.trustedTypes!.createPolicy('crypto-notepad', { createScriptURL: (url) => url })
                ];
                return attempts.map((attempt) => {
                    try {
                        attempt();
                        return 'allowed';
                    } catch (error) {
                        return (error as Error).name;
                    }
                });
            });
            assert.deepEqual(results, results && Array(5).fill('TypeError'));
            assert.ok(results || engine.name() !== 'chromium');
            await page.context().close();
            problems.length = 0; // every attempt is reported to the console
        });

        test('the strip of an iPhone gets the color of the theme', async () => {
            const userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
            for (const isPhone of [true, false]) {
                const page = await openApp(server.url, { viewport: { width: 390, height: 700 }, colorScheme: 'dark', ...isPhone && { userAgent } });
                await page.evaluate(() => {
                    (window as any).strips = [];
                    new MutationObserver((changes) => changes.forEach(({ addedNodes }) => addedNodes.forEach((node) => {
                        if (node instanceof HTMLElement && node.className === 'ios-bar') {
                            (window as any).strips.push([getComputedStyle(node).backgroundColor, node.offsetWidth, node.offsetHeight].join(' '));
                        }
                    }))).observe(document.body, { childList: true, subtree: true });
                });
                await page.click('#settings-button');
                await openSection(page, 'general');
                await page.selectOption('#theme-select', 'light');
                assert.equal(await page.getAttribute('meta[name=theme-color]', 'content'), '#f0f0f0');
                await page.selectOption('#theme-select', 'dark');
                await page.click('#settings-dialog .cancel');
                await page.waitForFunction(() => document.querySelector('meta[name=theme-color]')!.getAttribute('content') === '#2d2d2d');
                await page.waitForFunction(() => !document.querySelector('.ios-bar'));
                assert.deepEqual(await page.evaluate(() => (window as any).strips), isPhone ? ['rgb(240, 240, 240) 390 16', 'rgb(45, 45, 45) 390 16'] : []);
                await close(page);
            }
        });

        test('the status bar shows the progress of saving, the result, and then Ready again', async () => {
            const page = await openApp();
            await open(page, referenceEncrypt('text', password, null), password);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await page.evaluate(() => {
                const state = document.querySelector('#state')!;
                const shown: [string, number][] = (window as any).shown = [];
                new MutationObserver(() => shown.push([state.textContent!, performance.now()])).observe(state, { childList: true });
            });
            await page.fill('#editor', 'changed');
            await download(page, () => page.click('#save-button'));
            const getShown = () => page.evaluate(() => (window as any).shown) as Promise<[string, number][]>;
            await page.waitForFunction(() => (window as any).shown.some(([text]: [string]) => text === 'Saved to Downloads') && document.querySelector('#state')!.textContent === 'Ready');
            const shown = (await getShown()).slice(-3);
            assert.deepEqual(shown.map(([text]) => text), ['Encrypting…', 'Saved to Downloads', 'Ready']);
            assert.ok(shown[1]![1] - shown[0]![1] >= 600, 'the progress can be read');
            assert.ok(shown[2]![1] - shown[1]![1] >= 3500, 'the result can be read');
            await close(page);
        });

        test('the status bar can be hidden, but its messages are still shown', async () => {
            const page = await openApp();
            const getHeight = () => page.evaluate(() => document.querySelector('main')!.clientHeight);
            const height = await getHeight();
            await page.click('#settings-button');
            await page.click('#toolbar-edit');
            assert.equal(await page.isChecked('#show-status-bar'), true);
            await page.uncheck('#show-status-bar');
            assert.equal(await page.isDisabled('#show-length'), true);
            await page.click('#toolbar-dialog .cancel');
            await page.click('#settings-dialog .cancel');
            assert.equal(await page.isVisible('footer'), false);
            const hidden = await getHeight();
            assert.ok(hidden > height);
            await page.reload();
            assert.equal(await page.isVisible('footer'), false, 'remembered');
            await page.evaluate(() => { document.querySelector('#state')!.textContent = 'Not saved'; });
            await page.waitForSelector('#state', { state: 'visible' });
            assert.equal(await page.isVisible('#length'), false);
            assert.equal(await getHeight(), hidden, 'the text does not move');
            await page.waitForSelector('#state', { state: 'hidden' });
            await page.click('#settings-button');
            await page.click('#toolbar-edit');
            await page.check('#show-status-bar');
            assert.equal(await page.isVisible('#length'), true);
            assert.equal(await getHeight(), height);
            await close(page);
        });

        test('the items of the status bar are selected', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 } });
            const getStatus = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('footer > :not(h1, #read-only-tag)')].filter((item) => item.offsetParent).map((item) => item.textContent!.replace(/^(Modified: ).+$/, '$1…').replace(',', '.')));
            assert.deepEqual(await getStatus(), ['Ready', 'Length: 0', 'Lines: 1']);
            assert.equal(await page.evaluate(() => document.querySelector('footer')!.firstElementChild!.id), 'state', 'the state is the first one');
            await openToolbarSettings(page);
            // The name of the file can be hidden too, and it is shown to those who selected the items before it was there
            assert.equal(await page.isVisible('footer h1'), true);
            await page.uncheck('#show-name');
            assert.equal(await page.isVisible('footer h1'), false);
            await page.reload();
            assert.equal(await page.isVisible('footer h1'), false);
            await page.evaluate(() => localStorage.setItem('crypto-notepad-status-bar', 'length,lines,-size'));
            await page.reload();
            assert.equal(await page.isVisible('footer h1'), true);
            await openToolbarSettings(page);
            await page.uncheck('#show-lines');
            await page.check('#show-size');
            await page.check('#show-modified');
            assert.deepEqual(await getStatus(), ['Ready', 'Length: 0'], 'the note is not in a file');
            for (const dialog of ['#toolbar-dialog', '#theme-dialog']) {
                if (dialog === '#theme-dialog') {
                    await page.click('#toolbar-dialog .cancel');
                    await page.waitForSelector('#settings-dialog[open]');
                    await page.click('#theme-edit');
                }
                const [window, footer, toolbar] = await page.evaluate((dialog) => [dialog, 'footer', '#toolbar'].map((selector) => document.querySelector(selector)!.getBoundingClientRect().toJSON()), dialog);
                assert.ok(Math.abs(window.bottom - footer.top) <= 1 && window.top > toolbar.bottom && footer.bottom <= 640, `${dialog} covers the status bar or the toolbar`);
            }
            await page.click('#theme-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            await page.click('#settings-dialog .cancel');
            const content = referenceEncrypt('a'.repeat(3000), password, null);
            await open(page, content, password);
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value.length === 3000);
            const expected = ['Ready', 'Length: 3000', `Size: ${(Buffer.byteLength(content) / 1024).toFixed(1)} KB`, 'Modified: …'];
            assert.deepEqual(await getStatus(), expected);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
            // The same after a restart, when the note is read from the copy in the browser. The copy has to be written before it
            await page.waitForFunction(() => new Promise<boolean>((resolve) => {
                const request = indexedDB.open('crypto-notepad-opened');
                request.onsuccess = () => {
                    const count = request.result.transaction('notes').objectStore('notes').count();
                    count.onsuccess = () => { request.result.close(); resolve(count.result === 1); };
                };
            }));
            await page.reload();
            await page.waitForSelector('#lock-panel:not([hidden])');
            assert.deepEqual(await getStatus(), ['Locked']);
            await page.fill('#lock-panel [name=password]', password);
            await page.press('#lock-panel [name=password]', 'Enter');
            await page.waitForSelector('#editor:not([hidden])');
            assert.deepEqual(await getStatus(), expected);
            await close(page);
        });

        test('Read-Only, Word Wrap and the timer of the clipboard in the status bar', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 } });
            await page.evaluate(() => { localStorage.setItem('crypto-notepad-clipboard-clear', '10'); });
            await page.reload();
            await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => undefined } }); });
            const getStatus = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('footer > span:not(#state, #read-only-tag)')].filter((item) => item.offsetParent).map((item) => item.textContent!));
            await openToolbarSettings(page);
            for (const name of ['readonly', 'wrap', 'clipboard']) {
                assert.equal(await page.isChecked(`#show-${name}`), false);
                await page.check(`#show-${name}`);
            }
            assert.deepEqual(await getStatus(), ['Length: 0', 'Lines: 1', 'Word Wrap']);
            await page.check('[data-name="copy"] input');
            await page.check('[data-name="word-wrap"] input');
            await page.check('[data-name="clear-clipboard"] input');
            await page.click('#toolbar-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            await page.click('#settings-dialog .cancel');
            await useMenu(page, 'word-wrap-button');
            await useMenu(page, 'read-only-button');
            assert.deepEqual(await getStatus(), ['Length: 0', 'Lines: 1', 'Read-Only']);
            await useMenu(page, 'read-only-button');
            await page.fill('#editor', 'text');
            await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.select());
            await useMenu(page, 'copy-button');
            await page.waitForFunction(() => document.querySelector('#clipboard')!.textContent === 'Clipboard: 10 s');
            await page.waitForFunction(() => document.querySelector('#clipboard')!.textContent === 'Clipboard: 8 s');
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
            await useMenu(page, 'clear-clipboard-button');
            await page.waitForFunction(() => document.querySelector<HTMLElement>('#clipboard')!.hidden);
            await close(page);
        });

        /** Puts the text in the editor as if it was typed, without the focus in it */
        async function setText(page: Page, value: string, selection = 0) {
            await page.evaluate(([value, selection]) => {
                const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                editor.value = value;
                editor.dispatchEvent(new Event('input', { bubbles: true }));
                editor.setSelectionRange(selection, selection);
                editor.scrollTop = 0;
            }, [value, selection] as const);
        }
        const isApple = (page: Page) => page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
        const openReplace = async (page: Page) => page.keyboard.press(await isApple(page) ? 'Meta+Alt+f' : 'Control+h');
        const getStatus = (page: Page) => page.textContent('#find-status');
        const getSelection = (page: Page) => page.evaluate(() => {
            const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
            return `${editor.value.slice(editor.selectionStart, editor.selectionEnd)}@${editor.selectionStart}`;
        });
        const getFocus = (page: Page) => page.evaluate(() => document.activeElement?.id);
        const isOpenPanel = (page: Page) => page.isVisible('#find-panel');
        const waitForStatus = (page: Page, status: string) => page.waitForFunction((status) => document.querySelector('#find-status')!.textContent === status, status);

        test('finds text from the cursor and goes around', async () => {
            const page = await openApp();
            await setText(page, 'Ab ab AB\nабв Абв\nab', 3);
            await page.keyboard.press('ControlOrMeta+f');
            assert.equal(await getFocus(page), 'find-input');
            await page.keyboard.type('ab');
            await waitForStatus(page, '4 matches');
            await page.keyboard.press('Enter');
            assert.equal(await getSelection(page), 'ab@3', 'the match after the cursor is found first');
            assert.equal(await getStatus(page), '2 of 4');
            await page.keyboard.press('Enter');
            assert.equal(await getSelection(page), 'AB@6');
            await page.keyboard.press('Shift+Enter');
            assert.equal(await getSelection(page), 'ab@3');
            await page.keyboard.press('F3');
            await page.keyboard.press('F3');
            await page.keyboard.press('F3');
            assert.equal(await getSelection(page), 'Ab@0');
            assert.equal(await getStatus(page), '1 of 4, from the start');
            await page.keyboard.press('Shift+F3');
            assert.equal(await getSelection(page), 'ab@17');
            assert.equal(await getStatus(page), '4 of 4, from the end');
            assert.equal(await getFocus(page), 'find-input', 'the focus stays in the field');
            await page.fill('#find-input', 'абв');
            await page.keyboard.press('Enter');
            assert.equal(await getSelection(page), 'абв@9');
            await page.check('#find-case');
            await waitForStatus(page, '1 match');
            await page.keyboard.press('Enter');
            assert.equal(await getSelection(page), 'абв@9');
            await page.fill('#find-input', 'Абв');
            await page.keyboard.press('Enter');
            assert.equal(await getSelection(page), 'Абв@13');
            await page.fill('#find-input', 'xyz');
            await page.keyboard.press('Enter');
            await waitForStatus(page, 'Not found');
            assert.equal(await page.getAttribute('#find-status', 'class'), 'warning');
            await close(page);
        });

        test('finds whole words of any alphabet', async () => {
            const page = await openApp();
            await setText(page, 'кіт коти кітка, кіт_ кіт.');
            await page.keyboard.press('ControlOrMeta+f');
            await page.keyboard.type('КІТ');
            await page.check('#find-word');
            await waitForStatus(page, '2 matches');
            await page.keyboard.press('F3');
            assert.equal(await getSelection(page), 'кіт@0');
            await page.keyboard.press('F3');
            assert.equal(await getSelection(page), 'кіт@21');
            await close(page);
        });

        test('opens and closes the panel', async () => {
            const page = await openApp();
            await page.fill('#editor', 'some text');
            await page.locator('#editor').selectText();
            assert.equal(await isOpenPanel(page), false);
            await page.keyboard.press('ControlOrMeta+f');
            assert.equal(await page.inputValue('#find-input'), 'some text', 'the selected text is the query');
            assert.equal(await page.isVisible('#replace-row'), false);
            await page.keyboard.press('ControlOrMeta+f');
            assert.equal(await isOpenPanel(page), false, 'the same command closes the panel');
            await page.keyboard.press('ControlOrMeta+f');
            assert.equal(await page.inputValue('#find-input'), '', 'the query is not kept');
            await openReplace(page);
            assert.equal(await page.isVisible('#replace-row'), true);
            await page.keyboard.press('ControlOrMeta+f');
            assert.equal(await page.isVisible('#replace-row'), false);
            assert.equal(await isOpenPanel(page), true);
            await page.keyboard.type('some');
            await page.keyboard.press('Escape');
            assert.equal(await isOpenPanel(page), false);
            assert.equal(await getFocus(page), 'editor');
            // F3 opens the panel, there is nothing to find yet
            await page.keyboard.press('F3');
            assert.equal(await isOpenPanel(page), true);
            assert.equal(await page.inputValue('#find-input'), '');
            await page.click('#find-close');
            assert.equal(await isOpenPanel(page), false);
            await page.click('#find-button');
            assert.equal(await isOpenPanel(page), true);
            assert.equal(await getFocus(page), 'find-input');
            await page.click('#find-button');
            assert.equal(await isOpenPanel(page), false);
            await page.click('#find-button');
            await page.click('#replace-toggle');
            assert.equal(await page.isVisible('#replace-row'), true);
            await close(page);
        });

        test('the panel takes one line on a computer, and the replacement is under the field', async () => {
            for (const { width, lines } of [{ width: 1100, lines: 1 }, { width: 660, lines: 1 }, { width: 360, lines: 2 }]) {
                const page = await openApp(server.url, { viewport: { width, height: 500 } });
                await page.click('#find-button');
                const getRows = () => page.evaluate(() => new Set([...document.querySelectorAll<HTMLElement>('#find-panel :is(button:not(#replace-toggle), label, input[type=text])')]
                    .filter((element) => element.offsetParent).map((element) => Math.round(element.getBoundingClientRect().top + element.offsetHeight / 2))).size);
                assert.equal(await getRows(), lines);
                await page.click('#replace-toggle');
                assert.equal(await getRows(), lines + 1, 'one line more');
                const [find, replace] = await page.evaluate(() => ['#find-input', '#replace-input'].map((selector) => document.querySelector(selector)!.getBoundingClientRect()).map(({ left, right }) => [Math.round(left), Math.round(right)]));
                assert.equal(find![0], replace![0]);
                assert.ok(lines > 1 || find![1] === replace![1], 'the same width');
                // The panel grows up, but the next click at the same place closes the replacement
                await page.click('#replace-toggle');
                const box = (await page.locator('#replace-toggle').boundingBox())!;
                for (const isShown of [true, false, true, false]) {
                    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
                    assert.equal(await page.isVisible('#replace-row'), isShown);
                }
                await close(page);
            }
        });

        test('uses the shortcuts of a Mac', async () => {
            const page = await openApp();
            await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }));
            await page.reload();
            await page.keyboard.press('Control+f');
            await page.keyboard.press('Control+h');
            assert.equal(await isOpenPanel(page), false, 'Ctrl+F and Ctrl+H are used in text fields of a Mac');
            await page.keyboard.press('Meta+f');
            assert.equal(await isOpenPanel(page), true);
            assert.equal(await page.isVisible('#replace-row'), false);
            await page.keyboard.press('Meta+Alt+f');
            assert.equal(await page.isVisible('#replace-row'), true);
            await close(page);
        });

        /** Paragraphs of different length, so lines are wrapped differently */
        const wrapped = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}: ${'lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(1 + i % 4)}${i % 10 === 0 ? `TOKEN${i} here` : ''}`).join('\n');

        for (const { name, viewport } of [{ name: 'a computer', viewport: { width: 1000, height: 600 } }, { name: 'a phone', viewport: { width: 360, height: 420 } }]) {
            test(`shows the found text with wrapped lines on ${name}`, async () => {
                const page = await openApp(server.url, { viewport, hasTouch: viewport.width < 500 });
                await setText(page, wrapped);
                await page.keyboard.press('ControlOrMeta+f');
                for (const token of ['TOKEN30', 'TOKEN50', 'TOKEN0', 'TOKEN20', 'TOKEN10', 'TOKEN40']) {
                    await page.fill('#find-input', token);
                    await page.keyboard.press('Enter');
                    const view = await page.evaluate(() => {
                        const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                        const area = editor.getBoundingClientRect();
                        const marks = [...document.querySelectorAll('#find-layer div div')].map((mark) => mark.getBoundingClientRect());
                        return {
                            top: area.top, bottom: area.bottom, marks, scrollTop: editor.scrollTop, focus: document.activeElement?.id, selection: editor.value.slice(editor.selectionStart, editor.selectionEnd),
                            // The hidden copy has to wrap lines as the editor does
                            copyHeight: document.querySelector('#find-mirror')!.scrollHeight, height: editor.scrollHeight, lineHeight: parseFloat(getComputedStyle(editor).lineHeight)
                        };
                    });
                    assert.equal(view.selection, token);
                    assert.equal(view.focus, 'find-input');
                    assert.equal(view.copyHeight, view.height, token);
                    assert.ok(view.marks.length >= 1, token);
                    for (const mark of view.marks) {
                        assert.ok(mark.top >= view.top - 1 && mark.bottom <= view.bottom + 1, `${token} is visible: ${mark.top}-${mark.bottom} in ${view.top}-${view.bottom}`);
                        assert.ok(mark.height > 12 && mark.height <= view.lineHeight + 1, token);
                    }
                    // The mark is at the line of the text: the lines start at the top of the field and are as high as the line
                    const offset = (view.marks[0].top + view.marks[0].height / 2 - view.top + view.scrollTop - 10) / view.lineHeight;
                    assert.ok(Math.abs(offset - Math.floor(offset) - 0.5) < 0.3, `${token} is on a line: ${offset}`); // the height of a line is not exact
                }
                await close(page);
            });
        }

        test('shows the found text again after another field had the focus', async () => {
            const page = await openApp();
            await setText(page, wrapped);
            await page.keyboard.press('ControlOrMeta+f');
            await page.keyboard.type('TOKEN40');
            await page.keyboard.press('Enter');
            assert.equal(await page.locator('#find-layer div div').count(), 1);
            await page.click('#editor', { position: { x: 20, y: 20 } });
            assert.equal(await page.isVisible('#find-layer'), false, 'the selection of the editor is shown by the browser');
            await page.click('#find-input');
            assert.equal(await page.locator('#find-layer div div').count(), 1);
            await page.locator('#editor').press('End');
            await page.locator('#editor').pressSequentially('!');
            assert.equal(await page.isVisible('#find-layer'), false, 'the text has changed');
            await page.fill('#find-input', 'TOKEN20');
            await page.keyboard.press('Enter');
            assert.equal(await page.locator('#find-layer div div').count(), 1);
            await page.evaluate(() => { document.querySelector('#editor')!.scrollTop += 300; });
            await page.waitForFunction(() => document.querySelector<HTMLElement>('#find-layer')!.hidden);
            await close(page);
        });

        async function openNote(page: Page, noteText: string) {
            await open(page, referenceEncrypt(noteText, password, null), password);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
        }

        test('replaces one match and all, and undoes it', async () => {
            const page = await openApp();
            await openNote(page, 'one two one\ntwo one');
            await openReplace(page);
            await page.keyboard.type('ONE');
            await page.fill('#replace-input', 'a<b');
            assert.equal(await isChanged(page), false);
            await page.click('#replace-button');
            assert.equal(await getText(page), 'a<b two one\ntwo one', 'the first click replaces');
            assert.equal(await getSelection(page), 'one@8');
            assert.equal(await getStatus(page), '1 of 2');
            assert.equal(await isChanged(page), true);
            assert.equal(await getFocus(page), 'editor');
            await page.keyboard.press('ControlOrMeta+z');
            assert.equal(await getText(page), 'one two one\ntwo one');
            assert.equal(await isChanged(page), false);
            await page.fill('#find-input', 'ONE'); // WebKit undoes the typing in the fields too
            await page.fill('#replace-input', '');
            await page.click('#replace-all-button');
            assert.equal(await getText(page), ' two \ntwo ');
            assert.equal(await getStatus(page), 'Replaced: 3');
            assert.equal(await isChanged(page), true);
            assert.equal(await getFocus(page), 'editor');
            await page.keyboard.press('ControlOrMeta+z');
            assert.equal(await getText(page), 'one two one\ntwo one');
            assert.equal(await isChanged(page), false);
            // Enter in the field of the replacement replaces the match and keeps the focus
            await page.fill('#find-input', 'two');
            await page.fill('#replace-input', 'X');
            await page.keyboard.press('Enter');
            assert.equal(await getText(page), 'one X one\ntwo one');
            assert.equal(await getSelection(page), 'two@10');
            assert.equal(await getFocus(page), 'replace-input');
            await page.keyboard.press('Enter');
            assert.equal(await getText(page), 'one X one\nX one');
            assert.equal(await getStatus(page), 'No more matches');
            await page.fill('#find-input', 'xyz');
            await page.click('#replace-all-button');
            assert.equal(await getStatus(page), 'Not found');
            const before = await getText(page);
            await page.click('#replace-button');
            assert.equal(await getStatus(page), 'Not found');
            for (const button of ['#replace-button', '#replace-all-button']) {
                await page.fill('#find-input', '');
                await page.click(button);
                assert.equal(await getStatus(page), 'Enter the text to find');
                assert.equal(await getFocus(page), 'find-input');
            }
            assert.equal(await getText(page), before);
            await close(page);
        });

        test('replaces in a big text and undoes it', async () => {
            const page = await openApp();
            const big = Array.from({ length: 3000 }, (_, i) => `line ${i} word and Word, and more words\n`).join('');
            await openNote(page, big);
            await openReplace(page);
            await page.keyboard.type('word');
            await page.check('#find-word');
            await page.fill('#replace-input', 'слово');
            await page.click('#replace-all-button');
            const expected = big.replace(/\b(word|Word)\b/g, 'слово');
            assert.equal(await getStatus(page), 'Replaced: 6000');
            assert.equal(await getText(page), expected);
            assert.equal(await isChanged(page), true);
            await page.keyboard.press('ControlOrMeta+z');
            assert.equal(await getText(page), big);
            assert.equal(await isChanged(page), false);
            await page.keyboard.press('ControlOrMeta+Shift+z');
            assert.equal(await getText(page), expected);
            await page.keyboard.press('ControlOrMeta+z');
            assert.equal(await getText(page), big);
            await close(page);
        });

        test('clears and closes the panel when the note is locked or another note is opened', async () => {
            const page = await openApp();
            await openNote(page, 'a secret text');
            await page.keyboard.press('ControlOrMeta+f');
            await page.keyboard.type('secret');
            await page.keyboard.press('Enter');
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            assert.equal(await isOpenPanel(page), false);
            assert.equal(await page.inputValue('#find-input', { timeout: 1000 }), '');
            const traces = () => page.evaluate(() => document.documentElement.outerHTML.includes('secret') || document.querySelector('#find-mirror') !== null || document.querySelector('#find-layer') !== null);
            assert.equal(await traces(), false);
            assert.equal(await page.isDisabled('#find-button'), true);
            await page.keyboard.press('ControlOrMeta+f');
            await page.keyboard.press('F3');
            assert.equal(await isOpenPanel(page), false);
            await page.fill('#lock-panel [name=password]', password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            assert.equal(await isOpenPanel(page), false);
            await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.setSelectionRange(0, 0)); // the unlocked text has the old selection
            await page.keyboard.press('ControlOrMeta+f');
            assert.equal(await page.inputValue('#find-input'), '');
            await page.keyboard.type('text');
            await openReplace(page);
            await page.fill('#replace-input', 'other');
            await page.click('#new-button');
            assert.equal(await isOpenPanel(page), false);
            assert.equal(await page.inputValue('#find-input'), '');
            assert.equal(await page.inputValue('#replace-input'), '');
            assert.equal(await traces(), false);
            await page.keyboard.press('ControlOrMeta+f');
            await page.keyboard.type('text');
            await openNote(page, 'other');
            assert.equal(await isOpenPanel(page), false);
            assert.equal(await page.inputValue('#find-input'), '');
            await close(page);
        });

        test('does not replace while the note is busy', async () => {
            const page = await openApp();
            await setText(page, 'abc abc');
            await openReplace(page);
            await page.keyboard.type('abc');
            await page.fill('#replace-input', 'x');
            assert.equal(await page.isDisabled('#replace-all-button'), false);
            await page.click('#save-button'); // asks for the password, the note is busy
            await page.waitForSelector('#new-password-dialog');
            assert.equal(await page.isDisabled('#replace-all-button'), true);
            assert.equal(await page.isDisabled('#replace-button'), true);
            assert.equal(await page.isDisabled('#replace-input'), true);
            await page.click('#new-password-dialog .cancel');
            await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#replace-all-button')!.disabled);
            await page.click('#replace-all-button');
            assert.equal(await getText(page), 'x x');
            await page.evaluate(() => { document.querySelector<HTMLTextAreaElement>('#editor')!.readOnly = true; });
            await page.keyboard.press('Escape');
            await openReplace(page);
            assert.equal(await isOpenPanel(page), false, 'Ctrl+H does nothing while the text is read-only');
            await close(page);
        });

        /** Commands that are in the More menu if they don't fit in the toolbar */
        const useMenu = async (page: Page, id: string) => {
            if (!await page.isVisible(`#${id}`)) {
                await page.click('#more-button');
            }
            await page.click(`#${id}`);
        };
        interface EditorOptions { font?: string; size?: number; wrap?: boolean; rtl?: boolean }
        /** Changes the settings of the editor in the window of the settings */
        async function setEditor(page: Page, options: EditorOptions) {
            await page.click('#settings-button');
            await openSection(page, 'editor');
            if (options.font) {
                await page.selectOption('#editor-font', options.font);
            }
            if (options.size) {
                await page.selectOption('#editor-size', String(options.size));
            }
            if (options.wrap !== undefined) {
                await page.setChecked('#editor-wrap', options.wrap);
            }
            if (options.rtl !== undefined) {
                await page.setChecked('#editor-rtl', options.rtl);
            }
            await page.click('#settings-dialog .cancel');
        }
        const systemFont = 'Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, sans-serif';
        const editorStyle = (page: Page) => page.evaluate(() => {
            const style = getComputedStyle(document.querySelector('#editor')!);
            const unquote = (family: string) => family.replaceAll('"', ''); // browsers write the names in different ways
            const mirror = getComputedStyle(document.querySelector('#find-mirror') ?? document.querySelector('#editor')!);
            const pick = (style: CSSStyleDeclaration) => [style.fontFamily, style.fontSize, style.whiteSpace, style.direction].join('|');
            return { family: unquote(style.fontFamily), size: style.fontSize, whiteSpace: style.whiteSpace, direction: style.direction, mirror: pick(mirror) === pick(style) };
        });
        const getStored = (page: Page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([name]) => name.startsWith('crypto-notepad-editor'))));
        const isReadOnlyEditor = (page: Page) => page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.readOnly);

        test('settings of the editor are used for every note, are remembered and can be reset', async () => {
            const page = await openApp();
            assert.deepEqual(await editorStyle(page), { family: systemFont, size: '16px', whiteSpace: 'pre-wrap', direction: 'ltr', mirror: true });
            // Text, selection, history and the mark of the changes stay
            await page.click('#editor');
            await page.keyboard.insertText('one two three'); // one step for Undo
            await page.evaluate(() => {
                const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                (window as any).firstEditor = editor;
                editor.setSelectionRange(4, 7);
            });
            const sameEditor = () => page.evaluate(() => (window as any).firstEditor === document.querySelector('#editor'));
            await setEditor(page, { font: 'mono', size: 24, wrap: false });
            assert.equal(await getSelection(page), 'two@4');
            assert.equal(await getText(page), 'one two three');
            assert.equal(await isChanged(page), true);
            assert.equal(await sameEditor(), true, 'the same element');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), '', 'the history is not lost');
            await useMenu(page, 'redo-button');
            assert.equal(await getText(page), 'one two three');
            await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.setSelectionRange(4, 7));
            await setEditor(page, { rtl: true });
            const style = await editorStyle(page);
            assert.match(style.family, /monospace$/);
            assert.deepEqual([style.size, style.whiteSpace, style.direction], ['24px', 'pre', 'rtl']);
            assert.equal(await getSelection(page), 'two@4');
            assert.equal(await getText(page), 'one two three');
            assert.equal(await isChanged(page), true);
            assert.equal(await sameEditor(), true, 'the same element');
            assert.deepEqual(await getStored(page), { 'crypto-notepad-editor-font': 'mono', 'crypto-notepad-editor-size': '24', 'crypto-notepad-editor-wrap': 'no', 'crypto-notepad-editor-right-to-left': 'yes' });
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), '', 'the history is not lost');
            assert.equal(await isChanged(page), false);
            // Another note has the same look
            await page.click('#new-button');
            await page.waitForFunction(() => document.querySelector('#editor') !== (window as any).firstEditor);
            assert.deepEqual(await editorStyle(page), { ...style, mirror: true });
            await openNote(page, 'opened');
            assert.deepEqual(await editorStyle(page), { ...style, mirror: true });
            await page.reload();
            assert.deepEqual(await editorStyle(page), { ...style, mirror: true }, 'remembered');
            // Reset
            const values = () => Promise.all([page.inputValue('#editor-font'), page.inputValue('#editor-size'), page.isChecked('#editor-wrap'), page.isChecked('#editor-rtl')]);
            await page.click('#settings-button');
            assert.deepEqual(await values(), ['mono', '24', false, true]);
            await openSection(page, 'all');
            await page.click('#reset-settings');
            assert.equal(await page.textContent('#message-text'), 'Reset all settings?');
            await page.click('#message-dialog button:not(.primary)'); // Cancel
            assert.deepEqual(await values(), ['mono', '24', false, true]);
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('#editor-font')!.value === 'system');
            assert.deepEqual(await values(), ['system', '16', true, false]);
            assert.deepEqual(await editorStyle(page), { family: systemFont, size: '16px', whiteSpace: 'pre-wrap', direction: 'ltr', mirror: true });
            assert.deepEqual(await getStored(page), {}, 'the standard values are not kept');
            await close(page);
        });

        test('no section of the settings is scrolled on a computer', async () => {
            const page = await openApp(server.url, { viewport: { width: 900, height: 600 } });
            await page.click('#settings-button');
            await openSection(page, 'editor');
            await page.selectOption('#editor-font', 'own');
            await page.fill('#editor-own-font', 'No Such Font');
            await page.keyboard.press('Tab');
            // Everything that some browsers don't have, and the longest result of the check
            await page.evaluate(() => {
                document.querySelectorAll<HTMLElement>('#install, #install-buttons, #recent-option, #keep-key-file-option, #keep-unavailable').forEach((element) => { element.hidden = false; });
                document.querySelector('#update-state')!.textContent = 'This is the latest version.';
            });
            const scrolled = await page.evaluate(() => [...document.querySelectorAll('.panels > div')].filter((panel) => panel.scrollHeight > panel.clientHeight).map((panel) => `${panel.id} ${panel.scrollHeight - panel.clientHeight}`));
            assert.deepEqual(scrolled, []);
            await close(page);
        });

        test('uses an installed font by its name, and says if there is none', async () => {
            const page = await openApp();
            await page.click('#settings-button');
            await openSection(page, 'editor');
            assert.equal(await page.isVisible('#editor-own-font'), false);
            await page.selectOption('#editor-font', 'own');
            assert.equal(await getFocus(page), 'editor-own-font');
            const enter = async (name: string) => {
                await page.fill('#editor-own-font', name);
                await page.keyboard.press('Tab');
                return [(await editorStyle(page)).family, await page.textContent('#editor-own-font-info')];
            };
            const name = await page.evaluate(() => {
                const context = document.createElement('canvas').getContext('2d')!;
                const getWidth = (family: string) => { context.font = `72px ${family}`; return context.measureText('mmmmwwwwiiii').width; };
                return ['Georgia', 'Courier New', 'DejaVu Sans Mono', 'Liberation Serif', 'DejaVu Sans'].find((name) => ['monospace', 'serif', 'sans-serif'].some((family) => getWidth(`"${name}", ${family}`) !== getWidth(family)))!;
            });
            assert.deepEqual(await enter(name), [`${name}, ${systemFont}`, 'It has to be installed on this device.']);
            assert.deepEqual(await enter('No Such Font 123'), [`No Such Font 123, ${systemFont}`, 'The browser can\'t find this font, so the standard one is used.']);
            await enter(name);
            await page.reload();
            assert.equal((await editorStyle(page)).family, `${name}, ${systemFont}`, 'remembered');
            await page.click('#settings-button');
            await openSection(page, 'editor');
            assert.equal(await page.inputValue('#editor-own-font'), name);
            await page.selectOption('#editor-font', 'mono');
            assert.equal(await page.isVisible('#editor-own-font'), false);
            assert.match((await editorStyle(page)).family, /monospace$/);
            await close(page);
        });

        test('ignores wrong saved settings of the editor', async () => {
            const page = await openApp();
            await page.evaluate(() => {
                localStorage.setItem('crypto-notepad-editor-size', '999');
                localStorage.setItem('crypto-notepad-editor-font', 'Comic Sans');
                localStorage.setItem('crypto-notepad-editor-wrap', 'x');
            });
            await page.reload();
            assert.equal((await editorStyle(page)).size, '16px');
            await page.click('#settings-button');
            assert.deepEqual([await page.inputValue('#editor-font'), await page.inputValue('#editor-size'), await page.isChecked('#editor-wrap')], ['system', '16', true]);
            await close(page);
        });

        /** Lines that are longer than the field, so the text can be scrolled to the side if it is not wrapped */
        const longLines = Array.from({ length: 40 }, (_, i) => `Line ${i}: ${'lorem ipsum dolor sit amet, '.repeat(8)}${i % 10 === 0 ? `TOKEN${i}` : ''} and the end of line ${i} ${'x'.repeat(30)}`).join('\n');

        for (const { name, viewport } of [{ name: 'a computer', viewport: { width: 1000, height: 600 } }, { name: 'a phone', viewport: { width: 360, height: 420 } }]) {
            const cases: EditorOptions[] = [{ font: 'mono', size: 12 }, { size: 28 }, { font: 'serif', size: 20, wrap: false }, { font: 'mono', size: 32, wrap: false }, { size: 24, rtl: true }, { size: 20, wrap: false, rtl: true }];
            for (const options of cases) {
                test(`shows the found text with ${JSON.stringify(options)} on ${name}`, async () => {
                    const page = await openApp(server.url, { viewport, hasTouch: viewport.width < 500 });
                    await setText(page, longLines);
                    await setEditor(page, options);
                    await page.keyboard.press('ControlOrMeta+f');
                    for (const token of ['TOKEN30', 'TOKEN10', 'TOKEN0', 'TOKEN20']) {
                        await page.fill('#find-input', token);
                        await page.keyboard.press('Enter');
                        const view = await page.evaluate((token) => {
                            const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                            const box = editor.getBoundingClientRect();
                            const style = getComputedStyle(editor);
                            const context = document.createElement('canvas').getContext('2d')!;
                            context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                            const index = editor.value.indexOf(token);
                            const lineStart = editor.value.lastIndexOf('\n', index) + 1;
                            return {
                                area: { left: box.left + editor.clientLeft, top: box.top + editor.clientTop, width: editor.clientWidth, height: editor.clientHeight },
                                marks: [...document.querySelectorAll('#find-layer div div')].map((mark) => mark.getBoundingClientRect()),
                                scroll: { left: editor.scrollLeft, top: editor.scrollTop }, canScrollSideways: editor.scrollWidth > editor.clientWidth,
                                tokenWidth: context.measureText(token).width, prefixWidth: context.measureText(editor.value.slice(lineStart, index)).width,
                                line: editor.value.slice(0, index).split('\n').length - 1, lineHeight: parseFloat(style.lineHeight), isLayerShown: !document.querySelector<HTMLElement>('#find-layer')!.hidden,
                                padding: [parseFloat(style.paddingTop), parseFloat(style.paddingLeft)]
                            };
                        }, token);
                        const { area, marks, scroll } = view;
                        const label = `${token} ${JSON.stringify(scroll)}`;
                        assert.equal(view.isLayerShown, true, label);
                        assert.equal(marks.length, 1, label);
                        assert.equal(view.canScrollSideways, options.wrap === false, label);
                        const [mark] = marks;
                        assert.ok(mark.left >= area.left - 1 && mark.right <= area.left + area.width + 1, `${label} is seen at the sides: ${mark.left}-${mark.right} in ${area.left}-${area.left + area.width}`);
                        assert.ok(mark.top >= area.top - 1 && mark.bottom <= area.top + area.height + 1, `${label} is seen at the top and the bottom`);
                        assert.ok(Math.abs(mark.width - view.tokenWidth) < Math.max(1.5, view.tokenWidth * 0.04), `${label} has the width of the text: ${mark.width} and ${view.tokenWidth}`); // a wrong size of the text gives a much bigger difference
                        if (options.wrap === false) {
                            // The place is calculated without the page: the lines are not wrapped
                            const expectedMiddle = area.top + view.padding[0] + view.line * view.lineHeight - scroll.top + view.lineHeight / 2;
                            assert.ok(Math.abs(mark.top + mark.height / 2 - expectedMiddle) < view.lineHeight * 0.3, `${label} is on its line: ${mark.top + mark.height / 2} and ${expectedMiddle}`);
                            if (!options.rtl) {
                                assert.ok(Math.abs(mark.left - (area.left + view.padding[1] + view.prefixWidth - scroll.left)) < 2, `${label} is at its place in the line`);
                            }
                        }
                    }
                    await close(page);
                });
            }
        }

        test('shows the found text again after a setting is changed', async () => {
            const page = await openApp(server.url, { viewport: { width: 700, height: 500 } });
            await setText(page, longLines);
            await page.keyboard.press('ControlOrMeta+f');
            await page.fill('#find-input', 'TOKEN30');
            await page.keyboard.press('Enter');
            for (const options of [{ size: 32 }, { wrap: false }, { rtl: true }, { size: 12, font: 'mono', rtl: false }, { wrap: true }]) {
                await setEditor(page, options);
                const view = await page.evaluate(() => {
                    const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                    const box = editor.getBoundingClientRect();
                    return {
                        box: { left: box.left + editor.clientLeft, right: box.left + editor.clientLeft + editor.clientWidth, top: box.top + editor.clientTop, bottom: box.top + editor.clientTop + editor.clientHeight },
                        marks: [...document.querySelectorAll('#find-layer div div')].map((mark) => mark.getBoundingClientRect()), shown: !document.querySelector<HTMLElement>('#find-layer')!.hidden
                    };
                });
                const label = JSON.stringify(options);
                assert.equal(view.shown, true, label);
                assert.equal(view.marks.length, 1, label);
                const [mark] = view.marks;
                assert.ok(mark.left >= view.box.left - 1 && mark.right <= view.box.right + 1 && mark.top >= view.box.top - 1 && mark.bottom <= view.box.bottom + 1, `${label}: ${JSON.stringify(mark)} in ${JSON.stringify(view.box)}`);
                assert.equal(await getSelection(page), 'TOKEN30@' + longLines.indexOf('TOKEN30'));
            }
            await close(page);
        });

        test('Read-Only blocks changes of the text, but not saving and locking, and is not remembered', async () => {
            const page = await openApp();
            await openNote(page, 'one two one');
            await useMenu(page, 'read-only-button');
            assert.equal(await page.getAttribute('#read-only-button', 'aria-pressed'), 'true');
            assert.equal(await page.isVisible('#read-only-tag'), true);
            assert.equal(await isReadOnlyEditor(page), true);
            await page.click('#editor');
            await page.keyboard.type('abc');
            await page.keyboard.press('Delete'); // not Backspace: WebKit of the tests goes to the previous page with it
            await page.keyboard.press('Tab');
            assert.equal(await getText(page), 'one two one');
            await page.click('#more-button');
            for (const id of ['undo-button', 'redo-button', 'date-button']) {
                assert.equal(await page.isDisabled(`#${id}`), true, id);
            }
            assert.equal(await page.isDisabled('#read-only-button'), false);
            await page.click('#more-button');
            // Replacing is blocked, finding is not
            await openReplace(page);
            assert.equal(await isOpenPanel(page), false);
            await page.keyboard.press('ControlOrMeta+f');
            await page.keyboard.type('one');
            await page.keyboard.press('Enter');
            assert.equal(await getSelection(page), 'one@0');
            assert.equal(await page.isDisabled('#replace-all-button'), true);
            await page.keyboard.press('Escape');
            // The state stays when other notes are opened
            await page.click('#new-button');
            assert.equal(await isReadOnlyEditor(page), true);
            await openNote(page, 'second');
            assert.equal(await isReadOnlyEditor(page), true);
            // Saving and locking work
            const saved = await download(page, () => page.click('#save-button'));
            assert.equal(referenceDecrypt(saved.content, password, null), 'second');
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            await page.fill('#lock-panel [name=password]', password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            assert.equal(await isReadOnlyEditor(page), true, 'after unlocking');
            assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((name) => /read|only/i.test(name))), [], 'it is the state of the window');
            await useMenu(page, 'read-only-button');
            assert.equal(await page.isVisible('#read-only-tag'), false);
            await page.click('#editor');
            await page.keyboard.type('!');
            assert.equal(await getText(page), 'second!');
            await useMenu(page, 'read-only-button');
            await page.evaluate(() => { onbeforeunload = null; });
            await page.reload();
            assert.equal(await page.isVisible('#read-only-tag'), false, 'a new window is not read-only');
            await close(page);
        });

        test('Read-Only does not allow Undo of a big replacement', async () => {
            const page = await openApp();
            const big = Array.from({ length: 3000 }, (_, i) => `line ${i} word\n`).join('');
            await openNote(page, big);
            await openReplace(page);
            await page.keyboard.type('word');
            await page.fill('#replace-input', 'слово');
            await page.click('#replace-all-button');
            assert.equal(await getStatus(page), 'Replaced: 3000');
            await useMenu(page, 'read-only-button');
            await page.click('#editor');
            await page.keyboard.press('ControlOrMeta+z');
            assert.equal((await getText(page)).startsWith('line 0 слово'), true);
            await useMenu(page, 'read-only-button');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), big);
            await close(page);
        });

        test('Undo and Redo buttons work with and without the focus in the text', async () => {
            const page = await openApp();
            await page.click('#editor');
            await page.keyboard.insertText('hello');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), '');
            assert.equal(await isChanged(page), false);
            assert.equal(await getFocus(page), 'editor', 'the focus stays where it was');
            await useMenu(page, 'redo-button');
            assert.equal(await getText(page), 'hello');
            assert.equal(await isChanged(page), true);
            // Without the focus, as on a phone with the closed keyboard: the text is not left with the focus
            await page.evaluate(() => { document.querySelector<HTMLTextAreaElement>('#editor')!.blur(); });
            assert.notEqual(await getFocus(page), 'editor');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), '');
            assert.notEqual(await getFocus(page), 'editor');
            assert.equal(await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.inputMode), '', 'the keyboard is turned on again');
            await useMenu(page, 'redo-button');
            assert.equal(await getText(page), 'hello');
            assert.notEqual(await getFocus(page), 'editor');
            await close(page);
        });

        test('Undo cancels one step, and Redo restores everything', async () => {
            const page = await openApp();
            await page.click('#editor');
            const undo = () => page.keyboard.press('ControlOrMeta+z');
            const redo = () => page.keyboard.press('ControlOrMeta+Shift+z');
            await page.keyboard.type('one two');
            await page.keyboard.press('Enter');
            // The whole text is replaced: Chrome lost the first line after Redo
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.insertText('first\nsecond\nthird');
            await undo();
            assert.equal(await getText(page), 'one two\n');
            assert.equal(await getSelection(page), 'one two\n@0');
            await redo();
            assert.equal(await getText(page), 'first\nsecond\nthird');
            // A replacement between two typings: Safari undid them all at once
            await openReplace(page);
            await page.fill('#find-input', 'second');
            await page.fill('#replace-input', '2');
            await page.click('#replace-all-button');
            await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.setSelectionRange(0, 0));
            await page.keyboard.type('more');
            await page.keyboard.press('Tab');
            await page.keyboard.type('x');
            const texts = ['more\tfirst\n2\nthird', 'morefirst\n2\nthird', 'first\n2\nthird', 'first\nsecond\nthird', 'one two\n', 'one ', ''];
            for (const text of texts) {
                await undo();
                assert.equal(await getText(page), text);
            }
            await undo(); // nothing is left, and nothing in the other fields is changed
            assert.equal(await getText(page), '');
            assert.equal(await page.inputValue('#replace-input'), '2');
            assert.equal(await isChanged(page), false);
            for (const text of [...texts.slice(0, -1).reverse(), 'more\txfirst\n2\nthird']) {
                await redo();
                assert.equal(await getText(page), text);
            }
            await redo();
            assert.equal(await getText(page), 'more\txfirst\n2\nthird');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Backspace');
            assert.equal(await getText(page), 'morefirst\n2\nthird');
            await undo();
            assert.equal(await getText(page), 'more\txfirst\n2\nthird');
            if (engine.name() === 'webkit') { // it adds a style to every Tab, and the page doesn't allow it. The text is right
                const others = problems.splice(0).filter((problem) => !/Refused to apply a stylesheet/.test(problem));
                problems.push(...others);
            }
            // Nothing of the old note can be restored in a new one
            await page.click('#new-button');
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === '');
            await page.click('#editor');
            await undo();
            assert.equal(await getText(page), '');
            await close(page);
        });

        test('Undo shows the place of the change', async () => {
            const page = await openApp();
            await openNote(page, Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n'));
            await page.click('#editor');
            await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
            await page.keyboard.type('new');
            const scroll = (top: number) => page.evaluate((value) => { document.querySelector('#editor')!.scrollTop = value; }, top);
            const getScroll = () => page.evaluate(() => document.querySelector('#editor')!.scrollTop);
            for (const id of ['undo-button', 'redo-button']) {
                // Firefox scrolls to the caret a moment after typing
                await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
                await scroll(5000);
                assert.ok(await getScroll() > 4000);
                await useMenu(page, id);
                assert.ok(await getScroll() < 100, id);
            }
            assert.equal((await getText(page)).startsWith('newline 0'), true);
            assert.equal(await page.evaluate(() => document.querySelector('#find-mirror')), null, 'no copy of the text is left');
            await close(page);
        });

        if (engine.name() === 'chromium') {
            test('Undo works with an input method, and from the menu of the browser', async () => {
                const page = await openApp();
                await page.click('#editor');
                await page.keyboard.type('a ');
                const session = await page.context().newCDPSession(page);
                const compose = async (steps: string[], result: string) => {
                    for (const text of steps) {
                        await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
                    }
                    await session.send('Input.insertText', { text: result });
                };
                await compose(['n', 'ni', 'に', 'にほん'], '日本');
                await compose(['g', 'ご'], '語');
                assert.equal(await getText(page), 'a 日本語');
                await page.keyboard.press('ControlOrMeta+z');
                assert.equal(await getText(page), 'a 日本');
                await page.keyboard.press('ControlOrMeta+z');
                assert.equal(await getText(page), 'a ');
                await page.keyboard.press('ControlOrMeta+Shift+z');
                await page.keyboard.press('ControlOrMeta+Shift+z');
                assert.equal(await getText(page), 'a 日本語');
                await page.keyboard.type(' b');
                await page.evaluate(() => document.execCommand('undo'));
                assert.equal(await getText(page), 'a 日本語 ');
                await close(page);
            });
        }

        test('Undo and Redo buttons work with the replacements of the search', async () => {
            const page = await openApp();
            await openNote(page, 'one two one\ntwo one');
            await openReplace(page);
            await page.keyboard.type('one');
            await page.fill('#replace-input', 'X');
            await page.click('#replace-all-button');
            assert.equal(await getText(page), 'X two X\ntwo X');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), 'one two one\ntwo one');
            assert.equal(await isChanged(page), false);
            await useMenu(page, 'redo-button');
            assert.equal(await getText(page), 'X two X\ntwo X');
            await page.evaluate(() => { onbeforeunload = null; });
            await page.reload();
            // A big text is replaced without the commands of the browser, and the buttons have to know about it
            const big = Array.from({ length: 3000 }, (_, i) => `line ${i} word and more\n`).join('');
            await openNote(page, big);
            await openReplace(page);
            await page.keyboard.type('word');
            await page.fill('#replace-input', 'слово');
            await page.click('#replace-all-button');
            const expected = big.replaceAll('word', 'слово');
            assert.equal(await getText(page), expected);
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), big);
            assert.equal(await isChanged(page), false);
            await useMenu(page, 'redo-button');
            assert.equal(await getText(page), expected);
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), big);
            await close(page);
        });

        test('Insert Date Time writes the date and the time of the Windows app in place of the selection', async () => {
            const page = await openApp(server.url, { locale: 'en-US' });
            await page.clock.setFixedTime(new Date(2026, 11, 27, 15, 4, 9));
            await page.click('#editor');
            await page.keyboard.insertText('ab cd ef');
            await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.setSelectionRange(3, 5));
            await useMenu(page, 'date-button');
            assert.equal(await getText(page), 'ab 12/27/2026 3:04:09 PM ef');
            assert.equal(await getSelection(page), '@' + 'ab 12/27/2026 3:04:09 PM'.length);
            assert.equal(await getFocus(page), 'editor');
            await useMenu(page, 'undo-button');
            assert.equal(await getText(page), 'ab cd ef');
            assert.equal(await getSelection(page), 'cd@3');
            await page.evaluate(() => {
                const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                editor.value = 'ab cd ef';
                editor.dispatchEvent(new Event('input', { bubbles: true }));
            });
            // Without the focus
            await page.evaluate(() => {
                const editor = document.querySelector<HTMLTextAreaElement>('#editor')!;
                editor.setSelectionRange(8, 8);
                editor.blur();
            });
            await useMenu(page, 'date-button');
            assert.equal(await getText(page), 'ab cd ef12/27/2026 3:04:09 PM');
            assert.equal(await isChanged(page), true);
            assert.notEqual(await getFocus(page), 'editor');
            await close(page);
        });

        test('only the commands that do not fit in the toolbar are in the More menu', async () => {
            const rare = ['save-as', 'password', 'generator', 'export', 'undo', 'redo', 'date', 'read-only'];
            const page = await openApp(server.url, { viewport: { width: 1980, height: 600 } });
            const getState = () => page.evaluate(() => {
                const getNames = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((button) => button.offsetParent).map((button) => button.id.replace('-button', ''));
                const toolbar = document.querySelector<HTMLElement>('#toolbar')!;
                const buttons = [...toolbar.querySelectorAll<HTMLElement>(':scope > button')].filter((button) => button.offsetParent);
                const boxes = buttons.map((button) => button.getBoundingClientRect());
                return {
                    toolbar: getNames('#toolbar > button'), menu: [...document.querySelectorAll('#more-menu button:not([hidden], [data-off])')].map((button) => button.id.replace('-button', '')),
                    overflow: toolbar.scrollWidth - innerWidth,
                    hasNames: buttons.every((button) => button.querySelector('span')!.offsetWidth > 20),
                    gaps: boxes.slice(1, -1).map((box, index) => Math.round(box.left - boxes[index]!.right)),
                    free: boxes.at(-1)!.left - boxes.at(-2)!.right,
                    smallest: Math.min(...boxes.map((box) => box.width))
                };
            });
            const counts: number[] = [];
            for (const width of [1980, 1600, 1300, 1200, 1100, 1000, 900, 800, 700, 641, 640, 393, 360, 1980]) {
                await page.setViewportSize({ width, height: 600 });
                await page.waitForFunction((width) => innerWidth === width, width);
                await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))); // the size is observed after the layout
                const state = await getState();
                const shown = rare.length - state.menu.length;
                counts.push(shown);
                assert.deepEqual(state.menu, rare.slice(shown), `${width}`);
                assert.deepEqual(state.toolbar, ['new', 'open', 'save', ...rare.slice(0, shown), 'lock', 'find', ...(shown < rare.length ? ['more'] : []), 'settings'], `${width}`);
                assert.equal(state.overflow, 0, `${width}`);
                assert.ok(state.smallest >= 40, `${width}`);
                assert.equal(state.hasNames, width > 640, `${width}`);
                assert.ok(state.gaps.every((gap) => gap === 0), `${width}: ${state.gaps}`);
                if (width > 640 && shown < rare.length) {
                    assert.ok(state.free < 170, `${width}: there is space for one more command: ${state.free}`); // the widest one is Insert Date Time
                }
                if (shown < rare.length) {
                    await page.click('#more-button');
                    const [button, menu] = await page.evaluate(() => ['#more-button', '#more-menu'].map((selector) => document.querySelector(selector)!.getBoundingClientRect().toJSON()));
                    assert.ok(menu.left <= button.left + 1 && menu.right >= button.right && menu.left >= 0 && menu.right <= width, `the menu must be under its button: ${JSON.stringify([button, menu])}`);
                    await page.keyboard.press('Escape');
                    assert.equal(await page.isVisible('#read-only-button'), false);
                    await page.click('#more-button');
                    await page.click('#find-button');
                    assert.equal(await page.isVisible('#read-only-button'), false, 'another button closes the menu');
                    await page.click('#find-close');
                }
            }
            assert.deepEqual([counts[0], counts[1], counts.at(-1)], [8, 8, 8]);
            assert.ok(counts.slice(1, 10).every((count, index) => count <= counts[index]!), `${counts}`);
            assert.deepEqual(counts.slice(10, 13), [0, 0, 0], 'a phone has only the main commands');
            await close(page);
        });

        test('all commands of the More menu can be pressed in a low window', async () => {
            for (const [width, height, options] of [[645, 420, {}], [645, 300, {}], [645, 180, {}], [667, 375, { hasTouch: true }], [568, 320, { hasTouch: true }], [320, 480, { hasTouch: true }], [320, 300, { hasTouch: true }]] as const) {
                const page = await openApp(server.url, { ...options, viewport: { width, height } });
                await page.click('#more-button');
                const getBox = () => page.evaluate(() => document.querySelector('#more-menu')!.getBoundingClientRect().toJSON());
                const isInside = (box: DOMRect, width: number, height: number) => box.left >= 0 && box.right <= width && box.bottom <= height;
                assert.ok(isInside(await getBox(), width, height), `${width}x${height}: ${JSON.stringify(await getBox())}`);
                assert.equal(await page.evaluate(() => document.querySelector('#more-menu')!.scrollWidth <= document.querySelector('#more-menu')!.clientWidth), true);
                await page.setViewportSize({ width, height: height - 40 }); // the opened menu gets the new size
                await page.waitForFunction((height) => document.querySelector('#more-menu')!.getBoundingClientRect().bottom <= height, height - 40);
                await page.click('#read-only-button');
                assert.equal(await page.isVisible('#read-only-tag'), true);
                await close(page);
            }
        });

        test('keeps iPhone from enlarging the page for small text, but not a page that is enlarged by the user', async () => {
            const aside = { position: { x: 60, y: 60 } }; // there is a button in the middle of an empty note
            const getViewport = (page: Page) => page.getAttribute('meta[name=viewport]', 'content');
            const normal = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
            const page = await openApp(server.url, { userAgent: iPhone, hasTouch: true, viewport: { width: 393, height: 700 } });
            assert.equal(await getViewport(page), normal);
            await page.click('#editor', aside);
            assert.equal(await getViewport(page), normal, 'the text is 16 px');
            await setEditor(page, { size: 12 });
            await page.click('#editor', aside);
            assert.equal(await getViewport(page), normal + ', maximum-scale=1');
            await page.evaluate(() => (document.activeElement as HTMLElement).blur());
            assert.equal(await getViewport(page), normal);
            await setEditor(page, { size: 14 });
            await page.focus('#editor');
            assert.equal(await getViewport(page), normal + ', maximum-scale=1');
            await page.focus('#find-button');
            assert.equal(await getViewport(page), normal);
            await close(page);
            const other = await openApp(server.url, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36', hasTouch: true, viewport: { width: 393, height: 700 } });
            await setEditor(other, { size: 12 });
            await other.click('#editor', aside);
            assert.equal(await getViewport(other), normal, 'only iPhone does it');
            await close(other);
        });

        test('the installed app has the hotkeys of the Windows app, and a tab does not', async () => {
            const tab = await openApp();
            await tab.fill('#editor', 'text');
            await tab.keyboard.press('F5').catch(() => undefined);
            assert.equal(await tab.getAttribute('#lock-button', 'title'), 'Lock');
            await tab.context().close();
            problems.length = 0;

            const page = await openApp();
            await page.context().addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
            await page.reload();
            const isMac = await page.evaluate(() => navigator.platform.startsWith('Mac'));
            assert.equal(await page.getAttribute('#lock-button', 'title'), isMac ? 'Lock (Cmd+L)' : 'Lock (Ctrl+L)');
            await open(page, referenceEncrypt('text', password, null), password);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await page.focus('#editor');
            const isShown = (selector: string) => page.isVisible(selector);
            await page.keyboard.press('ControlOrMeta+r');
            assert.equal(await isShown('#read-only-tag'), true);
            await page.keyboard.press('F5');
            assert.equal(await getText(page), 'text', 'read-only');
            await page.keyboard.press('ControlOrMeta+r');
            await page.keyboard.press('F5');
            assert.match(await getText(page), /\d{4}/);
            await page.keyboard.press('ControlOrMeta+z');
            await page.keyboard.press('ControlOrMeta+w');
            assert.equal(await page.isChecked('#editor-wrap'), isMac);
            await page.keyboard.press('ControlOrMeta+Shift+p');
            await page.waitForSelector('#change-password-dialog[open]');
            await page.keyboard.press('ControlOrMeta+l');
            assert.equal(await isShown('#change-password-dialog'), true, 'nothing happens in a dialog');
            await page.keyboard.press('Escape');
            await page.waitForSelector('#change-password-dialog', { state: 'hidden' });
            await page.keyboard.press('ControlOrMeta+Shift+t');
            assert.equal(await isShown('#theme-select'), true);
            await page.keyboard.press('Escape');
            await page.keyboard.press('ControlOrMeta+Shift+a');
            assert.equal(await isShown('#version'), true);
            await page.keyboard.press('Escape');
            await page.waitForSelector('#settings-dialog', { state: 'hidden' });
            await page.evaluate(() => document.querySelector('#documentation-link')!.addEventListener('click', (event) => { event.preventDefault(); document.title = 'documentation'; }));
            await page.keyboard.press('F1');
            assert.equal(await page.title(), 'documentation');
            await page.keyboard.press('ControlOrMeta+l');
            await page.waitForSelector('#lock-panel:not([hidden])');
            await page.keyboard.press('ControlOrMeta+n');
            await page.waitForFunction(() => document.querySelector('#file-name')!.textContent === 'Unnamed.cnp');
            await close(page);
        });

        test('the names of the keys match the system', async () => {
            for (const isMac of [true, false]) {
                for (const isInstalled of [false, true]) {
                    const page = await openApp();
                    await page.addInitScript(([platform, standalone]) => {
                        Object.defineProperty(navigator, 'platform', { value: platform });
                        Object.defineProperty(navigator, 'standalone', { value: standalone });
                    }, [isMac ? 'MacIntel' : 'Win32', isInstalled] as const);
                    await page.reload();
                    const titles = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('button[title]')].map((button) => [button.id, button.title])));
                    const installed = isInstalled ? (keys: string) => ` (${keys})` : () => '';
                    assert.equal(titles['save-button'], isMac ? 'Save (Cmd+S)' : 'Save (Ctrl+S)');
                    assert.equal(titles['save-as-button'], isMac ? 'Save As (Cmd+Shift+S)' : 'Save As (Ctrl+Shift+S)');
                    assert.equal(titles['redo-button'], isMac ? 'Redo (Cmd+Shift+Z)' : 'Redo (Ctrl+Y)');
                    assert.equal(titles['replace-toggle'], isMac ? 'Replace (Cmd+Option+F)' : 'Replace (Ctrl+H)');
                    assert.equal(titles['lock-button'], `Lock${installed(isMac ? 'Cmd+L' : 'Ctrl+L')}`);
                    assert.equal(titles['word-wrap-button'], `Word Wrap${isMac ? '' : installed('Ctrl+W')}`);
                    assert.equal(titles['save-close-button']!.endsWith(installed(isMac ? 'Option+Shift+S' : 'Alt+Shift+S')), true, titles['save-close-button']);
                    assert.equal(Object.values(titles).some((title) => title.includes(isMac ? 'Ctrl' : 'Cmd')), false);
                    await page.context().close();
                }
            }
        });

        test('the strength of a new password and Caps Lock are shown', async () => {
            const page = await openApp();
            await page.fill('#editor', 'text');
            await page.click('#save-button');
            const dialog = '#new-password-dialog';
            const getHint = async () => (await page.isVisible(`${dialog} .password-hint`)) ? page.innerText(`${dialog} .password-hint`) : null;
            assert.equal(await getHint(), null);
            for (const [text, level] of [['Password1!', 'weak'], ['kT9#vQ2xLm', 'medium'], ['kT9#vQ2xLm7&Rw', 'strong']] as const) {
                await page.fill(`${dialog} [name=password]`, text);
                assert.equal(await getHint(), `Strength: ${level}`);
            }
            const press = (name: string, isOn: boolean) => page.dispatchEvent(`${dialog} [name=${name}]`, 'keyup', { key: 'CapsLock', modifierCapsLock: isOn, bubbles: true });
            await press('confirmation', true);
            assert.match((await getHint())!, /^Strength: strong\s*Caps Lock is on$/);
            await press('confirmation', false);
            assert.equal(await getHint(), 'Strength: strong');
            await press('name', true);
            assert.equal(await getHint(), 'Strength: strong', 'only for passwords');
            await press('password', true);
            await page.click(`${dialog} .cancel`);
            await page.click('#save-button');
            assert.equal(await getHint(), null, 'nothing is left of the last password');
            await page.click(`${dialog} .generate-password`);
            await page.click('#generator-use');
            await page.waitForSelector(`${dialog} .password-hint .strong`);
            assert.equal(await getHint(), 'Strength: very strong');
            await page.click(`${dialog} .cancel`);

            // The strength is only for a new password
            await page.context().close();
            const other = await openApp();
            await select(other, '#open-button', toFile('note.cnp', referenceEncrypt('text', password, null)));
            await other.fill('#open-dialog [name=password]', 'a');
            assert.equal(await other.isVisible('#open-dialog .password-hint'), false);
            await other.dispatchEvent('#open-dialog [name=password]', 'keydown', { key: 'A', modifierCapsLock: true, bubbles: true });
            assert.equal(await other.innerText('#open-dialog .password-hint'), 'Caps Lock is on');
            await close(other);
        });

        test('tab width, left padding and opening links', async () => {
            const page = await openApp();
            await page.evaluate(() => { const state = window as any; state.opened = []; window.open = (...parameters: unknown[]) => { state.opened.push(parameters); return null; }; });
            const takeOpened = () => page.evaluate(() => (window as any).opened.splice(0));
            const select = async (values: Record<string, string>) => {
                await page.click('#settings-button');
                await openSection(page, 'editor');
                for (const [id, value] of Object.entries(values)) {
                    await page.selectOption(`#${id}`, value);
                }
                await page.click('#settings-dialog .cancel');
            };
            const getLook = () => page.evaluate(() => { const { tabSize, paddingLeft, paddingRight } = getComputedStyle(document.querySelector('#editor')!); return [tabSize, paddingLeft, paddingRight]; });
            assert.deepEqual(await getLook(), ['8', '12px', '12px']);
            await select({ 'editor-tab-width': '4', 'editor-padding': '32', 'editor-size': '20' });
            assert.deepEqual(await getLook(), ['4', '32px', '12px']);
            await page.reload();
            assert.deepEqual(await getLook(), ['4', '32px', '12px'], 'remembered');
            await page.evaluate(() => { const state = window as any; state.opened = []; window.open = (...parameters: unknown[]) => { state.opened.push(parameters); return null; }; });
            await page.fill('#editor', 'https://example.com/page\ntext');
            const click = (modifiers: ('ControlOrMeta')[] = [], x = 90) => page.click('#editor', { position: { x, y: 24 }, modifiers });
            const expected = [['https://example.com/page', '_blank', 'noopener,noreferrer']];
            await click();
            assert.deepEqual(await takeOpened(), [], 'a click only moves the caret');
            await click(['ControlOrMeta']);
            assert.deepEqual(await takeOpened(), expected);
            await click(['ControlOrMeta'], 600);
            assert.deepEqual(await takeOpened(), [], 'the empty part of the line');
            await select({ 'editor-links': 'click' });
            await click();
            assert.deepEqual(await takeOpened(), expected);
            await select({ 'editor-links': 'no' });
            await click(['ControlOrMeta']);
            assert.deepEqual(await takeOpened(), []);
            // The place of a found text is right with the other padding and tabs
            await select({ 'editor-links': 'key' });
            assert.equal(await page.evaluate(() => localStorage.getItem('crypto-notepad-editor-links')), null);
            await page.fill('#editor', '\tword');
            await page.click('#find-button');
            await page.fill('#find-input', 'word');
            await page.keyboard.press('Enter');
            const left = await page.waitForFunction(() => document.querySelector('#find-layer div div')?.getBoundingClientRect().left);
            const width = await page.evaluate(() => { const context = document.createElement('canvas').getContext('2d')!; context.font = getComputedStyle(document.querySelector('#editor')!).font; return context.measureText('    ').width; });
            assert.ok(Math.abs(await left.jsonValue() as number - 32 - width) < 2, `${await left.jsonValue()} ${width}`);
            await close(page);
        });

        test('in a low window only the selected section of the settings is scrolled, and only if it does not fit', async () => {
            for (const viewport of [{ width: 900, height: 560 }, { width: 700, height: 440 }, { width: 667, height: 320 }, { width: 360, height: 400 }]) {
                const page = await openApp(server.url, { viewport });
                await page.click('#settings-button');
                for (const name of ['general', 'editor', 'security', 'files', 'all', 'about'] as const) {
                    await openSection(page, name);
                    const { scrolled, ...rest } = await page.evaluate((name) => {
                        const dialog = document.querySelector<HTMLElement>('#settings-dialog')!;
                        const panel = document.querySelector<HTMLElement>(`#${name}-settings`)!;
                        const getPlaces = () => ['.section-head', '.cancel'].map((selector) => Math.round(dialog.querySelector(selector)!.getBoundingClientRect().top));
                        const places = getPlaces();
                        const last = [...panel.querySelectorAll<HTMLElement>('select, input, button, a')].filter((element) => element.offsetParent).at(-1)!;
                        dialog.scrollTop = 1000;
                        panel.scrollTop = 1000;
                        return {
                            window: dialog.scrollTop, moved: getPlaces().join() !== places.join(), fits: places[0]! >= 0 && dialog.getBoundingClientRect().bottom <= innerHeight, wide: panel.scrollWidth > panel.clientWidth,
                            lastSeen: last.getBoundingClientRect().bottom <= dialog.getBoundingClientRect().bottom && last.getBoundingClientRect().top >= dialog.querySelector('.section-head')!.getBoundingClientRect().bottom,
                            scrolled: panel.scrollTop > 0
                        };
                    }, name);
                    assert.deepEqual(rest, { window: 0, moved: false, fits: true, wide: false, lastSeen: true }, `${name} ${viewport.height}`);
                    if (viewport.height === 560) {
                        assert.equal(scrolled, false, 'everything fits');
                    }
                }
                await close(page);
            }
        });

        test('on a phone a swipe to the right goes one step back in the settings', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 }, hasTouch: true });
            // Firefox on a computer has no constructor of touches, so the events are simple ones
            const swipe = (dx: number, dy: number, time = 0) => page.evaluate(async ([dx, dy, time]) => {
                const target = document.querySelector('#settings-dialog.opened .panels .selected') ?? document.querySelector('.sections')!;
                const send = (type: string, x: number, y: number) => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }));
                send('touchstart', 60, 300);
                for (let i = 1; i <= 5; i++) {
                    send('touchmove', 60 + dx! * i / 5, 300 + dy! * i / 5);
                    await new Promise((resolve) => setTimeout(resolve, time! / 5));
                }
                send('touchend', 0, 0);
                await new Promise((resolve) => setTimeout(resolve, 400));
                const dialog = document.querySelector<HTMLDialogElement>('#settings-dialog')!;
                return [dialog.open, dialog.classList.contains('opened'), dialog.classList.contains('swiped'), dialog.style.transform + document.querySelector<HTMLElement>('.section')!.style.transform].join();
            }, [dx, dy, time]);
            await page.click('#settings-button');
            await page.click('#files-tab');
            for (const [dx, dy, time] of [[20, 0, 300], [60, 0, 600], [100, 200, 0], [0, -200, 0], [-200, 0, 0]] as const) {
                assert.equal(await swipe(dx, dy, time), 'true,true,false,', `${dx} ${dy}: a short, a vertical or a left swipe does nothing`);
            }
            assert.equal(await swipe(200, 20), 'true,false,false,', 'the list');
            assert.equal(await page.evaluate(() => document.activeElement!.id), 'settings-title');
            assert.equal(await swipe(200, 20), 'false,false,false,', 'closed');
            // On a computer there is only one screen
            await page.setViewportSize({ width: 900, height: 640 });
            await page.click('#settings-button');
            assert.equal(await swipe(300, 0), 'true,false,false,');
            await close(page);
        });

        test('on a phone the list of the sections and the opened section are two screens', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 }, hasTouch: true });
            const getState = () => page.evaluate(() => [document.querySelector('#general-tab')!.checkVisibility(), document.querySelector('#section-title')!.checkVisibility() ? document.querySelector('#section-title')!.textContent : null, document.activeElement!.id]);
            await page.click('#settings-button');
            assert.deepEqual((await getState()).slice(0, 2), [true, null]);
            await page.click('#security-tab');
            assert.deepEqual(await getState(), [false, 'Security', 'settings-back']);
            await page.click('#settings-back');
            assert.deepEqual(await getState(), [true, null, 'settings-title']);
            // Esc and the Back button of Android go one step back, and then close the window
            await page.click('#editor-tab');
            await page.keyboard.press('Escape');
            assert.deepEqual(await getState(), [true, null, 'editor-tab']);
            await page.keyboard.press('Escape');
            assert.equal(await page.isVisible('#settings-dialog'), false);
            // The window of the toolbar returns to the section where it was opened
            await openToolbarSettings(page);
            await page.click('#toolbar-dialog .cancel');
            await page.waitForSelector('#settings-dialog[open]');
            assert.deepEqual((await getState()).slice(0, 2), [false, 'General']);
            await page.click('#settings-dialog .cancel');
            assert.equal(await page.isVisible('#settings-dialog'), false);
            await page.click('#settings-button');
            assert.deepEqual((await getState()).slice(0, 2), [true, null], 'it starts from the list');
            await close(page);
        });

        test('the settings are in sections that fit the screen of a small phone', async () => {
            const commit = /<p id="version"><strong>Crypto Notepad Web<\/strong> [\w.-]+ \(<a [^>]+>([0-9a-f]{7})<\/a>(, changed)?\)<\/p>/.exec(readFileSync(new URL('index.html', dist), 'utf8'))![1]!;
            const tabs = {
                general: ['Look', 'Theme', 'Colors', 'Customize…', 'Icons', 'Toolbar and status bar', 'Customize…'],
                editor: ['Text', 'Font', 'Font size', 'Links in the note', 'How to open a web address in the text.', 'Lines', 'Word wrap', 'Long lines continue on the next line.', 'Tab width', 'Left padding', 'Right-to-left reading', 'For Arabic, Hebrew and other such languages.'],
                security: [
                    'Locking', 'Auto lock', 'Locks the note if you don\'t type or click.', 'Lock when you leave', 'When the app is minimized, or another tab is open.',
                    'Privacy', 'Clear copied text', 'Empties the clipboard, only while the app is open.'
                ],
                files: [
                    'Notes', 'Keep the note on this device', 'Unsaved changes are not lost if the app is closed. The text is encrypted, the file name is not.', 'Open the last note at startup', 'The app starts with it and asks for the password.'
                ],
                all: ['All sections at once', 'Move all settings to another device', 'Export', 'Import', 'Without notes and passwords.', 'Reset all settings', 'Reset', 'Your notes and own themes are not touched.'],
                about: [
                    commit, 'Website', 'Documentation', 'GitHub', 'Updates', 'Check for new versions once a day', 'Only the version number is requested. Nothing about you is sent.', 'Check now',
                    'Get the app', 'One HTML file', 'Download', 'The whole app, works from the disk.'
                ]
            };
            for (const viewport of [{ width: 360, height: 640 }, { width: 700, height: 700 }, { width: 1100, height: 700 }]) {
                const page = await openApp(server.url, { viewport, hasTouch: viewport.width < 800 });
                await page.click('#settings-button');
                const heights = new Set<number>();
                for (const [name, texts] of Object.entries(tabs)) {
                    await openSection(page, name as 'general');
                    const state = await page.evaluate(() => {
                        const dialog = document.querySelector<HTMLElement>('#settings-dialog')!;
                        const isShown = (element: Element) => (element as HTMLElement).offsetParent !== null && getComputedStyle(element).visibility === 'visible';
                        const close = dialog.querySelector('.cancel')!.getBoundingClientRect();
                        return {
                            texts: [...dialog.querySelectorAll<HTMLElement>('.panels :is(h4, .option > span, small, p, a, button)')].filter((element) => isShown(element) && !element.querySelector('a, button')).map((element) => element.textContent!.trim()).filter(Boolean),
                            selected: [...dialog.querySelectorAll('[role=tab]')].filter((tab) => tab.ariaSelected === 'true').map((tab) => tab.ariaLabel), title: dialog.querySelector('#section-title')!.textContent,
                            width: document.documentElement.scrollWidth, wider: dialog.scrollWidth - dialog.clientWidth, scrolled: dialog.scrollHeight - dialog.clientHeight,
                            closeShown: close.top >= 0 && close.bottom <= innerHeight,
                            small: [...dialog.querySelectorAll<HTMLElement>('select, input[type=checkbox], button, .button')].filter((element) => isShown(element) && (element.closest('label') ?? element).getBoundingClientRect().height < (innerWidth < 800 ? 36 : 34)).map((element) => element.id),
                            height: dialog.offsetHeight
                        };
                    });
                    heights.add(state.height);
                    const title = name === 'all' ? 'Export and reset' : name[0]!.toUpperCase() + name.slice(1);
                    assert.deepEqual({ ...state, height: 0 }, { texts, selected: [title], title, width: viewport.width, wider: 0, scrolled: 0, closeShown: true, small: [], height: 0 }, `${name} ${viewport.width}`);
                }
                assert.equal(heights.size, 1, 'the window must not jump');

                // The keyboard: one tab has the focus, and the arrow keys select the next one
                if (viewport.width > 640) {
                    await page.focus('#about-tab');
                    for (const [key, name] of [['ArrowDown', 'general'], ['ArrowUp', 'about'], ['Home', 'general'], ['ArrowRight', 'editor'], ['End', 'about']] as const) {
                        await page.keyboard.press(key);
                        assert.equal(await page.evaluate(() => document.activeElement!.id), `${name}-tab`);
                        assert.deepEqual([await page.isVisible('#theme-select'), await page.isVisible('#check-button')], [name === 'general', name === 'about']);
                    }
                    await page.click('#settings-dialog .cancel');
                    await page.click('#settings-button');
                    assert.equal(await page.isVisible('#theme-select'), true, 'the first section is opened');
                }
                await close(page);
            }
        });

        test('the name of a long file is shortened, and the mark of Read-Only fits after it', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 640 } });
            await open(page, referenceEncrypt('text', password, null), password, 'A very long name of the file, that does not fit in the title of a phone at all.cnp');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await useMenu(page, 'read-only-button');
            const title = await page.evaluate(() => {
                const tags = [...document.querySelectorAll<HTMLElement>('footer .tag')];
                const name = document.querySelector<HTMLElement>('#file-name')!;
                return {
                    tags: tags.map((tag) => tag.textContent), fits: tags.map((tag) => tag.scrollWidth <= tag.clientWidth && tag.getBoundingClientRect().right <= innerWidth && tag.getBoundingClientRect().height < 24),
                    nameWidth: name.getBoundingClientRect().width, nameIsShortened: name.scrollWidth > name.clientWidth, width: document.documentElement.scrollWidth
                };
            });
            assert.deepEqual([title.tags, title.fits, title.nameIsShortened, title.width], [['Read-Only'], [true], true, 360]);
            assert.ok(title.nameWidth > 60, `${title.nameWidth}`);
            await close(page);
        });

        test('tells once that saved notes are downloaded as new files', async () => {
            const page = await openApp();
            await page.evaluate(() => localStorage.removeItem('crypto-notepad-download-info'));
            await page.fill('#editor', 'text');
            await page.click('#save-button');
            await page.fill('#new-password-dialog [name=name]', 'note');
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', password);
            await page.click('#new-password-dialog .primary');
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /new file.*can't change files/s);
            await page.click('#message-dialog button');
            await page.waitForSelector('#message-dialog', { state: 'hidden' });
            await page.fill('#editor', 'more text');
            // A reload while the download is starting is an error in Firefox
            await Promise.all([page.waitForEvent('download'), page.click('#save-button')]);
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved to Downloads' && !document.querySelector('#changed-mark:not([hidden])'));
            assert.equal(await page.isVisible('#message-dialog'), false, 'only once');
            await page.reload();
            await page.waitForSelector('#lock-panel');
            await page.click('#new-button');
            await page.fill('#editor', 'again');
            await page.click('#save-button');
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', password);
            await page.click('#new-password-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved to Downloads');
            assert.equal(await page.isVisible('#message-dialog'), false, 'it is remembered');
            await page.evaluate(() => { onbeforeunload = null; });
            await close(page);
        });

        test('leaves the place for the text on a phone with the keyboard', async () => {
            const page = await openApp(server.url, { viewport: { width: 360, height: 380 }, hasTouch: true, colorScheme: 'dark' });
            await setText(page, wrapped);
            await page.tap('#find-button');
            await page.tap('#replace-toggle');
            const layout = () => page.evaluate(() => {
                const lineHeight = parseFloat(getComputedStyle(document.querySelector('#editor')!).lineHeight);
                const outside = [...document.querySelectorAll('#toolbar button, #find-panel button, #find-panel input[type=text], #find-panel label')].filter((element) => (element as HTMLElement).offsetParent).filter((element) => {
                    const box = element.getBoundingClientRect();
                    return box.left < 0 || box.right > innerWidth || box.bottom > innerHeight || box.width < 30 || box.height < 30;
                }).map((element) => element.id || element.textContent);
                return { lines: document.querySelector('#editor')!.clientHeight / lineHeight, outside, width: document.documentElement.scrollWidth };
            });
            let result = await layout();
            assert.deepEqual(result.outside, []);
            assert.equal(result.width, 360);
            assert.ok(result.lines >= 4, `${result.lines} lines`);
            await page.tap('#replace-toggle');
            result = await layout();
            assert.ok(result.lines >= 6, `${result.lines} lines without the replacement`);
            await page.fill('#find-input', 'TOKEN40');
            await page.tap('#find-next');
            assert.equal(await getSelection(page), 'TOKEN40@' + wrapped.indexOf('TOKEN40'));
            assert.equal(await getFocus(page), 'find-input', 'the keyboard stays open');
            await close(page);
        });

        test('the toolbar with all buttons fits at any width', async () => {
            for (const width of [960, 961, 1000, 1200]) {
                const page = await openApp(server.url, { viewport: { width, height: 400 } });
                const toolbar = await page.evaluate(() => {
                    const buttons = [...document.querySelectorAll<HTMLElement>('#toolbar button')].filter((button) => button.offsetParent);
                    return { overflow: document.querySelector('#toolbar')!.scrollWidth > innerWidth, highest: Math.max(...buttons.map((button) => button.getBoundingClientRect().height)), find: buttons.some((button) => button.id === 'find-button') };
                });
                assert.deepEqual(toolbar, { overflow: false, highest: width > 960 ? 40 : 44, find: true }, `${width}`);
                await close(page);
            }
        });

        test('the page ends above the keyboard, and above the strip of other iPhone browsers', async () => {
            const userAgents = {
                safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
                chrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1'
            };
            for (const [name, userAgent] of Object.entries(userAgents)) {
                const context = await browser.newContext({ viewport: { width: 393, height: 659 }, hasTouch: true, userAgent });
                // An emulated keyboard: only the height of the visual viewport is changed
                await context.addInitScript(() => {
                    const fake = Object.assign(new EventTarget(), { width: 393, height: 659, offsetTop: 0, scale: 1 });
                    Object.defineProperty(window, 'visualViewport', { value: fake });
                    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }); // not set by every engine
                    (window as any).setViewportHeight = (height: number) => { fake.height = height; fake.dispatchEvent(new Event('resize')); };
                    localStorage.setItem('crypto-notepad-check-updates', 'no');
                });
                const page = await context.newPage();
                page.on('pageerror', (error) => problems.push(error.message));
                await page.goto(server.url);
                const height = () => page.evaluate(() => document.body.getBoundingClientRect().height);
                assert.equal(await height(), 659, name);
                await page.evaluate(() => (window as any).setViewportHeight(380));
                assert.equal(await height(), name === 'chrome' ? 364 : 380, name);
                await page.evaluate(() => (window as any).setViewportHeight(659));
                assert.equal(await height(), 659, name);
                await context.close();
            }
        });

        const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
        /** The question of a browser for installing the app, as Chrome sends it */
        const sendInstallPrompt = (page: Page, outcome: 'accepted' | 'dismissed') => page.evaluate((outcome) => {
            const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
                prompt: async () => { (window as any).asked = true; },
                userChoice: Promise.resolve({ outcome })
            });
            dispatchEvent(event);
            return event.defaultPrevented;
        }, outcome);

        test('the settings offer to install the app only where it is possible', async () => {
            const page = await openApp();
            assert.equal(await sendInstallPrompt(page, 'accepted'), true, 'no banner of the browser');
            await page.click('#settings-button');
            await openSection(page, 'about');
            assert.equal(await page.isVisible('#install-app-button'), true);
            await page.click('#install-app-button');
            await page.waitForFunction(() => (window as any).asked === true);
            await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('#install-app-button')!.disabled === false);
            await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
            assert.equal(await page.isVisible('#install'), false, 'nothing to offer after the installation');
            await close(page);

            const canceled = await openApp();
            await sendInstallPrompt(canceled, 'dismissed');
            await canceled.click('#settings-button');
            await openSection(canceled, 'about');
            await canceled.click('#install-app-button');
            await canceled.waitForFunction(() => document.querySelector<HTMLElement>('#install')!.hidden);
            await close(canceled);

            // The same page with its own window has nothing to install
            const installed = await openApp(server.url, { viewport: { width: 360, height: 640 } });
            await installed.context().addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
            await installed.reload();
            await sendInstallPrompt(installed, 'accepted');
            await installed.click('#settings-button');
            assert.equal(await installed.isVisible('#install'), false);
            await close(installed);

            const phone = await openApp(server.url, { userAgent: iPhone, viewport: { width: 360, height: 640 }, hasTouch: true });
            await phone.click('#settings-button');
            await openSection(phone, 'about');
            assert.equal(await phone.isVisible('#install-app-button'), false);
            assert.equal(await phone.textContent('#install-text'), 'Tap Share, then Add to Home Screen.');
            assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 360);
            await close(phone);

            const standalone = await openApp(server.url, { userAgent: iPhone, hasTouch: true });
            await standalone.context().addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
            await standalone.reload();
            await standalone.click('#settings-button');
            assert.equal(await standalone.isVisible('#install'), false);
            await close(standalone);
        });

        test('an installed app shares the saved note only on iPhone, and downloads it on a Mac', async () => {
            const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
            for (const [userAgent, isShared] of [[mac, false], [iPhone, true]] as const) {
                const page = await openApp(server.url, { userAgent });
                await page.context().addInitScript(() => {
                    Object.defineProperty(navigator, 'standalone', { value: true });
                    Object.defineProperty(navigator, 'platform', { value: /Macintosh/.test(navigator.userAgent) ? 'MacIntel' : 'iPhone' });
                    Object.defineProperty(navigator, 'maxTouchPoints', { value: /Macintosh/.test(navigator.userAgent) ? 0 : 5 });
                    Object.defineProperty(navigator, 'canShare', { value: () => true });
                    Object.defineProperty(navigator, 'share', { value: async (data: ShareData) => { Reflect.set(window, 'shared', data.files![0]!.name); } });
                });
                await page.reload();
                let downloads = 0;
                page.on('download', () => { downloads++; });
                await page.fill('#editor', 'text');
                await page.click('#save-button');
                await page.fill('#new-password-dialog [name=password]', 'password');
                await page.fill('#new-password-dialog [name=confirmation]', 'password');
                await page.click('#new-password-dialog .primary');
                await page.waitForFunction(() => !document.querySelector<HTMLElement>('#changed-mark')!.offsetParent && !/Encrypting|Ready/.test(document.querySelector('#state')!.textContent!));
                assert.equal(await page.evaluate(() => Reflect.get(window, 'shared') ?? null), isShared ? 'Unnamed.cnp' : null);
                for (let i = 0; i < 20 && !isShared && downloads === 0; i++) {
                    await page.waitForTimeout(100); // the browser tells about a download a moment later
                }
                assert.equal(downloads, isShared ? 0 : 1);
                await close(page);
            }
        });

        test('shortcuts of the icon create a note and open a file, and work offline', async () => {
            const ownServer = await startServer();
            ownServers.push(ownServer);
            const page = await openApp(`${ownServer.url}?action=new`);
            assert.equal(await page.evaluate(() => document.activeElement?.id), 'editor');
            assert.equal(new URL(page.url()).search, '', 'a reload must not repeat the command');

            const opening = await openApp(`${ownServer.url}?action=open`);
            assert.equal(await opening.textContent('#message-text'), 'Select the note to open.');
            const chooser = opening.waitForEvent('filechooser');
            await opening.click('#message-dialog .primary');
            await (await chooser).setFiles(toFile('note.cnp', readSample('v2.0.0.cnp')));
            await opening.fill('#open-dialog [name=password]', samplePassword);
            await opening.click('#open-dialog .primary');
            await opening.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(opening), sampleText);
            await opening.reload();
            assert.equal(await opening.isVisible('#message-dialog'), false);
            await waitForWorker(opening); // the context is not closed while it loads files
            await opening.context().close();

            // Offline, with the query: the service worker has only the paths
            await waitForWorker(page);
            await page.reload();
            ownServer.close();
            await page.goto(`${ownServer.url}?action=new&x=1`);
            assert.equal(await page.title(), 'Unnamed.cnp – Crypto Notepad');
            assert.equal(await page.evaluate(() => document.activeElement?.id), 'editor');
            await page.goto(`${ownServer.url}index.html?action=open`);
            assert.equal(await page.textContent('#message-text'), 'Select the note to open.');
            // Firefox loads the icons of a tab in the background and reports an error if the page is closed at this moment, so they are checked here
            assert.equal(await page.evaluate(() => Promise.all(['icon-192.png', 'apple-touch-icon.png'].map(async (name) => {
                const image = new Image();
                image.src = name;
                await image.decode();
                return image.naturalWidth > 0;
            })).then((results) => results.every(Boolean), () => false)), true, 'the icons must be available offline');
            await page.waitForLoadState('networkidle');
            await page.context().close();
            const isStoppedIcon = (problem: string) => /Failed to load .*\.png.*A ServiceWorker intercepted the request/.test(problem);
            assert.deepEqual(problems.splice(0).filter((problem) => !problem.startsWith('request to') && !isStoppedIcon(problem)), []); // the address of the server is different
        });

        test('a shortcut sent to a window with a note that is not saved does not remove the text', async () => {
            const launched = await openApp(server.url);
            await launched.context().addInitScript(() => {
                let consumer: (params: { targetURL?: string }) => void = () => undefined;
                Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (callback: typeof consumer) => { consumer = callback; } } }); // Chromium has its own
                (window as any).launch = (targetURL: string) => consumer({ targetURL });
            });
            await launched.reload();
            await launched.fill('#editor', text);
            for (const action of ['new', 'open']) {
                await launched.evaluate((action) => (window as any).launch(`https://localhost/web/?action=${action}`), action);
                if (action === 'new') {
                    assert.equal(await launched.textContent('#message-text'), 'Do you want to save changes to "Unnamed.cnp"?');
                    await launched.click('#message-dialog button:first-child'); // Cancel
                } else {
                    await launched.click('#message-dialog button:first-child');
                }
                await launched.waitForSelector('#message-dialog', { state: 'hidden' });
                await launched.waitForTimeout(100); // the command is finished a moment after the dialog is closed
                assert.equal(await getText(launched), text);
            }
            await launched.evaluate(() => (window as any).launch('https://localhost/web/')); // a start from the icon
            await launched.evaluate(() => (window as any).launch('https://localhost/web/?action=nothing'));
            assert.equal(await launched.isVisible('#message-dialog'), false);
            assert.equal(await getText(launched), text);
            await close(launched);
        });

        test('the first launch of the installed app is not done twice', async () => {
            const page = await openApp(`${server.url}?action=open`);
            await page.context().addInitScript(() => {
                const first = location.href;
                // As the browser does: the launch is passed to the consumer at once
                Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (callback: (params: { targetURL: string }) => void) => callback({ targetURL: first }) } });
            });
            await page.reload();
            await page.goto(`${server.url}?action=open`);
            await page.waitForSelector('#message-dialog[open]');
            assert.equal(await page.textContent('#message-text'), 'Select the note to open.');
            await page.click('#message-dialog button:first-child');
            await page.waitForSelector('#message-dialog', { state: 'hidden' });
            await page.waitForTimeout(200);
            assert.equal(await page.isVisible('#message-dialog'), false);
            await close(page);
        });

        test('recent files are only for browsers that can open the same file again', async () => {
            const page = await openApp();
            await page.click('#settings-button');
            assert.equal(await page.isVisible('#recent-option'), false);
            assert.equal(await page.isVisible('#recent-button'), false);
            await close(page);
        });

        test('recent files are off by default, keep only names, and are forgotten when they are turned off', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp(server.url, { viewport: { width: 1000, height: 600 } }, true);
            await page.context().addInitScript(() => {
                const getHandle = async () => (await navigator.storage.getDirectory()).getFileHandle((window as any).nextFile, { create: true });
                Object.assign(window, { showOpenFilePicker: async () => [await getHandle()], showSaveFilePicker: getHandle });
            });
            await page.reload();
            const names = Array.from({ length: 12 }, (_, i) => `note ${i}.cnp`);
            await page.evaluate(async (files) => {
                const folder = await navigator.storage.getDirectory();
                for (const [name, content] of files) {
                    const stream = await (await folder.getFileHandle(name!, { create: true })).createWritable();
                    await stream.write(content!);
                    await stream.close();
                }
            }, names.map((name) => [name, referenceEncrypt(`text of ${name}`, password, null)]));
            const enter = async (name: string) => {
                await page.waitForSelector('#open-dialog[open]');
                assert.equal(await page.textContent('#open-title'), name);
                await page.fill('#open-dialog [name=password]', password);
                await page.click('#open-dialog .primary');
                await page.waitForSelector('#open-dialog', { state: 'hidden' });
                await page.waitForFunction((text) => document.querySelector<HTMLTextAreaElement>('#editor')!.value === text, `text of ${name}`);
            };
            const pick = async (name: string) => {
                await page.evaluate((name) => { (window as any).nextFile = name; }, name);
                await page.click('#open-button');
                await enter(name);
            };
            const getRecords = (target = page) => target.evaluate(() => new Promise<any[]>((resolve) => {
                const request = indexedDB.open('crypto-notepad-recent');
                request.onupgradeneeded = () => request.transaction!.abort();
                request.onerror = () => resolve([]);
                request.onsuccess = () => {
                    const all = request.result.transaction('files').objectStore('files').getAll();
                    all.onsuccess = () => { request.result.close(); resolve(all.result.map((record) => ({ ...record, handle: record.handle.name }))); };
                };
            }));
            const setOn = async (isOn: boolean) => {
                await page.click('#settings-button');
                await openSection(page, 'files');
                await page.setChecked('#recent-on', isOn);
                await page.click('#settings-dialog .cancel');
            };
            const getList = async () => {
                await useMenu(page, 'recent-button');
                await page.waitForSelector('#recent-dialog[open]');
                return page.locator('#recent-files button span').allTextContents();
            };
            await pick(names[0]!);
            assert.equal(await page.isVisible('#recent-button'), false);
            assert.deepEqual(await getRecords(), []);
            await setOn(true); // the opened note at once
            await page.waitForTimeout(100);
            for (const name of names.slice(1)) {
                await pick(name);
            }
            await pick(names[5]!);
            assert.deepEqual(await getList(), [5, 11, 10, 9, 8, 7, 6, 4, 3, 2].map((i) => names[i]), 'ten last files, every one only once');
            const records = await getRecords();
            assert.deepEqual([...new Set(records.flatMap((record) => Object.keys(record)))].sort(), ['handle', 'id', 'name', 'used']);
            assert.equal(records.length, 10);
            // The file is read again, so its new text is shown
            await page.click('#recent-files li:nth-child(3) button');
            await enter(names[10]!);
            assert.equal((await getList())[0], names[10]);
            await page.click('#recent-dialog .cancel');
            // Changes are not lost, and a deleted file disappears from the list
            await page.fill('#editor', 'changed');
            await getList();
            await page.click('#recent-files li:nth-child(2) button');
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /^Do you want to save changes to "note 10.cnp"/);
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await enter(names[5]!);
            await page.evaluate(async (name) => (await navigator.storage.getDirectory()).removeEntry(name), names[11]!);
            assert.equal((await getList())[2], names[11]);
            await page.click('#recent-files li:nth-child(3) button');
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /"note 11.cnp" was moved, renamed or deleted, so it is removed from the list/);
            await page.click('#message-dialog .primary');
            assert.equal((await getList()).includes(names[11]!), false);
            await page.click('#recent-dialog .cancel');
            // It is remembered, and another window follows the setting
            const other = await page.context().newPage();
            await other.goto(server.url);
            assert.equal(await other.isVisible('#recent-button'), true);
            // One file is removed, the others stay, and nothing is opened
            const before = await getList();
            await page.click('#recent-files li:nth-child(2) .remove');
            assert.equal(await page.isVisible('#recent-dialog'), true);
            assert.equal(await page.evaluate(() => document.activeElement!.ariaLabel), `Remove ${before[2]} from the list`);
            await page.click('#recent-dialog .cancel');
            assert.deepEqual(await getList(), before.filter((_, i) => i !== 1));
            assert.equal((await getRecords()).length, before.length - 1);
            // The list can be cleared, the opened note doesn't come back
            await page.click('#recent-clear');
            assert.deepEqual(await getList(), []);
            assert.equal(await page.isVisible('#recent-empty'), true);
            assert.equal(await page.isDisabled('#recent-clear'), true);
            await page.click('#recent-dialog .cancel');
            await pick(names[1]!);
            assert.deepEqual(await getList(), [names[1]]);
            await page.click('#recent-files .remove');
            assert.deepEqual([await page.isVisible('#recent-empty'), await page.isDisabled('#recent-clear')], [true, true]);
            await page.click('#recent-dialog .cancel');
            await setOn(false);
            assert.equal(await page.isVisible('#recent-button'), false);
            await other.waitForSelector('#recent-button', { state: 'hidden' });
            await other.waitForFunction(async () => true);
            await page.waitForTimeout(100);
            assert.deepEqual(await getRecords(), []);
            await close(page);
        });

        // Only browsers based on Chromium open files from the system
        test('files from the system are opened here or in a new window, and the same file is not opened twice unnoticed', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp();
            await page.context().addInitScript(() => {
                let consumer: (params: { files: FileSystemFileHandle[] }) => void = () => undefined;
                Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (callback: typeof consumer) => { consumer = callback; } } });
                (window as any).launchFiles = async (...names: string[]) => {
                    const folder = await navigator.storage.getDirectory();
                    consumer({ files: await Promise.all(names.map((name) => folder.getFileHandle(name))) });
                };
            });
            await page.evaluate(async (files) => {
                const folder = await navigator.storage.getDirectory();
                for (const [name, content] of files) {
                    const stream = await (await folder.getFileHandle(name!, { create: true })).createWritable();
                    await stream.write(content!);
                    await stream.close();
                }
            }, ['one', 'two', 'three'].map((name) => [`${name}.cnp`, referenceEncrypt(name, password, null)]));
            const launch = (target: Page, ...names: string[]) => target.evaluate((names) => (window as any).launchFiles(...names), names);
            const enter = async (target: Page, name: string) => {
                await target.waitForFunction((name) => document.querySelector('#open-dialog[open] #open-title')?.textContent === `${name}.cnp`, name);
                await target.fill('#open-dialog [name=password]', password);
                await target.click('#open-dialog .primary');
                await target.waitForSelector('#open-dialog', { state: 'hidden' });
                assert.equal(await getText(target), name);
            };
            // The app is started with a file, so the last note is not shown
            await page.goto(`${server.url}?action=file`);
            assert.equal(page.url(), server.url);
            await launch(page, 'one.cnp');
            await enter(page, 'one');
            await launch(page, 'one.cnp'); // it is already here
            await page.waitForTimeout(300);
            assert.equal(await page.isVisible('#message-dialog'), false);
            // Another file in a new window
            await launch(page, 'two.cnp');
            await page.waitForSelector('#message-dialog[open]');
            assert.equal(await page.textContent('#message-text'), 'Open "two.cnp" in a new window, or here instead of "one.cnp"?');
            const [second] = await Promise.all([page.context().waitForEvent('page'), page.click('#message-dialog .primary')]);
            second.on('pageerror', (error) => problems.push(error.message));
            await enter(second, 'two');
            assert.equal(await second.evaluate(() => window.opener), null);
            assert.equal(await getText(page), 'one');
            // The same file in both windows, only with a warning
            await launch(page, 'two.cnp');
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /^"two\.cnp" is already open in another window/);
            await page.click('#message-dialog button:first-child');
            await page.waitForSelector('#message-dialog', { state: 'hidden' });
            // Several files wait for each other, and changes are not lost
            await page.fill('#editor', 'changed');
            await launch(page, 'three.cnp', 'two.cnp');
            await page.waitForSelector('#message-dialog[open]');
            await page.click('#message-dialog button:nth-child(2)'); // Here
            await page.waitForFunction(() => /^Do you want to save/.test(document.querySelector('#message-dialog[open] #message-text')?.textContent ?? ''));
            await page.click('#message-dialog button:nth-child(2)'); // Don't save
            await enter(page, 'three');
            await page.waitForFunction(() => /two.cnp" is already open/.test(document.querySelector('#message-dialog[open] #message-text')?.textContent ?? ''));
            await page.click('#message-dialog .primary');
            await enter(page, 'two');
            await close(page);
        });

        // Only Chromium can tell if the manifest is right and the app can be installed
        test('the manifest has no errors and the app can be installed', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp();
            await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
            const session = await page.context().newCDPSession(page);
            const manifest = await session.send('Page.getAppManifest');
            assert.deepEqual(manifest.errors, []);
            assert.deepEqual(JSON.parse(manifest.data!).shortcuts.map((shortcut: { name: string }) => shortcut.name), ['New note', 'Open']);
            assert.deepEqual((await session.send('Page.getInstallabilityErrors')).installabilityErrors, []);
            await close(page);
        });

        test('opens files that are shared by another app, and they never go to the server', { skip: engine.name() !== 'chromium' }, async () => {
            const share = '<form method="post" enctype="multipart/form-data" action="./?action=share"><input type="file" name="file" multiple><button>Share</button></form>';
            const ownServer = await startServer(new Map([['share.html', share]]));
            const page = await openApp(ownServer.url);
            await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
            await page.goto(`${ownServer.url}share.html`);
            await page.waitForFunction(() => navigator.serviceWorker.controller);
            await page.setInputFiles('input', ['one', 'two'].map((name) => ({ name: `${name}.cnp`, mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(`text of ${name}`, password, null)) })));
            ownServer.requests.length = 0;
            await page.click('button');
            for (const name of ['one', 'two']) {
                await page.waitForFunction((name) => document.querySelector('#open-dialog[open] #open-title')?.textContent === `${name}.cnp`, name);
                await page.fill('#open-dialog [name=password]', password);
                await page.click('#open-dialog .primary');
                await page.waitForFunction((name) => document.querySelector<HTMLTextAreaElement>('#editor')!.value === `text of ${name}`, name);
            }
            assert.deepEqual(ownServer.requests.filter((name) => name !== 'service-worker.js'), []);
            assert.equal(page.url(), ownServer.url, 'a reload does not repeat it');
            // The files are not kept
            await page.goto(`${ownServer.url}?action=share`);
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /The shared file has not come/);
            await page.close();
            ownServer.close();
        });

        /** The files of the next version: only the page is changed */
        function makeNextVersion(version: string) {
            const page = readFileSync(new URL('index.html', dist), 'utf8').replace(/(<p id="version">).*?(?=<\/p>)/, '$1new version');
            const info = JSON.parse(readFileSync(new URL('version.json', dist), 'utf8'));
            info.files[0][1] = `sha256-${createHash('sha256').update(page).digest('base64')}`;
            return { page, info: JSON.stringify({ ...info, version, hash: 'next', changes: ['Something <b>new</b>'] }) };
        }

        const originalAddress = 'https://crypto-notepad.github.io/web/version.json';
        /** Answers instead of the website of the app, and counts the requests */
        async function mockWebsite(page: Page, getAnswer: () => string | null) {
            const requests: string[] = [];
            await page.context().route((url) => url.protocol === 'https:', (route) => {
                requests.push(route.request().url());
                const answer = route.request().url() === originalAddress ? getAnswer() : null;
                return answer === null ? route.abort() : route.fulfill({ body: answer, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } });
            });
            return requests;
        }
        /** The same for pages with a service worker: there WebKit doesn't let Playwright answer instead of websites */
        async function mockFetch(page: Page, getAnswer: () => string | null) {
            const requests: string[] = [];
            await page.context().exposeFunction('answerInstead', (url: string) => {
                requests.push(url);
                return getAnswer();
            });
            await page.context().addInitScript(() => {
                window.fetch = async (url) => {
                    const answer = await (window as any).answerInstead(String(url));
                    return answer === null ? Promise.reject(new TypeError('Failed to fetch')) : new Response(answer);
                };
            });
            return requests;
        }
        const waitForUpdateState = (page: Page, text: string) => page.waitForFunction((text) => document.querySelector('#update-state')!.textContent!.startsWith(text), text);
        const waitForWorker = (page: Page) => page.evaluate(() => navigator.serviceWorker.ready.then(({ active }) => new Promise<void>((resolve) => {
            // A page that is opened during the activation is still loaded from the server
            const check = () => { if (active!.state === 'activated') resolve(); };
            active!.addEventListener('statechange', check);
            check();
        })));

        test('never looks for updates without the consent of the user', async () => {
            const changes = new Map<string, string>();
            const ownServer = await startServer(changes);
            ownServers.push(ownServer);
            const page = await openApp(ownServer.url);
            const website = await mockFetch(page, () => null);
            await waitForWorker(page);
            const next = makeNextVersion('99.0.0');
            changes.set('index.html', next.page).set('version.json', next.info);
            ownServer.requests.length = 0;
            for (let i = 0; i < 3; i++) {
                await page.reload();
                await open(page, readSample('v2.0.0.cnp'), samplePassword);
                await page.waitForSelector('#open-dialog', { state: 'hidden' });
                await page.click('#lock-button');
                await page.waitForSelector('#lock-panel');
                await page.click('#settings-button');
                assert.equal(await page.isChecked('#check-updates'), false);
                await page.click('#settings-dialog .cancel');
            }
            await page.waitForTimeout(1500);
            assert.equal(await page.isVisible('#update-bar'), false);
            assert.notEqual(await page.textContent('#version'), 'new version');
            assert.deepEqual(website, []);
            // Browsers look for a new file of the offline mode by themselves, but nothing else is requested
            assert.deepEqual([...new Set(ownServer.requests)].filter((name) => name !== 'service-worker.js'), []);
            await page.context().close();
            ownServer.close();
            problems.length = 0; // the address of the server is different
        });

        test('installs a new version after the user agrees, and works offline', async () => {
            const changes = new Map<string, string>();
            const ownServer = await startServer(changes);
            ownServers.push(ownServer);
            const page = await openApp(ownServer.url);
            let latest: string | null = JSON.stringify({ version: '0.0.1', changes: [], sha256: 'a'.repeat(64) });
            await mockFetch(page, () => latest);
            await waitForWorker(page);
            await page.reload();
            await page.click('#settings-button');
            await openSection(page, 'about');
            await page.click('#check-button');
            await waitForUpdateState(page, 'You have the latest version.');
            assert.equal(await page.isVisible('#install-button'), false);
            latest = null;
            await page.click('#check-button');
            await waitForUpdateState(page, 'You have the latest version of this copy. Unable to check the original website.');

            // Only a part of the new files is on the server yet
            const next = makeNextVersion('99.0.0');
            changes.set('version.json', next.info);
            await page.click('#check-button');
            await waitForUpdateState(page, 'Version 99.0.0 is available.');
            assert.equal(await page.textContent('#update-title'), 'Version 99.0.0 is available');
            assert.equal(await page.textContent('#update-dialog .hint'), `Your version: ${version}`);
            assert.equal(await page.textContent('#update-changes'), 'Something <b>new</b>');
            assert.equal(await page.isVisible('#update-help'), false);
            await page.click('#install-button');
            await page.waitForFunction(() => document.querySelector('#update-dialog .error')!.textContent!.startsWith('Unable to download'));
            assert.equal(await page.textContent('#install-button'), 'Update');
            await page.click('#update-dialog .cancel');
            assert.equal(await page.isVisible('#settings-dialog'), true, 'it returns to the settings');
            changes.set('index.html', next.page);
            await page.reload();
            assert.notEqual(await page.textContent('#version'), 'new version', 'the old version must stay');

            // Now it is checked automatically
            await page.click('#settings-button');
            await openSection(page, 'about');
            await page.check('#check-updates');
            await page.click('#settings-dialog .cancel');
            await page.evaluate(() => localStorage.setItem('crypto-notepad-last-check', String(Date.now() - 25 * 60 * 60 * 1000)));
            await page.reload();
            await page.waitForSelector('#update-bar');
            assert.equal(await page.textContent('#update-text'), 'Version 99.0.0 is available.');
            await page.fill('#editor', text);
            await page.click('#details-button');
            await page.click('#install-button');
            assert.equal(await page.textContent('#message-text'), 'Save the note before the update?');
            await page.click('#message-dialog button:nth-child(1)');
            // Without a password the text can't be kept, so it is asked once more
            await page.click('#install-button');
            await page.click('#message-dialog button:nth-child(2)');
            await page.waitForFunction(() => document.querySelector('#message-text')!.textContent === 'The changes that are not saved will be lost.');
            await page.click('#message-dialog button:nth-child(1)');
            assert.equal(await getText(page), text);
            // The saving is canceled, so nothing is updated
            await page.click('#install-button');
            await page.click('#message-dialog .primary');
            await page.click('#new-password-dialog .cancel');
            assert.equal(await page.textContent('#install-button'), 'Update');
            assert.equal(await getText(page), text);
            await page.click('#install-button');
            await page.click('#message-dialog .primary');
            await page.fill('#new-password-dialog [name=name]', 'before the update');
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', password);
            const saved = page.waitForEvent('download');
            await page.click('#new-password-dialog .primary');
            await saved;
            await page.waitForFunction(() => document.querySelector('#version')?.textContent === 'new version');
            // The same note is open after the update, and only once
            await page.waitForFunction((text) => document.querySelector<HTMLTextAreaElement>('#editor')!.value === text, text);
            assert.equal(await page.isVisible('#lock-panel'), false);
            assert.equal(await page.inputValue('#lock-panel [name=password]'), '');
            assert.ok(!(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).includes(password), 'the password is not in the storage');
            assert.equal(await page.textContent('#file-name'), 'before the update.cnp');
            assert.deepEqual((await page.evaluate(() => caches.keys())).sort(), ['crypto-notepad-next', 'crypto-notepad-state']);
            await page.reload();
            await page.waitForSelector('#lock-panel');
            await page.waitForTimeout(300);
            assert.equal(await page.isVisible('#lock-panel'), true, 'a usual reload needs the password');
            assert.equal(await page.isVisible('#update-bar'), false, 'no more than once a day');

            // The original app is newer than this copy
            latest = JSON.stringify({ version: '100.0.0', changes: [], sha256: 'a'.repeat(64) });
            await page.click('#settings-button');
            await openSection(page, 'about');
            await page.click('#check-button');
            await waitForUpdateState(page, 'Version 100.0.0 is available.');
            assert.match((await page.textContent('#update-help'))!, /Sync fork/);
            assert.equal(await page.isVisible('#install-button'), false);
            assert.equal(await page.isVisible('#update-news'), false);
            await page.click('#update-dialog .cancel');

            ownServer.close();
            await page.click('#check-button');
            await waitForUpdateState(page, 'Unable to check');
            await page.reload();
            await open(page, readSample('v2.0.0.cnp'), samplePassword);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await getText(page), sampleText);
            await page.context().close();
            problems.length = 0;
        });

        test('the check and the update end with a message if the service worker does not answer', async () => {
            const page = await openApp();
            await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
            await page.clock.install({ time: Date.now() });
            await page.reload();
            await page.evaluate(() => {
                const state = window as any;
                state.commands = [];
                state.isSilent = true;
                ServiceWorker.prototype.postMessage = (command: unknown, ports: any) => {
                    state.commands.push(command);
                    if (!state.isSilent) {
                        ports[0].postMessage({ result: { version: '99.0.0', changes: [], sha256: 'a'.repeat(64), isInstalled: false } });
                    }
                };
            });
            const waitForCommands = (count: number) => page.waitForFunction((count) => (window as any).commands.length === count, count);
            await page.click('#settings-button');
            await openSection(page, 'about');
            await page.click('#check-button');
            await waitForCommands(1);
            assert.equal(await page.isDisabled('#check-button'), true);
            await page.clock.fastForward(31_000);
            await waitForUpdateState(page, 'Unable to check: There is no answer, try again.');
            assert.equal(await page.isDisabled('#check-button'), false);

            await page.evaluate(() => { (window as any).isSilent = false; });
            await page.click('#check-button');
            await page.waitForSelector('#update-dialog[open]');
            await page.evaluate(() => { (window as any).isSilent = true; });
            await page.click('#install-button');
            await waitForCommands(3);
            await page.clock.fastForward(100_000);
            assert.equal(await page.isDisabled('#install-button'), true, 'a slow download is not stopped');
            await page.clock.fastForward(100_000);
            await page.waitForFunction(() => document.querySelector('#update-dialog .error')!.textContent !== '');
            assert.equal(await page.textContent('#update-dialog .error'), 'There is no answer, try again.');
            assert.deepEqual([await page.textContent('#install-button'), await page.isDisabled('#install-button')], ['Update', false]);
            await page.context().close();
        });

        test('after an update the note is opened with its key file and unsaved changes, but a locked note stays locked', async () => {
            for (const isLocked of [false, true]) {
                const changes = new Map<string, string>();
                const ownServer = await startServer(changes);
                ownServers.push(ownServer);
                const page = await openApp(ownServer.url);
                await waitForWorker(page);
                await page.reload();
                await select(page, '#open-button', toFile('with key.cnp', readSample('v2.0.0 key file.cnp')));
                await select(page, '#open-dialog .select-key-file', toFile('key.bin', readSample('v2.0.0 key file.bin')));
                await page.fill('#open-dialog [name=password]', samplePassword);
                await page.click('#open-dialog .primary');
                await page.waitForSelector('#open-dialog', { state: 'hidden' });
                await page.fill('#editor', 'changed text');
                if (isLocked) {
                    await page.click('#lock-button');
                    await page.waitForSelector('#lock-panel');
                }
                const next = makeNextVersion('99.0.0');
                changes.set('version.json', next.info);
                changes.set('index.html', next.page);
                await page.click('#settings-button');
                await openSection(page, 'about');
                await page.click('#check-button');
                await waitForUpdateState(page, 'Version 99.0.0 is available.');
                await page.click('#install-button');
                if (!isLocked) {
                    await page.click('#message-dialog button:nth-child(2)'); // without saving
                }
                await page.waitForFunction(() => document.querySelector('#version')?.textContent === 'new version');
                if (isLocked) {
                    await page.waitForSelector('#lock-panel');
                    await page.waitForTimeout(500);
                    assert.equal(await page.isVisible('#lock-panel'), true);
                    assert.equal(await page.inputValue('#editor'), '');
                } else {
                    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'changed text');
                    assert.equal(await page.isVisible('#lock-panel'), false);
                    assert.equal(await isChanged(page), true);
                }
                ownServer.close();
                await page.context().close();
                problems.length = 0;
            }
        });

        test('asks about checking for updates once', async () => {
            let lost = 0;
            for (const answers = ['No', 'Escape', 'Yes']; answers.length > 0;) {
                const answer = answers[0]!;
                const page = await openApp(new URL('crypto-notepad.html', dist).href, {}, false, true);
                await page.addInitScript(() => { Reflect.set(window, 'answerAtStart', localStorage.getItem('crypto-notepad-check-updates')); });
                const website = await mockWebsite(page, () => JSON.stringify({ version: '99.0.0', changes: [], sha256: 'b'.repeat(64) }));
                assert.match((await page.textContent('#message-text'))!, /^Check for new versions once a day\?.*ask crypto-notepad\.github\.io for/s);
                assert.equal(await page.evaluate(() => document.activeElement!.textContent), 'No');
                await page.waitForTimeout(300);
                assert.deepEqual(website, []);
                if (answer === 'Escape') {
                    await page.keyboard.press('Escape');
                } else {
                    await page.click(`#message-dialog button:text-is("${answer}")`);
                }
                if (answer === 'Yes') {
                    await page.waitForSelector('#update-bar');
                }
                assert.equal(await page.evaluate(() => localStorage.getItem('crypto-notepad-check-updates')), answer === 'Yes' ? 'yes' : 'no');
                await page.reload();
                await page.waitForTimeout(300);
                // Chrome on Linux sometimes gives an empty storage to a page from the disk after reloading, although the answer was saved
                if (await page.evaluate(() => Reflect.get(window, 'answerAtStart')) === null && lost++ < 3) {
                    await page.context().close();
                    problems.length = 0;
                    continue;
                }
                answers.shift();
                assert.equal(await page.isVisible('#message-dialog'), false, 'it must be asked only once');
                assert.equal(await page.isChecked('#check-updates'), answer === 'Yes');
                assert.deepEqual(website, answer === 'Yes' ? [originalAddress] : []);
                await page.context().close();
                problems.length = 0;
            }
        });

        test('one HTML file checks for updates only when it is asked', async () => {
            const page = await openApp(new URL('crypto-notepad.html', dist).href);
            let latest: string | null = JSON.stringify({ version: '99.0.0', changes: ['New'], sha256: 'b'.repeat(64) });
            const website = await mockWebsite(page, () => latest);
            await page.reload();
            await page.click('#settings-button');
            await page.waitForTimeout(500);
            assert.deepEqual(website, []);
            await openSection(page, 'about');
            await page.click('#check-button');
            await waitForUpdateState(page, 'Version 99.0.0 is available.');
            assert.deepEqual(website, [originalAddress]);
            assert.match((await page.textContent('#update-help'))!, /new HTML file.*SHA-256: b{64}/);
            await page.click('#update-dialog .cancel');
            latest = '{"version":"<b>"}';
            await page.click('#check-button');
            await waitForUpdateState(page, 'Unable to check: The description of the latest version is damaged.');
            assert.equal(await page.isVisible('#update-dialog'), false);
            // Other addresses are blocked by the browser
            assert.equal(await page.evaluate(() => fetch('https://crypto-notepad.github.io/web/other.json').then(() => 'sent', () => 'blocked')), 'blocked');
            assert.deepEqual(website, [originalAddress, originalAddress]);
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

            // A new password is in the file at once, and if the file can't be replaced, the old one stays everywhere
            const changePassword = async (old: string, next: string) => {
                await page.click('#password-button');
                await page.fill('#change-password-dialog [name=old]', old);
                await page.fill('#change-password-dialog [name=password]', next);
                await page.fill('#change-password-dialog [name=confirmation]', next);
                await page.click('#change-password-dialog .primary');
            };
            await changePassword(password, 'second password');
            await waitForState('Password changed');
            assert.equal(referenceDecrypt(await read('opened.cnp'), 'second password', null), 'changed again');
            await page.evaluate(() => (window as any).test.write('opened.cnp', 'other'));
            await changePassword('second password', 'third password');
            await page.click('#message-dialog button:nth-child(1)');
            await page.waitForFunction(() => document.querySelector('#message-text')!.textContent!.includes('still has the old password'));
            await page.click('#message-dialog .primary');
            await page.click('#save-button');
            await page.click('#message-dialog button:nth-child(2)');
            await waitForState('Saved');
            assert.equal(referenceDecrypt(await read('opened.cnp'), 'second password', null), 'changed again');
            await changePassword('second password', password);
            await waitForState('Password changed');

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

        test('never saves to the file of a text note', { skip: engine.name() !== 'chromium' }, async () => {
            const page = await openApp(server.url, {}, true);
            await page.evaluate(async () => {
                const folder = await navigator.storage.getDirectory();
                const getHandle = (name: string) => folder.getFileHandle(name, { create: true });
                const stream = await (await getHandle('original.txt')).createWritable();
                await stream.write('original text');
                await stream.close();
                const test = { options: null as unknown, saveNames: [] as string[], read: async (name: string) => (await (await getHandle(name)).getFile()).text() };
                Object.assign(window, {
                    test,
                    showOpenFilePicker: async (options: unknown) => {
                        test.options = options;
                        return [await getHandle('original.txt')];
                    },
                    showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
                        test.saveNames.push(suggestedName);
                        return getHandle(`encrypted ${test.saveNames.length}.cnp`);
                    }
                });
            });
            const read = (name: string) => page.evaluate((name) => (window as any).test.read(name), name) as Promise<string>;
            const waitForSaved = () => page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved' && !document.querySelector<HTMLButtonElement>('#open-button')!.disabled);
            await page.click('#open-button');
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#editor')!.value === 'original text');
            // Text files can be selected in the window of the browser
            const accept = await page.evaluate(() => (window as any).test.options.types[0].accept as Record<string, string[]>);
            assert.ok(accept['application/octet-stream']!.includes('.cnp') && accept['text/plain']!.includes('.txt'));
            assert.equal(await page.textContent('#file-name'), 'original.cnp');
            await page.fill('#editor', 'changed text');
            await page.click('#save-button');
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', password);
            await page.click('#new-password-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved');
            assert.equal(await page.textContent('#file-name'), 'encrypted 1.cnp');
            assert.deepEqual(await page.evaluate(() => (window as any).test.saveNames), ['original.cnp']);
            assert.equal(referenceDecrypt(await read('encrypted 1.cnp'), password, null), 'changed text');
            assert.equal(await read('original.txt'), 'original text', 'the text file is not changed');
            assert.match(await messageText(page), /"original\.txt" is still not encrypted/);
            await page.click('#message-dialog .primary');
            await waitForSaved();
            // Now the note has its own file
            await page.fill('#editor', 'second');
            await page.click('#save-button');
            await waitForSaved();
            assert.equal(referenceDecrypt(await read('encrypted 1.cnp'), password, null), 'second');
            assert.equal(await read('original.txt'), 'original text');
            assert.equal(await page.evaluate(() => (window as any).test.saveNames.length), 1);
            await close(page);
        });
    });
}
