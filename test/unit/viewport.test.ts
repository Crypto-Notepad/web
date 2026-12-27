import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Device } from '../../src/device.ts';
import { hasStrip, stripHeight, trackViewport } from '../../src/viewport.ts';

const safari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const chrome = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1';
const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const iPhone: Device = { userAgent: safari, platform: 'iPhone', maxTouchPoints: 5, isInstalled: false, hasBraveApi: false };

describe('strip above the keyboard', () => {
    test('is expected only in iPhone browsers other than Safari that are not installed', () => {
        assert.equal(hasStrip(iPhone, false), false); // Safari
        assert.equal(hasStrip({ ...iPhone, userAgent: chrome }, false), true);
        assert.equal(hasStrip({ ...iPhone, userAgent: chrome.replace('CriOS', 'FxiOS') }, false), true);
        assert.equal(hasStrip({ ...iPhone, userAgent: chrome.replace('CriOS', 'EdgiOS') }, false), true);
        assert.equal(hasStrip({ ...iPhone, hasBraveApi: true }, false), true); // Brave with the user agent of Safari
        assert.equal(hasStrip(iPhone, true), true); // a browser that makes the web view smaller
        assert.equal(hasStrip({ ...iPhone, userAgent: chrome, isInstalled: true }, true), false); // installed
        assert.equal(hasStrip({ ...iPhone, userAgent: android, platform: 'Linux armv81', hasBraveApi: true }, true), false);
        assert.equal(hasStrip({ userAgent: chrome.replace(/iPhone.*?like Mac OS X/, 'Macintosh; Intel Mac OS X 10_15_7'), platform: 'MacIntel', maxTouchPoints: 5, isInstalled: false, hasBraveApi: false }, false), true); // iPad
        assert.equal(hasStrip({ ...iPhone, userAgent: chrome.replace(/iPhone.*?like Mac OS X/, 'Macintosh; Intel Mac OS X 10_15_7'), platform: 'MacIntel', maxTouchPoints: 0 }, true), false); // a computer
    });
});

describe('height of the page', () => {
    /** A visualViewport that the browser changes as it likes, and the layout height of the page */
    function start(device: Device) {
        const viewport = { width: 393, height: 659, offsetTop: 0, scale: 1 };
        let layoutHeight = 659;
        const applied: [number, number][] = [];
        const update = trackViewport(viewport, () => layoutHeight, device, (height, top) => applied.push([height, top]));
        return {
            update,
            applied,
            last: () => applied.at(-1)!,
            set: (height: number, layout = layoutHeight) => { viewport.height = height; layoutHeight = layout; },
            viewport
        };
    }

    test('follows the viewport, and has no reserve in Safari', (context) => {
        context.mock.timers.enable({ apis: ['setTimeout'] });
        const page = start(iPhone);
        page.update();
        assert.deepEqual(page.last(), [659, 0]);
        page.set(350);
        page.update();
        page.viewport.offsetTop = 12;
        page.update();
        assert.deepEqual(page.last(), [350, 12]);
        context.mock.timers.tick(1000);
        assert.deepEqual(page.last(), [350, 12]);
        page.set(659);
        page.update();
        assert.deepEqual(page.last(), [659, 12]);
    });

    test('leaves space for the strip in other browsers only while the keyboard is open', (context) => {
        context.mock.timers.enable({ apis: ['setTimeout'] });
        const page = start({ ...iPhone, userAgent: chrome });
        page.update();
        assert.deepEqual(page.last(), [659, 0]);
        page.set(380); // the bars of a browser are not the keyboard
        page.update();
        assert.equal(page.last()[0], 380 - stripHeight);
        page.set(600);
        page.update();
        assert.equal(page.last()[0], 600); // a smaller change than the keyboard
        page.set(659);
        page.update();
        assert.equal(page.last()[0], 659);
    });

    test('measures again after the browser changes the height without an event', (context) => {
        context.mock.timers.enable({ apis: ['setTimeout'] });
        const page = start(iPhone);
        page.update();
        page.set(400);
        page.update();
        assert.equal(page.last()[0], 400);
        page.set(380); // later, with no event
        context.mock.timers.tick(299);
        assert.equal(page.last()[0], 400);
        context.mock.timers.tick(1);
        assert.equal(page.last()[0], 380);
        page.set(370);
        context.mock.timers.tick(500);
        assert.equal(page.last()[0], 370);
        const count = page.applied.length;
        context.mock.timers.tick(10_000);
        assert.equal(page.applied.length, count); // it stops
    });

    test('a browser that makes the web view smaller gets the reserve, Safari does not', (context) => {
        context.mock.timers.enable({ apis: ['setTimeout'] });
        const hidden = start(iPhone);
        hidden.update();
        hidden.set(380, 380);
        hidden.update();
        assert.equal(hidden.last()[0], 380 - stripHeight);
        const safariPage = start(iPhone);
        safariPage.update();
        safariPage.set(380, 659);
        safariPage.update();
        assert.equal(safariPage.last()[0], 380);
    });

    test('does not change anything while the page is enlarged, and forgets the old height after turning', (context) => {
        context.mock.timers.enable({ apis: ['setTimeout'] });
        const page = start({ ...iPhone, userAgent: chrome });
        page.update();
        page.viewport.scale = 2;
        page.set(300);
        page.update();
        assert.deepEqual(page.last(), [659, 0]);
        page.viewport.scale = 1;
        page.viewport.width = 852; // landscape
        page.set(393, 393);
        page.update();
        assert.equal(page.last()[0], 393);
    });
});
