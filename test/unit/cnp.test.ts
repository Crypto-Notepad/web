import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CnpError, type CnpErrorCode, decrypt, encrypt, readHeader } from '../../src/cnp.ts';
import { hashKeyFile, readSample, referenceDecrypt, referenceEncrypt, samplePassword, sampleText } from '../reference.ts';

const password = 'correct horse Пароль 密码 🔑';
const text = 'First line\nПривіт, світе\n你好 😀\n\ttab ';

function fails(action: () => Promise<unknown>, code: CnpErrorCode, message?: string) {
    return assert.rejects(action, (error) => error instanceof CnpError && error.code === code, message);
}

function toBytes(file: string): Buffer {
    return Buffer.from(file.slice(5), 'base64');
}

test('a file of the Windows app is opened', async () => {
    const file = readSample('v2.0.0.cnp').toString();
    assert.equal((await readHeader(file)).usesKeyFile, false);
    assert.equal(await decrypt(file, samplePassword, null), sampleText);
    assert.equal(referenceDecrypt(file, samplePassword, null), sampleText);
});

test('a file of the Windows app with a key file is opened', async () => {
    const file = readSample('v2.0.0 key file.cnp').toString();
    const hash = hashKeyFile(readSample('v2.0.0 key file.bin'));
    assert.equal((await readHeader(file)).usesKeyFile, true);
    assert.equal(await decrypt(file, samplePassword, hash), sampleText);
    assert.equal(referenceDecrypt(file, samplePassword, hash), sampleText);
    await fails(() => decrypt(file, samplePassword, null), 'key-file-needed');
    await fails(() => decrypt(file, samplePassword, hashKeyFile(Buffer.from('other'))), 'wrong-password');
    await fails(() => decrypt(file, 'wrong', hash), 'wrong-password');
});

for (const [name, plainText] of Object.entries({
    text, empty: '', '16 bytes': 'exactly 16 bytes', 'zero inside': 'zero \0 inside', 'byte order mark': '\uFEFFtext', big: text.repeat(50000)
})) {
    test(`both implementations agree: ${name}`, async () => {
        const secret = hashKeyFile(Buffer.from([1, 2, 3]));
        for (const keyFile of [null, secret]) {
            const file = await encrypt(plainText, password, keyFile);
            assert.equal(await decrypt(file, password, keyFile), plainText);
            assert.equal(referenceDecrypt(file, password, keyFile), plainText);
            assert.equal(await decrypt(referenceEncrypt(plainText, password, keyFile), password, keyFile), plainText);
        }
    });
}

test('other allowed parameters', async () => {
    for (const parameters of [{ memory: 8, passes: 1, parallelism: 1 }, { memory: 100, passes: 20, parallelism: 3 }, { memory: 262144, passes: 1, parallelism: 64 }]) {
        assert.equal(await decrypt(referenceEncrypt(text, password, null, parameters), password, null), text, JSON.stringify(parameters));
    }
});

test('dangerous parameters are refused before the key is calculated', async () => {
    for (const parameters of [{ memory: 262145 }, { memory: 2 ** 31 - 1 }, { memory: -1 }, { memory: 31 }, { passes: 0 }, { passes: 21 }, { passes: -1 },
        { parallelism: 0 }, { parallelism: 65 }, { parallelism: -1 }, { flags: 2 }, { flags: 255 }]) {
        await fails(() => readHeader(referenceEncrypt(text, password, null, parameters)), 'damaged', JSON.stringify(parameters));
    }
});

test('wrong passwords', async () => {
    const file = await encrypt(text, password, null);
    for (const wrong of ['wrong', password + ' ', password.replace('c', 'C'), '']) {
        await fails(() => decrypt(file, wrong, null), 'wrong-password', wrong);
    }
});

test('letters with accents in the password are not changed', async () => {
    const composed = 'Їжачок é'.normalize('NFC'), decomposed = composed.normalize('NFD');
    assert.notEqual(composed, decomposed);
    for (const [right, wrong] of [[composed, decomposed], [decomposed, composed]] as const) {
        const file = await encrypt(text, right, null);
        assert.equal(referenceDecrypt(file, right, null), text);
        await fails(() => decrypt(file, wrong, null), 'wrong-password');
    }
});

test('an empty password is refused', () => assert.rejects(() => encrypt(text, '', null)));

test('a key file is ignored if it is not needed', async () => {
    assert.equal(await decrypt(await encrypt(text, password, null), password, hashKeyFile(Buffer.from([1]))), text);
});

test('the same text is encrypted differently and is not readable', async () => {
    const first = await encrypt('secret secret secret', password, null), second = await encrypt('secret secret secret', password, null);
    assert.notDeepEqual(toBytes(first).subarray(13, 61), toBytes(second).subarray(13, 61));
    assert.notDeepEqual(toBytes(first).subarray(61, 77), toBytes(second).subarray(61, 77));
    assert.ok(!toBytes(first).includes('secret'));
});

test('damaged files', async () => {
    const file = await encrypt(text, password, null);
    const bytes = toBytes(file);
    for (let i = 0; i < bytes.length; i++) {
        const damaged = Buffer.from(bytes);
        damaged[i]! ^= 1;
        await fails(() => decrypt('CNP2:' + damaged.toString('base64'), password, null), 'damaged', `byte ${i}`);
    }
    for (let length = 5; length < file.length; length++) {
        await fails(() => decrypt(file.slice(0, length), password, null), 'damaged', `length ${length}`);
    }
    await fails(() => decrypt(file + 'AAAA', password, null), 'damaged');
    await fails(() => decrypt(file + '!', password, null), 'damaged');
});

test('a changed file with a corrected checksum is refused', async () => {
    const { createHash } = await import('node:crypto');
    const content = toBytes(await encrypt(text, password, null)).subarray(0, -32);
    content[70]! ^= 1;
    const checksum = createHash('sha256').update('CNP2:').update(content).digest();
    await fails(() => decrypt('CNP2:' + Buffer.concat([content, checksum]).toString('base64'), password, null), 'wrong-password');
});

test('spaces and line breaks around and inside of the file', async () => {
    const file = await encrypt(text, password, null);
    assert.equal(await decrypt(`\r\n ${file.replace(/.{76}/g, '$&\r\n')}\n`, password, null), text);
});

test('other files', async () => {
    for (const name of ['v1.1.2.cnp', 'v1.1.3.cnp', 'v1.8.0.cnp', 'v1.8.0 MD5 128.cnp']) {
        await fails(() => readHeader(readSample(name).toString()), 'old-format', name);
    }
    await fails(() => readHeader((readSample('v2.0.0.cnp').toString()).replace('CNP2:', 'CNP3:')), 'newer-version');
    for (const other of ['', 'text', 'Hello, this is a text file.', '{"a": 1}', 'cnp2:AAAA', 'CNP:AAAA']) {
        await fails(() => readHeader(other), 'not-cnp', other);
    }
});
