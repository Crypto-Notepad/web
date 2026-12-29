import { get } from './dialogs.ts';
import { checkLocks, holdRecord } from './record-lock.ts';
import { RecordStore } from './record-store.ts';
import { registerSettings } from './settings-store.ts';
import { load, remove, save } from './storage.ts';

/**
 * Remembers the opened note, so after a reload or an update the app shows it locked instead of an empty page, and also after a restart, if the user wants it.
 * Only the content of the file is kept, and it is encrypted. The name is readable, because it is shown before the password is entered
 */
export interface KeptFile {
    name: string;
    /** The encrypted content of the file, as it was opened or saved last */
    content: string;
    /** Null if the browser can't save to the same file */
    handle: FileSystemFileHandle | null;
    /** When the file was changed last. Notes that were kept by older versions don't have it */
    modified?: number | null;
}

export interface OpenedRecord extends KeptFile {
    id: string;
    /** When the note was opened or saved last */
    used: number;
}

export interface Position {
    start: number;
    end: number;
    top: number;
}

export interface OpenedHost {
    /** Null if the note is not in a file */
    getFile(): KeptFile | null;
    /** The place in the text, null while it is unknown */
    getPosition(): Position | null;
}

const store = new RecordStore<OpenedRecord>('crypto-notepad-opened', 'notes');
/** The storage of the tab: it survives a reload, and other tabs don't see it */
const tabKey = 'crypto-notepad-opened';
/** A note of a closed window is not needed after this time */
const longestTime = 7 * 24 * 60 * 60 * 1000;

let host: OpenedHost;
let isAvailable = false;
let isOn = true;
let own: { record: OpenedRecord; release: () => void } | null = null;
let queue: Promise<void> = Promise.resolve();

const enqueue = (action: () => Promise<void>) => { queue = queue.then(action).catch(() => undefined); }; // without a storage the app starts empty, as before

function getTabId(): string | null {
    try {
        return sessionStorage.getItem(tabKey);
    } catch {
        return null;
    }
}

/** An empty id means that this tab has no note, so a reload doesn't show another one */
function setTabId(id: string): void {
    try {
        sessionStorage.setItem(tabKey, id);
    } catch {
        // the storage is blocked
    }
}

async function write(record: OpenedRecord): Promise<void> {
    try {
        await store.put(record);
    } catch (error) {
        if (!record.handle) {
            throw error;
        }
        await store.put({ ...record, handle: null }); // the browser can't keep the access to this file
    }
}

/** The id for the copy of unsaved changes, so they are found together with the note */
export function getOpenedId(): string | null {
    return own?.record.id ?? null;
}

/** Called when the note could change. It is cheap */
export function syncOpened(): void {
    const file = isAvailable && isOn ? host.getFile() : null;
    if (!file) {
        return;
    }
    const old = own?.record;
    if (old && old.name === file.name && old.content === file.content && old.handle === file.handle) {
        return;
    }
    const record: OpenedRecord = { ...file, id: old?.id ?? crypto.randomUUID(), used: Date.now() };
    if (own) {
        own.record = record;
    } else {
        const current = { record, release: () => undefined as void };
        own = current;
        enqueue(async () => {
            const release = await holdRecord('note', record.id);
            if (release && own === current) {
                own.release = release;
            } else {
                release?.();
            }
        });
        setTabId(record.id);
    }
    enqueue(() => write(record));
}

/** The note is replaced, or it must not be kept any more */
export function forgetOpened(): void {
    if (!own) {
        return;
    }
    const current = own;
    own = null;
    setTabId('');
    remove('position');
    enqueue(async () => {
        try {
            await store.remove(current.record.id);
        } finally {
            current.release();
        }
    });
}

async function take(record: OpenedRecord): Promise<boolean> {
    const release = await holdRecord('note', record.id);
    if (!release) {
        return false;
    }
    own = { record, release };
    setTabId(record.id);
    return true;
}

/** The file of the note whose unsaved changes are restored, if it is kept and no other page works with it */
export async function takeOpened(id: string): Promise<OpenedRecord | null> {
    if (!isAvailable || !isOn) {
        return null;
    }
    const record = (await store.list().catch(() => [])).find((record) => record.id === id);
    return record && await take(record) ? record : null;
}

function loadPosition(): Position & { id: string } | null {
    try {
        return JSON.parse(load('position') ?? 'null');
    } catch {
        return null;
    }
}

/** The place in the text where the user was when the page was closed */
export function getKeptPosition(): Position | null {
    const position = loadPosition();
    return position && position.id === own?.record.id ? position : null;
}

const isLastOpened = () => load('open-last') === 'yes';

/** The note of this tab before the reload. In a new tab or window it is the one that was closed last, if the user has turned it on. Null if there is nothing to show */
export async function claimOpened(): Promise<OpenedRecord | null> {
    if (!isAvailable || !isOn) {
        return null;
    }
    const tabId = getTabId();
    const lastId = loadPosition()?.id;
    const records = tabId === '' || tabId === null && !isLastOpened() ? [] : await store.list().catch(() => []);
    // The page that is closed or reloaded can hold its note a moment longer. In a copy of the tab it is held all the time
    const expected = records.find(({ id }) => id === (tabId ?? lastId));
    for (let attempt = 0; expected && attempt < 10; attempt++) {
        if (await take(expected)) {
            return expected;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (tabId === null) {
        records.sort((a, b) => b.used - a.used);
        for (const record of records) {
            if (await take(record)) {
                return record;
            }
        }
    }
    setTabId('');
    return null;
}

/** The user has started something else before the note was shown, so it stays for the next time */
export function releaseOpened(id: string): void {
    if (own?.record.id === id) {
        own.release();
        own = null;
        setTabId('');
    }
}

function setOn(value: boolean): void {
    isOn = value;
    if (value) {
        syncOpened();
    } else {
        forgetOpened();
    }
}

/**
 * Deletes the notes of the windows that were closed long ago. Not at once, because a browser can stop a tab to save the memory, and it looks closed
 * @param needed The ids of the notes that have a copy of unsaved changes
 */
export function deleteOldOpened(needed: readonly string[]): void {
    if (isAvailable) {
        enqueue(() => deleteOthers(({ id, used }) => !needed.includes(id) && Date.now() - used > longestTime));
    }
}

/** The files stay where they are, only the notes in the browser are deleted */
async function deleteOthers(isOld: (record: OpenedRecord) => boolean = () => true): Promise<void> {
    for (const { id } of (await store.list()).filter(isOld)) {
        const release = await holdRecord('note', id);
        if (release) {
            await store.remove(id).finally(release);
        }
    }
}

export async function startOpened(newHost: OpenedHost): Promise<void> {
    host = newHost;
    const checkbox = get<HTMLInputElement>('#keep-opened');
    const lastCheckbox = get<HTMLInputElement>('#open-last');
    const showLast = () => {
        lastCheckbox.disabled = checkbox.disabled;
        lastCheckbox.checked = checkbox.checked && isLastOpened();
    };
    isOn = load('keep-opened') !== 'no';
    checkbox.checked = isOn;
    showLast();
    const show = () => {
        const value = load('keep-opened') !== 'no';
        checkbox.checked = value && !checkbox.disabled;
        showLast();
        setOn(value);
        if (!value && isAvailable) {
            enqueue(deleteOthers);
        }
    };
    registerSettings({ names: ['keep-opened', 'open-last'], show });
    checkbox.addEventListener('change', () => {
        save('keep-opened', checkbox.checked ? 'yes' : 'no');
        show();
    });
    lastCheckbox.addEventListener('change', () => {
        save('open-last', lastCheckbox.checked ? 'yes' : 'no');
        if (lastCheckbox.checked && !checkbox.checked) {
            save('keep-opened', 'yes'); // there is nothing to open without it
            show();
        }
    });
    // Other pages of the app follow the setting
    addEventListener('storage', (event) => {
        if ((event.key === 'crypto-notepad-keep-opened' || event.key === 'crypto-notepad-open-last') && isAvailable) {
            show();
        }
    });
    addEventListener('pagehide', () => {
        const position = own && host.getPosition();
        if (position) {
            save('position', JSON.stringify({ id: own!.record.id, ...position }));
        }
    });
    try {
        await checkLocks();
        await store.list();
        isAvailable = true;
    } catch {
        checkbox.disabled = true;
        checkbox.checked = false;
        showLast();
    }
}
