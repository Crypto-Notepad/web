import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Browser, BrowserContext, BrowserType, Page } from 'playwright';
import type { OpenedRecord } from '../../src/opened-note.ts';
import { hashKeyFile, referenceDecrypt, referenceEncrypt } from '../reference.ts';
import { startServer } from './server.ts';
import { openSection } from './settings.ts';

const password = 'пароль 123';
const text = 'First line\nSecond line of the note';

/** The opened note stays after a reload and a restart: it is shown locked */
export function testOpened(engine: BrowserType): void {
    describe(`${engine.name()} opened note`, { concurrency: false }, () => {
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

        async function newContext(useFileSystem = false, openLast = true): Promise<BrowserContext> {
            const context = await browser.newContext();
            context.setDefaultTimeout(10_000);
            await context.addInitScript(({ useFileSystem, openLast }) => {
                if (openLast) {
                    localStorage.getItem('crypto-notepad-open-last') ?? localStorage.setItem('crypto-notepad-open-last', 'yes');
                }
                for (const [name, value] of [['check-updates', 'no'], ['download-info', 'shown'], ['password-tip', 'shown']]) {
                    localStorage.getItem(`crypto-notepad-${name}`) ?? localStorage.setItem(`crypto-notepad-${name}`, value!);
                }
                if (!useFileSystem) {
                    Reflect.deleteProperty(window, 'showOpenFilePicker');
                    Reflect.deleteProperty(window, 'showSaveFilePicker');
                    return;
                }
                // The file is in the storage of the browser, because the windows of the system can't be used in a test
                const getHandle = async () => (await navigator.storage.getDirectory()).getFileHandle('note.cnp', { create: true });
                Object.assign(window, {
                    showOpenFilePicker: async () => [await getHandle()],
                    showSaveFilePicker: async () => (await navigator.storage.getDirectory()).getFileHandle('new.cnp', { create: true }),
                    writeTestFile: async (content: string) => {
                        const stream = await (await getHandle()).createWritable();
                        await stream.write(content);
                        await stream.close();
                    },
                    readTestFile: async () => (await (await getHandle()).getFile()).text(),
                    removeTestFile: async () => (await navigator.storage.getDirectory()).removeEntry('note.cnp')
                });
            }, { useFileSystem, openLast });
            return context;
        }
        async function newPage(context: BrowserContext, query = ''): Promise<Page> {
            const page = await context.newPage();
            page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Viewport argument key "interactive-widget"')) problems.push(message.text()); });
            page.on('pageerror', (error) => problems.push(error.message));
            await page.goto(server.url + query);
            return page;
        }
        async function close(context: BrowserContext) {
            await context.close();
            assert.deepEqual(problems.splice(0), []);
        }
        async function enterPassword(page: Page, form: string, key = false) {
            await page.fill(`${form} [name=password]`, password);
            if (key) {
                const chooser = page.waitForEvent('filechooser');
                await page.click(`${form} .select-key-file`);
                await (await chooser).setFiles({ name: 'key.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('key file') });
                await page.waitForFunction((form) => document.querySelector<HTMLInputElement>(`${form} .key-file input`)!.value === 'key.bin', form);
            }
            await page.click(`${form} .primary`);
        }
        async function openNote(page: Page, name = 'note.cnp', key: Uint8Array | null = null, content = text) {
            const chooser = page.waitForEvent('filechooser');
            await page.click('#open-button');
            await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(content, password, key)) });
            await enterPassword(page, '#open-dialog', key !== null);
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await waitForRecords(page, (records) => records.some((record) => record.name === name));
        }
        const getRecords = (page: Page) => page.evaluate(() => new Promise<OpenedRecord[]>((resolve, reject) => {
            const request = indexedDB.open('crypto-notepad-opened');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const all = request.result.transaction('notes').objectStore('notes').getAll();
                all.onsuccess = () => { request.result.close(); resolve(all.result.map((record) => ({ ...record, handle: record.handle && 'handle' }))); };
            };
        }));
        async function waitForRecords(page: Page, check: (records: OpenedRecord[]) => boolean): Promise<OpenedRecord[]> {
            for (let attempt = 0; attempt < 400; attempt++) { // the storage of Firefox can be very slow on GitHub
                const records = await getRecords(page);
                if (check(records)) {
                    return records;
                }
                await page.waitForTimeout(50);
            }
            throw new Error(`unexpected records: ${JSON.stringify(await getRecords(page))}`);
        }
        async function waitForLocked(page: Page, name = 'note.cnp') {
            await page.waitForSelector('#lock-panel');
            assert.equal(await page.textContent('#file-name'), name);
            assert.equal(await page.isVisible('#editor'), false);
        }
        async function unlock(page: Page, expected: string, key = false) {
            await enterPassword(page, '#lock-panel', key);
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
            assert.equal(await page.inputValue('#editor'), expected);
        }
        async function assertEmpty(page: Page) {
            await page.waitForTimeout(400);
            assert.equal(await page.isVisible('#lock-panel'), false);
            assert.equal(await page.textContent('#file-name'), 'Unnamed.cnp');
        }

        test('shows the note locked after a reload, in the same place of the text', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            const [record] = await getRecords(page);
            assert.deepEqual(Object.keys(record!).sort(), ['content', 'handle', 'id', 'modified', 'name', 'used']);
            assert.equal(referenceDecrypt(record!.content, password, null), text);
            const storage = JSON.stringify([record, await page.evaluate(() => [{ ...localStorage }, { ...sessionStorage }])]);
            assert.ok(!storage.includes('First line') && !storage.includes(password), 'the text or the password is kept in clear');
            await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#editor')!.setSelectionRange(3, 7));
            await page.reload();
            await waitForLocked(page);
            assert.equal(await page.isVisible('#lock-panel .key-file'), false);
            assert.equal(await page.isVisible('#changed-mark'), false);
            assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement).name), 'password');
            await page.fill('#lock-panel [name=password]', 'wrong');
            await page.keyboard.press('Enter');
            await page.waitForFunction(() => document.querySelector('#lock-panel .error')!.textContent === 'Invalid password!');
            await unlock(page, text);
            assert.equal(await page.isVisible('#changed-mark'), false);
            assert.deepEqual(await page.evaluate(() => { const { selectionStart, selectionEnd } = document.querySelector<HTMLTextAreaElement>('#editor')!; return [selectionStart, selectionEnd]; }), [3, 7]);
            // The note that is locked by the user stays locked
            await page.click('#lock-button');
            await waitForLocked(page);
            await page.reload();
            await waitForLocked(page);
            await unlock(page, text);
            await close(context);
        });

        test('shows the note after a restart, with a key file', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page, 'key.cnp', hashKeyFile(Buffer.from('key file')));
            await page.close();
            const next = await newPage(context);
            await waitForLocked(next, 'key.cnp');
            assert.equal(await next.isVisible('#lock-panel .key-file'), true);
            assert.equal(await next.getAttribute('#lock-panel .key-file input', 'placeholder'), 'Key file');
            await enterPassword(next, '#lock-panel');
            await next.waitForFunction(() => document.querySelector('#lock-panel .error')!.textContent === 'Select the key file of this note.');
            await unlock(next, text, true);
            // After the usual lock only the password is needed
            await next.click('#lock-button');
            await waitForLocked(next, 'key.cnp');
            assert.equal(await next.isVisible('#lock-panel .key-file'), false);
            await unlock(next, text);
            await close(context);
        });

        test('restores the changes that are not saved together with the note, and without a question', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            await page.fill('#editor', 'changed text');
            await page.click('#lock-button'); // the copy of the changes is made at once
            await waitForLocked(page);
            await page.close();
            const next = await newPage(context);
            await waitForLocked(next);
            assert.equal(await next.isVisible('#changed-mark'), true);
            await next.waitForTimeout(300);
            assert.equal(await next.isVisible('#restore-dialog'), false);
            await unlock(next, 'changed text');
            assert.equal(await next.isVisible('#changed-mark'), true);
            const download = next.waitForEvent('download');
            await next.click('#save-button');
            await download;
            await next.waitForFunction(() => document.querySelector('#state')!.textContent === 'Saved to Downloads');
            await waitForRecords(next, ([record]) => referenceDecrypt(record!.content, password, null) === 'changed text');
            await next.reload();
            await waitForLocked(next);
            assert.equal(await next.isVisible('#changed-mark'), false);
            await unlock(next, 'changed text');
            await close(context);
        });

        test('forgets the note when another one is started or opened', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            await page.reload();
            await waitForLocked(page);
            await page.click('#new-button'); // without the password
            assert.equal(await page.isVisible('#lock-panel'), false);
            await waitForRecords(page, (records) => records.length === 0);
            await page.reload();
            await assertEmpty(page);
            await openNote(page, 'first.cnp');
            await page.reload();
            await waitForLocked(page, 'first.cnp');
            await openNote(page, 'second.cnp');
            await waitForRecords(page, (records) => records.length === 1 && records[0]!.name === 'second.cnp');
            await page.reload();
            await waitForLocked(page, 'second.cnp');
            await close(context);
        });

        test('unsaved changes of the locked note are deleted only after a question', async () => {
            const context = await newContext();
            const page = await newPage(context);
            await openNote(page);
            await page.fill('#editor', 'changed text');
            await page.click('#lock-button');
            await waitForLocked(page);
            await page.close();
            const next = await newPage(context);
            await waitForLocked(next);
            await next.click('#new-button');
            assert.match((await next.textContent('#message-text'))!, /locked and has changes that are not saved/);
            await next.click('#message-dialog button:nth-child(1)');
            await waitForLocked(next);
            await next.click('#new-button');
            await next.click('#message-dialog button:nth-child(2)');
            await assertEmpty(next);
            await next.close();
            const last = await newPage(context);
            await assertEmpty(last);
            assert.equal(await last.isVisible('#restore-dialog'), false);
            await close(context);
        });

        test('windows do not mix their notes', async () => {
            const context = await newContext();
            const a = await newPage(context);
            await openNote(a, 'a.cnp', null, 'text a');
            const b = await newPage(context);
            await assertEmpty(b);
            await openNote(b, 'b.cnp', null, 'text b');
            await a.reload();
            await b.reload();
            await waitForLocked(a, 'a.cnp');
            await waitForLocked(b, 'b.cnp');
            await a.close();
            const last = (await getRecords(b)).find(({ name }) => name === 'b.cnp')!.id;
            await b.close();
            const slow = await newPage(context, '?action=new');
            // Browsers can finish the work of a closed page a moment later, so its note is still held, and it was the last one
            await slow.evaluate((id) => {
                localStorage.setItem('crypto-notepad-position', JSON.stringify({ id, start: 0, end: 0, top: 0 }));
                return new Promise<void>((resolve) => void navigator.locks.request(`crypto-notepad-note-${id}`, () => {
                    resolve();
                    return new Promise((release) => addEventListener('storage', () => setTimeout(release, 200), { once: true }));
                }));
            }, last);
            const c = await context.newPage();
            c.on('pageerror', (error) => problems.push(error.message));
            await c.addInitScript(() => localStorage.setItem('test-started', 'yes'));
            await c.goto(server.url);
            await waitForLocked(c, 'b.cnp'); // the last one
            await unlock(c, 'text b');
            const d = await newPage(context, '?action=new');
            await assertEmpty(d); // a new note is wanted
            const e = await newPage(context);
            await waitForLocked(e, 'a.cnp');
            await close(context);
        });

        test('the last note is not opened at startup until the user turns it on, but it stays after a reload', async () => {
            const context = await newContext(false, false);
            const first = await newPage(context);
            await openNote(first);
            await first.reload();
            await waitForLocked(first);
            await first.close();
            const second = await newPage(context);
            await assertEmpty(second);
            assert.equal((await getRecords(second)).length, 1, 'kept, a stopped tab can need it');
            await second.click('#settings-button');
            await openSection(second, 'files');
            assert.equal(await second.isChecked('#open-last'), false);
            await second.uncheck('#keep-note');
            await second.check('#open-last');
            assert.equal(await second.isChecked('#keep-note'), true, 'it is needed for the last note');
            await second.uncheck('#keep-note');
            await second.waitForFunction(() => !document.querySelector<HTMLInputElement>('#open-last')!.checked); // nothing to open
            await second.check('#open-last');
            await second.click('#settings-dialog .cancel');
            await openNote(second, 'second.cnp');
            await second.close();
            const third = await newPage(context);
            await waitForLocked(third, 'second.cnp');
            // A note that was closed long ago is deleted
            await third.evaluate(() => new Promise<void>((resolve) => {
                const request = indexedDB.open('crypto-notepad-opened');
                request.onsuccess = () => {
                    const { transaction } = request.result.transaction('notes', 'readwrite').objectStore('notes').put({ id: 'old', name: 'old.cnp', content: '', handle: null, used: Date.now() - 8 * 24 * 60 * 60 * 1000 });
                    transaction!.oncomplete = () => { request.result.close(); resolve(); };
                };
            }));
            await third.evaluate(() => localStorage.setItem('crypto-notepad-open-last', 'no')); // otherwise it is opened
            const fourth = await newPage(context);
            const records = await waitForRecords(fourth, (records) => !records.some(({ id }) => id === 'old'));
            assert.deepEqual(records.map(({ name }) => name), ['second.cnp']);
            await close(context);
        });

        test('the setting turns it off and deletes the kept notes', async () => {
            const context = await newContext();
            const closed = await newPage(context);
            await openNote(closed, 'closed.cnp');
            const page = await newPage(context);
            await assertEmpty(page);
            await openNote(page, 'open.cnp');
            await closed.close();
            assert.equal((await getRecords(page)).length, 2);
            assert.equal(await page.isChecked('#keep-note'), true, 'on by default');
            await page.click('#settings-button');
            await openSection(page, 'files');
            await page.uncheck('#keep-note');
            await page.click('#settings-dialog .cancel');
            await waitForRecords(page, (records) => records.length === 0);
            await page.reload();
            await assertEmpty(page);
            assert.equal(await page.isChecked('#keep-note'), false);
            const chooser = page.waitForEvent('filechooser');
            await page.click('#open-button');
            await (await chooser).setFiles({ name: 'note.cnp', mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(text, password, null)) });
            await enterPassword(page, '#open-dialog');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await page.waitForTimeout(300);
            assert.deepEqual(await getRecords(page), []);
            await page.click('#settings-button');
            await openSection(page, 'files');
            await page.check('#keep-note');
            await waitForRecords(page, (records) => records.length === 1); // the opened note at once
            // Also the notes of closed windows are deleted
            const other = await newPage(context);
            await openNote(other, 'other.cnp');
            await waitForRecords(page, (records) => records.length === 2);
            await other.close();
            await page.uncheck('#keep-note');
            await waitForRecords(page, (records) => records.length === 0);
            // A file with settings can't change it, because turning it off deletes unsaved text
            await openSection(page, 'all');
            const settings = page.waitForEvent('filechooser');
            await page.click('#import-settings');
            await (await settings).setFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from('{"app": "Crypto Notepad Web", "settings": {"keep-note": "yes", "keep-opened": "yes", "open-last": "yes"}}') });
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => localStorage.getItem('crypto-notepad-open-last') === 'yes');
            assert.equal(await page.isChecked('#keep-note'), false);
            await close(context);
        });

        test('the choice of the two old settings is used until the new one is changed', async () => {
            for (const old of ['keep-opened', 'keep-changes']) {
                const context = await newContext();
                const page = await newPage(context);
                await page.evaluate((old) => { localStorage.setItem(`crypto-notepad-${old}`, 'no'); }, old);
                await page.reload();
                const chooser = page.waitForEvent('filechooser');
                await page.click('#open-button');
                await (await chooser).setFiles({ name: 'note.cnp', mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(text, password, null)) });
                await enterPassword(page, '#open-dialog');
                await page.waitForSelector('#open-dialog', { state: 'hidden' });
                await page.fill('#editor', 'changed');
                const isDraft = old === 'keep-opened';
                const count = () => page.evaluate(async () => await Promise.all([['crypto-notepad-opened', 'notes'], ['crypto-notepad', 'drafts']].map(([base, store]) => new Promise<number>((resolve) => {
                    const request = indexedDB.open(base!);
                    request.onerror = () => resolve(-1);
                    request.onsuccess = () => {
                        const { result } = request;
                        if (!result.objectStoreNames.contains(store!)) { result.close(); resolve(0); return; }
                        const all = result.transaction(store!).objectStore(store!).count();
                        all.onsuccess = () => { result.close(); resolve(all.result); };
                    };
                }))));
                const expected = isDraft ? [0, 1] : [1, 0];
                for (let i = 0; i < 40 && String(await count()) !== String(expected); i++) {
                    await page.waitForTimeout(100);
                }
                assert.deepEqual(await count(), expected, old);
                await page.click('#settings-button');
                await openSection(page, 'files');
                assert.equal(await page.isChecked('#keep-note'), true, 'something is kept');
                await page.uncheck('#keep-note');
                for (let i = 0; i < 40 && String(await count()) !== '0,0'; i++) {
                    await page.waitForTimeout(100);
                }
                assert.deepEqual(await count(), [0, 0]);
                assert.deepEqual(await page.evaluate(() => ['keep-note', 'keep-opened', 'keep-changes'].map((name) => localStorage.getItem(`crypto-notepad-${name}`))), ['no', null, null]);
                await close(context);
            }
        });

        test('the last key file is remembered only if it is turned on', { skip: engine.name() !== 'chromium' }, async () => {
            const context = await newContext(true);
            const page = await newPage(context);
            const key = 'key file';
            await page.evaluate(async ([content, key]) => {
                await (window as any).writeTestFile(content);
                const stream = await (await (await navigator.storage.getDirectory()).getFileHandle('key.bin', { create: true })).createWritable();
                await stream.write(key!);
                await stream.close();
            }, [referenceEncrypt(text, password, hashKeyFile(Buffer.from(key))), key]);
            await context.addInitScript(() => {
                const openNote = window.showOpenFilePicker!;
                window.showOpenFilePicker = async () => document.querySelector('dialog[open], #lock-panel:not([hidden])') ? [await (await navigator.storage.getDirectory()).getFileHandle('key.bin')] : openNote();
            });
            await page.reload();
            const setOn = async (isOn: boolean) => {
                await page.click('#settings-button');
                await openSection(page, 'security');
                await page.setChecked('#keep-key-file', isOn);
                await page.click('#settings-dialog .cancel');
            };
            const getName = (form: string) => page.inputValue(`${form} .key-file input`);
            const startOpening = async () => {
                await page.click('#open-button');
                await page.waitForSelector('#open-dialog[open]');
                await page.waitForTimeout(200);
            };
            await page.click('#settings-button');
            await openSection(page, 'security');
            assert.equal(await page.isChecked('#keep-key-file'), false);
            await page.click('#settings-dialog .cancel');
            await setOn(true);
            await startOpening();
            assert.equal(await getName('#open-dialog'), '');
            await page.click('#open-dialog .select-key-file');
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#open-dialog .key-file input')!.value === 'key.bin');
            await page.click('#open-dialog .cancel');
            await startOpening();
            assert.equal(await getName('#open-dialog'), 'key.bin');
            await page.click('#open-dialog .clear-key-file');
            await page.fill('#open-dialog [name=password]', password);
            await page.click('#open-dialog .primary');
            await page.waitForFunction(() => document.querySelector('#open-dialog .error')!.textContent === 'Select the key file of this note.', undefined);
            await page.click('#open-dialog .cancel');
            await startOpening();
            await enterPassword(page, '#open-dialog');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await page.inputValue('#editor'), text);
            await waitForRecords(page, (records) => records.length === 1);
            // After a restart too, and only the name and the access are kept
            await page.reload();
            await waitForLocked(page);
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#lock-panel .key-file input')!.value === 'key.bin');
            await unlock(page, text);
            // The file has disappeared
            await page.reload();
            await waitForLocked(page);
            await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#lock-panel .key-file input')!.value === 'key.bin');
            await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('key.bin'));
            await enterPassword(page, '#lock-panel');
            await page.waitForFunction(() => document.querySelector('#lock-panel .error')!.textContent!.startsWith('Unable to read the key file "key.bin", select it again.'));
            assert.equal(await getName('#lock-panel'), '');
            await setOn(false);
            await setOn(true);
            await page.reload();
            await waitForLocked(page);
            await page.waitForTimeout(200);
            assert.equal(await getName('#lock-panel'), '', 'turning it off deletes it');
            await close(context);
        });

        test('the text is not lost if the first saving is interrupted', { skip: engine.name() !== 'chromium' }, async () => {
            const type = async (page: Page, text: string) => {
                await page.fill('#editor', text);
                await page.click('#save-button');
            };
            const startSaving = async (page: Page, text: string) => {
                await type(page, text);
                await page.fill('#new-password-dialog [name=password]', password);
                await page.fill('#new-password-dialog [name=confirmation]', password);
                await page.click('#new-password-dialog .primary');
            };
            const waitForState = (page: Page, state: string) => page.waitForFunction((state) => document.querySelector('#state')!.textContent === state, state);
            const countCopies = (page: Page) => page.evaluate(() => new Promise<number>((resolve) => {
                const request = indexedDB.open('crypto-notepad');
                request.onsuccess = () => {
                    const count = request.result.transaction('drafts').objectStore('drafts').count();
                    count.onsuccess = () => { request.result.close(); resolve(count.result); };
                };
            }));
            const waitForCopies = async (page: Page, expected: number) => {
                for (let i = 0; await countCopies(page) !== expected; i++) {
                    assert.ok(i < 100, `not ${expected} copies`);
                    await page.waitForTimeout(50);
                }
            };
            const readNew = (page: Page) => page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('new.cnp')).getFile()).text());
            const hang = {
                'while the place is selected': () => { window.showSaveFilePicker = () => { document.title = 'stopped'; return new Promise(() => undefined); }; },
                'before the text is written': () => { FileSystemFileHandle.prototype.createWritable = () => { document.title = 'stopped'; return new Promise(() => undefined); }; }
            };
            for (const [moment, stop] of Object.entries(hang)) {
                const context = await newContext(true);
                let page = await newPage(context);
                await page.evaluate(stop);
                await startSaving(page, text);
                await page.waitForFunction(() => document.title === 'stopped');
                await waitForCopies(page, 1);
                await page.close();
                page = await newPage(context);
                await page.waitForSelector('#restore-dialog[open]');
                if (moment === 'before the text is written') {
                    assert.equal(await readNew(page), '', 'the file is empty, as on Android');
                }
                await enterPassword(page, '#restore-dialog');
                await page.waitForSelector('#restore-dialog', { state: 'hidden' });
                assert.equal(await page.inputValue('#editor'), text, moment);
                await page.click('#save-button');
                await waitForState(page, 'Saved');
                assert.equal(referenceDecrypt(await readNew(page), password, null), text, moment);
                await waitForCopies(page, 0);
                // A changed note: there is one copy, and it is restored in the panel of the locked note
                await page.evaluate(stop);
                await page.evaluate(() => { FileSystemFileHandle.prototype.createWritable = () => { document.title = 'stopped'; return new Promise(() => undefined); }; });
                await type(page, 'changed');
                await page.waitForFunction(() => document.title === 'stopped');
                await waitForCopies(page, 1);
                await page.close();
                page = await newPage(context);
                await waitForLocked(page, 'new.cnp');
                await unlock(page, 'changed');
                await close(context);
            }

            const context = await newContext(true);
            const page = await newPage(context);
            // The system tells that the file is written, but it is empty
            await page.evaluate(() => {
                const prototype = FileSystemFileHandle.prototype as any;
                const { createWritable } = prototype;
                prototype.createWritable = async () => { prototype.createWritable = createWritable; return { write: async () => undefined, close: async () => undefined }; };
            });
            await startSaving(page, text);
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /not saved.*is empty/s);
            await waitForState(page, 'Not saved');
            await waitForCopies(page, 1);
            await page.click('#message-dialog .primary');
            await waitForState(page, 'Saved');
            assert.equal(referenceDecrypt(await readNew(page), password, null), text);
            await waitForCopies(page, 0);
            // The user has changed their mind: no copy with a password that is not used
            await page.click('#new-button');
            await page.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException('', 'AbortError'); }; });
            await startSaving(page, 'second');
            await waitForState(page, 'Not saved');
            await waitForCopies(page, 0);
            assert.equal(await page.inputValue('#editor'), 'second');
            // Turned off by the user: nothing is kept
            await page.click('#settings-button');
            await openSection(page, 'files');
            await page.uncheck('#keep-note');
            await page.click('#settings-dialog .cancel');
            await page.evaluate(() => { window.showSaveFilePicker = () => { document.title = 'stopped'; return new Promise(() => undefined); }; });
            await startSaving(page, 'second');
            await page.waitForFunction(() => document.title === 'stopped');
            assert.equal(await countCopies(page), 0);
            await close(context);
        });

        test('the note is saved even if the storage of the browser does not answer or fails', { skip: engine.name() !== 'chromium' }, async () => {
            for (const isSilent of [true, false]) {
                const context = await newContext(true);
                const page = await newPage(context);
                await page.waitForTimeout(300);
                await page.evaluate((isSilent) => {
                    IDBDatabase.prototype.transaction = (() => {
                        if (!isSilent) {
                            throw new DOMException('No storage', 'UnknownError');
                        }
                        return { objectStore: () => ({ put: () => ({}), delete: () => ({}), getAll: () => ({}) }) };
                    }) as any;
                }, isSilent);
                await page.fill('#editor', text);
                await page.click('#save-button');
                await page.fill('#new-password-dialog [name=password]', password);
                await page.fill('#new-password-dialog [name=confirmation]', password);
                await page.click('#new-password-dialog .primary');
                for (const expected of [text, 'changed']) {
                    await page.waitForFunction(() => document.querySelector<HTMLElement>('#changed-mark')!.hidden && !document.querySelector<HTMLButtonElement>('#save-button')!.disabled);
                    const saved = await page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('new.cnp')).getFile()).text());
                    assert.equal(referenceDecrypt(saved, password, null), expected);
                    if (expected === text) {
                        await page.fill('#editor', 'changed');
                        await page.click('#save-button');
                    }
                }
                assert.equal(await page.isVisible('#message-dialog'), false);
                await close(context);
            }
        });

        test('an empty file is explained', { skip: engine.name() !== 'chromium' }, async () => {
            const context = await newContext(true);
            const page = await newPage(context);
            await page.click('#open-button');
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /"note\.cnp" is empty, its saving was not finished/);
            await close(context);
        });

        test('works without a storage', async () => {
            const context = await newContext();
            await context.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: { open: () => { throw new Error('No storage'); } } }); });
            const page = await newPage(context);
            const chooser = page.waitForEvent('filechooser');
            await page.click('#open-button');
            await (await chooser).setFiles({ name: 'note.cnp', mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(text, password, null)) });
            await enterPassword(page, '#open-dialog');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            assert.equal(await page.isDisabled('#keep-note'), true);
            assert.equal(await page.isVisible('#message-dialog'), false);
            await page.reload();
            await assertEmpty(page);
            await close(context);
        });

        test('reads the file again and saves to it', { skip: engine.name() !== 'chromium' }, async () => {
            const context = await newContext(true);
            const page = await newPage(context);
            const write = (content: string) => page.evaluate((content) => (window as any).writeTestFile(content), content);
            const read = () => page.evaluate(() => (window as any).readTestFile()) as Promise<string>;
            const waitForState = (state: string) => page.waitForFunction((state) => document.querySelector('#state')!.textContent === state && !document.querySelector<HTMLButtonElement>('#open-button')!.disabled, state);
            await write(referenceEncrypt(text, password, null));
            await page.click('#open-button');
            await enterPassword(page, '#open-dialog');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
            await waitForRecords(page, ([record]) => record?.handle !== null && record !== undefined);

            // Changed by another program while the app was closed
            await write(referenceEncrypt('from another program', password, null));
            await page.reload();
            await waitForLocked(page);
            await unlock(page, 'from another program');
            await waitForState('Ready');
            assert.equal(await page.isVisible('#changed-mark'), false);
            await page.fill('#editor', 'saved after a reload');
            await page.click('#save-button');
            await waitForState('Saved');
            assert.equal(referenceDecrypt(await read(), password, null), 'saved after a reload');

            // The user doesn't allow the access: the copy is used, and the browser asks again when the note is saved
            await page.evaluate(() => (window as any).writeTestFile('other'));
            await page.reload();
            await waitForLocked(page);
            await page.evaluate(() => { FileSystemFileHandle.prototype.requestPermission = async () => 'denied'; });
            await unlock(page, 'saved after a reload');
            await waitForState('Opened from the copy in the browser');
            await page.evaluate(() => { FileSystemFileHandle.prototype.requestPermission = async () => 'granted'; });
            await page.click('#save-button');
            await page.waitForFunction(() => document.querySelector('#message-text')!.textContent!.includes('was changed by another program'));
            await page.click('#message-dialog button:nth-child(1)');

            // The file is not a note any more, then it is deleted. The last text is not lost
            for (const [message, prepare] of [['is not a note any more', 'writeTestFile'], ['was moved or deleted', 'removeTestFile']] as const) {
                if (prepare === 'removeTestFile') {
                    await write(referenceEncrypt('before deleting', password, null));
                    await page.click('#open-button');
                    await page.click('#message-dialog button:nth-child(2)');
                    await enterPassword(page, '#open-dialog');
                    await page.waitForSelector('#open-dialog', { state: 'hidden' });
                    await waitForRecords(page, ([record]) => record !== undefined && referenceDecrypt(record.content, password, null) === 'before deleting');
                }
                await page.evaluate((name) => (window as any)[name]('not a note'), prepare);
                await page.reload();
                await waitForLocked(page);
                await unlock(page, prepare === 'removeTestFile' ? 'before deleting' : 'saved after a reload');
                await page.waitForFunction((message) => document.querySelector('#message-text')!.textContent!.includes(message), message);
                await page.click('#message-dialog .primary');
                assert.equal(await page.isVisible('#changed-mark'), true);
            }
            await page.click('#save-button');
            await waitForState('Saved');
            assert.equal(await page.textContent('#file-name'), 'new.cnp');
            await close(context);
        });
    });
}
