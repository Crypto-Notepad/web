import { get } from './dialogs.ts';
import { canSaveToSameFile } from './files.ts';
import { RecordStore } from './record-store.ts';
import { registerSettings } from './settings-store.ts';
import { load, save } from './storage.ts';

/**
 * The access to the last key file, so it doesn't have to be selected for every note. It is off by default, as in the Windows app: anybody who uses
 * this browser can see which file it is. Its content is never kept. It works in browsers that can open the same file again
 */
export interface KeptKeyFile {
    name: string;
    handle: FileSystemFileHandle;
}

const store = new RecordStore<KeptKeyFile & { id: string }>('crypto-notepad-key-file', 'files');
const id = 'last';
let queue: Promise<unknown> = Promise.resolve();

export const isKeyFileKept = () => canSaveToSameFile && load('keep-key-file') === 'yes';

export function keepKeyFile(handle: FileSystemFileHandle): void {
    if (isKeyFileKept()) {
        queue = queue.then(() => store.put({ id, name: handle.name, handle })).catch(() => undefined);
    }
}

export async function getKeptKeyFile(): Promise<KeptKeyFile | null> {
    if (!isKeyFileKept()) {
        return null;
    }
    await queue;
    return (await store.list().catch(() => []))[0] ?? null;
}

export function startKeyFileMemory(): void {
    const checkbox = get<HTMLInputElement>('#keep-key-file');
    get('#keep-key-file-option').hidden = !canSaveToSameFile;
    const show = () => {
        checkbox.checked = isKeyFileKept();
        if (!checkbox.checked && canSaveToSameFile) {
            queue = queue.then(() => isKeyFileKept() ? undefined : store.remove(id)).catch(() => undefined);
        }
    };
    checkbox.addEventListener('change', () => {
        save('keep-key-file', checkbox.checked ? 'yes' : 'no');
        show();
    });
    registerSettings({ names: ['keep-key-file'], show });
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-keep-key-file') {
            show();
        }
    });
    checkbox.checked = isKeyFileKept();
}
