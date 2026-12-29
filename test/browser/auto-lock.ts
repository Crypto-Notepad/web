import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Browser, BrowserType, Page } from 'playwright';
import { referenceEncrypt } from '../reference.ts';
import { startServer } from './server.ts';
import { openSection } from './settings.ts';

const password = 'Їжак 1';
const secret = 'secret text 4711';
// Warnings of WebKit
const expectedWarnings = ['AES-CBC and AES-CTR do not provide authentication by default', 'Viewport argument key "interactive-widget" not recognized'];

interface Options {
    idle?: string;
    hidden?: string;
    hide?: string;
    clipboard?: string;
    /** The clipboard of the test: the written texts are collected, and the browser can refuse the writing */
    fakeClipboard?: boolean;
}

/** Auto lock and clearing the clipboard, the same tests in every browser */
export function testAutoLock(engine: BrowserType): void {
    describe(`${engine.name()} auto lock`, { concurrency: false }, () => {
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

        async function openApp(options: Options = {}): Promise<Page> {
            const context = await browser.newContext();
            context.setDefaultTimeout(10_000);
            await context.addInitScript((options) => {
                Reflect.deleteProperty(window, 'showOpenFilePicker');
                Reflect.deleteProperty(window, 'showSaveFilePicker');
                if (!sessionStorage.getItem('started')) { // the settings are not changed by a reload
                    sessionStorage.setItem('started', 'yes');
                    localStorage.setItem('crypto-notepad-check-updates', 'no');
                    for (const [name, value] of [['lock-idle', options.idle], ['lock-hidden', options.hidden], ['hide-text', options.hide], ['clipboard-clear', options.clipboard]]) {
                        if (value !== undefined) {
                            localStorage.setItem(`crypto-notepad-${name}`, value);
                        }
                    }
                }
                if (options.fakeClipboard) {
                    const writes: string[] = [];
                    Object.assign(window, { writes, refuse: false });
                    Object.defineProperty(navigator, 'clipboard', {
                        configurable: true,
                        value: { writeText: async (text: string) => {
                            if ((window as any).refuse) throw new DOMException('Not allowed', 'NotAllowedError');
                            writes.push(text);
                        } }
                    });
                }
            }, options);
            await context.clock.install({ time: Date.now() });
            const page = await context.newPage();
            page.on('console', (message) => { if (['error', 'warning'].includes(message.type()) && !expectedWarnings.some((text) => message.text().startsWith(text))) problems.push(message.text()); });
            page.on('pageerror', (error) => problems.push(error.message));
            page.on('request', (request) => { if (!/^(blob|data|file):/.test(request.url()) && !request.url().startsWith(server.url)) problems.push(`request to ${request.url()}`); });
            await page.goto(server.url);
            return page;
        }

        async function close(page: Page) {
            await page.context().close();
            assert.deepEqual(problems.splice(0), []);
        }

        /** Opens a note that has a password */
        async function openNote(page: Page, text = 'saved text') {
            const chooser = page.waitForEvent('filechooser');
            await page.click('#open-button');
            await (await chooser).setFiles({ name: 'note.cnp', mimeType: 'application/octet-stream', buffer: Buffer.from(referenceEncrypt(text, password, null)) });
            await page.fill('#open-dialog [name=password]', password);
            await page.click('#open-dialog .primary');
            await page.waitForSelector('#open-dialog', { state: 'hidden' });
        }

        /** The same as when a page goes to the background */
        const setHidden = (page: Page, hidden: boolean) => page.evaluate((hidden) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
            document.dispatchEvent(new Event('visibilitychange'));
        }, hidden);

        const isLocked = (page: Page) => page.isVisible('#lock-panel');
        const waitLocked = (page: Page) => page.waitForSelector('#lock-panel');
        const getWrites = (page: Page) => page.evaluate(() => (window as any).writes as string[]);
        const isCovered = (page: Page) => page.evaluate(() => document.documentElement.dataset.concealed ?? null);
        const editorOpacity = (page: Page) => page.evaluate(() => getComputedStyle(document.querySelector('main')!).opacity);

        async function unlock(page: Page) {
            await page.fill('#lock-panel [name=password]', password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('#lock-panel', { state: 'hidden' });
        }

        test('by default only the text is hidden in the background, nothing is locked', async () => {
            const page = await openApp();
            await openNote(page, secret);
            assert.equal(await page.inputValue('#lock-idle'), '0');
            assert.equal(await page.inputValue('#lock-hidden'), 'off');
            assert.equal(await page.inputValue('#clipboard-clear'), '0');
            assert.equal(await page.isChecked('#hide-text'), true);
            await page.evaluate(() => (document.querySelector('#settings-dialog') as HTMLDialogElement).showModal()); // the options are in the page
            await page.click('#settings-dialog .cancel');
            await setHidden(page, true);
            assert.equal(await isCovered(page), 'hidden');
            assert.equal(await editorOpacity(page), '0');
            await page.context().clock.fastForward('10:00:00');
            await setHidden(page, false);
            assert.equal(await isCovered(page), null);
            assert.equal(await editorOpacity(page), '1');
            assert.equal(await isLocked(page), false);
            assert.equal(await page.inputValue('#editor'), secret);
            await close(page);
        });

        test('the text is not hidden if it is turned off', async () => {
            const page = await openApp({ hide: 'no' });
            await openNote(page);
            await setHidden(page, true);
            assert.equal(await isCovered(page), null);
            await close(page);
        });

        test('locks after the time without activity, and keeps the changes', async () => {
            const page = await openApp({ idle: '1' });
            await openNote(page);
            await page.fill('#editor', secret);
            const clock = page.context().clock;
            await clock.fastForward(50_000);
            await page.mouse.move(100, 100); // the time starts again
            await clock.fastForward(50_000);
            assert.equal(await isLocked(page), false);
            await clock.fastForward(20_000);
            await waitLocked(page);
            assert.equal(await page.inputValue('#editor'), '');
            assert.ok(!(await page.content()).includes(secret));
            assert.equal(await page.isVisible('#changed-mark'), true);
            assert.equal(await isCovered(page), null);
            await unlock(page);
            assert.equal(await page.inputValue('#editor'), `${secret}`);
            assert.equal(await page.isVisible('#changed-mark'), true);
            // The time is counted again after the unlocking
            await clock.fastForward(30_000);
            assert.equal(await isLocked(page), false);
            await close(page);
        });

        test('locks when the page is hidden: at once', async () => {
            const page = await openApp({ hidden: '0' });
            await openNote(page);
            await page.fill('#editor', secret);
            await setHidden(page, true);
            assert.equal(await isCovered(page), 'locking', 'the page is empty at once');
            await waitLocked(page);
            await setHidden(page, false);
            assert.equal(await isLocked(page), true);
            assert.equal(await isCovered(page), null);
            assert.ok(!(await page.content()).includes(secret));
            await unlock(page);
            assert.equal(await page.inputValue('#editor'), secret);
            await close(page);
        });

        test('locks when the page is hidden: after the time', async () => {
            const page = await openApp({ hidden: '60' });
            await openNote(page, secret);
            const clock = page.context().clock;
            await setHidden(page, true);
            await clock.fastForward(40_000);
            assert.equal(await isLocked(page), false);
            await setHidden(page, false); // the user came back in time
            await clock.fastForward(40_000);
            assert.equal(await isLocked(page), false);
            await setHidden(page, true);
            await clock.fastForward(30_000);
            assert.equal(await isLocked(page), false);
            await clock.fastForward(40_000);
            await waitLocked(page);
            await close(page);
        });

        test('checks the time when the page is shown, and the text is not visible even for a moment', async () => {
            // The timers did not work, as on a phone: only the clock moved
            for (const setting of [{ hidden: '60' }, { idle: '5' }]) {
                const page = await openApp(setting);
                await openNote(page, secret);
                await page.evaluate(() => {
                    // This listener works after the one of the app, before the page is painted
                    const seen: (string | null)[] = [];
                    Object.assign(window, { seen });
                    document.addEventListener('visibilitychange', () => seen.push(`${document.documentElement.dataset.concealed ?? null}:${getComputedStyle(document.querySelector('main')!).opacity}`));
                });
                await setHidden(page, true);
                await page.context().clock.setSystemTime(Date.now() + 10 * 60_000);
                assert.equal(await isLocked(page), false);
                await setHidden(page, false);
                assert.deepEqual(await page.evaluate(() => (window as any).seen), ['hidden:0', 'locking:0'], 'covered all the time');
                await waitLocked(page);
                assert.ok(!(await page.content()).includes(secret));
                await close(page);
            }
        });

        test('does not lock a note that has no password, and tells about it', async () => {
            const page = await openApp({ idle: '1', hidden: '0' });
            await page.fill('#editor', secret);
            await page.context().clock.fastForward(90_000);
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Not locked, the note has no password');
            assert.equal(await isLocked(page), false);
            assert.equal(await page.inputValue('#editor'), secret);
            await setHidden(page, true);
            assert.equal(await isCovered(page), 'hidden', 'the text is still hidden in the background');
            await setHidden(page, false);
            assert.equal(await page.inputValue('#editor'), secret);
            await close(page);
        });

        test('does nothing for an empty new note and for a locked note', async () => {
            const page = await openApp({ idle: '1', hidden: '0' });
            await page.context().clock.fastForward(90_000);
            assert.equal(await page.textContent('#state'), 'Ready');
            await openNote(page);
            await page.click('#lock-button');
            await waitLocked(page);
            await page.context().clock.fastForward(90_000);
            await setHidden(page, true);
            await setHidden(page, false);
            assert.equal(await page.textContent('#state'), 'Locked');
            await close(page);
        });

        test('closes the windows, the generated passwords and the search panel', async () => {
            const page = await openApp({ idle: '1' });
            await openNote(page);
            await page.fill('#editor', secret);
            await page.keyboard.press('ControlOrMeta+f');
            await page.fill('#find-input', 'findme');
            // A window that is waiting for an answer is canceled, the text is not lost
            await page.click('#new-button');
            await page.waitForSelector('#message-dialog[open]');
            await page.context().clock.fastForward(70_000);
            await waitLocked(page);
            assert.equal(await page.locator('dialog[open]').count(), 0);
            assert.equal(await page.isVisible('#find-panel'), false);
            await unlock(page);
            assert.equal(await page.inputValue('#editor'), secret);

            await page.keyboard.press('ControlOrMeta+p');
            await page.waitForSelector('#generator-dialog[open]');
            const passwords = await page.$$eval('#generator-list li', (items) => items.map((item) => item.textContent!));
            assert.ok(passwords.length > 0);
            await page.context().clock.fastForward(70_000);
            await waitLocked(page);
            assert.equal(await page.locator('dialog[open]').count(), 0);
            assert.equal(await page.locator('#generator-list li').count(), 0);
            const html = await page.content();
            assert.ok(passwords.every((item) => !html.includes(item)));

            // A password that is typed in a window is not left in it
            await unlock(page);
            await page.click('#password-button');
            await page.fill('#change-password-dialog [name=password]', 'typed 8265');
            await page.context().clock.fastForward(70_000);
            await waitLocked(page);
            assert.ok(!(await page.content()).includes('typed 8265'));
            assert.equal(await page.evaluate(() => [...document.querySelectorAll('input')].some((input) => input.value.includes('typed 8265'))), false);
            await close(page);
        });

        test('an error does not lose the text and is not repeated at once', async () => {
            const page = await openApp({ idle: '1' });
            await openNote(page);
            await page.fill('#editor', secret);
            await page.evaluate(() => { Object.assign(window, { realWorker: Worker, Worker: function () { throw new Error('No workers'); } }); });
            const clock = page.context().clock;
            await clock.fastForward(70_000);
            await page.waitForSelector('#message-dialog[open]');
            assert.match((await page.textContent('#message-text'))!, /Unable to lock the note:\nNo workers/);
            assert.equal(await isCovered(page), null, 'the message is visible');
            assert.equal(await page.textContent('#state'), 'Not locked');
            await page.click('#message-dialog .primary');
            assert.equal(await page.inputValue('#editor'), secret);
            assert.equal(await page.isEnabled('#lock-button'), true, 'the commands work again');
            await clock.fastForward(30_000);
            assert.equal(await page.locator('dialog[open]').count(), 0, 'the next try is later');
            await page.evaluate(() => { Object.assign(window, { Worker: (window as any).realWorker }); });
            await clock.fastForward(120_000);
            await waitLocked(page);
            await unlock(page);
            assert.equal(await page.inputValue('#editor'), secret);
            await close(page);
        });

        test('a window of the system does not lock the note, even if it hides the page', async () => {
            const page = await openApp({ hidden: '0', idle: '1' });
            await openNote(page, secret);
            const chooser = page.waitForEvent('filechooser');
            await page.click('#open-button');
            await chooser; // the window is open
            await setHidden(page, true);
            await page.context().clock.fastForward(90_000);
            await setHidden(page, false);
            assert.equal(await isLocked(page), false);
            assert.equal(await page.inputValue('#editor'), secret);
            await close(page);
        });

        test('the settings are remembered', async () => {
            const page = await openApp();
            await page.click('#settings-button');
            await openSection(page, 'security');
            await page.selectOption('#lock-idle', '15');
            await page.selectOption('#lock-hidden', '300');
            await page.selectOption('#clipboard-clear', '30');
            await page.uncheck('#hide-text');
            await page.reload();
            assert.equal(await page.inputValue('#lock-idle'), '15');
            assert.equal(await page.inputValue('#lock-hidden'), '300');
            assert.equal(await page.inputValue('#clipboard-clear'), '30');
            assert.equal(await page.isChecked('#hide-text'), false);
            await close(page);
        });

        test('a wrong stored setting is the default one', async () => {
            const page = await openApp({ idle: 'abc', hidden: '-5', clipboard: '1e9', hide: 'maybe' });
            assert.equal(await page.inputValue('#lock-idle'), '0');
            assert.equal(await page.inputValue('#lock-hidden'), 'off');
            assert.equal(await page.inputValue('#clipboard-clear'), '0');
            assert.equal(await page.isChecked('#hide-text'), true);
            await close(page);
        });

        test('Reset to Defaults returns all settings after a question, and does not touch the note', async () => {
            const page = await openApp();
            await page.fill('#editor', secret);
            await page.click('#settings-button');
            await openSection(page, 'general');
            await page.selectOption('#theme-select', 'dark');
            await openSection(page, 'security');
            await page.selectOption('#lock-idle', '15');
            await page.selectOption('#lock-hidden', '60');
            await page.selectOption('#clipboard-clear', '30');
            await page.uncheck('#hide-text');
            await openSection(page, 'about');
            await page.check('#check-updates');
            await page.evaluate(() => localStorage.setItem('crypto-notepad-generator', '{"length":40}'));
            await page.click('#reset-settings');
            assert.equal(await page.textContent('#message-text'), 'Reset all settings?');
            await page.click('#message-dialog button:not(.primary)');
            assert.equal(await page.inputValue('#lock-idle'), '15');
            await page.click('#reset-settings');
            await page.click('#message-dialog .primary');
            await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('#lock-idle')!.value === '0');
            assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLSelectElement>('#theme-select, #lock-idle, #lock-hidden, #clipboard-clear')].map((select) => select.value)), ['system', '0', 'off', '0']);
            assert.equal(await page.isChecked('#hide-text'), true);
            assert.equal(await page.isChecked('#check-updates'), false);
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
            // Only the answer about the updates stays, so the question of the first start is not asked again
            assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).sort()), ['crypto-notepad-check-updates']);
            assert.equal(await page.evaluate(() => localStorage.getItem('crypto-notepad-check-updates')), 'no');
            await page.click('#settings-dialog .cancel');
            assert.equal(await page.inputValue('#editor'), secret);
            assert.equal(await page.isVisible('#changed-mark'), true);
            await close(page);
        });

        async function copyPassword(page: Page) {
            await page.keyboard.press('ControlOrMeta+p');
            await page.waitForSelector('#generator-dialog[open]');
            await page.click('#generator-copy');
            await page.waitForFunction(() => document.querySelector('#generator-copy')!.textContent === 'Copied');
            return (await getWrites(page)).at(-1)!;
        }

        test('clears the clipboard after the time, only the last copy', async () => {
            const page = await openApp({ clipboard: '10', fakeClipboard: true });
            const clock = page.context().clock;
            const first = await copyPassword(page);
            await clock.fastForward(6000);
            await page.click('#generator-generate');
            await page.click('#generator-copy-all'); // a newer copy: the time starts again
            assert.equal((await getWrites(page)).length, 2);
            await clock.fastForward(6000);
            assert.equal((await getWrites(page)).length, 2, 'the first copy is not cleared');
            await clock.fastForward(6000);
            const writes = await getWrites(page);
            assert.equal(writes.length, 3);
            assert.equal(writes[0], first);
            assert.equal(writes[2], '');
            assert.equal(await page.textContent('#state'), 'Clipboard cleared');
            await clock.fastForward(60_000);
            assert.equal((await getWrites(page)).length, 3, 'it is cleared once');
            await close(page);
        });

        test('does not clear the clipboard if it is off', async () => {
            const page = await openApp({ fakeClipboard: true });
            await copyPassword(page);
            await page.context().clock.fastForward(10 * 60_000);
            assert.equal((await getWrites(page)).length, 1);
            await close(page);
        });

        test('clears the text copied from the note, but not an empty copy', async () => {
            const page = await openApp({ clipboard: '10', fakeClipboard: true });
            await page.fill('#editor', 'some text');
            await page.focus('#editor');
            await page.keyboard.press('ControlOrMeta+c'); // nothing is selected
            await page.context().clock.fastForward(20_000);
            assert.deepEqual(await getWrites(page), []);
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.press('ControlOrMeta+c');
            await page.context().clock.fastForward(11_000);
            assert.deepEqual(await getWrites(page), ['']);
            await close(page);
        });

        test('waits for the page if it is in the background, or if the browser refuses', async () => {
            const page = await openApp({ clipboard: '10', fakeClipboard: true });
            const clock = page.context().clock;
            await copyPassword(page);
            await page.keyboard.press('Escape');
            await setHidden(page, true);
            await clock.fastForward(20_000);
            assert.equal((await getWrites(page)).length, 1, 'the page is not active');
            await page.evaluate(() => { (window as any).refuse = true; });
            await setHidden(page, false);
            assert.equal((await getWrites(page)).length, 1, 'the browser refuses');
            await page.evaluate(() => { (window as any).refuse = false; });
            await page.mouse.click(200, 300); // a tap is a permission in some browsers
            await page.waitForFunction(() => (window as any).writes.length === 2);
            assert.equal((await getWrites(page))[1], '');
            await close(page);
        });
    });
}
