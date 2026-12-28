import { RecordStore } from './record-store.ts';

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

const store = new RecordStore<DraftRecord>('crypto-notepad', 'drafts');

export const putDraft = (record: DraftRecord) => store.put(record);
export const removeDraft = (id: string) => store.remove(id);

/** The oldest first */
export async function listDrafts(): Promise<DraftRecord[]> {
    return (await store.list()).sort((a, b) => a.created - b.created);
}
