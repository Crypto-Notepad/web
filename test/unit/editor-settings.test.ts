import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Device } from '../../src/device.ts';
import { formatDateTime } from '../../src/editing.ts';
import { defaults, fonts, getFontFamily, parseSettings, sizes } from '../../src/editor-settings.ts';
import { needsGuard } from '../../src/zoom-guard.ts';

const stored = (values: Record<string, string>) => (name: string) => values[name] ?? null;

describe('settings of the editor', () => {
    test('are the standard ones if nothing is saved', () => {
        assert.deepEqual(parseSettings(stored({})), defaults);
        assert.deepEqual(defaults, { font: 'system', ownFontName: '', size: 16, tabWidth: 8, padding: 12, wrap: true, rightToLeft: false });
    });

    test('are read from the saved values', () => {
        assert.deepEqual(parseSettings(stored({ 'editor-font': 'mono', 'editor-size': '24', 'editor-tab-width': '4', 'editor-padding': '0', 'editor-wrap': 'no', 'editor-right-to-left': 'yes' })), { font: 'mono', ownFontName: '', size: 24, tabWidth: 4, padding: 0, wrap: false, rightToLeft: true });
    });

    test('ignore wrong values', () => {
        assert.deepEqual(parseSettings(stored({ 'editor-font': 'Comic Sans', 'editor-size': '17', 'editor-tab-width': '9', 'editor-padding': '', 'editor-wrap': 'maybe', 'editor-right-to-left': '1' })), defaults);
        assert.equal(parseSettings(stored({ 'editor-font': 'toString' })).font, 'system', 'a name from Object');
        assert.equal(parseSettings(stored({ 'editor-size': 'NaN' })).size, 16);
        assert.equal(parseSettings(stored({ 'editor-size': '' })).size, 16);
    });

    test('use the name of an installed font, and nothing in it can end the string of the style', () => {
        const { font, ownFontName } = parseSettings(stored({ 'editor-font': 'own', 'editor-own-font': ' Comic Sans MS ' }));
        assert.deepEqual([font, ownFontName], ['own', 'Comic Sans MS']);
        assert.equal(getFontFamily({ font, ownFontName }), `"Comic Sans MS", ${fonts.system.family}`);
        assert.equal(getFontFamily({ font: 'own', ownFontName: '' }), fonts.system.family);
        assert.equal(getFontFamily({ font: 'own', ownFontName: 'a"; } \\\n\'b' }), `"a; } b", ${fonts.system.family}`);
        assert.equal(getFontFamily({ font: 'mono', ownFontName: 'Arial' }), fonts.mono.family);
    });

    test('offer only the standard size, and fonts that every device has', () => {
        assert.ok(sizes.includes(defaults.size));
        assert.deepEqual(Object.keys(fonts), ['system', 'sans', 'serif', 'mono']);
        for (const { family } of Object.values(fonts)) {
            assert.match(family, /(serif|monospace)$/, 'ends with a family that every browser has');
        }
    });
});

describe('date and time', () => {
    test('are written as the Windows app does: the short date and the long time', () => {
        const date = new Date(2026, 11, 27, 15, 4, 9);
        assert.equal(formatDateTime(date, 'en-US'), '12/27/2026 3:04:09 PM');
        assert.equal(formatDateTime(date, 'uk-UA'), '27.12.2026 15:04:09');
        assert.equal(formatDateTime(date, 'en-GB'), '27/12/2026 15:04:09');
        assert.equal(formatDateTime(date, 'de-DE'), '27.12.2026 15:04:09');
    });

    test('have only normal spaces', () => {
        assert.doesNotMatch(formatDateTime(new Date(2026, 0, 2, 3, 4, 5), 'en-US'), /[^\x20-\x7e]/);
    });
});

describe('page that is enlarged by iPhone', () => {
    const iPhone: Device = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5, isInstalled: false, hasBraveApi: false };

    test('is limited only for small text', () => {
        assert.equal(needsGuard(iPhone, 12, 1), true);
        assert.equal(needsGuard(iPhone, 15.9, 1), true);
        assert.equal(needsGuard(iPhone, 16, 1), false);
        assert.equal(needsGuard(iPhone, 24, 1), false);
    });

    test('is not limited if the user has enlarged it, or on other devices', () => {
        assert.equal(needsGuard(iPhone, 12, 2), false);
        assert.equal(needsGuard({ ...iPhone, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0 Mobile Safari/537.36', platform: 'Linux armv81' }, 12, 1), false);
    });
});
