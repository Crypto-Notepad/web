import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count, find, isMatch, replaceAll, type SearchOptions } from '../../src/search.ts';

const none: SearchOptions = { matchCase: false, wholeWord: false };
const matchCase: SearchOptions = { matchCase: true, wholeWord: false };
const wholeWord: SearchOptions = { matchCase: false, wholeWord: true };

/** The places of the found matches, one after another from the start of the text. "w" means that the search was continued from the other end */
function walk(text: string, query: string, options: SearchOptions, backward: boolean, steps: number): string {
    const result: string[] = [];
    let start = 0;
    let end = 0;
    for (let i = 0; i < steps; i++) {
        const found = find(text, query, start, end, backward, options);
        if (!found) {
            return [...result, '-'].join(' ');
        }
        result.push((found.wrapped ? 'w' : '') + found.index);
        start = found.index;
        end = found.index + query.length;
    }
    return result.join(' ');
}

// The same cases as in the tests of the Windows app
const cases: [string, string, SearchOptions, string, string][] = [
    ['abab ab', 'ab', none, '0 2 5 w0', 'w5 2 0 w5'],
    ['aaaa', 'aa', none, '0 2 w0', 'w2 0 w2'],
    ['Ab aB ab', 'ab', none, '0 3 6 w0', 'w6 3 0'],
    ['Ab aB ab', 'ab', matchCase, '6 w6', 'w6 w6'],
    ['abc ab xab ab', 'ab', wholeWord, '4 11 w4', 'w11 4 w11'],
    ['Привіт привіт', 'привіт', none, '0 7 w0', 'w7 0'],
    ['a\nb a\nb a', 'b', none, '2 6 w2', 'w6 2'],
    ['😀 ab 😀 ab', 'ab', none, '3 9 w3', 'w9 3'],
    ['abc', 'x', none, '-', '-'],
    ['ab', 'abc', none, '-', '-'],
    ['', 'a', none, '-', '-'],
    ['abc', '', none, '-', '-'],
    ['end', 'end', none, '0 w0', 'w0 w0']
];
for (const [text, query, options, next, previous] of cases) {
    test(`finds ${JSON.stringify(query)} in ${JSON.stringify(text)}`, () => {
        assert.equal(walk(text, query, options, false, next.split(' ').length), next);
        assert.equal(walk(text, query, options, true, previous.split(' ').length), previous);
    });
}

test('starts from the cursor', () => {
    assert.deepEqual(find('ab ab ab', 'ab', 4, 4, false, none), { index: 6, wrapped: false });
    assert.deepEqual(find('ab ab ab', 'ab', 4, 4, true, none), { index: 0, wrapped: false });
    assert.deepEqual(find('ab ab ab', 'ab', 3, 5, false, none), { index: 6, wrapped: false }, 'the selected match is skipped');
    assert.deepEqual(find('ab ab ab', 'ab', 3, 5, true, none), { index: 0, wrapped: false });
    assert.deepEqual(find('ab ab ab', 'ab', 7, 7, false, none), { index: 0, wrapped: true }, 'the cursor is inside the last match');
    assert.deepEqual(find('ab ab ab', 'ab', 8, 8, false, none), { index: 0, wrapped: true });
    assert.deepEqual(find('ab ab ab', 'ab', 1, 1, true, none), { index: 6, wrapped: true });
});

test('knows words of all alphabets', () => {
    const text = 'кіт коти кітка кіт, (кіт) кіт_ 1кіт кіт1 кіт\u0301 😀кіт';
    assert.deepEqual(walk(text, 'кіт', wholeWord, false, 6).split(' '), ['0', '15', '21', '48', 'w0', '15']);
    assert.equal(walk('Äpfel äpfel Ãpfel', 'ÄPFEL', wholeWord, false, 3), '0 6 w0');
    assert.equal(walk('日本語 日本', '日本', wholeWord, false, 2), '4 w4', 'there are no spaces between words in some languages, but a letter is a letter');
    assert.equal(walk('a-b a_b ab', 'b', wholeWord, false, 2), '2 w2');
    assert.equal(walk('a! b!c', 'b!', wholeWord, false, 2), '3 w3', 'the end of the query is not a letter');
    assert.equal(walk('x.cnp .cnp', '.cnp', wholeWord, false, 3), '1 6 w1');
});

test('compares letters in any case', () => {
    assert.equal(walk('ПРИВІТ Привіт привіт ҐЕДЗЬ ґедзь', 'Ґедзь', none, false, 3), '21 27 w21');
    assert.equal(walk('İ i̇ i I ı', 'i', none, false, 4), '2 5 7 w2');
    assert.equal(walk('ΑΣ ας Σ', 'σ', none, false, 3), '1 6 w1');
    assert.equal(walk('ΑΣ ας Σ', 'Σ', matchCase, false, 3), '1 6 w1');
    assert.equal(walk('straße STRASSE', 'strasse', none, false, 2), '7 w7');
});

test('does not break on text with other lengths of letters', () => {
    const text = 'İİİ ab İ AB';
    assert.equal(walk(text, 'ab', none, false, 3), '4 9 w4');
    assert.equal(text.slice(find(text, 'ab', 0, 0, false, none)!.index).slice(0, 2), 'ab');
});

test('knows if the selected text is a match', () => {
    assert.equal(isMatch('ab xx ab', 'ab', 0, 2, none), true);
    assert.equal(isMatch('ab xx ab', 'AB', 6, 8, none), true);
    assert.equal(isMatch('ab xx ab', 'AB', 6, 8, matchCase), false);
    assert.equal(isMatch('ab xx ab', 'ab', 3, 5, none), false);
    assert.equal(isMatch('ab xx ab', 'ab', 0, 3, none), false);
    assert.equal(isMatch('ab xx ab', 'ab', 0, 0, none), false);
    assert.equal(isMatch('ab xx ab', '', 0, 0, none), false);
    assert.equal(isMatch('abc ab', 'ab', 0, 2, wholeWord), false);
    assert.equal(isMatch('abc ab', 'ab', 4, 6, wholeWord), true);
    assert.equal(isMatch('😀ab', 'ab', 2, 4, wholeWord), true);
    assert.equal(isMatch('ыab', 'ab', 1, 3, wholeWord), false);
    assert.equal(isMatch('ab', 'b', 1, 2, wholeWord), false);
});

test('counts matches and finds the selected one', () => {
    assert.deepEqual(count('abab ab', 'ab', 0, 0, none), { total: 3, current: 0 });
    assert.deepEqual(count('abab ab', 'ab', 2, 4, none), { total: 3, current: 2 });
    assert.deepEqual(count('abab ab', 'ab', 5, 7, none), { total: 3, current: 3 });
    assert.deepEqual(count('abab ab', 'ab', 1, 3, none), { total: 3, current: 0 }, 'the selected text is not a match');
    assert.deepEqual(count('aaaaa', 'aa', 0, 2, none), { total: 2, current: 1 }, 'matches do not overlap');
    assert.deepEqual(count('Ab ab', 'ab', 0, 0, matchCase), { total: 1, current: 0 });
    assert.deepEqual(count('abc ab', 'ab', 0, 0, wholeWord), { total: 1, current: 0 });
    assert.deepEqual(count('abc', 'x', 0, 0, none), { total: 0, current: 0 });
    assert.deepEqual(count('abc', '', 0, 0, none), { total: 0, current: 0 });
    assert.deepEqual(count('', 'a', 0, 0, none), { total: 0, current: 0 });
});

/** The text after replacing, and the number of replaced matches */
function replace(text: string, query: string, replacement: string, options: SearchOptions): [string, number] {
    const result = replaceAll(text, query, replacement, options);
    return result ? [text.slice(0, result.start) + result.text + text.slice(result.end), result.count] : [text, 0];
}

const replaceCases: [string, string, string, SearchOptions, string, number][] = [
    ['abab ab', 'ab', 'X', none, 'XX X', 3],
    ['abab ab', 'ab', '', none, ' ', 3],
    ['abab ab', 'ab', 'abab', none, 'abababab abab', 3],
    ['Ab ab', 'ab', 'x', matchCase, 'Ab x', 1],
    ['abc ab xab', 'ab', 'x', wholeWord, 'abc x xab', 1],
    ['a\nb\na\nb\n', 'b', 'дуже довгий текст', none, 'a\nдуже довгий текст\na\nдуже довгий текст\n', 2],
    ['😀b😀b', 'b', '👍', none, '😀👍😀👍', 2],
    ['abc', 'x', 'y', none, 'abc', 0],
    ['abc', '', 'y', none, 'abc', 0],
    ['aaa', 'a', 'a', none, 'aaa', 3],
    ['aaaa', 'aa', 'b', none, 'bb', 2],
    ['aaa', 'aa', 'b', none, 'ba', 1],
    ['x ab y', 'ab', '$&$1$$', none, 'x $&$1$$ y', 1]
];
for (const [text, query, replacement, options, expected, number] of replaceCases) {
    test(`replaces ${JSON.stringify(query)} with ${JSON.stringify(replacement)} in ${JSON.stringify(text)}`, () => {
        assert.deepEqual(replace(text, query, replacement, options), [expected, number]);
    });
}

test('changes only the part from the first to the last match', () => {
    assert.deepEqual(replaceAll('one ab two ab three', 'ab', 'X', none), { start: 4, end: 13, text: 'X two X', count: 2 });
    assert.equal(replaceAll('abc', 'x', 'y', none), null);
});

test('is fast in a big text', () => {
    const line = 'Багато тексту, a lot of text, and one more word: Слово.\n';
    const text = line.repeat(100_000); // 5.5 MB
    const options = { matchCase: false, wholeWord: true };
    const started = performance.now();
    assert.deepEqual(count(text, 'слово', 0, 0, options), { total: 100_000, current: 0 });
    assert.equal(find(text, 'слово', text.length, text.length, false, options)?.wrapped, true);
    assert.equal(find(text, 'слово', 0, 0, true, options)?.wrapped, true);
    assert.equal(find(text, 'не буде', 0, 0, false, options), null);
    const [replaced, number] = replace(text, 'слово', 'x', options);
    assert.equal(number, 100_000);
    assert.equal(replaced.length, text.length - 100_000 * 4);
    assert.equal(count(text, 'e', 0, 0, none).total, 300_000);
    assert.ok(performance.now() - started < 3000, `${Math.round(performance.now() - started)} ms`);
});
