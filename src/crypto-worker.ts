// Calculating a key takes a second and 64 MB, so it is done outside of the page. The worker is used once, then its memory is freed
import { CnpError, decrypt, decryptSession, encrypt, encryptInSession, readHeader, startSession } from './cnp.ts';
import { decryptOldFormat, isOldFormat, needsSalt } from './old-format.ts';

export interface FileInfo {
    usesKeyFile: boolean;
    /** Saved by a version older than 2.0.0 */
    isOld: boolean;
    /** The salt of the oldest files was only in the settings of the app */
    needsSalt: boolean;
}

export const actions = {
    encrypt,
    /** @param salt Only for a file that needs it */
    decrypt: (file: string, password: string, keyFileHash: Uint8Array | null, salt = '') => isOldFormat(file) ? decryptOldFormat(file, password, salt) : decrypt(file, password, keyFileHash),
    /** A file with the text, and one with its name for the copy in the browser, see drafts.ts. The key is calculated once for both */
    encryptWithName: async (text: string, name: string, password: string, keyFileHash: Uint8Array | null) => {
        const session = await startSession(password, keyFileHash);
        return { file: await encryptInSession(text, session), meta: await encryptInSession(JSON.stringify({ name }), session) };
    },
    startSession,
    decryptSession,
    /** Checks everything that can be checked without the password */
    getInfo: async (file: string): Promise<FileInfo> => isOldFormat(file) ? { usesKeyFile: false, isOld: true, needsSalt: needsSalt(file) } : { usesKeyFile: (await readHeader(file)).usesKeyFile, isOld: false, needsSalt: false }
};

export type WorkerAnswer = { result: unknown } | { code: string } | { message: string };

/** Argon2id needs 64 MB at once, and some old phones don't have it */
function getMessage(error: unknown): string {
    return error instanceof RangeError ? 'There is not enough memory. Close other apps and tabs, then try again.' : String(error instanceof Error ? error.message : error);
}

addEventListener('message', async ({ data: [action, ...parameters] }: MessageEvent) => {
    let answer: WorkerAnswer;
    try {
        answer = { result: await (actions[action as keyof typeof actions] as (...parameters: unknown[]) => Promise<unknown>)(...parameters) };
    } catch (error) {
        answer = error instanceof CnpError ? { code: error.code } : { message: getMessage(error) };
    }
    postMessage(answer);
});
