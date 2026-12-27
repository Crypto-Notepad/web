// The place for copies of unsaved text: IndexedDB. Only encrypted files are written here, see drafts.ts

/** Everything that is readable is in the encrypted `meta`, so the name of the note is not stored in clear */
export interface DraftRecord {
    id: string;
    /** When the copy was made first, only for the order. It is the only thing that is not encrypted */
    created: number;
    /** A file with a JSON text that has the name of the note */
    meta: string;
    /** A file with the text of the note */
    copy: string;
}

const databaseName = 'crypto-notepad';
const storeName = 'drafts';

function wrap<Result>(request: IDBRequest<Result>): Promise<Result> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Rejects if the browser has no storage, for example in a private window or in a page that is opened from the disk */
function openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('The storage is blocked.'));
    });
}

/** One connection for the page, it is opened when it is needed first */
let connection: Promise<IDBDatabase> | null = null;

async function transaction(mode: IDBTransactionMode): Promise<{ store: IDBObjectStore; done: Promise<void> }> {
    connection ??= openDatabase();
    let database: IDBDatabase;
    try {
        database = await connection;
    } catch (error) {
        connection = null; // the next call tries again
        throw error;
    }
    const tx = database.transaction(storeName, mode);
    const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('The storage is full or not available.'));
    });
    return { store: tx.objectStore(storeName), done };
}

export async function putDraft(record: DraftRecord): Promise<void> {
    const { store, done } = await transaction('readwrite');
    store.put(record);
    await done;
}

export async function removeDraft(id: string): Promise<void> {
    const { store, done } = await transaction('readwrite');
    store.delete(id);
    await done;
}

/** The oldest first */
export async function listDrafts(): Promise<DraftRecord[]> {
    const { store } = await transaction('readonly');
    return (await wrap<DraftRecord[]>(store.getAll())).sort((a, b) => a.created - b.created);
}
