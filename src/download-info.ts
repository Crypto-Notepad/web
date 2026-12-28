import { getDevice } from './device.ts';
import { ask } from './dialogs.ts';
import { getDownloadInfo } from './download-text.ts';
import { load, save } from './storage.ts';

let isShown = false;

/** Browsers that can't change files download every saved note as a new file. It is told once, after the first download */
export async function explainDownload(): Promise<void> {
    if (isShown || load('download-info') !== null) {
        return;
    }
    isShown = true;
    save('download-info', 'shown');
    await ask(getDownloadInfo(getDevice()), 'OK');
}
