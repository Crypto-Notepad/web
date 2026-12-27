// A second implementation of the format with the cryptography of Node.js, to check that both give the same result
import { argon2Sync, createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Parameters {
    memory: number;
    passes: number;
    parallelism: number;
    flags: number;
}

export const samplePassword = 'test Пароль 1';
export const sampleText = 'Saved by Crypto Notepad\nПривіт, світе\n你好 😀\n';

export function readSample(name: string): Buffer {
    return readFileSync(new URL(`samples/${name}`, import.meta.url));
}

export function hashKeyFile(content: Uint8Array): Uint8Array {
    return new Uint8Array(createHash('sha512').update(content).digest());
}

function deriveKeys(password: string, secret: Uint8Array | null, salt: Buffer, { memory, passes, parallelism }: Parameters) {
    const key = argon2Sync('argon2id', { message: Buffer.from(password), nonce: salt, memory, passes, parallelism, tagLength: 32, ...(secret ? { secret } : {}) });
    return {
        encryption: createHmac('sha256', key).update('encryption').digest(),
        authentication: createHmac('sha256', key).update('authentication').digest()
    };
}

export function referenceEncrypt(text: string, password: string, secret: Uint8Array | null, changes: Partial<Parameters> = {}): string {
    const parameters: Parameters = { memory: 65536, passes: 3, parallelism: 4, flags: secret ? 1 : 0, ...changes };
    const header = Buffer.alloc(13);
    header.writeUInt8(parameters.flags, 0);
    header.writeInt32LE(parameters.memory, 1);
    header.writeInt32LE(parameters.passes, 5);
    header.writeInt32LE(parameters.parallelism, 9);
    const salt = randomBytes(32), iv = randomBytes(16);
    // A file with wrong parameters is only needed to check that it is refused, calculating its key could take all the memory
    const isAllowed = parameters.memory <= 262144 && parameters.memory >= 8 * parameters.parallelism && parameters.passes >= 1 && parameters.passes <= 20 && parameters.parallelism >= 1;
    const keys = isAllowed ? deriveKeys(password, secret, salt, parameters) : { encryption: randomBytes(32), authentication: randomBytes(32) };
    const cipher = createCipheriv('aes-256-cbc', keys.encryption, iv);
    let content = Buffer.concat([header, salt, iv, cipher.update(text, 'utf8'), cipher.final()]);
    content = Buffer.concat([content, createHmac('sha256', keys.authentication).update('CNP2:').update(content).digest()]);
    content = Buffer.concat([content, createHash('sha256').update('CNP2:').update(content).digest()]);
    return 'CNP2:' + content.toString('base64');
}

export function referenceDecrypt(file: string, password: string, secret: Uint8Array | null): string {
    const data = Buffer.from(file.slice(5), 'base64');
    const parameters = { flags: data.readUInt8(0), memory: data.readInt32LE(1), passes: data.readInt32LE(5), parallelism: data.readInt32LE(9) };
    const keys = deriveKeys(password, secret, data.subarray(13, 45), parameters);
    const content = data.subarray(0, -64);
    const mac = createHmac('sha256', keys.authentication).update('CNP2:').update(content).digest();
    const checksum = createHash('sha256').update('CNP2:').update(data.subarray(0, -32)).digest();
    if (!mac.equals(data.subarray(-64, -32)) || !checksum.equals(data.subarray(-32))) {
        throw new Error('wrong codes');
    }
    const decipher = createDecipheriv('aes-256-cbc', keys.encryption, data.subarray(45, 61));
    return Buffer.concat([decipher.update(content.subarray(61)), decipher.final()]).toString('utf8');
}
