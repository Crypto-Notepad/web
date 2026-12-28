import { encryptInSession, type Session } from './cnp.ts';
import { run } from './crypto.ts';
import { ask, get } from './dialogs.ts';
import { type DraftRecord, listDrafts, putDraft, removeDraft } from './draft-store.ts';
import type { KeyFile } from './key-file.ts';
import { checkLocks, holdRecord } from './record-lock.ts';
import { onResetSettings } from './settings-store.ts';
import { load, remove, save } from './storage.ts';

/**
 * Keeps an encrypted copy of the text of a note with a password while it has changes that are not saved, so a phone that closes the page
 * doesn't take them. The copy is a file of the same format: the same password and key file open it.
 * The key is calculated once (a second and 64 MB) for a note, and every copy has a new initialization vector.
 * The keys are only CryptoKey objects, they are cleared when the note is locked or replaced
 */
export interface DraftsHost {
    isChanged(): boolean;
    /** Null while the note is locked */
    getText(): string | null;
    getName(): string;
    /** Null if the note has no password, or is locked */
    getPassword(): string | null;
    getKeyFile(): KeyFile | null;
    /** The copy has the same id as the kept note, see opened-note.ts, so they find each other after a restart. Null if the note is not kept */
    getId(): string | null;
    report(text: string): void;
    /** Starts saving, to set a password */
    saveNote(): void;
}

interface Own {
    id: string;
    created: number;
    release: () => void;
}

interface Keys {
    password: string;
    keyFile: KeyFile | null;
    session: Promise<Session>;
    /** The encrypted name that was last written, and the name */
    meta: string | null;
    metaName: string | null;
}

/** The pause in typing after which a copy is made, and the longest time without a copy while the user keeps typing */
const delay = 2000;
const longestWait = 10_000;
/** The longest time that saving waits for a copy */
const longestSaving = 1000;
/** A note without a password is long enough to be a loss */
const longText = 100;

let host: DraftsHost;
let isAvailable = false;
let isOn = true;
let own: Own | null = null;
let keys: Keys | null = null;
let written: string | null = null;
let queue: Promise<void> = Promise.resolve();
let timer = 0;
let firstChange = 0;
let hasFailed = false;

export const holdDraft = (id: string) => holdRecord('draft', id);

/** The copies that no page of the app is working with */
export async function findOrphans(): Promise<DraftRecord[]> {
    const orphans: DraftRecord[] = [];
    for (const record of await listDrafts()) {
        const release = await holdDraft(record.id);
        if (release) {
            release();
            orphans.push(record);
        }
    }
    return orphans;
}

/** Deletes a copy of another page that is closed. False if a page has taken it meanwhile */
export async function deleteOrphan(id: string): Promise<boolean> {
    const release = await holdDraft(id);
    if (!release) {
        return false;
    }
    try {
        await removeDraft(id);
    } finally {
        release();
    }
    return true;
}

/**
 * The note was restored from a copy: the page works with it now. False if another page has taken it
 * @param held The right on the copy, if the page already has it
 */
export async function adoptDraft(record: DraftRecord, session: Session, password: string, keyFile: KeyFile | null, name: string, held: (() => void) | null = null): Promise<boolean> {
    const release = held ?? await holdDraft(record.id);
    if (!release) {
        return false;
    }
    forgetDraft();
    own = { id: record.id, created: record.created, release };
    keys = { password, keyFile, session: Promise.resolve(session), meta: record.meta, metaName: name };
    written = null;
    if (!isKeeping()) {
        forgetDraft(); // it was turned off while the note was locked
    }
    return true;
}

export function isKeeping(): boolean {
    return isAvailable && isOn;
}

const enqueue = (action: () => Promise<void>) => {
    queue = queue.then(action).catch((error) => {
        if (!hasFailed) {
            hasFailed = true;
            host.report(`Unsaved changes are not kept: ${error instanceof Error ? error.message : error}`);
        }
    });
    return queue;
};

async function removeRecord(current: Own): Promise<void> {
    if (own === current) {
        own = null;
        written = null;
    }
    try {
        await removeDraft(current.id);
    } finally {
        current.release();
    }
}

/** The note is replaced or its changes are not needed: the copy is deleted and the keys are cleared */
export function forgetDraft(): void {
    clearTimeout(timer);
    firstChange = 0;
    keys = null;
    written = null;
    const current = own;
    own = null;
    if (current) {
        void enqueue(() => removeRecord(current));
    }
}

function getKeys(password: string, keyFile: KeyFile | null): Keys {
    if (!keys || keys.password !== password || keys.keyFile !== keyFile) {
        // The key is calculated at the first change, so it is ready when the page goes to the background
        const session = run('startSession', password, keyFile?.hash ?? null);
        session.catch(() => { if (keys?.session === session) keys = null; });
        keys = { password, keyFile, session, meta: null, metaName: null };
        written = null;
    }
    return keys;
}

async function takeRecord(): Promise<void> {
    if (!own) {
        const id = host.getId() ?? crypto.randomUUID();
        own = { id, created: Date.now(), release: (await holdDraft(id)) ?? (() => undefined) };
    }
}

async function write(): Promise<void> {
    firstChange = 0;
    const password = host.getPassword();
    if (host.getText() === null || password === null || !host.isChanged()) {
        return;
    }
    const current = getKeys(password, host.getKeyFile());
    const session = await current.session;
    const text = host.getText();
    if (text === null || !host.isChanged() || keys !== current) {
        return;
    }
    const name = host.getName();
    if (current.metaName !== name || current.meta === null) {
        current.meta = await encryptInSession(JSON.stringify({ name }), session);
        current.metaName = name;
        written = null;
    }
    if (text === written) {
        return;
    }
    const copy = await encryptInSession(text, session);
    if (host.getText() === null || !host.isChanged() || keys !== current) {
        return; // saved or locked meanwhile, so the copy must not come back
    }
    await takeRecord();
    await putDraft({ id: own!.id, created: own!.created, meta: current.meta!, copy });
    written = text;
    hasFailed = false;
}

/**
 * A copy for the time of saving: the page can be stopped while the user selects the place, and on Android it leaves an empty file.
 * The next copy of the text replaces it, and it is deleted when the note has no changes any more, as the other ones
 * The file is more important than the copy, so the saving goes on if the storage of the browser doesn't answer.
 * @param copy The encrypted note
 * @param meta Its encrypted name, made with the same key
 */
export async function keepWhileSaving(copy: string, meta: string): Promise<void> {
    if (!isKeeping()) {
        return;
    }
    let isLate = false;
    const kept = enqueue(async () => {
        if (isLate) {
            return;
        }
        await takeRecord();
        const current = own!;
        await putDraft({ id: current.id, created: current.created, meta, copy });
        written = null;
        hasFailed = false;
        if (isLate && (!host.isChanged() || host.getPassword() === null)) {
            await removeRecord(current); // the saving is over
        }
    });
    await Promise.race([kept, new Promise((resolve) => setTimeout(resolve, longestSaving))]);
    isLate = true;
}

/** Makes a copy at once, for the moment when the page goes to the background */
export function flushDraft(): Promise<void> {
    clearTimeout(timer);
    return isKeeping() && keys ? enqueue(write) : queue;
}

/** True if the changes can be restored after the page is closed. Makes a copy if there is none yet */
export async function areChangesKept(): Promise<boolean> {
    await flushDraft();
    return isKeeping() && own !== null && !hasFailed;
}

function showPasswordBar(show: boolean): void {
    get('#password-bar').hidden = !show;
}

/** Called when the note or its state could change. It is cheap */
export function syncDrafts(): void {
    if (!isKeeping()) {
        return;
    }
    const changed = host.isChanged();
    const text = host.getText();
    const password = host.getPassword();
    if (text === null || password === null) {
        keys = null; // the note is locked or has no password: the keys and the text are cleared
        written = null;
    }
    if (!changed || text === null || password === null) {
        clearTimeout(timer);
        firstChange = 0;
        const current = own;
        if (!changed && current) {
            void enqueue(() => removeRecord(current));
        }
        // The text of a note without a password can't be kept. It is said once, when the text is long enough to be a loss
        if (changed && text !== null && load('password-tip') === null && text.length >= longText) {
            save('password-tip', 'shown'); // once on this device
            showPasswordBar(true);
        } else if (!changed || text === null || password !== null) {
            showPasswordBar(false);
        }
        return;
    }
    showPasswordBar(false);
    getKeys(password, host.getKeyFile());
    const now = Date.now();
    firstChange ||= now;
    clearTimeout(timer);
    timer = window.setTimeout(() => void enqueue(write), Math.min(delay, Math.max(0, firstChange + longestWait - now)));
}

function setOn(value: boolean): void {
    isOn = value;
    if (value) {
        syncDrafts();
    } else {
        forgetDraft();
        showPasswordBar(false);
    }
}

/** Turns it off: the copy of this page is deleted, and so are the ones of closed pages, after a question */
async function confirmTurningOff(): Promise<boolean> {
    const orphans = await findOrphans().catch(() => []);
    if (orphans.length > 0) {
        if (await ask('Delete the saved copies of unsaved text?', 'Cancel', 'Delete') !== 1) {
            return false;
        }
        await Promise.all(orphans.map((record) => deleteOrphan(record.id).catch(() => false)));
    }
    return true;
}

/** Works only if the browser has a storage and can tell which copies are in use. Otherwise the setting is disabled and nothing is stored */
export async function startDrafts(newHost: DraftsHost): Promise<boolean> {
    host = newHost;
    const checkbox = get<HTMLInputElement>('#keep-changes');
    isOn = load('keep-changes') !== 'no';
    checkbox.checked = isOn;
    get('#password-bar-save').addEventListener('click', () => {
        showPasswordBar(false);
        host.saveNote();
    });
    get('#close-password-bar').addEventListener('click', () => showPasswordBar(false));
    // It is not in the file with settings, because turning it off deletes unsaved text
    onResetSettings(() => {
        remove('keep-changes'); // it never deletes a copy: the standard value is "on"
        checkbox.checked = true;
        setOn(true);
    });
    try {
        await checkLocks();
        await listDrafts();
        isAvailable = true;
    } catch {
        checkbox.disabled = true;
        checkbox.checked = false;
        get('#keep-unavailable').hidden = false;
        return false;
    }
    checkbox.addEventListener('change', async () => {
        if (!checkbox.checked && !await confirmTurningOff()) {
            checkbox.checked = true;
            return;
        }
        save('keep-changes', checkbox.checked ? 'yes' : 'no');
        setOn(checkbox.checked);
    });
    // Other pages of the app follow the setting
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-keep-changes') {
            checkbox.checked = load('keep-changes') !== 'no';
            setOn(checkbox.checked);
        }
    });
    addEventListener('pagehide', () => void flushDraft());
    document.addEventListener('freeze', () => void flushDraft());
    document.addEventListener('visibilitychange', () => document.hidden && void flushDraft());
    if (!isOn) {
        // It could be turned off while a page was holding a copy
        await findOrphans().then((orphans) => Promise.all(orphans.map((record) => deleteOrphan(record.id)))).catch(() => undefined);
    }
    syncDrafts();
    return true;
}
