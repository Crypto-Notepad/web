import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getFallbackEncoding, isEncryptedNote, NotTextError, readTextFile, removeExtension, toTextContent, toTextFileName } from '../../src/text-file.ts';

const text = 'First line\r\nПривіт, світе\n你好 😀\r';
const unicodeText = text.replace(/\r\n?/g, '\n');

function utf16(value: string, littleEndian: boolean, withMark = true): Uint8Array {
    const bytes: number[] = withMark ? (littleEndian ? [0xFF, 0xFE] : [0xFE, 0xFF]) : [];
    for (let index = 0; index < value.length; index++) {
        const unit = value.charCodeAt(index);
        bytes.push(...(littleEndian ? [unit & 255, unit >> 8] : [unit >> 8, unit & 255]));
    }
    return new Uint8Array(bytes);
}

const encoder = new TextEncoder();
const read = (bytes: Uint8Array | number[], language = 'en-US') => readTextFile(Uint8Array.from(bytes), language);

test('reads UTF-8 with and without a byte order mark, and is sure about it', () => {
    const bytes = encoder.encode(text);
    assert.deepEqual(read(bytes), { text: unicodeText, encoding: 'UTF-8', isCertain: true, newLine: '\r\n' });
    const withMark = read([0xEF, 0xBB, 0xBF, ...bytes], 'uk');
    assert.deepEqual(withMark, { text: unicodeText, encoding: 'UTF-8', isCertain: true, newLine: '\r\n' });
    assert.equal(withMark.text.startsWith('\uFEFF'), false, 'the mark is not a part of the text');
});

test('reads UTF-16 with a byte order mark in both byte orders', () => {
    for (const [littleEndian, encoding] of [[true, 'UTF-16 LE'], [false, 'UTF-16 BE']] as const) {
        assert.deepEqual(read(utf16(text, littleEndian)), { text: unicodeText, encoding, isCertain: true, newLine: '\r\n' });
    }
});

test('an empty file is an empty text', () => {
    assert.deepEqual(read([]), { text: '', encoding: 'UTF-8', isCertain: true, newLine: '\r\n' });
    assert.equal(read([0xEF, 0xBB, 0xBF]).text, '');
    assert.equal(read([0xFF, 0xFE]).text, '');
});

test('a file that is not Unicode is read in the encoding of the language and is not certain', () => {
    const bytes = [0x61, 0xE9, 0xF0, 0x62]; // not valid in UTF-8
    assert.deepEqual(read(bytes), { text: 'aéðb', encoding: 'windows-1252', isCertain: false, newLine: '\r\n' });
    assert.deepEqual(read(bytes, 'uk-UA'), { text: 'aйрb', encoding: 'windows-1251', isCertain: false, newLine: '\r\n' });
    assert.equal(read([0xCF, 0xF0, 0xE8, 0xE2, 0xB3, 0xF2], 'uk').text, 'Привіт');
    // A character that is cut in the middle
    assert.equal(read(encoder.encode('abc é').subarray(0, 5)).isCertain, false);
});

test('chooses the fallback encoding by the language', () => {
    for (const [language, encoding] of Object.entries({
        'en-US': 'windows-1252', 'de': 'windows-1252', '': 'windows-1252', 'xx': 'windows-1252', 'uk': 'windows-1251', 'RU-ru': 'windows-1251', 'bg-BG': 'windows-1251',
        'pl': 'windows-1250', 'cs-CZ': 'windows-1250', 'sr-Latn-RS': 'windows-1250', 'sr-RS': 'windows-1251', 'el': 'windows-1253', 'tr': 'windows-1254', 'he-IL': 'windows-1255',
        'ar-SA': 'windows-1256', 'lt': 'windows-1257', 'vi': 'windows-1258', 'th': 'windows-874', 'ja-JP': 'shift_jis', 'ko': 'euc-kr',
        'zh-CN': 'gbk', 'zh': 'gbk', 'zh-Hans': 'gbk', 'zh-TW': 'big5', 'zh-HK': 'big5', 'zh-Hant-TW': 'big5'
    })) {
        assert.equal(getFallbackEncoding(language), encoding, language);
        assert.equal(new TextDecoder(encoding).encoding, encoding, 'the browser knows it');
    }
    assert.equal(read([0x82, 0xB1, 0x82, 0xF1], 'ja').text, 'こん');
});

test('refuses binary files', () => {
    const files: Record<string, number[]> = {
        png: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D],
        zero: [0x61, 0, 0x62],
        control: [0x61, 0x01, 0x62],
        'delete character': [0x61, 0x7F],
        'UTF-16 without a mark': [...utf16('Text', true, false)],
        'control character in UTF-16': [...utf16('a\u0003b', false)],
        'undefined byte of windows-1252': [0x61, 0x81, 0x62]
    };
    for (const [name, bytes] of Object.entries(files)) {
        assert.throws(() => read(bytes), (error) => error instanceof NotTextError && error.message === 'This is not a text file.', name);
    }
});

test('allows the white space and the control characters that Windows allows', () => {
    assert.equal(read(encoder.encode('a\tb\vc\fd\r\ne\u001Ff\u0085g')).text, 'a\tb\vc\fd\ne\u001Ff\u0085g');
});

test('refuses damaged Unicode files and UTF-32, and never shows replacement characters', () => {
    assert.throws(() => read([0xEF, 0xBB, 0xBF, 0x61, 0xFF]), /UTF-8 with a byte order mark, but its text is damaged/);
    assert.throws(() => read([0xFF, 0xFE, 0x61, 0x00, 0x62]), /UTF-16 LE with a byte order mark, but its text is damaged/); // half of a character
    assert.throws(() => read([0xFE, 0xFF, 0xD8, 0x00, 0x00, 0x61]), /UTF-16 BE/); // a lone surrogate
    assert.throws(() => read([0xFF, 0xFE, 0, 0, 0x61, 0, 0, 0]), /UTF-32/);
    assert.throws(() => read([0, 0, 0xFE, 0xFF, 0, 0, 0, 0x61]), /UTF-32/);
    assert.throws(() => read([0x82, 0xFF, 0x20], 'ja'), NotTextError, 'bytes that are not valid in a multi-byte encoding');
});

test('finds the line breaks of the file and keeps only \\n in the text', () => {
    for (const [content, newLine] of [['a\r\nb\nc', '\r\n'], ['a\nb\nc', '\n'], ['a\rb\rc', '\r'], ['abc', '\r\n'], ['', '\r\n'], ['a\nb\r\nc', '\r\n'], ['a\rb\nc', '\n']] as const) {
        const file = read(encoder.encode(content));
        assert.equal(file.newLine, newLine, JSON.stringify(content));
        assert.equal(file.text.includes('\r'), false);
        assert.equal(file.text.split('\n').length, content.replace(/\r\n?/g, '\n').split('\n').length);
    }
});

test('exports the text with the line breaks of the file', () => {
    assert.equal(toTextContent('a\nb\n\nc', '\r\n'), 'a\r\nb\r\n\r\nc');
    assert.equal(toTextContent('a\nb', '\n'), 'a\nb');
    assert.equal(toTextContent('a\nb', '\r'), 'a\rb');
    // Reading the exported text gives the same note
    const exported = encoder.encode(toTextContent(unicodeText, '\r\n'));
    assert.deepEqual(read(exported), { text: unicodeText, encoding: 'UTF-8', isCertain: true, newLine: '\r\n' });
});

test('a note is a file with the .cnp extension, a damaged one too, or a file that has the signature', () => {
    assert.equal(isEncryptedNote('note.cnp', encoder.encode('Hello')), true);
    assert.equal(isEncryptedNote('NOTE.CNP', new Uint8Array()), true);
    assert.equal(isEncryptedNote('note.txt', encoder.encode('CNP2:AAAA')), true);
    assert.equal(isEncryptedNote('note.txt', encoder.encode('\uFEFF \r\nCNP3:AAAA')), true);
    assert.equal(isEncryptedNote('note.cnp.txt', encoder.encode('CNP2:AAAA')), true);
    assert.equal(isEncryptedNote('note', encoder.encode('Hello')), false);
    assert.equal(isEncryptedNote('note.txt', encoder.encode('The CNP2: format')), false);
    assert.equal(isEncryptedNote('note.txt', new Uint8Array()), false);
    assert.equal(isEncryptedNote('cnp', encoder.encode('Hello')), false);
});

test('makes the names of the note and of the exported file', () => {
    for (const [name, expected] of [['notes.txt', 'notes'], ['a.b.md', 'a.b'], ['.gitignore', '.gitignore'], ['README', 'README'], ['notes.', 'notes'], ['Привіт.txt', 'Привіт']]) {
        assert.equal(removeExtension(name!), expected, name);
    }
    for (const [name, expected] of [['notes.cnp', 'notes.txt'], ['Unnamed.cnp', 'Unnamed.txt'], ['A.CNP', 'A.txt'], ['a.b.cnp', 'a.b.txt'], ['.cnp', 'Unnamed.txt'], ['x', 'x.txt']]) {
        assert.equal(toTextFileName(name!), expected, name);
    }
});
