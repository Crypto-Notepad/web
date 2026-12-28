import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import type { Browser, BrowserContextOptions, BrowserType, Page } from 'playwright';
import { referenceDecrypt } from '../reference.ts';
import { startServer } from './server.ts';

const words = readFileSync(new URL('../../src/words.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
const special = '!@#$%^&*';
// Warnings of WebKit
const expectedWarnings = ['AES-CBC and AES-CTR do not provide authentication by default', 'Viewport argument key "interactive-widget" not recognized'];

/** The password generator, the same tests in every browser */
export function testGenerator(engine: BrowserType): void {
    describe(`${engine.name()} password generator`, { concurrency: false }, () => {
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

        /** Only the passwords that are copied are collected, because browsers don't let tests read the clipboard */
        async function openApp(options: BrowserContextOptions = {}, clipboardWorks = true): Promise<Page> {
            const context = await browser.newContext(options);
            context.setDefaultTimeout(10_000);
            await context.addInitScript((clipboardWorks) => {
                Reflect.deleteProperty(window, 'showOpenFilePicker');
                Reflect.deleteProperty(window, 'showSaveFilePicker');
                if (!localStorage.getItem('crypto-notepad-check-updates')) {
                    localStorage.setItem('crypto-notepad-check-updates', 'no');
                }
                localStorage.setItem('crypto-notepad-download-info', 'shown');
                const copied: string[] = [];
                Object.assign(window, { copied });
                Object.defineProperty(navigator, 'clipboard', {
                    configurable: true,
                    value: { writeText: async (text: string) => { if (!clipboardWorks) throw new DOMException('Not allowed', 'NotAllowedError'); copied.push(text); } }
                });
                if (!clipboardWorks) {
                    document.execCommand = (command: string) => {
                        copied.push(...[...document.querySelectorAll<HTMLTextAreaElement>('.clipboard-helper')].map((field) => `${command}:${field.value.slice(field.selectionStart, field.selectionEnd)}`));
                        return true;
                    };
                }
            }, clipboardWorks);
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

        const getPasswords = (page: Page) => page.$$eval('#generator-list li', (items) => items.map((item) => item.textContent!));
        const getCopied = (page: Page) => page.evaluate(() => (window as any).copied as string[]);
        const getSelected = (page: Page) => page.textContent('#generator-list li[aria-selected=true]');
        const getStrength = (page: Page) => page.textContent('#generator-strength');
        const toggle = (page: Page, name: string) => page.click(`#generator-dialog [name=${name}]`);
        const setNumber = (page: Page, name: string, value: string) => page.fill(`#generator-dialog [name=${name}]`, value);
        const waitForValue = (page: Page, selector: string, value: string) => page.waitForFunction(([selector, value]) => document.querySelector<HTMLInputElement>(selector)!.value === value, [selector, value] as const);
        const showAllPasswords = (page: Page) => page.waitForFunction(() => document.querySelectorAll('#generator-list li').length > 0);

        async function openGenerator(page: Page) {
            await page.click('#generator-button');
            await page.waitForSelector('#generator-dialog[open]');
            await showAllPasswords(page);
        }

        test('makes passwords by the settings', async () => {
            const page = await openApp();
            await openGenerator(page);
            let passwords = await getPasswords(page);
            assert.equal(passwords.length, 10);
            assert.ok(passwords.every((password) => password.length === 40 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && [...special].some((c) => password.includes(c))));
            assert.ok(passwords.every((password) => !/[Il1|O0o]/.test(password)), 'similar characters are not used by default');
            assert.match((await getStrength(page))!, /^Strength: very strong \(\d+ bits\)$/);
            assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2', 'a field would show the keyboard of a phone');

            await toggle(page, 'special');
            await toggle(page, 'avoidSimilar');
            await setNumber(page, 'length', '12');
            await setNumber(page, 'count', '3');
            await toggle(page, 'uppercase');
            await toggle(page, 'lowercase');
            await setNumber(page, 'minDigits', '5');
            passwords = await getPasswords(page);
            assert.equal(passwords.length, 3);
            assert.ok(passwords.every((password) => /^\d{12}$/.test(password)), 'only digits are selected');
            await toggle(page, 'lowercase');
            await toggle(page, 'uppercase');
            passwords = await getPasswords(page);
            assert.ok(passwords.every((password) => password.length === 12 && /[A-Z]/.test(password) && /[a-z]/.test(password) && password.replace(/\D/g, '').length >= 5 && ![...special].some((c) => password.includes(c))));

            // The first one is selected, the others are chosen with the keys and the mouse
            assert.equal(await getSelected(page), passwords[0]);
            await page.focus('#generator-list');
            await page.keyboard.press('ArrowDown');
            assert.equal(await getSelected(page), passwords[1]);
            await page.keyboard.press('End');
            assert.equal(await getSelected(page), passwords[2]);
            await page.click('#generator-list li:nth-child(1)');
            assert.equal(await getSelected(page), passwords[0]);
            await page.click('#generator-list li:nth-child(2)');
            await page.click('#generator-copy');
            assert.deepEqual(await getCopied(page), [passwords[1]]);
            assert.equal(await page.textContent('#generator-copy'), 'Copied');
            await page.click('#generator-copy-all');
            assert.deepEqual((await getCopied(page)).at(-1), passwords.join('\n'));
            await page.waitForFunction(() => document.querySelector('#generator-copy')!.textContent === 'Copy');
            await page.focus('#generator-list');
            await page.keyboard.press('ControlOrMeta+c');
            assert.equal((await getCopied(page)).at(-1), passwords[1]);
            await page.click('#generator-generate');
            assert.notDeepEqual(await getPasswords(page), passwords);
            assert.equal(await page.isVisible('#generator-use'), false, 'Use password is only for the windows where a password is set');
            await page.keyboard.press('Escape');
            await page.waitForSelector('#generator-dialog', { state: 'hidden' });
            await close(page);
        });

        test('remembers the settings, but never the passwords', async () => {
            const page = await openApp();
            await openGenerator(page);
            await toggle(page, 'special');
            await setNumber(page, 'length', '17');
            await setNumber(page, 'count', '4');
            await page.click('#generator-dialog label:has([value=passphrase])');
            await setNumber(page, 'words', '7');
            await page.fill('#generator-dialog [name=separator]', '+');
            await toggle(page, 'capitalize');
            const secrets = await getPasswords(page);
            await page.click('#generator-dialog label:has([value=password])');
            secrets.push(...await getPasswords(page));
            await page.click('#generator-dialog label:has([value=passphrase])');
            assert.ok(secrets.length > 5);
            await page.click('#generator-dialog .cancel');
            // Nothing from the lists is left on the page or in the storages
            assert.equal(await page.locator('#generator-list li').count(), 0);
            const html = await page.content();
            const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
            for (const secret of secrets) {
                assert.ok(!html.includes(secret) && !storage.includes(secret), 'a password is kept');
            }
            assert.ok(storage.includes('crypto-notepad-generator'));

            await page.reload();
            await page.keyboard.press('ControlOrMeta+p');
            await page.waitForSelector('#generator-dialog[open]');
            assert.equal(await page.isChecked('[value=passphrase]'), true);
            assert.equal(await page.inputValue('#generator-dialog [name=words]'), '7');
            assert.equal(await page.inputValue('#generator-dialog [name=separator]'), '+');
            assert.equal(await page.isChecked('#generator-dialog [name=capitalize]'), true);
            assert.equal(await page.inputValue('#generator-dialog [name=count]'), '4');
            assert.equal((await getPasswords(page)).length, 4);
            await page.click('#generator-dialog label:has([value=password])');
            assert.equal(await page.inputValue('#generator-dialog [name=length]'), '17');
            assert.equal(await page.isChecked('#generator-dialog [name=special]'), false);
            assert.equal(await page.isChecked('#generator-dialog [name=uppercase]'), true);
            await close(page);
        });

        test('uses wrong values only after they are made right', async () => {
            const page = await openApp();
            await openGenerator(page);
            // Every type is removed
            for (const name of ['uppercase', 'lowercase', 'digits', 'special']) {
                await toggle(page, name);
            }
            assert.equal(await getStrength(page), 'Select at least one type of characters');
            assert.equal(await page.locator('#generator-list li').count(), 0);
            for (const button of ['generate', 'copy', 'copy-all']) {
                assert.equal(await page.isDisabled(`#generator-${button}`), true, button);
            }
            await toggle(page, 'digits');
            await toggle(page, 'special');
            assert.equal(await page.isDisabled('#generator-dialog [name=minDigits]'), false);
            await toggle(page, 'digits');
            assert.equal(await page.isDisabled('#generator-dialog [name=minDigits]'), true);
            await toggle(page, 'digits');
            await setNumber(page, 'minDigits', '20');
            await setNumber(page, 'minSpecial', '20');
            await setNumber(page, 'length', '39');
            assert.equal(await getStrength(page), 'The length is too short');
            await setNumber(page, 'length', '42');
            assert.match((await getStrength(page))!, /^Strength: /);
            // Numbers out of the limits are moved to them when the field is left
            for (const [name, typed, used] of [['length', '3', '4'], ['length', '300', '256'], ['length', '', '256'], ['length', '1.5', '256'], ['count', '0', '1'], ['count', '5000', '1000'], ['minDigits', '99', '20'], ['minSpecial', '-4', '1']]) {
                await page.fill(`#generator-dialog [name=${name}]`, typed);
                await page.press(`#generator-dialog [name=${name}]`, 'Tab');
                assert.equal(await page.inputValue(`#generator-dialog [name=${name}]`), used, `${name} ${typed}`);
            }
            assert.equal((await getPasswords(page)).length, 1000);
            assert.ok((await getPasswords(page)).every((password) => password.length === 256));
            await setNumber(page, 'count', '2');
            await page.click('#generator-dialog label:has([value=passphrase])');
            for (const [typed, used] of [['2', '3'], ['21', '20']]) {
                await page.fill('#generator-dialog [name=words]', typed);
                await page.press('#generator-dialog [name=words]', 'Tab');
                assert.equal(await page.inputValue('#generator-dialog [name=words]'), used);
            }
            assert.equal(await page.getAttribute('#generator-dialog [name=separator]', 'maxlength'), '5');
            await close(page);
        });

        test('makes passphrases', async () => {
            const page = await openApp();
            await openGenerator(page);
            await page.click('#generator-dialog label:has([value=passphrase])');
            assert.equal(await page.isVisible('#generator-dialog [name=words]'), true);
            assert.equal(await page.isVisible('#generator-dialog [name=length]'), false);
            let phrases = await getPasswords(page);
            assert.equal(phrases.length, 10);
            assert.equal(await getStrength(page), 'Strength: strong (77 bits)');
            assert.ok(phrases.every((phrase) => phrase.length > 10 && /^[a-z-]+$/.test(phrase)));
            await page.fill('#generator-dialog [name=separator]', ' ');
            await setNumber(page, 'words', '4');
            await toggle(page, 'capitalize');
            await toggle(page, 'addDigit');
            assert.equal(await getStrength(page), 'Strength: medium (57 bits)');
            phrases = await getPasswords(page);
            for (const phrase of phrases) {
                const parts = phrase.split(' ');
                assert.equal(parts.length, 4, phrase);
                assert.equal(phrase.replace(/\D/g, '').length, 1, phrase);
                assert.ok(parts.every((part) => words.includes(part.replace(/\d$/, '').replace(/^./, (c) => c.toLowerCase())) && /^[A-Z]/.test(part)), phrase);
            }
            await close(page);
        });

        test('copies in browsers that don\'t give access to the clipboard', async () => {
            const page = await openApp({}, false);
            await openGenerator(page);
            await page.click('#generator-copy');
            assert.deepEqual(await getCopied(page), [`copy:${await getSelected(page)}`]);
            assert.equal(await page.textContent('#generator-copy'), 'Copied');
            assert.equal(await page.locator('.clipboard-helper').count(), 0);
            await close(page);
        });

        test('sets a password of a new note', async () => {
            const page = await openApp();
            await page.fill('#editor', 'secret text');
            await page.click('#save-button');
            await page.fill('#new-password-dialog [name=password]', 'own');
            await page.click('#new-password-dialog .generate-password');
            await page.waitForSelector('#generator-dialog[open]');
            await showAllPasswords(page);
            assert.equal(await page.textContent('#generator-dialog .cancel'), 'Cancel');
            // Cancel and Escape leave the fields as they are
            await page.click('#generator-dialog .cancel');
            assert.equal(await page.inputValue('#new-password-dialog [name=password]'), 'own');
            assert.equal(await page.evaluate(() => document.activeElement?.className), 'generate-password');
            await page.click('#new-password-dialog .generate-password');
            await page.keyboard.press('Escape');
            assert.equal(await page.inputValue('#new-password-dialog [name=password]'), 'own');
            assert.equal(await page.isVisible('#new-password-dialog'), true, 'only the generator is closed');

            await page.click('#new-password-dialog .generate-password');
            await showAllPasswords(page);
            await page.click('#generator-list li:nth-child(3)');
            const chosen = (await getSelected(page))!;
            await page.click('#generator-use');
            await page.waitForSelector('#generator-dialog', { state: 'hidden' });
            await waitForValue(page, '#new-password-dialog [name=confirmation]', chosen);
            for (const name of ['password', 'confirmation']) {
                assert.equal(await page.inputValue(`#new-password-dialog [name=${name}]`), chosen);
                assert.equal(await page.getAttribute(`#new-password-dialog [name=${name}]`, 'type'), 'text', 'the password is shown');
            }
            const event = page.waitForEvent('download');
            await page.click('#new-password-dialog .primary');
            const downloaded = await event;
            assert.equal(referenceDecrypt(readFileSync(await downloaded.path(), 'utf8'), chosen, null), 'secret text');
            assert.equal(await page.locator('#generator-list li').count(), 0);
            await close(page);
        });

        test('changes the password of a note', async () => {
            const page = await openApp();
            await page.fill('#editor', 'other text');
            await page.click('#save-button');
            await page.fill('#new-password-dialog [name=password]', 'first');
            await page.fill('#new-password-dialog [name=confirmation]', 'first');
            const first = page.waitForEvent('download');
            await page.click('#new-password-dialog .primary');
            await first;
            await page.waitForFunction(() => document.querySelector('#state')!.textContent === 'Downloaded');
            await page.click('#password-button');
            await page.fill('#change-password-dialog [name=old]', 'first');
            await page.click('#change-password-dialog .generate-password');
            await showAllPasswords(page);
            // Enter in the list and a double click choose a password
            await page.focus('#generator-list');
            await page.keyboard.press('ArrowDown');
            const chosen = (await getSelected(page))!;
            await page.keyboard.press('Enter');
            await waitForValue(page, '#change-password-dialog [name=password]', chosen);
            assert.equal(await page.inputValue('#change-password-dialog [name=password]'), chosen);
            assert.equal(await page.inputValue('#change-password-dialog [name=confirmation]'), chosen);
            await page.click('#change-password-dialog .generate-password');
            await showAllPasswords(page);
            const next = (await page.textContent('#generator-list li:nth-child(2)'))!;
            await page.dblclick('#generator-list li:nth-child(2)');
            await waitForValue(page, '#change-password-dialog [name=password]', next);
            const second = await page.inputValue('#change-password-dialog [name=password]');
            assert.notEqual(second, chosen);
            await page.click('#change-password-dialog .primary');
            await page.waitForSelector('#change-password-dialog', { state: 'hidden' });
            const saved = page.waitForEvent('download');
            await page.click('#save-button');
            assert.equal(referenceDecrypt(readFileSync(await (await saved).path(), 'utf8'), second, null), 'other text');
            await close(page);
        });

        test('works on a computer', async () => {
            const page = await openApp({ viewport: { width: 1280, height: 720 } });
            assert.equal(await page.isVisible('#more-button'), true, 'it has the commands of the text');
            for (const button of ['new', 'open', 'save', 'save-as', 'password', 'generator', 'lock', 'find', 'settings']) {
                assert.equal(await page.isVisible(`#${button}-button`), true, button);
            }
            // Not while another window is open
            await page.click('#save-button');
            await page.keyboard.press('ControlOrMeta+p');
            assert.equal(await page.locator('#generator-dialog[open]').count(), 0);
            await page.keyboard.press('Escape');
            await close(page);
        });

        for (const [name, options] of [['a small phone', { viewport: { width: 360, height: 640 } }], ['a phone in the dark theme', { viewport: { width: 393, height: 700 }, colorScheme: 'dark' as const }]] as const) {
            test(`fits ${name}`, async () => {
                const page = await openApp({ ...options, hasTouch: true });
                const width = options.viewport.width;
                const buttons = await page.$$eval('#toolbar > button, #toolbar > div > button', (items) => items.filter((item) => (item as HTMLElement).offsetParent).map((item) => item.getBoundingClientRect()));
                assert.equal(buttons.length, 7);
                assert.ok(buttons.every((box) => box.width >= 44 && box.height >= 44 && box.right <= width), JSON.stringify(buttons));
                assert.equal(await page.evaluate(() => document.querySelector('#toolbar')!.scrollWidth), width);
                assert.equal(await page.isVisible('#generator-button'), false);

                // The menu is closed with the key, with a tap outside and by choosing a command
                await page.click('#more-button');
                assert.equal(await page.getAttribute('#more-button', 'aria-expanded'), 'true');
                for (const button of ['save-as', 'password', 'generator']) {
                    assert.equal(await page.isVisible(`#${button}-button`), true, button);
                }
                assert.ok((await page.locator('#more-menu').boundingBox())!.x + (await page.locator('#more-menu').boundingBox())!.width <= width);
                await page.keyboard.press('Escape');
                assert.equal(await page.isVisible('#more-menu'), false);
                assert.equal(await page.getAttribute('#more-button', 'aria-expanded'), 'false');
                await page.click('#more-button');
                await page.click('#editor', { position: { x: 10, y: 200 } }); // the menu is at the right
                assert.equal(await page.isVisible('#more-menu'), false);
                await page.click('#more-button');
                await page.click('#generator-button');
                await page.waitForSelector('#generator-dialog[open]');
                assert.equal(await page.isVisible('#more-menu'), false);
                await showAllPasswords(page);
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
                assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2', 'a field would show the keyboard of a phone');
                // The buttons are in view, and the settings are scrolled
                const close_ = (await page.locator('#generator-dialog .cancel').boundingBox())!;
                assert.ok(close_.y + close_.height <= options.viewport.height, 'Close is out of the screen');
                await page.click('#generator-generate');
                await page.click('#generator-dialog .cancel');

                // A command of the menu works
                await page.click('#more-button');
                assert.equal(await page.isDisabled('#password-button'), true);
                await page.click('#save-as-button');
                await page.waitForSelector('#new-password-dialog[open]');
                assert.equal(await page.isVisible('#more-menu'), false);
                await page.click('#new-password-dialog .generate-password');
                await page.waitForSelector('#generator-dialog[open]');
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
                await close(page);
            });
        }
    });
}
