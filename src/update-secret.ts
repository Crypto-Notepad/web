import type { KeyFile } from './key-file.ts';

/**
 * The password of the opened note during the reload after an update, so it isn't asked again.
 * It is only in the memory of the service worker, for several seconds and for one answer. It is never written to the disk
 */
export interface Secret {
    password: string;
    keyFile: KeyFile | null;
}

/** The storage of the tab: the new page asks only after an update, not after every reload */
const tabKey = 'crypto-notepad-updated';

/** Null if there is no answer, for example from the service worker of an older version */
async function askWorker(message: object): Promise<unknown> {
    if (!('serviceWorker' in navigator)) {
        return null;
    }
    return new Promise((resolve) => {
        setTimeout(() => resolve(null), 2000);
        navigator.serviceWorker.ready.then(({ active }) => {
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = ({ data }) => resolve(data.result ?? null);
            active!.postMessage(message, [port2]);
        }).catch(() => resolve(null));
    });
}

/** @param id The id of the kept note, see opened-note.ts */
export async function keepSecret(id: string, secret: Secret): Promise<void> {
    try {
        sessionStorage.setItem(tabKey, id);
    } catch {
        return;
    }
    await askWorker({ command: 'keepSecret', id, secret });
}

export async function takeSecret(id: string): Promise<Secret | null> {
    try {
        const updated = sessionStorage.getItem(tabKey);
        sessionStorage.removeItem(tabKey);
        if (updated !== id) {
            return null;
        }
    } catch {
        return null;
    }
    return await askWorker({ command: 'takeSecret', id }) as Secret | null;
}
