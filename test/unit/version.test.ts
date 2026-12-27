import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, parseVersionInfo } from '../../src/version.ts';

test('compares versions', () => {
    const versions = ['0.1.0-alpha.1', '0.9.0-beta', '0.9.0-beta.2', '0.9.0-beta.10', '0.9.0', '0.9.1-beta', '0.10.0', '1.0.0-1', '1.0.0-beta', '1.0.0', '10.0.0'];
    for (const [i, first] of versions.entries()) {
        for (const [j, second] of versions.entries()) {
            assert.equal(isNewer(first, second), i > j, `${first} and ${second}`);
        }
    }
});

test('refuses a damaged description of a version', () => {
    const info = { version: '1.0.0', changes: ['First'], sha256: 'a'.repeat(64) };
    assert.deepEqual(parseVersionInfo({ ...info, other: 1 }), info);
    for (const value of [null, 'text', [], {}, { ...info, version: '1.0' }, { ...info, version: '1.0.0<b>' }, { ...info, changes: 'First' }, { ...info, sha256: 'short' }]) {
        assert.throws(() => parseVersionInfo(value), /damaged/);
    }
    assert.deepEqual(parseVersionInfo({ ...info, changes: ['a'.repeat(1000), 1, ...Array(50).fill('b')] }).changes, ['a'.repeat(300), ...Array(29).fill('b')]);
});
