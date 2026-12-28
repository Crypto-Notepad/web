import workerSource from 'crypto-worker-source';
import type { CnpErrorCode } from './cnp.ts';
import type { actions, WorkerAnswer } from './crypto-worker.ts';
import { startWorker } from './trusted-types.ts';

type Actions = typeof actions;

const messages: Record<CnpErrorCode, string> = {
    'not-cnp': 'This is not a Crypto Notepad file.',
    'old-format': 'This file was saved by a version older than 2.0.0.', // only readers of the current format say it
    'newer-version': 'This file was saved by a newer version of Crypto Notepad.',
    'damaged': 'The file is damaged.',
    'key-file-needed': 'This file can be opened only with its key file.',
    'wrong-password': 'Invalid password!',
    'old-wrong-password': 'Invalid password, or the file is damaged. Files saved by versions older than 2.0.0 don\'t let the app tell which.'
};

export class FileError extends Error {
    readonly code: CnpErrorCode;

    constructor(code: CnpErrorCode) {
        super(messages[code]);
        this.code = code;
    }
}

export function run<Name extends keyof Actions>(action: Name, ...parameters: Parameters<Actions[Name]>): Promise<Awaited<ReturnType<Actions[Name]>>> {
    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    const worker = startWorker(url);
    return new Promise<Awaited<ReturnType<Actions[Name]>>>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<WorkerAnswer>) => {
            if ('result' in data) {
                resolve(data.result as Awaited<ReturnType<Actions[Name]>>);
            } else {
                reject('code' in data ? new FileError(data.code as CnpErrorCode) : new Error(data.message));
            }
        };
        worker.onerror = (event) => reject(new Error(event.message || 'The encryption can\'t be started in this browser.'));
        worker.postMessage([action, ...parameters]);
    }).finally(() => {
        worker.terminate();
        URL.revokeObjectURL(url);
    });
}
