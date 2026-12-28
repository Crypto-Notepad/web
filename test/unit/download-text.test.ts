import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Device } from '../../src/device.ts';
import { getDownloadInfo } from '../../src/download-text.ts';

const computer: Device = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36', platform: 'MacIntel', maxTouchPoints: 0, isInstalled: false, hasBraveApi: false };

test('the advice about the settings of Brave is only for Brave on computers', () => {
    assert.match(getDownloadInfo({ ...computer, hasBraveApi: true }), /brave:\/\/flags/);
    for (const device of [computer, { ...computer, maxTouchPoints: 5, hasBraveApi: true }, { ...computer, userAgent: 'Mozilla/5.0 (Linux; Android 10; K)', hasBraveApi: true }]) {
        assert.match(getDownloadInfo(device), /Chrome or Edge on a computer/);
        assert.doesNotMatch(getDownloadInfo(device), /Brave/);
    }
});
