import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLink } from '../../src/editing.ts';

test('finds the address where the user has clicked', () => {
    const text = 'first line\nsee https://example.com/a?b=1#c, or www.example.org.\nlast http://localhost:8080/';
    const at = (part: string, offset = 0) => findLink(text, text.indexOf(part) + offset);
    assert.equal(at('https'), 'https://example.com/a?b=1#c');
    assert.equal(at('#c', 1), 'https://example.com/a?b=1#c');
    assert.equal(at('#c', 2), null, 'after the last character');
    assert.equal(at('see'), null);
    assert.equal(at('www', 3), 'https://www.example.org/');
    assert.equal(at('.\nlast'), null, 'the full stop is not a part of it');
    assert.equal(at('localhost'), 'http://localhost:8080/');
    assert.equal(findLink(text, text.length), null);
    assert.equal(findLink('', 0), null);
    assert.equal(findLink('\n', 1), null);
});

test('brackets around the address and inside of it', () => {
    assert.equal(findLink('(https://example.com/)', 5), 'https://example.com/');
    assert.equal(findLink('[text](https://example.com/a_(b)).', 12), 'https://example.com/a_(b)');
    assert.equal(findLink('"https://example.com/x"', 5), 'https://example.com/x');
});

test('only addresses of websites and mail are opened', () => {
    assert.equal(findLink('mailto:name@example.com', 3), 'mailto:name@example.com');
    for (const text of ['javascript:alert(1)', 'file:///etc/hosts', 'data:text/html,x', 'http://', 'https://[', 'example.com', 'xwww']) {
        assert.equal(findLink(text, 2), null, text);
    }
});
