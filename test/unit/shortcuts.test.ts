import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getAction, isFileLaunch } from '../../src/shortcuts.ts';

test('finds the command of a shortcut', () => {
    assert.equal(getAction('https://crypto-notepad.github.io/web/?action=new'), 'new');
    assert.equal(getAction('./?action=open'), 'open');
    assert.equal(getAction('https://localhost:8000/web/?x=1&action=new#top'), 'new');
    for (const address of ['https://localhost/web/', '?action=', '?action=delete', '?action=NEW', '?action=new%00', 'https://[']) {
        assert.equal(getAction(address), null, address);
    }
});

test('the shortcuts of the manifest are known commands in its scope, and have icons that exist', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../static/manifest.webmanifest', import.meta.url), 'utf8'));
    assert.deepEqual(manifest.shortcuts.map((shortcut: { url: string }) => getAction(shortcut.url)), ['new', 'open']);
    for (const shortcut of manifest.shortcuts) {
        assert.ok(shortcut.url.startsWith(manifest.scope), shortcut.url);
        assert.ok(shortcut.name.length <= 20, 'names are cut in menus');
        for (const icon of shortcut.icons) {
            readFileSync(new URL(`../../static/${icon.src}`, import.meta.url));
        }
    }
    assert.equal(manifest.id, manifest.start_url);
});

test('a start with a file from the system', () => {
    assert.equal(isFileLaunch('https://localhost/web/?action=file'), true);
    assert.equal(getAction('https://localhost/web/?action=file'), null);
    for (const address of ['https://localhost/web/', 'https://localhost/web/?action=open', 'https://localhost/web/?file=action']) {
        assert.equal(isFileLaunch(address), false);
    }
});
