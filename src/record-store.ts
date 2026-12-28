function wrap<Result>(request: IDBRequest<Result>): Promise<Result> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Records with an `id` in their own IndexedDB database. The methods reject if the browser has no storage, for example in a private window */
export class RecordStore<Type extends { id: string }> {
    /** One connection for the page, it is opened when it is needed first */
    private connection: Promise<IDBDatabase> | null = null;
    private readonly databaseName: string;
    private readonly storeName: string;

    constructor(databaseName: string, storeName: string) {
        this.databaseName = databaseName;
        this.storeName = storeName;
    }

    async put(record: Type): Promise<void> {
        const { store, done } = await this.transaction('readwrite');
        store.put(record);
        await done;
    }

    async remove(id: string): Promise<void> {
        const { store, done } = await this.transaction('readwrite');
        store.delete(id);
        await done;
    }

    async list(): Promise<Type[]> {
        const { store } = await this.transaction('readonly');
        return wrap<Type[]>(store.getAll());
    }

    private open(): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.databaseName, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(this.storeName, { keyPath: 'id' });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error('The storage is blocked.'));
        });
    }

    private async transaction(mode: IDBTransactionMode): Promise<{ store: IDBObjectStore; done: Promise<void> }> {
        this.connection ??= this.open();
        let database: IDBDatabase;
        try {
            database = await this.connection;
        } catch (error) {
            this.connection = null; // the next call tries again
            throw error;
        }
        const tx = database.transaction(this.storeName, mode);
        const done = new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('The storage is full or not available.'));
        });
        return { store: tx.objectStore(this.storeName), done };
    }
}
