import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { CnpError } from '../../src/cnp.ts';
import { decryptOldFormat, isOldFormat, needsSalt } from '../../src/old-format.ts';
import { readSample, samplePassword, sampleText } from '../reference.ts';

const read = (name: string) => readSample(name).toString();
const rejects = (action: Promise<unknown>, code: string) => assert.rejects(action, (error) => error instanceof CnpError && error.code === code);

/** As the old versions did it, with the cryptography of Node.js */
function encryptOld(text: string, password: string, { hash = 'sha1', iterations = 1000, size = 32, salt = randomNonZero(64) as Buffer, hasSalt = true } = {}): string {
    const digest = (...parts: (Buffer | string)[]) => parts.reduce((result, part) => result.update(part), createHash(hash)).digest();
    let state = digest(Buffer.from(password), salt);
    for (let i = 2; i < iterations; i++) {
        state = digest(state);
    }
    const key = Buffer.concat([digest(state), digest('1', state), digest('2', state)]).subarray(0, size);
    const iv = hasSalt ? randomNonZero(16) : Buffer.from('16CHARSLONG12345');
    const cipher = createCipheriv(`aes-${size * 8}-cbc`, key, iv);
    const content = Buffer.concat([cipher.update(text), cipher.final()]);
    return (hasSalt ? Buffer.concat([iv, Buffer.alloc(1), salt, Buffer.alloc(1), content]) : content).toString('base64');
}
const randomNonZero = (length: number) => Buffer.from(randomBytes(length).map((byte) => byte || 1));

test('opens the files of the old versions', async () => {
    for (const name of ['v1.1.2.cnp', 'v1.1.3.cnp', 'v1.8.0.cnp', 'v1.8.0 MD5 128.cnp']) {
        const file = read(name);
        assert.equal(isOldFormat(file), true, name);
        assert.equal(needsSalt(file), name === 'v1.1.2.cnp', name);
        assert.equal(await decryptOldFormat(file, samplePassword), sampleText, name);
    }
    assert.equal(isOldFormat(read('v2.0.0.cnp')), false);
    assert.equal(isOldFormat('Hello, this is not a note'), false);
});

test('finds the parameters that were changed in the settings', async () => {
    const texts = ['a', 'Привіт 😀\r\n\tdone', 'long text '.repeat(500), '0123456789abcdef'];
    let i = 0;
    for (const hash of ['sha1', 'sha256', 'md5']) {
        for (const size of [16, 24, 32]) {
            const text = texts[i++ % texts.length]!;
            assert.equal(await decryptOldFormat(encryptOld(text, 'пароль', { hash, size, iterations: text.length < 16 ? 5000 : [1, 2, 3, 777, 5000][i % 5]! }), 'пароль'), text, `${hash} ${size}`);
        }
    }
    // In a short note only the usual numbers are tried, otherwise a wrong password could show a few random characters
    assert.equal(await decryptOldFormat(encryptOld('far, and long enough to be sure that it is a text', 'p', { hash: 'sha256', iterations: 12_347 }), 'p'), 'far, and long enough to be sure that it is a text');
    assert.equal(await decryptOldFormat(encryptOld('far', 'p', { hash: 'md5', iterations: 20_000, size: 24 }), 'p'), 'far');
});

test('a wrong password or a damaged file is refused', async () => {
    for (const name of ['v1.1.2.cnp', 'v1.8.0.cnp']) {
        await rejects(decryptOldFormat(read(name), 'wrong'), 'old-wrong-password');
    }
    await rejects(decryptOldFormat(read('v1.8.0.cnp'), ''), 'old-wrong-password');
    await rejects(decryptOldFormat(Buffer.from(read('v1.8.0.cnp'), 'base64').subarray(0, -1).toString('base64'), samplePassword), 'damaged');
});

test('the salt of the oldest files can be entered', async () => {
    const options = { iterations: 2, size: 24, hasSalt: false };
    const file = encryptOld('text', 'p', { ...options, salt: Buffer.from('001122AABBCC') });
    assert.equal(needsSalt(file), true);
    await rejects(decryptOldFormat(file, 'p'), 'old-wrong-password');
    assert.equal(await decryptOldFormat(file, 'p', '001122AABBCC'), 'text');
    assert.equal(await decryptOldFormat(encryptOld('no salt', 'p', { ...options, salt: Buffer.alloc(0) }), 'p'), 'no salt');
    assert.equal(await decryptOldFormat(encryptOld('own', 'p', { ...options, salt: Buffer.from('?????') }), 'p', 'солеї'), 'own', 'as Encoding.ASCII');
    // A big file has zeros by chance, so it can look like a file with a salt
    const text = 'x'.repeat(20_000);
    for (let n = 0; n < 5; n++) {
        const big = encryptOld(`${n}${text}`, 'p', { ...options, salt: Buffer.from('Kosher') });
        assert.equal(await decryptOldFormat(big, 'p'), `${n}${text}`);
    }
});
