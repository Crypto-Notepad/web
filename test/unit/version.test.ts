import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isNewer, maxChanges, maxLength, parseVersionInfo } from '../../src/version.ts';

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
    assert.deepEqual(parseVersionInfo({ ...info, changes: ['a'.repeat(1000), 1, ...Array(50).fill('b')] }).changes, ['a'.repeat(maxLength - 1) + '…', ...Array(maxChanges - 1).fill('b')]);
});

test('the changelog of the newest version has short points, because the app shows them', () => {
    const [, newest] = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8').split(/^## /m);
    const points = newest!.split('\n').filter((line) => line.startsWith('* ')).map((line) => line.slice(2));
    assert.ok(points.length > 0);
    assert.deepEqual(points.filter((point) => point.length > maxLength), []);
});
