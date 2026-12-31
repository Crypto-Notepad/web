import { get } from './dialogs.ts';
import { canSaveToSameFile, isAccessAllowed, type OpenedFile } from './files.ts';
import { refreshMoreMenu } from './more-menu.ts';
import { RecordStore } from './record-store.ts';
import { registerSettings } from './settings-store.ts';
import { load, save } from './storage.ts';

/**
 * The list of recent files. It is off by default, because the names can be read by anybody who uses this browser.
 * Only the name of the file and the access to it are kept, never the text, not even encrypted.
 * It works in browsers that can open the same file again
 */
interface RecentRecord {
    id: string;
    name: string;
    handle: FileSystemFileHandle;
    /** When the file was opened, or saved for the first time */
    used: number;
}

const maxCount = 10;
const store = new RecordStore<RecentRecord>('crypto-notepad-recent', 'files');
let getHandle: () => FileSystemFileHandle | null;
let isOn = false;
let last: FileSystemFileHandle | null = null;
let queue: Promise<unknown> = Promise.resolve();

function enqueue<Result>(action: () => Promise<Result>): Promise<Result> {
    const result = queue.then(action);
    queue = result.catch(() => undefined);
    return result;
}

async function list(): Promise<RecentRecord[]> {
    return (await store.list()).sort((a, b) => b.used - a.used);
}

async function add(handle: FileSystemFileHandle): Promise<void> {
    if (!isOn) {
        return; // it was turned off while this was waiting
    }
    const records = await list();
    const same = await Promise.all(records.map((record) => record.handle.isSameEntry(handle)));
    await store.put({ id: crypto.randomUUID(), name: handle.name, handle, used: Date.now() });
    const others = records.filter((_, i) => !same[i]);
    for (const { id } of [...records.filter((_, i) => same[i]), ...others.slice(maxCount - 1)]) {
        await store.remove(id);
    }
}

async function clear(): Promise<void> {
    for (const { id } of await store.list()) {
        await store.remove(id);
    }
}

/** Called when the note could change. It is cheap */
export function syncRecent(): void {
    const handle = isOn ? getHandle() : null;
    if (handle && handle !== last) {
        last = handle;
        void enqueue(() => add(handle)).catch(() => undefined); // without the storage there is only no list
    }
}

/** The file is deleted */
export async function removeRecent(handle: FileSystemFileHandle): Promise<void> {
    await enqueue(async () => {
        for (const record of await list()) {
            if (await record.handle.isSameEntry(handle)) {
                await store.remove(record.id);
            }
        }
    }).catch(() => undefined);
}

/** The file is read again, so its new text is opened. Must be called right after a click, because the browser can ask about the access */
async function readFile({ id, name, handle }: RecentRecord): Promise<OpenedFile> {
    if (!await isAccessAllowed(handle)) {
        throw new Error('The browser is not allowed to open this file.');
    }
    try {
        return { file: await handle.getFile(), handle };
    } catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') {
            await enqueue(() => store.remove(id));
            throw new Error(`"${name}" was moved, renamed or deleted, so it is removed from the list.`);
        }
        throw error;
    }
}

async function show(open: (getFile: () => Promise<OpenedFile>) => void): Promise<void> {
    const dialog = get<HTMLDialogElement>('#recent-dialog');
    const records = await enqueue(list).catch(() => []);
    if (document.querySelector('dialog[open]')) {
        return;
    }
    get('#recent-files').replaceChildren(...records.map((record) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        const name = document.createElement('span');
        const date = document.createElement('small');
        button.type = 'button';
        name.textContent = button.title = record.name;
        date.textContent = new Date(record.used).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        button.append(name, date);
        button.addEventListener('click', () => {
            dialog.close();
            open(() => readFile(record));
        });
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'remove';
        removeButton.textContent = '✕';
        removeButton.title = 'Remove from the list';
        removeButton.ariaLabel = `Remove ${record.name} from the list`;
        removeButton.addEventListener('click', () => {
            void enqueue(() => store.remove(record.id)).catch(() => undefined);
            const next = (item.nextElementSibling ?? item.previousElementSibling)?.querySelector<HTMLElement>('.remove');
            item.remove();
            showCount();
            (next ?? get('.cancel', dialog)).focus();
        });
        item.append(button, removeButton);
        return item;
    }));
    showCount();
    dialog.showModal();
}

function showCount(): void {
    const isEmpty = get('#recent-files').childElementCount === 0;
    get('#recent-empty').hidden = !isEmpty;
    get<HTMLButtonElement>('#recent-clear').disabled = isEmpty;
}

function setOn(value: boolean): void {
    isOn = value;
    last = null;
    get<HTMLInputElement>('#recent-on').checked = value;
    get('#recent-button').hidden = !value;
    refreshMoreMenu();
    if (value) {
        syncRecent();
    } else {
        void enqueue(clear).catch(() => undefined);
    }
}

export function startRecent(handleGetter: () => FileSystemFileHandle | null, open: (getFile: () => Promise<OpenedFile>) => void): void {
    getHandle = handleGetter;
    if (!canSaveToSameFile) {
        return; // the option stays hidden
    }
    const checkbox = get<HTMLInputElement>('#recent-on');
    const dialog = get<HTMLDialogElement>('#recent-dialog');
    get('#recent-option').hidden = false;
    checkbox.addEventListener('change', () => {
        save('recent', checkbox.checked ? 'yes' : 'no');
        setOn(checkbox.checked);
    });
    const read = () => setOn(load('recent') === 'yes');
    registerSettings({ names: ['recent'], show: read });
    // Other windows of the app follow the setting
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-recent' || event.key === null) {
            read();
        }
    });
    get('#recent-button').addEventListener('click', () => void show(open));
    get('#recent-clear').addEventListener('click', () => {
        dialog.close();
        void enqueue(clear).catch(() => undefined);
    });
    get('.cancel', dialog).addEventListener('click', () => dialog.close());
    get<HTMLFormElement>('form', dialog).addEventListener('submit', (event) => event.preventDefault());
    if (load('recent') === 'yes') {
        setOn(true);
    }
}
