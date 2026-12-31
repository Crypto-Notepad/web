import { startAutoLock } from './auto-lock.ts';
import { decryptDraft, offerRestore, type RestoredNote } from './draft-restore.ts';
import { type DraftRecord, listDrafts, removeDraft } from './draft-store.ts';
import { adoptDraft, areChangesKept, flushDraft, forgetDraft, holdDraft, isKeeping, keepWhileSaving, startDrafts, syncDrafts } from './drafts.ts';
import { startClipboardClear } from './clipboard-clear.ts';
import { run } from './crypto.ts';
import { ask, get, getErrorText, PasswordForm, showError, showForm } from './dialogs.ts';
import { explainDownload } from './download-info.ts';
import { isReadOnly, refreshEditorCommands, startEditorCommands } from './editor-commands.ts';
import { startEditorOptions } from './editor-options.ts';
import { canDeleteFile, canSaveToSameFile, download, getDroppedFile, isAccessAllowed, type OpenedFile, pickFile, pickSaveTarget, requestWriting, toFileName, writeFile } from './files.ts';
import { startKeyFileMemory } from './key-file-memory.ts';
import { closeFind, refreshFind, startFind } from './find.ts';
import { startGenerator } from './generator.ts';
import type { KeyFile } from './key-file.ts';
import { startHotkeys } from './hotkeys.ts';
import { insertText, startHistory } from './history.ts';
import { startIconSets } from './icon-sets.ts';
import { loadKept, startKeepSetting } from './keep-setting.ts';
import { startLockSettings } from './lock-settings.ts';
import { claimOpened, forgetOpened, getKeptPosition, getOpenedId, deleteOldOpened, type OpenedRecord, type Position, releaseOpened, startOpened, syncOpened, takeOpened } from './opened-note.ts';
import { removeRecent, startRecent, syncRecent } from './recent.ts';
import { startSettings } from './settings.ts';
import { startSettingsStore } from './settings-store.ts';
import { load, save as saveSetting } from './storage.ts';
import { isOpenElsewhere, openInNewWindow, receiveFile, startOtherWindows } from './other-windows.ts';
import { startLinks } from './links.ts';
import { startMoreMenu } from './more-menu.ts';
import { showStatus, startStatusBar } from './status-bar.ts';
import { startToolbarItems } from './toolbar-items.ts';
import { startUpdates } from './updates.ts';
import { keepSecret, takeSecret } from './update-secret.ts';
import { startInstall } from './install.ts';
import { getAction, isFileLaunch, isShareLaunch, startShortcuts, takeShared } from './shortcuts.ts';
import { isEncryptedNote, type NewLine, readTextFile, removeExtension, toTextContent, toTextFileName } from './text-file.ts';
import { startTheme } from './theme.ts';
import { getDevice } from './device.ts';
import { trackViewport } from './viewport.ts';

const appName = 'Crypto Notepad';
const maxFileSize = 50 * 1024 * 1024;

interface Note {
    name: string;
    /** Null if the note can't be saved to the same file */
    handle: FileSystemFileHandle | null;
    /** The last known content of the file, to notice that another program has changed it */
    fileContent: string | null;
    /** When the file was changed last, null if it is not known */
    modified: number | null;
    /** Null for a new note and while the note is locked */
    password: string | null;
    keyFile: KeyFile | null;
    /** Null if the text or the password has to be saved whatever the text is */
    savedText: string | null;
    /** The line breaks of the text file that was opened, they are used for exporting */
    newLine: NewLine;
    /** The file has to be opened with a salt that is not in it, so the note is not kept for a restart until it is saved */
    needsSalt: boolean;
    /** The name of the text file that was opened and is not encrypted. It is null after the reminder to delete it */
    textFileName: string | null;
}

interface LockedNote {
    encrypted: string;
    isChanged: boolean;
    position: Position;
    /** The note was opened before a restart, so its file can be different now */
    restored: RestoredFile | null;
}

interface RestoredFile {
    /** The changes that were not saved, and the right on them */
    draft: DraftRecord | null;
    releaseDraft: () => void;
    /** The answer of the user to the question of the browser about the file, null before it */
    isAllowed: boolean | null;
}

let note = createNote();
let locked: LockedNote | null = null;
let isBusy = false;
let isReloading = false;
let editor = createEditor('');

const lockPanel = new PasswordForm(get<HTMLFormElement>('#lock-panel'));
const buttons = {
    new: get<HTMLButtonElement>('#new-button'),
    open: get<HTMLButtonElement>('#open-button'),
    openEmpty: get<HTMLButtonElement>('#open-empty-button'),
    save: get<HTMLButtonElement>('#save-button'),
    saveAs: get<HTMLButtonElement>('#save-as-button'),
    saveClose: get<HTMLButtonElement>('#save-close-button'),
    deleteFile: get<HTMLButtonElement>('#delete-file-button'),
    password: get<HTMLButtonElement>('#password-button'),
    generator: get<HTMLButtonElement>('#generator-button'),
    recent: get<HTMLButtonElement>('#recent-button'),
    lock: get<HTMLButtonElement>('#lock-button'),
    export: get<HTMLButtonElement>('#export-button')
};

function createNote(): Note {
    return { name: 'Unnamed.cnp', handle: null, fileContent: null, modified: null, password: null, keyFile: null, savedText: '', newLine: '\r\n', needsSalt: false, textFileName: null };
}

/** A new element for every note, so nothing of the old one is left, and Undo can't restore it */
function createEditor(text: string): HTMLTextAreaElement {
    const element = document.createElement('textarea');
    element.id = 'editor';
    element.placeholder = 'Type a note, or open a .cnp or text file';
    element.setAttribute('aria-label', 'Text of the note');
    // Browsers and extensions must not send the text to spelling services or keep it on the disk
    element.spellcheck = false;
    element.autocomplete = 'off';
    element.setAttribute('autocorrect', 'off');
    element.setAttribute('data-gramm', 'false');
    element.setAttribute('data-lt-active', 'false');
    element.value = text;
    startHistory(element); // before the other handlers of the changes
    element.addEventListener('input', update);
    element.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && !element.readOnly) {
            event.preventDefault();
            insertText(element, '\t');
        }
    });
    document.querySelector('#editor')?.remove();
    get('main').prepend(element);
    return element;
}

function isChanged(): boolean {
    return locked ? locked.isChanged : editor.value !== note.savedText;
}

let stateTimer = 0;
let progressEnd = 0;

/** Shows what the app does. The saving is so fast that its progress could not be read, so the result is shown a little later, but nothing waits for it */
function setState(text: string): void {
    clearTimeout(stateTimer);
    const isResult = /^(Saved|Exported|Password changed|File deleted|Clipboard cleared)/.test(text);
    const rest = progressEnd - Date.now();
    if (rest > 0 && (isResult || text === 'Saving…')) {
        stateTimer = window.setTimeout(setState, rest, text);
        return;
    }
    progressEnd = text === 'Encrypting…' ? Date.now() + 700 : 0;
    get('#state').textContent = text;
    if (isResult) { // warnings and states such as Locked stay
        stateTimer = window.setTimeout(setState, 4000, 'Ready');
    }
}

/** Shows the current state of the note */
function update(): void {
    const changed = isChanged();
    get('#file-name').textContent = note.name;
    get('#changed-mark').hidden = !changed;
    document.title = `${changed ? '• ' : ''}${note.name} – ${appName}`;
    showStatus(locked ? null : { text: editor.value, content: note.fileContent, modified: note.modified });
    for (const button of Object.values(buttons)) {
        button.disabled = isBusy;
    }
    buttons.save.disabled ||= locked !== null;
    buttons.saveAs.disabled ||= locked !== null;
    buttons.saveClose.disabled ||= locked !== null || isUntouched();
    buttons.deleteFile.disabled ||= locked !== null || note.handle === null;
    buttons.password.disabled ||= locked !== null || note.password === null;
    buttons.lock.disabled ||= locked !== null;
    buttons.export.disabled ||= locked !== null;
    editor.readOnly = isBusy || isReadOnly();
    editor.hidden = locked !== null;
    lockPanel.form.hidden = locked === null;
    refreshEditorCommands(isBusy, locked !== null);
    refreshFind();
    syncOpened();
    syncRecent();
    syncDrafts();
}

/** Only one command at a time, and the text can't be changed while it is working */
async function runCommand(errorTitle: string, command: () => Promise<unknown>): Promise<void> {
    if (isBusy || document.querySelector('dialog[open]')) {
        return;
    }
    isBusy = true;
    setState('Ready');
    update();
    try {
        await command();
    } catch (error) {
        setState('Ready');
        await showError(errorTitle, error);
    } finally {
        isBusy = false;
        update();
    }
}

/** The note is closed, so it is not shown after a restart */
function forgetNote(): void {
    forgetOpened();
    if (locked?.restored?.draft) {
        // The right is given back only after it, otherwise another page could take the copy
        void removeDraft(locked.restored.draft.id).catch(() => undefined).finally(locked.restored.releaseDraft);
    }
}

/** The saved copy of unsaved changes is deleted, unless it is the same note that is unlocked again */
function setNote(newNote: Note, text: string, isSameNote = false): void {
    if (!isSameNote) {
        forgetNote();
        forgetDraft();
    }
    note = newNote;
    locked = null;
    lockPanel.clear();
    closeFind();
    editor = createEditor(text);
    // The editor can change line breaks
    note.savedText = editor.value;
    editor.setSelectionRange(0, 0);
    editor.scrollTop = 0;
}

/** Returns false if the user wants to stay with the current note */
async function confirmClosing(): Promise<boolean> {
    if (!isChanged()) {
        return true;
    }
    if (locked) {
        return await ask(`"${note.name}" is locked and has changes that are not saved. They will be lost.`, 'Cancel', 'Continue') === 1;
    }
    const answer = await ask(`Do you want to save changes to "${note.name}"?`, 'Cancel', 'Don\'t save', 'Save');
    return answer === 1 || answer === 2 && await save();
}

async function newNote(): Promise<void> {
    if (await confirmClosing()) {
        setNote(createNote(), '');
        setState('Ready');
        editor.focus();
    }
}

/** A page can't open the list of files until the user taps something, so it asks for a tap */
async function openAfterTap(): Promise<void> {
    if (await ask('Select the note to open.', 'Cancel', 'Open') === 1) {
        await openNote(pickFile);
    }
}

async function openNote(getFile: () => Promise<OpenedFile | null>): Promise<void> {
    const opened = await getFile();
    if (!opened) {
        return;
    }
    const { file, handle } = opened;
    if (file.size > maxFileSize) {
        throw new Error('The file is larger than 50 MB.');
    }
    if (file.size === 0 && /\.cnp$/i.test(file.name)) {
        throw new Error(`"${file.name}" is empty, its saving was not finished.\n\nIf it was saved on this device, start the app again: it offers to restore the text if there is a copy.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isEncryptedNote(file.name, bytes)) {
        await openTextFile(file.name, bytes); // its handle is not used, so the file can never be replaced with an encrypted note
        return;
    }
    const content = new TextDecoder().decode(bytes);
    const [{ usesKeyFile, needsSalt, isOld }, isElsewhere] = await Promise.all([run('getInfo', content), handle && isOpenElsewhere(handle)]);
    if (isElsewhere && await ask(`"${file.name}" is already open in another window.\n\nOpen it here too?`, 'Cancel', 'Open') !== 1) {
        return;
    }
    if (!await confirmClosing()) {
        return;
    }
    const result = await showForm('open-dialog', (form) => {
        get('#open-title').textContent = file.name;
        get('.key-file', form.form).hidden = !usesKeyFile;
        get('#salt-field').hidden = !needsSalt;
        if (usesKeyFile) {
            void form.suggestKeyFile();
        }
    }, async (form) => {
        const password = form.input('password').value;
        const keyFile = await form.readKeyFile();
        if (usesKeyFile && !keyFile) {
            throw new Error('Select the key file of this note.');
        }
        return { text: await decryptNote(content, password, keyFile, needsSalt ? form.input('salt').value : ''), password, keyFile };
    });
    if (result) {
        setNote({ ...createNote(), name: file.name, handle, fileContent: content, modified: file.lastModified, needsSalt, password: result.password, keyFile: result.keyFile, savedText: null }, result.text);
        setState('Ready');
        if (isOld && load('old-format-info') === null) {
            update();
            saveSetting('old-format-info', 'shown'); // once on this device, as in the Windows app
            await ask('This file was saved by an older version of Crypto Notepad.\n\nWhen you save it, it will be converted to the new format, and versions older than 2.0.0 will not be able to open it.', 'OK');
        }
        editor.focus({ preventScroll: true });
    }
}

const launched: (() => Promise<void>)[] = [];

/** Files that are opened in the file manager of the system or shared by another app. They wait while the user is busy with something else in this window */
async function openWhenReady(open: () => Promise<void>): Promise<void> {
    launched.push(open);
    if (launched.length > 1) {
        return;
    }
    while (launched.length > 0) {
        while (isBusy || document.querySelector('dialog[open]')) {
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
        await runCommand('Unable to open the file.', launched[0]!);
        launched.shift();
    }
}

const openLaunched = (handle: FileSystemFileHandle) => openWhenReady(() => openHereOrInNewWindow(handle));

async function openShared(): Promise<void> {
    let files: File[] = [];
    await openWhenReady(async () => { files = await takeShared(); });
    files.forEach((file) => void openWhenReady(() => openNote(async () => ({ file, handle: null }))));
}

async function openHereOrInNewWindow(handle: FileSystemFileHandle): Promise<void> {
    if (note.handle && await note.handle.isSameEntry(handle)) {
        return; // it is already here
    }
    if (!isUntouched() && !await isOpenElsewhere(handle)) { // about another window openNote asks
        const answer = await ask(`Open "${handle.name}" in a new window, or here instead of "${note.name}"?`, 'Cancel', 'Here', 'New window');
        if (answer === 2 && openInNewWindow(handle) || answer !== 1 && answer !== 2) {
            return;
        }
    }
    await openNote(async () => ({ file: await handle.getFile(), handle }));
}

/** The text becomes a new note that is not saved, so it is never saved to the file that it was read from */
async function openTextFile(fileName: string, bytes: Uint8Array): Promise<void> {
    const file = readTextFile(bytes, navigator.language);
    if (!file.isCertain && await ask(`"${fileName}" is not in Unicode. It was read as ${file.encoding}, the encoding of this device, and the text may be wrong.\n\nOpen it anyway?`, 'Cancel', 'Open') !== 1) {
        return;
    }
    if (await confirmClosing()) {
        setNote({ ...createNote(), name: toFileName(removeExtension(fileName)), newLine: file.newLine, textFileName: fileName }, file.text);
        note.savedText = null;
        setState(file.isCertain ? 'Ready' : `Opened as ${file.encoding}`);
        editor.focus({ preventScroll: true });
    }
}

/** The text is not encrypted in the file, so the user is asked first. It doesn't change the note */
async function exportText(): Promise<void> {
    if (locked) {
        return;
    }
    if (await ask('The text file will not be encrypted. Anyone who gets it can read the note.', 'Cancel', 'Export') !== 1) {
        return;
    }
    const name = toTextFileName(note.name);
    const content = toTextContent(editor.value, note.newLine);
    let result = await download(name, content, 'text/plain');
    if (result === 'click-needed' && await ask('The text file is ready.', 'Cancel', 'Save the file') === 1) {
        result = await download(name, content, 'text/plain');
    }
    if (result === 'downloaded' || result === 'shared') {
        setState('Exported to a text file');
    }
}

/** A note from a saved copy of unsaved changes. If its file is not known, saving asks where to save it */
async function restoreNote({ id, name, text, password, keyFile }: RestoredNote, adopt: () => Promise<boolean>): Promise<boolean> {
    if (!await confirmClosing()) {
        return false;
    }
    forgetNote();
    const opened = await takeOpened(id);
    const file = opened && { handle: canSaveToSameFile ? opened.handle : null, fileContent: opened.content, modified: opened.modified ?? null };
    setNote({ ...createNote(), ...file, name, password, keyFile }, text, true); // the copy of the old note is deleted by adopt
    note.savedText = null;
    setState('Restored, save the note');
    if (!await adopt()) {
        await ask('This copy is open in another window. The text is restored here, and the copy stays there.', 'OK');
    }
    update();
    editor.focus({ preventScroll: true });
    return true;
}

async function decryptNote(content: string, password: string, keyFile: KeyFile | null, salt = ''): Promise<string> {
    try {
        return await run('decrypt', content, password, keyFile?.hash ?? null, salt);
    } catch (error) {
        if (keyFile && error instanceof Error && 'code' in error && error.code === 'wrong-password') {
            throw new Error('Invalid password or key file!');
        }
        throw error;
    }
}

function askNewPassword(): Promise<{ name: string; password: string; keyFile: KeyFile | null } | null> {
    return showForm('new-password-dialog', (form) => {
        get('.name-field', form.form).hidden = canSaveToSameFile; // the browser asks for the name
        form.input('name').value = note.name;
    }, async (form) => {
        const password = checkNewPassword(form);
        return { name: canSaveToSameFile ? note.name : toFileName(form.input('name').value), password, keyFile: form.keyFile };
    });
}

function checkNewPassword(form: PasswordForm): string {
    const password = form.input('password').value;
    if (password === '') {
        throw new Error('Enter a password.');
    }
    if (form.input('confirmation').value === '') {
        throw new Error('Enter the password again.');
    }
    if (form.input('confirmation').value !== password) {
        throw new Error('Passwords do not match.');
    }
    return password;
}

/**
 * Returns false if the note is not saved
 * @param newKey Used from now on, but only if the note is saved. So the password in the app is always the password of the file
 */
async function save(asNewFile = false, newKey: Pick<Note, 'password' | 'keyFile'> | null = null): Promise<boolean> {
    let { name, handle, password, keyFile } = { ...note, ...newKey };
    if (password === null) {
        const settings = await askNewPassword();
        if (!settings) {
            return false;
        }
        ({ name, password, keyFile } = settings);
    } else if (asNewFile && !canSaveToSameFile) {
        const newName = await askName();
        if (newName === null) {
            return false;
        }
        name = newName;
    }
    if (asNewFile) {
        handle = null;
    }
    if (handle) {
        await requestWriting(handle);
        if (!await confirmReplacing(handle)) {
            return false;
        }
    }

    setState('Encrypting…');
    const text = editor.value;
    const { file: encrypted, meta } = await run('encryptWithName', text, name, password, keyFile?.hash ?? null);
    let state = 'Saved';
    const cancel = () => {
        if (newKey || note.password === null) {
            forgetDraft(); // the copy has a password or a key file that is not used
        }
        setState('Not saved');
        return false;
    };
    if (canSaveToSameFile) {
        await keepWhileSaving(encrypted, meta);
    }
    for (let isRepeated = false, isSaved = !canSaveToSameFile; !isSaved; isRepeated = true) {
        try {
            // The place is selected after the encryption, because the browser clears an existing file at once
            if (!handle) {
                handle = await selectTarget(name);
            } else if (isRepeated) {
                await requestWriting(handle);
            }
            if (!handle) {
                return cancel();
            }
            setState('Saving…');
            await writeFile(handle, encrypted);
            name = handle.name;
            isSaved = true;
        } catch (error) {
            // The text must not be lost if the disk is full or not available
            setState('Not saved');
            const answer = await ask(`The note is not saved:\n${getErrorText(error)}\n\nTry again, or download the encrypted note.`, 'Cancel', 'Download', 'Try again');
            if (answer === 1) {
                handle = null;
                isSaved = true;
            } else if (answer !== 2) {
                return cancel();
            }
        }
    }
    if (!handle) {
        let result = await download(name, encrypted);
        if (result === 'click-needed' && await ask('The note is encrypted.', 'Cancel', 'Save the file') === 1) {
            result = await download(name, encrypted);
        }
        if (result === 'canceled' || result === 'click-needed') {
            return cancel();
        }
        state = result === 'downloaded' ? 'Saved to Downloads' : 'Saved';
    }
    const textFileName = note.textFileName;
    note = { ...note, name, handle, fileContent: encrypted, modified: Date.now(), password, keyFile, savedText: text, needsSalt: false, textFileName: null };
    setState(state);
    if (textFileName !== null) {
        update(); // the mark of the changes must not stay while the reminder is shown
        await ask(`The note is saved, but "${textFileName}" is still not encrypted. Delete it when you don't need it.`, 'OK');
    }
    if (newKey && !handle) {
        update();
        await ask('The new password works only in the file you have just saved. The old file still has the old password.', 'OK');
    } else if (state === 'Saved to Downloads') {
        update();
        await explainDownload();
    }
    return true;
}

/** Saves the changes, if there are any, and starts a new note */
async function saveAndClose(): Promise<void> {
    if ((isChanged() || note.fileContent === null) && !await save()) {
        return;
    }
    setNote(createNote(), '');
    setState('Saved and closed');
}

async function deleteFile(): Promise<void> {
    const { handle, name } = note;
    if (!handle || await ask(`Delete the file "${name}"?\n\nIt is deleted from the disk and can't be restored.`, 'Cancel', 'Delete') !== 1) {
        return;
    }
    await requestWriting(handle);
    await handle.remove!();
    await removeRecent(handle);
    setNote(createNote(), '');
    setState('File deleted');
}

function askName(): Promise<string | null> {
    return showForm('name-dialog', (form) => { form.input('name').value = note.name; }, async (form) => toFileName(form.input('name').value));
}

async function selectTarget(name: string): Promise<FileSystemFileHandle | null> {
    let target = await pickSaveTarget(name);
    if (target === 'click-needed' && await ask('The note is encrypted.', 'Cancel', 'Select where to save it') === 1) {
        target = await pickSaveTarget(name);
    }
    return typeof target === 'string' ? null : target;
}

/** The file could be changed in another program or on another device */
async function confirmReplacing(handle: FileSystemFileHandle): Promise<boolean> {
    let content: string;
    try {
        content = await (await handle.getFile()).text();
    } catch (error) {
        throw new Error(`${getErrorText(error)}\nIf the file was moved or deleted, use Save As.`);
    }
    return content === note.fileContent || await ask(`"${note.name}" was changed by another program after you opened it. Replace it with your text?`, 'Cancel', 'Replace') === 1;
}

async function changePassword(): Promise<void> {
    const result = await showForm('change-password-dialog', (form) => { form.keyFile = note.keyFile; }, async (form) => {
        if (form.input('old').value !== note.password) {
            throw new Error('Invalid old password.');
        }
        const isOnlyKeyFile = form.input('password').value === '' && form.input('confirmation').value === '';
        if (isOnlyKeyFile && form.keyFile === note.keyFile) {
            throw new Error('Enter a new password or select another key file.');
        }
        const password = isOnlyKeyFile ? form.input('old').value : checkNewPassword(form);
        if (password === note.password && form.keyFile === note.keyFile) {
            throw new Error('New password is the same as old.');
        }
        return { password, keyFile: form.keyFile };
    });
    if (!result) {
        return;
    }
    if (await save(false, result)) {
        setState('Password changed');
    } else {
        await ask('The note is not saved, so it still has the old password.', 'OK');
    }
}

function getPosition(): Position {
    return { start: editor.selectionStart, end: editor.selectionEnd, top: editor.scrollTop };
}

function setPosition({ start, end, top }: Position): void {
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(start, end);
    editor.scrollTop = top;
}

async function lock(): Promise<void> {
    if (note.password === null) {
        await ask('Save the note with a password first, then it can be locked.', 'OK');
        return;
    }
    setState('Locking…');
    await flushDraft(); // the copy must have the last text, because the text of a locked note is only in the memory
    const newLocked: LockedNote = {
        encrypted: await run('encrypt', editor.value, note.password, note.keyFile?.hash ?? null),
        isChanged: isChanged(),
        position: getPosition(),
        restored: null
    };
    locked = newLocked;
    note = { ...note, password: null, savedText: null };
    closeFind();
    editor = createEditor('');
    lockPanel.clear();
    get('.key-file', lockPanel.form).hidden = true; // it is still in the memory
    setState('Locked');
    update();
    lockPanel.input('password').focus();
}

/** Locks without any questions, an error is shown by the caller. The text can't change, because the editor is read-only */
async function lockAutomatically(): Promise<void> {
    isBusy = true;
    update();
    try {
        await lock();
    } finally {
        isBusy = false;
        update();
    }
}

async function unlock(): Promise<void> {
    if (!locked || isBusy) {
        return;
    }
    if (locked.restored) {
        await unlockRestored(locked, locked.restored);
        return;
    }
    const { encrypted, isChanged, position } = locked;
    const password = lockPanel.input('password').value;
    isBusy = true;
    update();
    const text = await lockPanel.submit(() => decryptNote(encrypted, password, note.keyFile));
    isBusy = false;
    if (text !== undefined) {
        setNote({ ...note, password, savedText: null }, text, true);
        if (isChanged) {
            note.savedText = null;
        }
        setState('Ready');
        update();
        setPosition(position);
    }
    update();
}

/** A new empty note */
function isUntouched(): boolean {
    return !locked && note.password === null && note.savedText === '' && editor.value === '';
}

/** Shows the note that was opened before the page was reloaded or closed. It is locked, because the password is never kept. Only after an update it is opened at once */
async function showOpened(): Promise<void> {
    const opened = await claimOpened();
    if (!opened) {
        return;
    }
    const secretRequest = takeSecret(opened.id);
    const restored: RestoredFile = { draft: null, releaseDraft: () => undefined, isAllowed: null };
    let usesKeyFile: boolean;
    try {
        const draft = isKeeping() ? (await listDrafts()).find(({ id }) => id === opened.id) : undefined;
        usesKeyFile = (await run('getInfo', (draft ?? { copy: opened.content }).copy)).usesKeyFile;
        const release = draft && await holdDraft(draft.id);
        if (draft && release) {
            restored.draft = draft;
            restored.releaseDraft = release;
        }
    } catch {
        usesKeyFile = false; // the error is shown after the password is entered
    }
    if (isBusy || !isUntouched()) {
        restored.releaseDraft();
        releaseOpened(opened.id);
        return;
    }
    showRestored(opened, restored, usesKeyFile);
    const secret = await secretRequest;
    const password = lockPanel.input('password');
    if (secret && locked?.restored === restored && !isBusy && password.value === '') {
        password.value = secret.password;
        if (secret.keyFile) {
            lockPanel.keyFile = secret.keyFile;
        }
        await unlock();
        password.value = '';
    }
}

function showRestored(opened: OpenedRecord, restored: RestoredFile, usesKeyFile: boolean): void {
    note = { ...createNote(), name: opened.name, handle: canSaveToSameFile ? opened.handle : null, fileContent: opened.content, modified: opened.modified ?? null, savedText: null };
    locked = { encrypted: opened.content, isChanged: restored.draft !== null, position: getKeptPosition() ?? { start: 0, end: 0, top: 0 }, restored };
    lockPanel.clear();
    get('.key-file', lockPanel.form).hidden = !usesKeyFile;
    if (usesKeyFile) {
        void lockPanel.suggestKeyFile();
    }
    setState('Locked');
    update();
    if (!document.querySelector('dialog[open]')) {
        lockPanel.input('password').focus();
    }
}

type FileState = 'same' | 'changed' | 'not-allowed' | 'missing' | 'damaged';

/** Reads the file again, because it could be changed while the app was closed */
async function readAgain(handle: FileSystemFileHandle, restored: RestoredFile, kept: string): Promise<{ content: string; state: FileState; modified?: number }> {
    restored.isAllowed ??= await isAccessAllowed(handle);
    if (!restored.isAllowed) {
        return { content: kept, state: 'not-allowed' };
    }
    let content: string;
    let modified: number;
    try {
        const file = await handle.getFile();
        if (file.size > maxFileSize) {
            return { content: kept, state: 'damaged' };
        }
        content = await file.text();
        modified = file.lastModified;
    } catch {
        return { content: kept, state: 'missing' };
    }
    if (content === kept) {
        return { content, state: 'same', modified };
    }
    try {
        await run('getInfo', content);
        return { content, state: 'changed', modified };
    } catch {
        return { content: kept, state: 'damaged' };
    }
}

async function unlockRestored({ encrypted, position }: LockedNote, restored: RestoredFile): Promise<void> {
    const { draft } = restored;
    const password = lockPanel.input('password').value;
    isBusy = true;
    update();
    const result = await lockPanel.submit(async () => {
        // With unsaved changes the file is compared when they are saved, as always
        const file = note.handle && !draft ? await readAgain(note.handle, restored, encrypted) : { content: encrypted, state: 'same' as FileState, modified: undefined };
        const { usesKeyFile } = await run('getInfo', draft?.copy ?? file.content);
        get('.key-file', lockPanel.form).hidden = !usesKeyFile;
        const keyFile = usesKeyFile ? await lockPanel.readKeyFile() : null;
        if (usesKeyFile && !keyFile) {
            throw new Error('Select the key file of this note.');
        }
        const opened = draft ? await decryptDraft(draft, password, keyFile) : { text: await decryptNote(file.content, password, keyFile), session: null };
        return { ...file, ...opened, keyFile };
    });
    if (result) {
        const { content, state, modified = note.modified, text, session, keyFile } = result;
        const isLost = state === 'missing' || state === 'damaged';
        setNote({ ...note, handle: isLost ? null : note.handle, fileContent: content, modified, password, keyFile, savedText: null }, text, true);
        if (draft || isLost) {
            note.savedText = null;
        }
        if (draft && session) {
            await adoptDraft(draft, session, password, keyFile, note.name, restored.releaseDraft);
        }
        setState(draft ? 'Unsaved changes are restored' : state === 'not-allowed' ? 'Opened from the copy in the browser' : 'Ready');
        isBusy = false;
        update();
        setPosition(position);
        if (isLost) {
            await ask(`"${note.name}" ${state === 'missing' ? 'was moved or deleted' : 'is not a note any more'}. This is its last text from the browser. Save the note to keep it.`, 'OK');
        }
    }
    isBusy = false;
    update();
}

/** Asks about the changes before the update. The page is reloaded after it, and the note is opened again */
async function prepareUpdate(): Promise<boolean> {
    if (!isChanged()) {
        return true;
    }
    const isKept = locked?.restored ? true : await areChangesKept();
    if (locked) {
        return isKept || await ask(`"${note.name}" is locked and has changes that are not saved. They will be lost.`, 'Cancel', 'Continue') === 1;
    }
    const answer = await ask('Save the note before the update?', 'Cancel', 'Update without saving', 'Save and update');
    if (answer === 1) {
        return isKept || await ask('The changes that are not saved will be lost.', 'Cancel', 'Update') === 1;
    }
    if (answer !== 2) {
        return false;
    }
    isBusy = true;
    update();
    try {
        return await save();
    } catch (error) {
        setState('Not saved');
        await showError('Unable to save the file.', error);
        return false;
    } finally {
        isBusy = false;
        update();
    }
}

function addEventListeners(): void {
    const save_ = (asNewFile: boolean) => runCommand('Unable to save the file.', () => save(asNewFile));
    const open = () => runCommand('Unable to open the file.', () => openNote(pickFile));
    buttons.new.addEventListener('click', () => runCommand('Unable to create a note.', newNote));
    buttons.open.addEventListener('click', open);
    buttons.openEmpty.addEventListener('click', open);
    buttons.save.addEventListener('click', () => save_(false));
    buttons.saveAs.addEventListener('click', () => save_(true));
    buttons.saveClose.addEventListener('click', () => runCommand('Unable to save the file.', saveAndClose));
    buttons.deleteFile.addEventListener('click', () => runCommand('Unable to delete the file.', deleteFile));
    buttons.deleteFile.hidden = !canDeleteFile;
    buttons.password.addEventListener('click', () => runCommand('Unable to change the password.', changePassword));
    buttons.lock.addEventListener('click', () => runCommand('Unable to lock the note.', lock));
    buttons.export.addEventListener('click', () => runCommand('Unable to export the note.', exportText));
    lockPanel.form.addEventListener('submit', (event) => {
        event.preventDefault();
        void unlock();
    });

    startFind(() => editor);
    addEventListener('keydown', (event) => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.repeat) {
            return;
        }
        // With a non-Latin layout there is no letter, only the place of the key
        const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
        const command = { s: () => locked ? undefined : save_(event.shiftKey), o: event.shiftKey ? undefined : open }[letter];
        if (command) {
            event.preventDefault();
            void command();
        }
    });

    addEventListener('dragover', (event) => {
        if (event.dataTransfer?.types.includes('Files')) {
            event.preventDefault();
            event.dataTransfer.dropEffect = isBusy ? 'none' : 'copy';
        }
    });
    addEventListener('drop', (event) => {
        if (event.dataTransfer?.types.includes('Files')) {
            event.preventDefault();
            const file = getDroppedFile(event.dataTransfer); // the data is available only during the event
            void runCommand('Unable to open the file.', () => openNote(() => file));
        }
    });

    addEventListener('beforeunload', (event) => {
        if (isChanged() && !isReloading && !locked?.restored) {
            event.preventDefault();
        }
    });

    get('#single-file').hidden = IS_SINGLE_FILE;

    const viewport = window.visualViewport;
    if (viewport && navigator.maxTouchPoints > 0) {
        const update = trackViewport(viewport, () => innerHeight, getDevice(), (height, top) => {
            document.documentElement.style.setProperty('--height', `${height}px`);
            document.documentElement.style.setProperty('--top', `${top}px`);
        });
        viewport.addEventListener('resize', update);
        viewport.addEventListener('scroll', update);
        addEventListener('focusin', update);
        addEventListener('focusout', update);
        update();
    }
}

function start(): void {
    if (window.top !== window.self) {
        document.body.textContent = `${appName} can't be used inside another page.`; // it could cover the buttons with something else
        return;
    }
    if (!isSecureContext || !crypto.subtle || !window.HTMLDialogElement) {
        document.body.textContent = isSecureContext ? `${appName} needs a newer browser.` : `${appName} works only through HTTPS.`;
        return;
    }
    startTheme();
    startToolbarItems(); // it copies the icons, so it is before the sets
    startStatusBar();
    startIconSets();
    addEventListeners();
    startGenerator(() => !isBusy);
    startMoreMenu();
    startSettings();
    startEditorOptions();
    startLinks();
    startEditorCommands(() => editor, update, setState);
    startLockSettings();
    startRecent(() => note.handle, (getFile) => void runCommand('Unable to open the file.', () => openNote(getFile)));
    startKeyFileMemory();
    startSettingsStore();
    startClipboardClear(setState);
    startAutoLock({
        getState: () => locked || note.password === null && editor.value === '' ? 'nothing' : note.password === null ? 'no-password' : 'ready',
        isBusy: () => isBusy,
        lock: lockAutomatically,
        report: setState,
        showError: (error) => showError('Unable to lock the note.', error)
    });
    update();
    const isWithFile = isFileLaunch(location.href);
    const isShared = isShareLaunch(location.href);
    const isShortcut = isWithFile || isShared || getAction(location.href) !== null; // the user wants another note
    const kept = loadKept();
    const opened = startOpened({
        getFile: () => note.fileContent === null || note.needsSalt ? null : { name: note.name, content: note.fileContent, handle: note.handle, modified: note.modified },
        getPosition: () => locked ? locked.position : getPosition()
    }, kept.opened);
    const drafts = startDrafts({
        isChanged,
        getText: () => locked ? null : editor.value,
        getName: () => note.name,
        getPassword: () => locked ? null : note.password,
        getKeyFile: () => note.keyFile,
        getId: getOpenedId,
        report: setState,
        saveNote: () => void runCommand('Unable to save the file.', () => save(false))
    }, kept.drafts);
    void startKeepSetting(opened, drafts);
    void drafts.then(() => opened).then(() => isShortcut ? undefined : showOpened())
        .then(async () => deleteOldOpened((await listDrafts().catch(() => [])).map(({ id }) => id)))
        .then(() => offerRestore(restoreNote));
    startInstall();
    startHotkeys();
    startShortcuts({
        new: () => runCommand('Unable to create a note.', newNote),
        open: () => runCommand('Unable to open the file.', openAfterTap)
    }, (handle) => void openLaunched(handle));
    startOtherWindows(() => note.handle);
    if (isShared) {
        void openShared();
    }
    if (isWithFile) {
        receiveFile((handle) => void openLaunched(handle));
    }
    void startUpdates({
        prepare: prepareUpdate,
        reload: async () => {
            isReloading = true;
            const id = getOpenedId();
            if (id !== null && !locked && note.password !== null) {
                await keepSecret(id, { password: note.password, keyFile: note.keyFile });
            }
            location.reload();
        }
    });
}

start();
