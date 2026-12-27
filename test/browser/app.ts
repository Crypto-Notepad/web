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
                assert.match(await messageText(page), /^Unable to open the file:/);
                await page.click('#message-dialog .primary');
                await page.waitForSelector('#message-dialog', { state: 'hidden' });
                assert.equal(await getText(page), text, 'there is no question about the changes, and the text stays');
            }
            // A note is never opened as a text
            const sample = readSample('v2.0.0.cnp').toString();
            for (const [name, content, message] of [
                ['damaged.cnp', sample.slice(0, -8), /damaged/], ['old.cnp', readSample('v1.8.0.cnp'), /older than 2\.0\.0/], ['plain.cnp', 'Hello', /not a Crypto Notepad file/],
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
            assert.equal(await page.isVisible('#install-app-button'), true);
            await page.click('#install-app-button');
            await page.waitForFunction(() => (window as any).asked === true);
            await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('#install-app-button')!.disabled === false);
            await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
            assert.equal(await page.isVisible('#install-app-button'), false);
            assert.match((await page.textContent('#install-text'))!, /installed/);
            await close(page);

            const canceled = await openApp();
            await sendInstallPrompt(canceled, 'dismissed');
            await canceled.click('#settings-button');
            await canceled.click('#install-app-button');
            await canceled.waitForFunction(() => document.querySelector('#install-text')!.textContent!.includes('canceled'));
            assert.equal(await canceled.isVisible('#install-app-button'), false);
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
            assert.equal(await phone.isVisible('#install-app-button'), false);
            assert.match((await phone.textContent('#install-text'))!, /Share.*Add to Home Screen/);
            assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 360);
            await close(phone);

            const standalone = await openApp(server.url, { userAgent: iPhone, hasTouch: true });
            await standalone.context().addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
            await standalone.reload();
            await standalone.click('#settings-button');
            assert.equal(await standalone.isVisible('#install'), false);
            await close(standalone);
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
            await page.waitForLoadState('networkidle');
            await page.context().close();
            assert.deepEqual(problems.splice(0).filter((problem) => !problem.startsWith('request to')), []); // the address of the server is different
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

        /** The files of the next version: only the page is changed */
        function makeNextVersion(version: string) {
            const page = readFileSync(new URL('index.html', dist), 'utf8').replace(/(<span class="tag">)[^<]*/, '$1new version');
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
        const waitForWorker = (page: Page) => page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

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
            assert.notEqual(await page.textContent('.tag'), 'new version');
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
            let latest = JSON.stringify({ version: '0.0.1', changes: [], sha256: 'a'.repeat(64) });
            await mockFetch(page, () => latest);
            await waitForWorker(page);
            await page.reload();
            await page.click('#settings-button');
            await page.click('#check-button');
            await waitForUpdateState(page, 'You have the latest version.');
            assert.equal(await page.isVisible('#install-button'), false);

            // Only a part of the new files is on the server yet
            const next = makeNextVersion('99.0.0');
            changes.set('version.json', next.info);
            await page.click('#check-button');
            await waitForUpdateState(page, 'Version 99.0.0 is available.');
            assert.equal(await page.textContent('#update-changes'), 'Something <b>new</b>');
            await page.click('#install-button');
            await waitForUpdateState(page, 'Unable to download');
            changes.set('index.html', next.page);
            await page.reload();
            assert.notEqual(await page.textContent('.tag'), 'new version', 'the old version must stay');

            // Now it is checked automatically
            await page.click('#settings-button');
            await page.check('#check-updates');
            await page.click('#settings-dialog .cancel');
            await page.evaluate(() => localStorage.setItem('crypto-notepad-last-check', String(Date.now() - 25 * 60 * 60 * 1000)));
            await page.reload();
            await page.waitForSelector('#update-bar');
            assert.equal(await page.textContent('#update-text'), 'Version 99.0.0 is available.');
            await page.fill('#editor', text);
            await page.click('#details-button');
            await page.click('#install-button');
            assert.match((await page.textContent('#message-text'))!, /Save the note/);
            await page.click('#message-dialog .primary');
            await page.click('#settings-dialog .cancel');
            assert.equal(await getText(page), text);
            await page.fill('#editor', '');
            await page.click('#settings-button');
            await page.click('#install-button');
            await page.waitForFunction(() => document.querySelector('.tag')?.textContent === 'new version');
            assert.deepEqual((await page.evaluate(() => caches.keys())).sort(), ['crypto-notepad-next', 'crypto-notepad-state']);
            await page.reload();
            await page.waitForTimeout(300);
            assert.equal(await page.isVisible('#update-bar'), false, 'no more than once a day');

            // The original app is newer than this copy
            latest = JSON.stringify({ version: '100.0.0', changes: [], sha256: 'a'.repeat(64) });
            await page.click('#settings-button');
            await page.click('#check-button');
            await waitForUpdateState(page, 'Version 100.0.0 is available.');
            assert.match((await page.textContent('#update-help'))!, /Sync fork/);
            assert.equal(await page.isVisible('#install-button'), false);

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

        test('asks about checking for updates once', async () => {
            for (const answer of ['No', 'Escape', 'Yes']) {
                const page = await openApp(new URL('crypto-notepad.html', dist).href, {}, false, true);
                const website = await mockWebsite(page, () => JSON.stringify({ version: '99.0.0', changes: [], sha256: 'b'.repeat(64) }));
                assert.match((await page.textContent('#message-text'))!, /^Check for new versions automatically\?.*ask crypto-notepad\.github\.io for/s);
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
                await page.reload();
                await page.waitForTimeout(300);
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
            await page.click('#check-button');
            await waitForUpdateState(page, 'Version 99.0.0 is available.');
            assert.deepEqual(website, [originalAddress]);
            assert.match((await page.textContent('#update-help'))!, /new HTML file.*SHA-256: b{64}/);
            latest = '{"version":"<b>"}';
            await page.click('#check-button');
            await waitForUpdateState(page, 'Unable to check: The description of the latest version is damaged.');
            assert.equal(await page.isVisible('#update-help'), false);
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
