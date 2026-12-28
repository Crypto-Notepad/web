// Files saved by versions older than 2.0.0. They are only read: a saved note always has the current format.
// The file has no parameters of the encryption and no checksum. The parameters could be changed in the settings,
// so the usual ones are tried first and then all the others, and a text that looks right is the only proof
import { createMD5, createSHA1, createSHA256 } from 'hash-wasm';
import { CnpError, fromBase64 } from './cnp.ts';

type Bytes = Uint8Array<ArrayBuffer>;
type Hash = (...parts: Uint8Array[]) => Uint8Array;

interface OldFile {
    iv: Bytes;
    /** Null in the files of 1.1.2 and older, it was only in the settings */
    salt: Bytes | null;
    content: Bytes;
}

const blockSize = 16;
const keySizes = [32, 24, 16];
/** The number of repeats was typed by the user, 2 and 1000 were the standard ones */
const maxIterations = 100_000;

/**
 * Only the numbers that a person would type are tried above 5000, otherwise a wrong password takes too long on a slow device.
 * In a short note it is so for all numbers, because a few random characters can look like a text
 */
function isProbable(iterations: number, size: number): boolean {
    if (size === blockSize) {
        return iterations <= 10 || iterations % (iterations <= 10_000 ? 100 : 1000) === 0;
    }
    return iterations <= 5000 || iterations % 100 === 0 || (iterations & (iterations - 1)) === 0;
}
const encoder = new TextEncoder();
const firstIv = encoder.encode('16CHARSLONG12345');
/** The salt in the code of the app, and an empty one from its settings */
const usualSalts = ['Kosher', ''];

/** Base64 without a signature. The whole file is checked, so a text is not taken for a note */
export function isOldFormat(file: string): boolean {
    const data = /^\s*CNP[0-9]+:/.test(file) ? null : fromBase64(file);
    return data !== null && data.length >= blockSize;
}

export function needsSalt(file: string): boolean {
    return isOldFormat(file) && parse(fromBase64(file)!).every(({ salt }) => salt === null);
}

/** Both ways to read the file, if both are possible. The first one is more probable */
function parse(data: Bytes): OldFile[] {
    const files: OldFile[] = [];
    // Since 1.1.3: the initialization vector, 0, the salt, 0, the encrypted text
    const end = data[blockSize] === 0 ? data.indexOf(0, blockSize + 1) : -1;
    if (end > 0 && end + 1 < data.length && (data.length - end - 1) % blockSize === 0) {
        files.push({ iv: data.slice(0, blockSize), salt: data.slice(blockSize + 1, end), content: data.subarray(end + 1) });
    }
    if (data.length % blockSize === 0) {
        files.push({ iv: firstIv, salt: null, content: data });
    }
    return files;
}

/** @param salt From the settings of the old version, only for the files that don't have it */
export async function decryptOldFormat(file: string, password: string, salt = ''): Promise<string> {
    const files = parse(fromBase64(file)!);
    if (files.length === 0) {
        throw new CnpError('damaged');
    }
    if (password !== '') {
        const hashes = (await Promise.all([createSHA1(), createSHA256(), createMD5()])).map((hasher): Hash => (...parts) => {
            hasher.init();
            parts.forEach((part) => hasher.update(part));
            return hasher.digest('binary');
        });
        const attempts = files.flatMap((file) => (file.salt ? [file.salt] : (salt === '' ? usualSalts : [salt]).map(toAscii)).map((salt) => ({ ...file, salt })));
        for (const { iv, salt, content } of attempts) {
            const text = findText(hashes, encoder.encode(password), salt, iv, content);
            if (text !== null) {
                return text;
            }
        }
    }
    throw new CnpError('old-wrong-password');
}

/** As Encoding.ASCII of .NET */
function toAscii(text: string): Bytes {
    return Uint8Array.from(text, (character) => character.charCodeAt(0) < 128 ? character.charCodeAt(0) : 63);
}

function findText(hashes: Hash[], password: Bytes, salt: Bytes, iv: Bytes, content: Bytes): string | null {
    // The keys are made by PasswordDeriveBytes of .NET: the hash is repeated, and the last time it is made once more for every part of the key
    const states = hashes.map((hash) => hash(password, salt));
    const usual = [2, 1000];
    const last = content.subarray(-blockSize);
    const previous = content.length > blockSize ? content.subarray(-2 * blockSize, -blockSize) : iv;
    const found: { key: Uint8Array; isUsual: boolean }[] = [];
    // 1 and 2 give the same result
    for (let iterations = 2; iterations <= maxIterations; iterations++) {
        const isTried = isProbable(iterations, content.length);
        for (const [i, hash] of hashes.entries()) {
            const state = states[i]!;
            states[i] = hash(state);
            if (!isTried) {
                continue;
            }
            const longKey = getKey(hash, state);
            for (const size of keySizes) {
                const key = longKey.subarray(0, size);
                if (hasPadding(decryptBlock(expandKey(key), last), previous)) {
                    found.push({ key, isUsual: usual.includes(iterations) });
                }
            }
        }
        for (const { key, isUsual } of found.splice(0)) {
            const text = decryptText(key, iv, content, isUsual);
            if (text !== null) {
                return text;
            }
        }
    }
    return null;
}

/** 32 bytes, shorter keys are the beginning of it */
function getKey(hash: Hash, state: Uint8Array): Uint8Array {
    const key = new Uint8Array(32);
    for (let size = 0, part = 0; size < key.length; part++) {
        const next = part === 0 ? hash(state) : hash(Uint8Array.of(48 + part), state); // the number of the part is a digit before the state
        key.set(next.subarray(0, key.length - size), size);
        size += next.length;
    }
    return key;
}

function hasPadding(decrypted: Uint8Array, previous: Uint8Array): boolean {
    const size = decrypted[blockSize - 1]! ^ previous[blockSize - 1]!;
    if (size < 1 || size > blockSize) {
        return false;
    }
    for (let i = blockSize - size; i < blockSize; i++) {
        if ((decrypted[i]! ^ previous[i]!) !== size) {
            return false;
        }
    }
    return true;
}

/** Null if it is not a text, so the key is wrong. Among so many keys some have the right padding by chance */
function decryptText(key: Uint8Array, iv: Bytes, content: Bytes, isUsual: boolean): string | null {
    const roundKeys = expandKey(key);
    const result = new Uint8Array(content.length);
    // A wrong key is noticed at the beginning, so a big file is not decrypted many times
    const start = decryptCbc(roundKeys, iv, content.subarray(0, 4 * blockSize));
    if (content.length > 4 * blockSize && !isText(start, true, isUsual)) {
        return null;
    }
    result.set(decryptCbc(roundKeys, iv, content));
    const bytes = result.subarray(0, result.length - result[result.length - 1]!);
    return isText(bytes, false, isUsual) ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : null;
}

function isText(bytes: Uint8Array, isPart: boolean, allowsControls: boolean): boolean {
    try {
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: isPart });
        return allowsControls || !/[\0-\x08\x0e-\x1f\x7f]/.test(text);
    } catch {
        return false;
    }
}

function decryptCbc(roundKeys: Uint32Array, iv: Uint8Array, content: Uint8Array): Uint8Array {
    const result = new Uint8Array(content.length);
    let previous = iv;
    for (let offset = 0; offset < content.length; offset += blockSize) {
        const block = content.subarray(offset, offset + blockSize);
        const decrypted = decryptBlock(roundKeys, block);
        for (let i = 0; i < blockSize; i++) {
            result[offset + i] = decrypted[i]! ^ previous[i]!;
        }
        previous = block;
    }
    return result;
}

// AES, only for decrypting. Browsers have it, but not every one has it with the key of 192 bits, that was the standard one until 1.2.0

const sbox = new Uint8Array(256);
const inverseSbox = new Uint8Array(256);
/** InvMixColumns of a byte in the first row, the other rows are the same numbers rotated */
const mixed = new Uint32Array(256);

const double = (x: number) => (x << 1) ^ (x & 0x80 ? 0x11b : 0);

for (let p = 1, q = 1, isFirst = true; isFirst || p !== 1; isFirst = false) {
    p = (p ^ double(p)) & 0xff; // multiplied by 3
    q ^= q << 1; // divided by 3
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) {
        q ^= 0x09;
    }
    const x = q ^ rotate8(q, 1) ^ rotate8(q, 2) ^ rotate8(q, 3) ^ rotate8(q, 4) ^ 0x63;
    sbox[p] = x;
    inverseSbox[x] = p;
}
sbox[0] = 0x63;
inverseSbox[0x63] = 0;
for (let x = 0; x < 256; x++) {
    const x2 = double(x), x4 = double(x2), x8 = double(x4);
    mixed[x] = ((x8 ^ x4 ^ x2) << 24 | (x8 ^ x) << 16 | (x8 ^ x4 ^ x) << 8 | (x8 ^ x2 ^ x)) >>> 0;
}

function rotate8(x: number, shift: number): number {
    return (x << shift | x >> 8 - shift) & 0xff;
}

function substitute(word: number): number {
    return sbox[word >>> 24]! << 24 | sbox[word >>> 16 & 0xff]! << 16 | sbox[word >>> 8 & 0xff]! << 8 | sbox[word & 0xff]!;
}

function mix(a: number, b: number, c: number, d: number): number {
    const mb = mixed[b]!, mc = mixed[c]!, md = mixed[d]!;
    return mixed[a]! ^ (mb >>> 8 | mb << 24) ^ (mc >>> 16 | mc << 16) ^ (md >>> 24 | md << 8);
}

function expandKey(key: Uint8Array): Uint32Array {
    const size = key.length / 4;
    const words = new Uint32Array(4 * (size + 7));
    for (let i = 0; i < words.length; i++) {
        if (i < size) {
            words[i] = key[4 * i]! << 24 | key[4 * i + 1]! << 16 | key[4 * i + 2]! << 8 | key[4 * i + 3]!;
            continue;
        }
        let word = words[i - 1]!;
        if (i % size === 0) {
            let round = 1;
            for (let n = i / size; n > 1; n--) {
                round = double(round) & 0xff;
            }
            word = substitute(word << 8 | word >>> 24) ^ round << 24;
        } else if (size > 6 && i % size === 4) {
            word = substitute(word);
        }
        words[i] = words[i - size]! ^ word;
    }
    // For the equivalent inverse cipher
    for (let i = 4; i < words.length - 4; i++) {
        const word = words[i]!;
        words[i] = mix(word >>> 24, word >>> 16 & 0xff, word >>> 8 & 0xff, word & 0xff);
    }
    return words;
}

function decryptBlock(roundKeys: Uint32Array, block: Uint8Array): Uint8Array {
    let index = roundKeys.length - 4;
    const read = (i: number) => (block[i]! << 24 | block[i + 1]! << 16 | block[i + 2]! << 8 | block[i + 3]!) ^ roundKeys[index + i / 4]!;
    let a = read(0), b = read(4), c = read(8), d = read(12);
    const round = (w: number, x: number, y: number, z: number) => mix(inverseSbox[w >>> 24]!, inverseSbox[x >>> 16 & 0xff]!, inverseSbox[y >>> 8 & 0xff]!, inverseSbox[z & 0xff]!);
    for (index -= 4; index > 0; index -= 4) {
        const next = [round(a, d, c, b), round(b, a, d, c), round(c, b, a, d), round(d, c, b, a)] as const;
        a = next[0] ^ roundKeys[index]!;
        b = next[1] ^ roundKeys[index + 1]!;
        c = next[2] ^ roundKeys[index + 2]!;
        d = next[3] ^ roundKeys[index + 3]!;
    }
    const result = new Uint8Array(blockSize);
    [[a, d, c, b], [b, a, d, c], [c, b, a, d], [d, c, b, a]].forEach(([w, x, y, z], i) => {
        const word = (inverseSbox[w! >>> 24]! << 24 | inverseSbox[x! >>> 16 & 0xff]! << 16 | inverseSbox[y! >>> 8 & 0xff]! << 8 | inverseSbox[z! & 0xff]!) ^ roundKeys[i]!;
        result.set([word >>> 24, word >>> 16 & 0xff, word >>> 8 & 0xff, word & 0xff], 4 * i);
    });
    return result;
}
