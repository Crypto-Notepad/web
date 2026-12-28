// The CNP2 file format, see docs/file-format.md. It must stay the same as in the Windows app
import { argon2id } from 'hash-wasm';

export type CnpErrorCode = 'not-cnp' | 'old-format' | 'newer-version' | 'damaged' | 'key-file-needed' | 'wrong-password' | 'old-wrong-password';

export class CnpError extends Error {
    readonly code: CnpErrorCode;

    constructor(code: CnpErrorCode) {
        super(code);
        this.name = 'CnpError';
        this.code = code;
    }
}

export interface Header {
    usesKeyFile: boolean;
    /** Argon2id parameters, the memory size is in KiB */
    memorySize: number;
    iterations: number;
    parallelism: number;
    salt: Bytes;
    iv: Bytes;
}

type Bytes = Uint8Array<ArrayBuffer>;

const signature = 'CNP2:';
const saltSize = 32;
const ivSize = 16;
const headerSize = 1 + 3 * 4 + saltSize + ivSize;
const hashSize = 32;
const keySize = 32;
const blockSize = 16;

// Recommended by RFC 9106
const defaults = { memorySize: 64 * 1024, iterations: 3, parallelism: 4 };
// More than this is only possible in a file made to hang the app
const limits = { memorySize: 256 * 1024, iterations: 20, parallelism: 64 };

const encoder = new TextEncoder();

/** @param keyFileHash SHA-512 of the key file */
export async function encrypt(text: string, password: string, keyFileHash: Uint8Array | null): Promise<string> {
    if (password === '') {
        throw new Error('The password is empty.');
    }
    const header: Header = {
        usesKeyFile: keyFileHash !== null,
        ...defaults,
        salt: crypto.getRandomValues(new Uint8Array(saltSize)),
        iv: crypto.getRandomValues(new Uint8Array(ivSize))
    };
    const keys = await deriveKeys(password, keyFileHash, header);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: header.iv }, keys.encryption, encoder.encode(text)));
    let content = concat(writeHeader(header), encrypted);
    content = concat(content, await computeMac(keys.authentication, content));
    content = concat(content, await computeChecksum(content));
    return signature + toBase64(content);
}

/** @param keyFileHash Ignored if the file was saved without a key file */
export async function decrypt(file: string, password: string, keyFileHash: Uint8Array | null): Promise<string> {
    const { header, content } = await parse(file);
    if (header.usesKeyFile && keyFileHash === null) {
        throw new CnpError('key-file-needed');
    }
    if (password === '') {
        throw new CnpError('wrong-password');
    }
    return open(header, content, await deriveKeys(password, header.usesKeyFile ? keyFileHash : null, header));
}

async function open(header: Header, content: Bytes, keys: Keys): Promise<string> {
    const macOffset = content.length - hashSize;
    if (!areEqual(await computeMac(keys.authentication, content.subarray(0, macOffset)), content.subarray(macOffset))) {
        throw new CnpError('wrong-password');
    }
    let decrypted: ArrayBuffer;
    try {
        decrypted = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: header.iv }, keys.encryption, content.subarray(headerSize, macOffset));
    } catch {
        throw new CnpError('damaged'); // not possible in a file made by the app, because the authentication code is right
    }
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(decrypted);
}

/**
 * The keys of a note that is open, to keep copies of the unsaved text, see docs/file-format.md. The copies have the same salt and parameters,
 * so the key is calculated once. They are only CryptoKey objects that can't be read, and the password is not in them
 */
export interface Session {
    header: Omit<Header, 'iv'>;
    keys: Keys;
}

/** The salt is new for every session */
export async function startSession(password: string, keyFileHash: Uint8Array | null): Promise<Session> {
    if (password === '') {
        throw new Error('The password is empty.');
    }
    const header = { usesKeyFile: keyFileHash !== null, ...defaults, salt: crypto.getRandomValues(new Uint8Array(saltSize)) };
    return { header, keys: await deriveKeys(password, keyFileHash, { ...header, iv: new Uint8Array(ivSize) }) };
}

/** Makes a file with the text. The initialization vector is new for every call, the key is the same for all of them */
export async function encryptInSession(text: string, session: Session): Promise<string> {
    const header: Header = { ...session.header, iv: crypto.getRandomValues(new Uint8Array(ivSize)) };
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: header.iv }, session.keys.encryption, encoder.encode(text)));
    let content = concat(writeHeader(header), encrypted);
    content = concat(content, await computeMac(session.keys.authentication, content));
    content = concat(content, await computeChecksum(content));
    return signature + toBase64(content);
}

/** Opens files that were made in one session, with one calculation of the key. Returns the session too, so the copies can go on */
export async function decryptSession(files: string[], password: string, keyFileHash: Uint8Array | null): Promise<{ texts: string[]; session: Session }> {
    const parsed = await Promise.all(files.map(parse));
    const { header } = parsed[0]!;
    if (header.usesKeyFile && keyFileHash === null) {
        throw new CnpError('key-file-needed');
    }
    if (password === '') {
        throw new CnpError('wrong-password');
    }
    const keys = await deriveKeys(password, header.usesKeyFile ? keyFileHash : null, header);
    const texts: string[] = [];
    for (const { header: next, content } of parsed) {
        // Another salt or other parameters mean another key
        if (!areEqual(next.salt, header.salt) || next.memorySize !== header.memorySize || next.iterations !== header.iterations || next.parallelism !== header.parallelism) {
            throw new CnpError('damaged');
        }
        texts.push(await open(next, content, keys));
    }
    const { iv: _, ...sessionHeader } = header;
    return { texts, session: { header: sessionHeader, keys } };
}

/** Checks everything that can be checked without the password */
export async function readHeader(file: string): Promise<Header> {
    return (await parse(file)).header;
}

/** Returns the header and the content without the checksum */
async function parse(file: string): Promise<{ header: Header; content: Bytes }> {
    file = file.trimStart();
    if (!file.startsWith(signature)) {
        throw new CnpError(/^CNP[0-9]+:/.test(file) ? 'newer-version' : looksLikeOldFormat(file) ? 'old-format' : 'not-cnp');
    }
    const data = fromBase64(file.slice(signature.length));
    if (data === null || data.length < headerSize + blockSize + 2 * hashSize) {
        throw new CnpError('damaged');
    }
    const content = data.subarray(0, data.length - hashSize);
    if (!areEqual(await computeChecksum(content), data.subarray(content.length))) {
        throw new CnpError('damaged');
    }
    return { header: parseHeader(content), content };
}

// The files saved by v1.8.0 and older are Base64 without a signature
function looksLikeOldFormat(file: string): boolean {
    const data = fromBase64(file);
    return data !== null && data.length >= blockSize;
}

function writeHeader(header: Header): Bytes {
    const bytes = new Uint8Array(headerSize);
    const view = new DataView(bytes.buffer);
    view.setUint8(0, header.usesKeyFile ? 1 : 0);
    view.setInt32(1, header.memorySize, true);
    view.setInt32(5, header.iterations, true);
    view.setInt32(9, header.parallelism, true);
    bytes.set(header.salt, 13);
    bytes.set(header.iv, 13 + saltSize);
    return bytes;
}

function parseHeader(content: Bytes): Header {
    const view = new DataView(content.buffer, content.byteOffset, content.byteLength);
    const flags = view.getUint8(0);
    const header: Header = {
        usesKeyFile: flags === 1,
        memorySize: view.getInt32(1, true),
        iterations: view.getInt32(5, true),
        parallelism: view.getInt32(9, true),
        salt: content.slice(13, 13 + saltSize),
        iv: content.slice(13 + saltSize, headerSize)
    };
    if (flags > 1 || header.parallelism < 1 || header.parallelism > limits.parallelism || header.iterations < 1 || header.iterations > limits.iterations ||
        header.memorySize < 8 * header.parallelism || header.memorySize > limits.memorySize) {
        throw new CnpError('damaged');
    }
    return header;
}

interface Keys {
    encryption: CryptoKey;
    authentication: CryptoKey;
}

async function deriveKeys(password: string, keyFileHash: Uint8Array | null, header: Header): Promise<Keys> {
    const key = await argon2id({
        password: encoder.encode(password),
        salt: header.salt,
        ...(keyFileHash === null ? {} : { secret: keyFileHash }),
        memorySize: header.memorySize,
        iterations: header.iterations,
        parallelism: header.parallelism,
        hashLength: keySize,
        outputType: 'binary'
    });
    // The encryption and the authentication must not use the same key
    const master = await importMacKey(new Uint8Array(key));
    const [encryption, authentication] = await Promise.all(['encryption', 'authentication'].map((purpose) => crypto.subtle.sign('HMAC', master, encoder.encode(purpose))));
    return {
        encryption: await crypto.subtle.importKey('raw', encryption!, 'AES-CBC', false, ['encrypt', 'decrypt']),
        authentication: await importMacKey(new Uint8Array(authentication!))
    };
}

function importMacKey(key: Bytes): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

// The signature is included, so the codes are valid only for this version of the format
async function computeMac(key: CryptoKey, content: Bytes): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, concat(encoder.encode(signature), content)));
}

async function computeChecksum(content: Bytes): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', concat(encoder.encode(signature), content)));
}

function areEqual(a: Uint8Array, b: Uint8Array): boolean {
    let difference = a.length ^ b.length;
    for (let i = 0; i < a.length; i++) {
        difference |= a[i]! ^ (b[i] ?? 0);
    }
    return difference === 0;
}

function concat(a: Uint8Array, b: Uint8Array): Bytes {
    const result = new Uint8Array(a.length + b.length);
    result.set(a);
    result.set(b, a.length);
    return result;
}

function toBase64(bytes: Uint8Array): string {
    const parts: string[] = [];
    const partSize = 0x8000; // the number of arguments of a function is limited
    for (let i = 0; i < bytes.length; i += partSize) {
        parts.push(String.fromCharCode(...bytes.subarray(i, i + partSize)));
    }
    return btoa(parts.join(''));
}

/** Returns null if the text is not Base64. Line breaks and spaces are allowed, as in the Windows app */
export function fromBase64(text: string): Bytes | null {
    text = text.replace(/[ \t\r\n]+/g, '');
    if (text.length % 4 !== 0) {
        return null;
    }
    let decoded: string;
    try {
        decoded = atob(text);
    } catch {
        return null;
    }
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i++) {
        bytes[i] = decoded.charCodeAt(i);
    }
    return bytes;
}
