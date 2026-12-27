import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CnpError, type CnpErrorCode, decrypt, decryptSession, encrypt, encryptInSession, readHeader, startSession } from '../../src/cnp.ts';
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

test('copies of one session: the key is calculated once, every copy has a new initialization vector, and any file reader opens them', async () => {
    const secret = hashKeyFile(Buffer.from([4, 5, 6]));
    for (const keyFile of [null, secret]) {
        const session = await startSession(password, keyFile);
        assert.equal(session.keys.encryption.extractable, false, 'the keys can not be read');
        assert.equal(session.keys.authentication.extractable, false);
        const copies = [await encryptInSession(text, session), await encryptInSession(text, session), await encryptInSession('other', session), await encryptInSession('', session)];
        const headers = await Promise.all(copies.map(readHeader));
        assert.equal(new Set(headers.map(({ iv }) => Buffer.from(iv).toString('hex'))).size, copies.length, 'the initialization vector is never used twice');
        assert.equal(new Set(headers.map(({ salt }) => Buffer.from(salt).toString('hex'))).size, 1, 'one salt, because one key');
        assert.ok(headers.every((header) => header.memorySize === 65536 && header.iterations === 3 && header.parallelism === 4 && header.usesKeyFile === (keyFile !== null)));
        assert.equal(await decrypt(copies[0]!, password, keyFile), text);
        assert.equal(referenceDecrypt(copies[1]!, password, keyFile), text);
        assert.equal(referenceDecrypt(copies[2]!, password, keyFile), 'other');
        assert.equal(await decrypt(copies[3]!, password, keyFile), '');
        await fails(() => decrypt(copies[0]!, 'wrong', keyFile), 'wrong-password');
        // The same checks as for any file
        const bytes = toBytes(copies[0]!);
        bytes[70] ^= 1;
        await fails(() => decrypt(`CNP2:${bytes.toString('base64')}`, password, keyFile), 'damaged');
    }
    // Another session has another salt
    const [a, b] = await Promise.all([startSession(password, null), startSession(password, null)]);
    assert.notDeepEqual((await readHeader(await encryptInSession('x', a))).salt, (await readHeader(await encryptInSession('x', b))).salt);
    await assert.rejects(startSession('', null), /empty/);
});

test('files of one session are opened with one calculation of the key, and give the session for the next copies', async () => {
    const session = await startSession(password, null);
    const files = [await encryptInSession('{"name":"a"}', session), await encryptInSession(text, session)];
    const opened = await decryptSession(files, password, null);
    assert.deepEqual(opened.texts, ['{"name":"a"}', text]);
    assert.deepEqual(opened.session.header.salt, session.header.salt);
    assert.equal(await decrypt(await encryptInSession('next', opened.session), password, null), 'next');
    await fails(() => decryptSession(files, 'wrong', null), 'wrong-password');
    await fails(() => decryptSession(files, '', null), 'wrong-password');
    // A file of another session or of the Windows app has another key
    const other = await encrypt('other', password, null);
    await fails(() => decryptSession([files[0]!, other], password, null), 'damaged');
    const withKey = await encrypt('key', password, hashKeyFile(Buffer.from([1])));
    await fails(() => decryptSession([withKey], password, null), 'key-file-needed');
    await fails(() => decryptSession(['CNP2:AAAA'], password, null), 'damaged');
});
