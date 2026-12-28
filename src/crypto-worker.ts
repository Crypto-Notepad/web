// Calculating a key takes a second and 64 MB, so it is done outside of the page. The worker is used once, then its memory is freed
import { CnpError, decrypt, decryptSession, encrypt, readHeader, startSession } from './cnp.ts';

export const actions = {
    encrypt,
    decrypt,
    startSession,
    decryptSession,
    usesKeyFile: async (file: string) => (await readHeader(file)).usesKeyFile
};

export type WorkerAnswer = { result: unknown } | { code: string } | { message: string };

addEventListener('message', async ({ data: [action, ...parameters] }: MessageEvent) => {
    let answer: WorkerAnswer;
    try {
        answer = { result: await (actions[action as keyof typeof actions] as (...parameters: unknown[]) => Promise<unknown>)(...parameters) };
    } catch (error) {
        answer = error instanceof CnpError ? { code: error.code } : { message: String(error instanceof Error ? error.message : error) };
    }
    postMessage(answer);
});
