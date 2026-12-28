import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSettings, parseSettingsFile } from '../../src/settings-file.ts';

test('settings are the same after a file', () => {
    const text = formatSettings([['theme', 'Ніч'], ['icons', null], ['editor-size', '20']]);
    assert.deepEqual([...parseSettingsFile(text)], [['theme', 'Ніч'], ['editor-size', '20']]);
    assert.deepEqual(JSON.parse(text).app, 'Crypto Notepad Web');
});

test('other files are refused, and wrong values are left out', () => {
    for (const text of ['', 'text', '[]', 'null', '{}', '{"app":"Other","settings":{}}', '{"app":"Crypto Notepad Web","settings":null}', '{"app":"Crypto Notepad Web"}']) {
        assert.throws(() => parseSettingsFile(text), /not a file with settings/, text);
    }
    assert.deepEqual([...parseSettingsFile('{"app":"Crypto Notepad Web","settings":{"a":1,"b":"x","c":null,"__proto__":"y"}}')].filter(([name]) => name !== '__proto__'), [['b', 'x']]);
});
