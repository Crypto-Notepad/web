import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, TextHistory } from '../../src/history.ts';

/** Types and deletes as a browser does it */
class Field {
    text: string;
    caret = 0;
    history: TextHistory;

    constructor(text = '') {
        this.text = text;
        this.history = new TextHistory(text);
    }

    replace(start: number, end: number, inserted: string, type: string): void {
        const before = [start, end] as const;
        this.text = this.text.slice(0, start) + inserted + this.text.slice(end);
        this.caret = start + inserted.length;
        this.history.add(this.text, before, [this.caret, this.caret], type);
    }

    type(text: string): void {
        for (const letter of text) {
            this.replace(this.caret, this.caret, letter, letter === '\n' ? 'insertLineBreak' : 'insertText');
        }
    }

    move(isUndo: boolean): boolean {
        const result = this.history.move(isUndo);
        if (result) {
            this.text = result.text;
            this.caret = result.selection[1];
        }
        return result !== null;
    }
}

test('the changed part of a text', () => {
    assert.deepEqual(compare('aaaa', 'aaa', 2), { start: 2, removed: 'a', inserted: '' });
    assert.deepEqual(compare('aaa', 'aaaa', 2), { start: 1, removed: '', inserted: 'a' });
    assert.deepEqual(compare('one two', 'one 2', 5), { start: 4, removed: 'two', inserted: '2' });
    assert.deepEqual(compare('', 'abc', 3), { start: 0, removed: '', inserted: 'abc' });
    assert.deepEqual(compare('abc', '', 0), { start: 0, removed: 'abc', inserted: '' });
});

test('typing is undone by words, and deleting at once', () => {
    const field = new Field();
    field.type('one two  three\nfour');
    const seen: string[] = [];
    while (field.move(true)) {
        seen.push(field.text);
    }
    assert.deepEqual(seen, ['one two  three\n', 'one two  ', 'one ', '']);
    while (field.move(false)) { /* everything */ }
    assert.equal(field.text, 'one two  three\nfour');
    for (let i = 0; i < 6; i++) {
        field.replace(field.caret - 1, field.caret, '', 'deleteContentBackward');
    }
    assert.equal(field.text, 'one two  thre');
    field.move(true);
    assert.equal(field.text, 'one two  three\nfour');
    assert.equal(field.caret, 'one two  three\nfour'.length);
    field.caret = 0;
    for (let i = 0; i < 4; i++) {
        field.replace(0, 1, '', 'deleteContentForward');
    }
    assert.equal(field.text, 'two  three\nfour');
    field.move(true);
    assert.equal(field.text, 'one two  three\nfour');
});

test('after Undo a new change is a new step, and Redo is not possible', () => {
    const field = new Field();
    field.type('one two');
    field.move(true);
    field.type(' x');
    assert.equal(field.move(false), false);
    field.move(true);
    assert.equal(field.text, 'one  ', 'x is a new word');
    field.move(true);
    assert.equal(field.text, 'one ');
});

test('the same text typed instead of the old one leaves no step', () => {
    const field = new Field();
    field.type('ab');
    field.replace(0, 2, 'a', 'insertText');
    field.type('b');
    assert.equal(field.text, 'ab');
    field.move(true);
    assert.equal(field.text, '');
});

test('a word of an input method is one step', () => {
    const field = new Field('a ');
    field.caret = 2;
    field.history.startComposition();
    for (const [from, word] of [[2, 'n'], [3, 'ni'], [4, 'nih'], [5, 'にほ'], [4, '日本']] as const) {
        field.replace(2, from, word, 'insertCompositionText');
    }
    field.history.endComposition();
    field.history.startComposition();
    field.replace(4, 4, 'g', 'insertCompositionText');
    field.replace(4, 5, '語', 'insertCompositionText');
    field.history.endComposition();
    field.replace(4, 5, '语', 'insertFromComposition'); // some browsers send the last change after the end
    assert.equal(field.text, 'a 日本语');
    field.move(true);
    assert.equal(field.text, 'a 日本');
    field.move(true);
    assert.equal(field.text, 'a ');
    assert.equal(field.move(true), false);
    field.move(false);
    field.move(false);
    assert.equal(field.text, 'a 日本语');
    // A cancelled one leaves nothing
    field.history.startComposition();
    field.replace(5, 5, 'x', 'insertCompositionText');
    field.replace(5, 6, '', 'deleteCompositionText');
    field.history.endComposition();
    field.move(true);
    assert.equal(field.text, 'a 日本');
});

test('any changes are undone and redone exactly', () => {
    let seed = 7;
    const random = (max: number) => (seed = seed * 48271 % 2147483647) % max;
    const pieces = ['a', 'aa', ' ', '\n', 'ab\n', '😀', 'слово ', '\naaa\naaa\n', ''];
    const types = ['insertText', 'insertFromPaste', 'deleteContentBackward', 'deleteContentForward', 'insertCompositionText', 'insertReplacementText', ''];
    for (let round = 0; round < 300; round++) {
        const field = new Field('aaa\naaa');
        // What Undo has to show is checked against a simple list of all texts
        const texts = new Set([field.text]);
        for (let i = 0; i < 60; i++) {
            const action = random(12);
            if (action === 0) {
                field.history.startComposition();
            } else if (action === 1) {
                field.history.endComposition();
            } else if (action < 4) {
                field.move(action === 2);
                assert.equal(texts.has(field.text), true);
            } else {
                const start = random(field.text.length + 1);
                const end = random(3) ? Math.min(field.text.length, start + random(3)) : start + random(field.text.length - start + 1);
                field.replace(start, end, pieces[random(pieces.length)]!, types[random(types.length)]!);
                texts.add(field.text);
            }
        }
        while (field.move(false)) { /* to the last change */ }
        const last = field.text;
        let steps = 0;
        while (field.move(true)) {
            steps++;
        }
        assert.equal(field.text, 'aaa\naaa');
        while (steps-- > 0) {
            assert.equal(field.move(false), true);
        }
        assert.equal(field.text, last);
    }
});

test('the oldest steps are forgotten if there are too many', () => {
    const field = new Field();
    const big = 'x'.repeat(6_000_000);
    for (let i = 0; i < 5; i++) {
        field.replace(0, field.text.length, i % 2 ? '' : big, 'insertFromPaste');
    }
    let steps = 0;
    while (field.move(true)) {
        steps++;
    }
    assert.equal(steps, 3);
    assert.equal(field.text, '');
});
