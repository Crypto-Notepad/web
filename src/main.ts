import { startAutoLock } from './auto-lock.ts';
import { offerRestore, type RestoredNote } from './draft-restore.ts';
import { flushDraft, forgetDraft, startDrafts, syncDrafts } from './drafts.ts';
import { startClipboardClear } from './clipboard-clear.ts';
import { run } from './crypto.ts';
import { ask, get, getErrorText, PasswordForm, showError, showForm } from './dialogs.ts';
import { explainDownload } from './download-info.ts';
import { isReadOnly, refreshEditorCommands, startEditorCommands } from './editor-commands.ts';
import { startEditorOptions } from './editor-options.ts';
import { canSaveToSameFile, download, getDroppedFile, type OpenedFile, pickFile, pickSaveTarget, requestWriting, toFileName, writeFile } from './files.ts';
import { closeFind, refreshFind, startFind } from './find.ts';
import { startGenerator } from './generator.ts';
import type { KeyFile } from './key-file.ts';
import { startLockSettings } from './lock-settings.ts';
import { startSettings } from './settings.ts';
import { startSettingsReset } from './settings-reset.ts';
import { startMoreMenu } from './more-menu.ts';
import { startUpdates } from './updates.ts';
import { startInstall } from './install.ts';
import { startShortcuts } from './shortcuts.ts';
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
    /** Null for a new note and while the note is locked */
    password: string | null;
    keyFile: KeyFile | null;
    /** Null if the text or the password has to be saved whatever the text is */
    savedText: string | null;
    /** The line breaks of the text file that was opened, they are used for exporting */
    newLine: NewLine;
    /** The name of the text file that was opened and is not encrypted. It is null after the reminder to delete it */
    textFileName: string | null;
}

interface LockedNote {
    encrypted: string;
    isChanged: boolean;
    selection: [number, number];
    scrollTop: number;
}

let note = createNote();
let locked: LockedNote | null = null;
let isBusy = false;
let editor = createEditor('');

const lockPanel = new PasswordForm(get<HTMLFormElement>('#lock-panel'));
const buttons = {
    new: get<HTMLButtonElement>('#new-button'),
    open: get<HTMLButtonElement>('#open-button'),
    save: get<HTMLButtonElement>('#save-button'),
    saveAs: get<HTMLButtonElement>('#save-as-button'),
    password: get<HTMLButtonElement>('#password-button'),
    generator: get<HTMLButtonElement>('#generator-button'),
    lock: get<HTMLButtonElement>('#lock-button'),
    export: get<HTMLButtonElement>('#export-button')
};

function createNote(): Note {
    return { name: 'Unnamed.cnp', handle: null, fileContent: null, password: null, keyFile: null, savedText: '', newLine: '\r\n', textFileName: null };
}

/** A new element for every note, because the old one remembers its text for Undo */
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
    element.addEventListener('input', update);
    element.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && !element.readOnly) {
            event.preventDefault();
            document.execCommand('insertText', false, '\t'); // unlike the other ways, it can be undone
        }
    });
    document.querySelector('#editor')?.remove();
    get('main').prepend(element);
    return element;
}

function isChanged(): boolean {
    return locked ? locked.isChanged : editor.value !== note.savedText;
}

function setState(text: string): void {
    get('#state').textContent = text;
}

/** Shows the current state of the note */
function update(): void {
    const changed = isChanged();
    get('#file-name').textContent = note.name;
    get('#changed-mark').hidden = !changed;
    document.title = `${changed ? '• ' : ''}${note.name} – ${appName}`;
    get('#length').textContent = `Length: ${editor.value.length}`;
    get('#lines').textContent = `Lines: ${editor.value.split('\n').length}`;
    get('#length').hidden = get('#lines').hidden = locked !== null;
    for (const button of Object.values(buttons)) {
        button.disabled = isBusy;
    }
    buttons.save.disabled ||= locked !== null;
    buttons.saveAs.disabled ||= locked !== null;
    buttons.password.disabled ||= locked !== null || note.password === null;
    buttons.lock.disabled ||= locked !== null;
    buttons.export.disabled ||= locked !== null;
    editor.readOnly = isBusy || isReadOnly();
    editor.hidden = locked !== null;
    lockPanel.form.hidden = locked === null;
    refreshEditorCommands(isBusy, locked !== null);
    refreshFind();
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

/** The saved copy of unsaved changes is deleted, unless it is the same note that is unlocked again */
function setNote(newNote: Note, text: string, isSameNote = false): void {
    if (!isSameNote) {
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
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isEncryptedNote(file.name, bytes)) {
        await openTextFile(file.name, bytes); // its handle is not used, so the file can never be replaced with an encrypted note
        return;
    }
    const content = new TextDecoder().decode(bytes);
    const usesKeyFile = await run('usesKeyFile', content);
    if (!await confirmClosing()) {
        return;
    }
    const result = await showForm('open-dialog', (form) => {
        get('#open-title').textContent = file.name;
        get('.key-file', form.form).hidden = !usesKeyFile;
    }, async (form) => {
        const password = form.input('password').value;
        if (usesKeyFile && !form.keyFile) {
            throw new Error('Select the key file of this note.');
        }
        return { text: await decryptNote(content, password, form.keyFile), password, keyFile: form.keyFile };
    });
    if (result) {
        setNote({ ...createNote(), name: file.name, handle, fileContent: content, password: result.password, keyFile: result.keyFile, savedText: null }, result.text);
        setState('Ready');
        editor.focus({ preventScroll: true });
    }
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

/** A note from a saved copy of unsaved changes. It is not connected to a file, so saving asks where to save it */
async function restoreNote({ name, text, password, keyFile }: RestoredNote, adopt: () => Promise<boolean>): Promise<boolean> {
    if (!await confirmClosing()) {
        return false;
    }
    setNote({ ...createNote(), name, password, keyFile }, text, true); // the copy of the old note is deleted by adopt
    note.savedText = null;
    setState('Restored, save the note');
    if (!await adopt()) {
        await ask('This copy is open in another window. The text is restored here, and the copy stays there.', 'OK');
    }
    update();
    editor.focus({ preventScroll: true });
    return true;
}

async function decryptNote(content: string, password: string, keyFile: KeyFile | null): Promise<string> {
    try {
        return await run('decrypt', content, password, keyFile?.hash ?? null);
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
    const encrypted = await run('encrypt', text, password, keyFile?.hash ?? null);
    let state = 'Saved';
    try {
        if (canSaveToSameFile) {
            // The place is selected after the encryption, because the browser clears an existing file at once
            handle ??= await selectTarget(name);
            if (!handle) {
                setState('Not saved');
                return false;
            }
            setState('Saving…');
            await writeFile(handle, encrypted);
            name = handle.name;
        }
    } catch (error) {
        // The text must not be lost if the disk is full or not available
        if (await ask(`Unable to save the file:\n${getErrorText(error)}\n\nDownload the encrypted note instead?`, 'Cancel', 'Download') !== 1) {
            setState('Not saved');
            return false;
        }
        handle = null;
    }
    if (!handle) {
        let result = await download(name, encrypted);
        if (result === 'click-needed' && await ask('The note is encrypted.', 'Cancel', 'Save the file') === 1) {
            result = await download(name, encrypted);
        }
        if (result === 'canceled' || result === 'click-needed') {
            setState('Not saved');
            return false;
        }
        state = result === 'downloaded' ? 'Downloaded' : 'Saved';
    }
    const textFileName = note.textFileName;
    note = { ...note, name, handle, fileContent: encrypted, password, keyFile, savedText: text, textFileName: null };
    setState(state);
    if (textFileName !== null) {
        update(); // the mark of the changes must not stay while the reminder is shown
        await ask(`The note is saved, but "${textFileName}" is still not encrypted. Delete it when you don't need it.`, 'OK');
    }
    if (newKey && !handle) {
        update();
        await ask('The new password works only in the file you have just saved. The old file still has the old password.', 'OK');
    } else if (state === 'Downloaded') {
        update();
        await explainDownload();
    }
    return true;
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
        selection: [editor.selectionStart, editor.selectionEnd],
        scrollTop: editor.scrollTop
    };
    locked = newLocked;
    note = { ...note, password: null, savedText: null };
    closeFind();
    editor = createEditor('');
    lockPanel.clear();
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
    const { encrypted, isChanged, selection, scrollTop } = locked;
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
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(...selection);
        editor.scrollTop = scrollTop;
    }
    update();
}

function addEventListeners(): void {
    const save_ = (asNewFile: boolean) => runCommand('Unable to save the file:', () => save(asNewFile));
    const open = () => runCommand('Unable to open the file:', () => openNote(pickFile));
    buttons.new.addEventListener('click', () => runCommand('Unable to create a note:', newNote));
    buttons.open.addEventListener('click', open);
    buttons.save.addEventListener('click', () => save_(false));
    buttons.saveAs.addEventListener('click', () => save_(true));
    buttons.password.addEventListener('click', () => runCommand('Unable to change the password:', changePassword));
    buttons.lock.addEventListener('click', () => runCommand('Unable to lock the note:', lock));
    buttons.export.addEventListener('click', () => runCommand('Unable to export the note:', exportText));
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
            void runCommand('Unable to open the file:', () => openNote(() => file));
        }
    });

    addEventListener('beforeunload', (event) => {
        if (isChanged()) {
            event.preventDefault();
        }
    });

    get('#single-file-link').hidden = IS_SINGLE_FILE;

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
    addEventListeners();
    startGenerator(() => !isBusy);
    startMoreMenu();
    startSettings();
    startEditorOptions();
    startEditorCommands(() => editor, update);
    startLockSettings();
    startSettingsReset();
    startClipboardClear(setState);
    startAutoLock({
        getState: () => locked || note.password === null && editor.value === '' ? 'nothing' : note.password === null ? 'no-password' : 'ready',
        isBusy: () => isBusy,
        lock: lockAutomatically,
        report: setState,
        showError: (error) => showError('Unable to lock the note:', error)
    });
    update();
    void startDrafts({
        isChanged,
        getText: () => locked ? null : editor.value,
        getName: () => note.name,
        getPassword: () => locked ? null : note.password,
        getKeyFile: () => note.keyFile,
        report: setState,
        saveNote: () => void runCommand('Unable to save the file:', () => save(false))
    }).then(() => offerRestore(restoreNote));
    startInstall();
    startShortcuts({
        new: () => runCommand('Unable to create a note:', newNote),
        open: () => runCommand('Unable to open the file:', openAfterTap)
    });
    void startUpdates(isChanged);
}

start();
