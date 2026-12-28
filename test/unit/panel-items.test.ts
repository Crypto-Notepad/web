import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatItems, formatSize, parseItems } from '../../src/panel-items.ts';

test('items keep their order, and new or wrong ones do not change the panel', () => {
    const names = ['new', 'open', 'save', 'find'];
    assert.equal(formatItems(parseItems('save,-new,open,find', names)), 'save,-new,open,find');
    assert.equal(formatItems(parseItems(' open , other,-open,,--,save', names)), 'open,save,-new,-find');
    assert.equal(formatItems(parseItems('open', names, (name) => name !== 'save')), 'open,new,-save,find');
    assert.equal(formatItems(parseItems('', names)), '-new,-open,-save,-find');
});

test('the size of a file', () => {
    assert.deepEqual([0, 1023, 1024, 1536, 50 * 1024 ** 2, 3 * 1024 ** 3].map((size) => formatSize(size, 'en-US')), ['0 bytes', '1,023 bytes', '1.0 KB', '1.5 KB', '50.0 MB', '3,072.0 MB']);
});
