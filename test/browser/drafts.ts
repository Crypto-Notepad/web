import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Browser, BrowserContext, BrowserType, Page } from 'playwright';
import { hashKeyFile, referenceDecrypt, referenceEncrypt } from '../reference.ts';
import { startServer } from './server.ts';
import { openSection } from './settings.ts';

const password = 'Їжак 1';
const secret = 'secret text 4711 with a long line, more than a hundred characters, so that a note without a password is long enough to be a loss.';
// Warnings of WebKit
const expectedWarnings = ['AES-CBC and AES-CTR do not provide authentication by default', 'Viewport argument key "interactive-widget" not recognized'];

interface DraftRecord {
    id: string;
    created: number;
    meta: string;
    copy: string;
}

/** Copies of unsaved changes, the same tests in every browser */
export function testDrafts(engine: BrowserType): void {
    describe(`${engine.name()} unsaved changes`, { concurrency: false }, () => {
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

        function track(page: Page) {
            page.on('console', (message) => { if (['error', 'warning'].includes(message.type()) && !expectedWarnings.some((text) => message.text().startsWith(text))) problems.push(message.text()); });
            page.on('pageerror', (error) => problems.push(error.message));
            page.on('request', (request) => { if (!/^(blob|data|file):/.test(request.url()) && !request.url().startsWith(server.url)) problems.push(`request to ${request.url()}`); });
        }

        async function newContext(initScript?: () => void): Promise<BrowserContext> {
            const context = await browser.newContext();
            context.setDefaultTimeout(10_000);
            await context.addInitScript(() => {
                Reflect.deleteProperty(window, 'showOpenFilePicker');
                Reflect.deleteProperty(window, 'showSaveFilePicker');
                if (!localStorage.getItem('crypto-notepad-check-updates')) {
                    localStorage.setItem('crypto-notepad-check-updates', 'no');
                    localStorage.setItem('crypto-notepad-keep-opened', 'no'); // then the copies are offered in a window, see also opened.ts
                }
            });
            if (initScript) {
                await context.addInitScript(initScript);
            }
            await context.addInitScript(() => { localStorage.getItem('crypto-notepad-download-info') ?? localStorage.setItem('crypto-notepad-download-info', 'shown'); });
            await context.clock.install({ time: Date.now() });
            return context;
        }

        async function newPage(context: BrowserContext): Promise<Page> {
            const page = await context.newPage();
            track(page);
            await page.goto(server.url);
            return page;
        }

        async function openApp(initScript?: () => void): Promise<Page> {
            return newPage(await newContext(initScript));
        }

        async function close(page: Page) {
            await page.context().close();
            assert.deepEqual(problems.splice(0), []);
        }

        async function openNote(page: Page, text = 'saved text', key: Uint8Array | null = null, name = 'note.cnp') {
            const chooser = page.waitForEvent('filechooser');
            await page.click('#open-button');
            await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(text, password, key)) });
            await page.fill('#open-dialog [name=password]', password);
            if (key) {
                const keyChooser = page.waitForEvent('filechooser');
                await page.click('#open-dialog .select-key-file');
                await (await keyChooser).setFiles({ name: 'key.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('key file') });
                await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#open-dialog .key-file input')!.value === 'key.bin');
            }
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
        }

        const setHidden = (page: Page, hidden: boolean) => page.evaluate((hidden) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
            document.dispatchEvent(new Event('visibilitychange'));
        }, hidden);

        const getRecords = (page: Page) => page.evaluate(() => new Promise<DraftRecord[]>((resolve, reject) => {
            const request = indexedDB.open('crypto-notepad');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const database = request.result;
                if (!database.objectStoreNames.contains('drafts')) {
                    database.close();
                    resolve([]);
                    return;
                }
                const all = database.transaction('drafts').objectStore('drafts').getAll();
                all.onsuccess = () => { database.close(); resolve(all.result); };
                all.onerror = () => reject(all.error);
            };
        }));
        /** Waits for the copy that has the text, because it is made a moment after the pause */
        async function waitForCopy(page: Page, text: string, notePassword = password, key: Uint8Array | null = null): Promise<DraftRecord> {
            const deadline = Date.now() + 30_000; // the storage of Firefox can be very slow on GitHub
            for (;;) {
                const [record] = await getRecords(page);
                if (record) {
                    try {
                        if (referenceDecrypt(record.copy, notePassword, key) === text) {
                            return record;
                        }
                    } catch { /* an older copy, or one with another password */ }
                }
                assert.ok(Date.now() < deadline, `no copy with "${text.slice(0, 20)}"`);
                await page.waitForTimeout(50);
            }
        }
        async function waitForNoCopy(page: Page) {
            const deadline = Date.now() + 30_000; // the storage of Firefox can be very slow on GitHub
            while ((await getRecords(page)).length > 0) {
                assert.ok(Date.now() < deadline, 'the copy is not deleted');
                await page.waitForTimeout(50);
            }
        }
        const pause = (page: Page) => page.context().clock.fastForward(2500);
        const parts = (copy: string) => {
            const bytes = Buffer.from(copy.slice(5), 'base64');
            return { salt: bytes.subarray(13, 45).toString('hex'), iv: bytes.subarray(45, 61).toString('hex') };
        };
        const dump = (page: Page) => page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await (await indexedDB.databases()).map((database) => database.name)]));

        async function save(page: Page, action: () => Promise<unknown>) {
            const download = page.waitForEvent('download');
            await action();
            await download;
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved to Downloads');
        }

        async function restoreDialog(page: Page) {
            await page.waitForSelector('#restore-dialog[open]');
        }
        async function restore(page: Page, text: string, notePassword = password) {
            await restoreDialog(page);
            await page.fill('#restore-dialog [name=password]', notePassword);
            await page.click('#restore-dialog .primary');
            await page.waitForSelector('#restore-dialog', { state: 'hidden' });
            assert.equal(await page.inputValue('#editor'), text);
        }

        test('keeps an encrypted copy of the changes, and nothing readable', async () => {
            const page = await openApp();
            await openNote(page, 'saved text', null, 'My private name.cnp');
            assert.equal(await page.isChecked('#keep-changes'), true, 'on by default');
            assert.deepEqual(await getRecords(page), []);
            await page.fill('#editor', secret);
            await pause(page);
            const first = await waitForCopy(page, secret);
            assert.match(first.copy, /^CNP2:/);
            assert.equal(JSON.parse(referenceDecrypt(first.meta, password, null)).name, 'My private name.cnp');
            const everything = JSON.stringify(await getRecords(page)) + await dump(page);
            for (const readable of [secret.slice(0, 20), 'saved text', 'My private name', 'private', password]) {
                assert.ok(!everything.includes(readable), `"${readable}" is kept in clear`);
            }
            assert.deepEqual(Object.keys(first).sort(), ['copy', 'created', 'id', 'meta']);

            // The key is calculated once: the salt stays, the initialization vector is new
            await page.fill('#editor', `${secret} more`);
            await pause(page);
            const second = await waitForCopy(page, `${secret} more`);
            assert.equal(second.id, first.id);
            assert.equal(parts(second.copy).salt, parts(first.copy).salt);
            assert.notEqual(parts(second.copy).iv, parts(first.copy).iv);
            assert.equal(parts(second.meta).iv === parts(second.copy).iv, false, 'one initialization vector is never used twice');
            await close(page);
        });

        test('makes a copy at once when the page goes to the background, also after a long pause is not needed', async () => {
            const page = await openApp();
            await openNote(page);
            await page.fill('#editor', secret);
            await setHidden(page, true);
            await waitForCopy(page, secret);
            await page.fill('#editor', `${secret}!`);
            await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
            await waitForCopy(page, `${secret}!`);
            await close(page);
        });

        test('makes copies while the user keeps typing', async () => {
            const page = await openApp();
            await openNote(page);
            await page.fill('#editor', 'one');
            await page.context().clock.runFor(500);
            await page.fill('#editor', 'two');
            await page.context().clock.runFor(500);
            await page.fill('#editor', 'three');
            await page.context().clock.runFor(9000); // no pause, but the longest wait is passed
            await waitForCopy(page, 'three');
            await close(page);
        });

        test('restores the note after the page is closed, with the changed mark', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page, 'saved text', null, 'Diary.cnp');
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret);
            await page.close();
            const next = await newPage(context);
            await restoreDialog(next);
            assert.equal(await next.isVisible('#restore-dialog .key-file'), false);
            await next.fill('#restore-dialog [name=password]', 'wrong');
            await next.click('#restore-dialog .primary');
            await next.waitForFunction(() => document.querySelector('#restore-dialog .error')!.textContent === 'Invalid password!');
            assert.equal(await next.inputValue('#restore-dialog [name=password]'), 'wrong');
            await next.fill('#restore-dialog [name=password]', password);
            await next.keyboard.press('Enter');
            await next.waitForSelector('#restore-dialog', { state: 'hidden' });
            assert.equal(await next.inputValue('#editor'), secret);
            assert.equal(await next.isVisible('#changed-mark'), true);
            assert.equal(await next.textContent('#file-name'), 'Diary.cnp');
            assert.equal(await next.textContent('#state'), 'Restored, save the note');
            assert.equal(await next.inputValue('#restore-dialog [name=password]'), '', 'the password is not left');
            // The copy goes on with the same record, the key was calculated once
            const [before] = await getRecords(next);
            await next.fill('#editor', `${secret} again`);
            await pause(next);
            const after = await waitForCopy(next, `${secret} again`);
            assert.equal(after.id, before!.id);
            assert.equal(parts(after.copy).salt, parts(before!.copy).salt);
            // It is deleted when the note is saved
            await save(next, () => next.click('#save-button'));
            await waitForNoCopy(next);
            await close(next);
        });

        test('asks again after a restart, if the user said later, and deletes only after a confirmation', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret);
            await page.close();
            let next = await newPage(context);
            await restoreDialog(next);
            await next.click('#restore-dialog .cancel'); // later
            assert.equal((await getRecords(next)).length, 1);
            await next.reload();
            await restoreDialog(next);
            await next.click('#restore-delete');
            await next.waitForSelector('#message-dialog[open]');
            assert.equal(await next.textContent('#message-text'), 'Delete the saved copy? The changes will be lost.');
            await next.click('#message-dialog button:not(.primary)');
            await restoreDialog(next); // it is asked again
            assert.equal((await getRecords(next)).length, 1);
            await next.click('#restore-delete');
            await next.click('#message-dialog .primary');
            await waitForNoCopy(next);
            await next.reload();
            await next.waitForTimeout(500);
            assert.equal(await next.isVisible('#restore-dialog'), false);
            next = await newPage(context);
            assert.equal(await next.isVisible('#restore-dialog'), false);
            await close(next);
        });

        test('works with a key file, and with a changed password', async () => {
            const key = hashKeyFile(Buffer.from('key file'));
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page, 'saved text', key);
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret, password, key);
            await page.close();
            const next = await newPage(context);
            await restoreDialog(next);
            assert.equal(await next.isVisible('#restore-dialog .key-file'), true);
            await next.fill('#restore-dialog [name=password]', password);
            await next.click('#restore-dialog .primary');
            await next.waitForFunction(() => document.querySelector('#restore-dialog .error')!.textContent === 'Select the key file of this note.');
            const chooser = next.waitForEvent('filechooser');
            await next.click('#restore-dialog .select-key-file');
            await (await chooser).setFiles({ name: 'wrong.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('wrong') });
            await next.waitForFunction(() => document.querySelector<HTMLInputElement>('#restore-dialog .key-file input')!.value === 'wrong.bin');
            await next.click('#restore-dialog .primary');
            await next.waitForFunction(() => document.querySelector('#restore-dialog .error')!.textContent === 'Invalid password or key file!');
            const second = next.waitForEvent('filechooser');
            await next.click('#restore-dialog .select-key-file');
            await (await second).setFiles({ name: 'key.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('key file') });
            await next.waitForFunction(() => document.querySelector<HTMLInputElement>('#restore-dialog .key-file input')!.value === 'key.bin');
            await next.click('#restore-dialog .primary');
            await next.waitForSelector('#restore-dialog', { state: 'hidden' });
            assert.equal(await next.inputValue('#editor'), secret);

            // The next copy has the new password: the old one doesn't open it
            await next.click('#password-button');
            await next.fill('#change-password-dialog [name=old]', password);
            await next.fill('#change-password-dialog [name=password]', 'new password');
            await next.fill('#change-password-dialog [name=confirmation]', 'new password');
            await next.click('#change-password-dialog .primary');
            await next.click('#message-dialog .primary');
            await waitForNoCopy(next);
            await next.fill('#editor', `${secret} new`);
            await pause(next);
            await waitForCopy(next, `${secret} new`, 'new password', key);
            await close(next);
        });

        test('two pages do not take or delete the copies of each other', async () => {
            const context = await newContext();
            const first = await newPage(context);
            await openNote(first);
            await first.fill('#editor', secret);
            await pause(first);
            await waitForCopy(first, secret);
            const second = await newPage(context);
            await second.waitForTimeout(500);
            assert.equal(await second.isVisible('#restore-dialog'), false, 'the copy of an open page is not offered');
            await openNote(second, 'other');
            await second.fill('#editor', `${secret} other`);
            await pause(second);
            const deadline = Date.now() + 30_000; // the storage of Firefox can be very slow on GitHub
            while ((await getRecords(second)).length < 2) {
                assert.ok(Date.now() < deadline, 'two copies');
                await second.waitForTimeout(50);
            }
            // The second page saves its note and deletes its copy only
            await save(second, () => second.click('#save-button'));
            const later = Date.now() + 10_000;
            while ((await getRecords(second)).length > 1) {
                assert.ok(Date.now() < later, 'the copy of the second page is not deleted');
                await second.waitForTimeout(50);
            }
            await waitForCopy(first, secret); // the copy of the first page stays
            await first.close();
            const third = await newPage(context);
            await restoreDialog(third); // now the copy of the first page is not in use
            await restore(third, secret);
            await close(third);
        });

        test('the setting is for all pages: each of them deletes only its own copy', async () => {
            const context = await newContext();
            const first = await newPage(context);
            await openNote(first);
            await first.fill('#editor', secret);
            await pause(first);
            await waitForCopy(first, secret);
            const second = await newPage(context);
            await second.click('#settings-button');
            await openSection(second, 'files');
            await second.uncheck('#keep-changes');
            await waitForNoCopy(second);
            await first.waitForFunction(() => !document.querySelector<HTMLInputElement>('#keep-changes')!.checked);
            assert.equal(await second.isVisible('#message-dialog[open]'), false, 'there is no old copy to ask about');
            await first.fill('#editor', `${secret} more`);
            await pause(first);
            await first.waitForTimeout(300);
            assert.deepEqual(await getRecords(first), []);
            await close(first);
        });

        test('a copy of a closed page can be taken only by one page', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret);
            await page.close();
            const a = await newPage(context);
            await restoreDialog(a);
            const b = await newPage(context);
            await restoreDialog(b);
            await restore(a, secret);
            await b.fill('#restore-dialog [name=password]', password);
            await b.click('#restore-dialog .primary');
            await b.waitForSelector('#restore-dialog', { state: 'hidden' });
            await b.waitForSelector('#message-dialog[open]');
            assert.match((await b.textContent('#message-text'))!, /open in another window/);
            await b.click('#message-dialog .primary');
            assert.equal(await b.inputValue('#editor'), secret, 'the text is restored in the second page too');
            assert.equal((await getRecords(a)).length, 1, 'the copy is still there');
            await close(a);
        });

        test('deletes the copy after saving, and after the changes are not needed', async () => {
            const page = await openApp();
            await openNote(page);
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret);
            await save(page, () => page.click('#save-button'));
            await waitForNoCopy(page);
            // The keys are still there, a new change makes a new copy
            await page.fill('#editor', `${secret} 2`);
            await pause(page);
            await waitForCopy(page, `${secret} 2`);
            // Another note replaces the changes
            await page.click('#new-button');
            await page.click('#message-dialog button:text-is("Don\'t save")');
            await waitForNoCopy(page);
            await close(page);
        });

        test('does not keep a note without a password, and tells it once', async () => {
            const page = await openApp();
            await page.fill('#editor', 'short');
            assert.equal(await page.isVisible('#password-bar'), false);
            await page.fill('#editor', secret);
            await page.waitForSelector('#password-bar');
            await pause(page);
            await page.waitForTimeout(300);
            assert.deepEqual(await getRecords(page), []);
            await page.click('#close-password-bar');
            await page.fill('#editor', `${secret} more`);
            await page.waitForTimeout(200);
            assert.equal(await page.isVisible('#password-bar'), false, 'only once');
            await page.reload();
            await page.fill('#editor', secret);
            await page.waitForTimeout(300);
            assert.equal(await page.isVisible('#password-bar'), false, 'also after the page is opened again');
            await close(page);
        });

        test('the message about a password offers to save, and starts the copies', async () => {
            const page = await openApp();
            await page.fill('#editor', secret);
            await page.waitForSelector('#password-bar');
            await page.click('#password-bar-save');
            await page.waitForSelector('#new-password-dialog[open]');
            await page.fill('#new-password-dialog [name=name]', 'New note');
            await page.fill('#new-password-dialog [name=password]', password);
            await page.fill('#new-password-dialog [name=confirmation]', password);
            await save(page, () => page.click('#new-password-dialog .primary'));
            assert.equal(await page.isVisible('#password-bar'), false);
            await page.fill('#editor', `${secret} more`);
            await pause(page);
            await waitForCopy(page, `${secret} more`);
            await close(page);
        });

        test('the last text is in the copy when the note is locked, and the copy stays', async () => {
            const page = await openApp();
            await openNote(page);
            await page.fill('#editor', secret);
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            await waitForCopy(page, secret);
            await page.waitForTimeout(300);
            assert.equal((await getRecords(page)).length, 1, 'a locked note with changes keeps its copy');
            await page.fill('#lock-panel [name=password]', password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            const [before] = await getRecords(page);
            await page.fill('#editor', `${secret} after`);
            await pause(page);
            const after = await waitForCopy(page, `${secret} after`);
            assert.equal(after.id, before!.id, 'the same copy goes on');
            assert.notEqual(parts(after.copy).salt, parts(before!.copy).salt, 'the keys were cleared when it was locked');
            await close(page);
        });

        test('the setting turns it off and deletes the copy, and the reset does not delete it', async () => {
            const page = await openApp();
            await openNote(page);
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret);
            await page.click('#settings-button');
            await openSection(page, 'about');
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForTimeout(300);
            assert.equal((await getRecords(page)).length, 1, 'the reset keeps the copy');
            await openSection(page, 'files');
            await page.uncheck('#keep-changes');
            await waitForNoCopy(page);
            await page.click('#settings-dialog .cancel');
            await page.fill('#editor', `${secret} off`);
            await pause(page);
            await page.waitForTimeout(300);
            assert.deepEqual(await getRecords(page), []);
            assert.equal(await page.isVisible('#password-bar'), false);
            await page.reload();
            await page.click('#settings-button');
            assert.equal(await page.isChecked('#keep-changes'), false, 'remembered');
            await openSection(page, 'files');
            await page.check('#keep-changes');
            await page.click('#settings-dialog .cancel');
            await openNote(page);
            await page.fill('#editor', `${secret} on`);
            await pause(page);
            await waitForCopy(page, `${secret} on`);
            // The standard value is on
            await page.click('#settings-button');
            await openSection(page, 'files');
            await page.uncheck('#keep-changes');
            await openSection(page, 'about');
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#keep-changes')!.checked);
            await close(page);
        });

        test('turning it off asks before deleting the copies of closed pages', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            await page.fill('#editor', secret);
            await pause(page);
            await waitForCopy(page, secret);
            await page.close();
            const next = await newPage(context);
            await restoreDialog(next);
            await next.click('#restore-dialog .cancel');
            await next.click('#settings-button');
            await openSection(next, 'files');
            await next.uncheck('#keep-changes');
            await next.waitForSelector('#message-dialog[open]');
            assert.equal(await next.textContent('#message-text'), 'Delete the saved copies of unsaved text?');
            await next.click('#message-dialog button:not(.primary)');
            await next.waitForFunction(() => document.querySelector<HTMLInputElement>('#keep-changes')!.checked);
            assert.equal((await getRecords(next)).length, 1);
            await next.uncheck('#keep-changes');
            await next.click('#message-dialog .primary');
            await waitForNoCopy(next);
            await close(next);
        });

        test('works without a storage, and without an error', async () => {
            const noStorage = [
                () => { Object.defineProperty(window, 'indexedDB', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } }); },
                () => { Reflect.deleteProperty(Navigator.prototype, 'locks'); }
            ];
            for (const script of noStorage) {
                const page = await openApp(script);
                await page.waitForFunction(() => !document.querySelector<HTMLElement>('#keep-unavailable')!.hidden);
                assert.equal(await page.isDisabled('#keep-changes'), true);
                await openNote(page);
                await page.fill('#editor', secret);
                await pause(page);
                await page.waitForTimeout(300);
                assert.equal(await page.isVisible('#password-bar'), false, 'nothing is said that can not be done');
                assert.equal(await page.inputValue('#editor'), secret);
                await page.click('#lock-button');
                await page.waitForSelector('#lock-panel');
                await close(page);
            }
        });

        test('an error of the storage does not stop the app, and is told once', async () => {
            const page = await openApp();
            await openNote(page);
            await page.evaluate(() => {
                IDBObjectStore.prototype.put = () => { throw new DOMException('The storage is full.', 'QuotaExceededError'); };
            });
            await page.fill('#editor', secret);
            await pause(page);
            await page.waitForFunction(() => document.querySelector('#state')!.textContent!.startsWith('Unsaved changes are not kept:'));
            assert.equal(await page.inputValue('#editor'), secret);
            assert.equal(await page.isEnabled('#save-button'), true);
            await close(page);
        });

        test('the HTML file from the disk works, with or without a storage', async () => {
            const { fileURLToPath, pathToFileURL } = await import('node:url');
            const page = await (await newContext()).newPage();
            track(page);
            await page.goto(pathToFileURL(fileURLToPath(new URL('../../dist/crypto-notepad.html', import.meta.url))).href);
            await openNote(page);
            await page.fill('#editor', secret);
            await pause(page);
            await page.waitForTimeout(500);
            assert.equal(await page.inputValue('#editor'), secret);
            await page.click('#lock-button');
            await page.waitForSelector('#lock-panel');
            await close(page);
        });
    });
}
