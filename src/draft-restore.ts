import type { Session } from './cnp.ts';
import { run } from './crypto.ts';
import { ask, get, getErrorText, showError, showForm } from './dialogs.ts';
import type { DraftRecord } from './draft-store.ts';
import { adoptDraft, deleteOrphan, findOrphans, isKeeping } from './drafts.ts';
import type { KeyFile } from './key-file.ts';

export interface RestoredNote {
    id: string;
    name: string;
    text: string;
    password: string;
    keyFile: KeyFile | null;
}

/** The text of a copy, its name and the keys for the next copies */
export async function decryptDraft(record: DraftRecord, password: string, keyFile: KeyFile | null): Promise<{ name: string; text: string; session: Session }> {
    try {
        const { texts: [meta, text], session } = await run('decryptSession', [record.meta, record.copy], password, keyFile?.hash ?? null) as { texts: [string, string]; session: Session };
        return { name: String(JSON.parse(meta).name), text, session };
    } catch (error) {
        throw keyFile && error instanceof Error && 'code' in error && error.code === 'wrong-password' ? new Error('Invalid password or key file!') : error;
    }
}

const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** The copies of closed pages are offered one by one. The password and the key file are asked as for a file */
export async function offerRestore(apply: (note: RestoredNote, adopt: () => Promise<boolean>) => Promise<boolean>): Promise<void> {
    if (!isKeeping()) {
        return;
    }
    let orphans: DraftRecord[];
    try {
        orphans = await findOrphans();
    } catch {
        return; // the storage is not available, there is nothing to offer
    }
    for (const [index, record] of orphans.entries()) {
        while (document.querySelector('dialog[open]')) {
            await sleep(300); // a question of the start, or a window of the user
        }
        if (!await offer(record, index + 1, orphans.length, apply)) {
            return;
        }
    }
}

/** Returns false if the user wants to be asked later */
async function offer(record: DraftRecord, number: number, count: number, apply: (note: RestoredNote, adopt: () => Promise<boolean>) => Promise<boolean>): Promise<boolean> {
    let usesKeyFile: boolean;
    try {
        usesKeyFile = (await run('getInfo', record.copy)).usesKeyFile;
    } catch {
        return await ask('A saved copy of unsaved text is damaged and can\'t be restored.', 'Keep it', 'Delete') === 1 ? await deleteOrphan(record.id).then(() => true, () => true) : true;
    }
    const dialog = get<HTMLDialogElement>('#restore-dialog');
    let wantsDelete = false;
    const deleteButton = get('#restore-delete');
    const onDelete = () => {
        wantsDelete = true;
        dialog.close();
    };
    deleteButton.addEventListener('click', onDelete);
    const result = await showForm('restore-dialog', (form) => {
        get('#restore-title').textContent = count > 1 ? `Restore unsaved changes (${number} of ${count})` : 'Restore unsaved changes';
        get('.key-file', form.form).hidden = !usesKeyFile;
        if (usesKeyFile) {
            void form.suggestKeyFile();
        }
    }, async (form) => {
        const password = form.input('password').value;
        const keyFile = usesKeyFile ? await form.readKeyFile() : null;
        if (usesKeyFile && !keyFile) {
            throw new Error('Select the key file of this note.');
        }
        return { ...await decryptDraft(record, password, keyFile), password, keyFile };
    });
    deleteButton.removeEventListener('click', onDelete);
    if (wantsDelete) {
        if (await ask('Delete the saved copy? The changes will be lost.', 'Cancel', 'Delete') !== 1) {
            return offer(record, number, count, apply);
        }
        try {
            await deleteOrphan(record.id);
        } catch (error) {
            await showError('Unable to delete the copy:', error);
        }
        return true;
    }
    if (!result) {
        return false;
    }
    try {
        const { name, text, session } = result;
        // The page works with the copy from now on, so the next copies replace it
        const adopt = () => adoptDraft(record, session, result.password, result.keyFile, name);
        await apply({ id: record.id, name, text, password: result.password, keyFile: result.keyFile }, adopt);
    } catch (error) {
        await showError('Unable to restore the note:', getErrorText(error));
    }
    return true;
}
