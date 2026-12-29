import { clearClipboard, scheduleClipboardClear } from './clipboard-clear.ts';
import { get } from './dialogs.ts';
import { formatDateTime } from './editing.ts';
import { insertText, moveHistory, replaceText } from './history.ts';

/**
 * The commands of the text: Undo, Redo, Cut, Copy, Paste, Select All, Clear Text, Insert Date Time, Read-Only, and Clear Clipboard.
 * Read-Only is the same as in the Windows app: it belongs to the window, not to the file. It is not remembered,
 * it stays while other notes are opened, and it is off when the page is opened again
 */
let readOnly = false;

export function isReadOnly(): boolean {
    return readOnly;
}

const textCommands = ['undo', 'redo', 'cut', 'copy', 'paste', 'select-all', 'clear-text', 'date', 'read-only', 'word-wrap'];
const notAllowed = 'The browser doesn\'t allow it, use the keys or its menu';

const button = (id: string) => get<HTMLButtonElement>(`#${id}`);

/** @param report Shows a short message in the status line */
export function startEditorCommands(getEditor: () => HTMLTextAreaElement, update: () => void, report: (text: string) => void): void {
    const run = (command: (editor: HTMLTextAreaElement) => void) => () => {
        const editor = getEditor();
        if (!readOnly && !editor.hidden && !editor.readOnly) {
            command(editor);
            update();
        }
    };
    button('undo-button').addEventListener('click', run((editor) => moveHistory(editor, true)));
    button('redo-button').addEventListener('click', run((editor) => moveHistory(editor, false)));
    const canChange = (editor: HTMLTextAreaElement) => editor === getEditor() && !readOnly && !editor.hidden && !editor.readOnly;
    /** False if nothing is copied */
    const copy = async (editor: HTMLTextAreaElement) => {
        const text = editor.value.slice(editor.selectionStart, editor.selectionEnd);
        if (editor.hidden || text === '') {
            report('Nothing is selected');
            return false;
        }
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            report(notAllowed);
            return false;
        }
        scheduleClipboardClear();
        report('Copied');
        return true;
    };
    button('copy-button').addEventListener('click', () => void copy(getEditor()));
    button('cut-button').addEventListener('click', async () => {
        const editor = getEditor();
        const { selectionStart: start, selectionEnd: end, value } = editor;
        // The text could be changed or locked while the browser was asking
        if (canChange(editor) && await copy(editor) && canChange(editor) && editor.value === value) {
            replaceText(editor, start, end, '');
            update();
        }
    });
    button('paste-button').addEventListener('click', async () => {
        const editor = getEditor();
        let text: string;
        try {
            text = await navigator.clipboard.readText(); // the only place where it is read, the browser can ask the user
        } catch {
            report(notAllowed);
            return;
        }
        if (text !== '' && canChange(editor)) {
            insertText(editor, text.replace(/\r\n?/g, '\n'));
            update();
        }
    });
    button('select-all-button').addEventListener('click', () => {
        const editor = getEditor();
        editor.focus({ preventScroll: true });
        editor.select();
    });
    button('clear-text-button').addEventListener('click', run((editor) => replaceText(editor, 0, editor.value.length, '')));
    button('clear-clipboard-button').addEventListener('click', async () => report(await clearClipboard() ? 'Clipboard cleared' : notAllowed));
    button('date-button').addEventListener('click', run((editor) => insertText(editor, formatDateTime(new Date()))));
    button('read-only-button').addEventListener('click', () => {
        readOnly = !readOnly;
        const editor = getEditor();
        if (readOnly && document.activeElement === editor && matchMedia('(pointer: coarse)').matches) {
            editor.blur(); // the keyboard of a phone is not needed
        }
        update();
    });
    // The buttons must not take the focus from the text, otherwise the keyboard of a phone is closed
    get('#toolbar').addEventListener('mousedown', (event) => {
        if (event.target instanceof Element && event.target.closest([...textCommands, 'more'].map((name) => `#${name}-button`).join())) {
            event.preventDefault();
        }
    });
}

/** Called when the state of the note has changed */
export function refreshEditorCommands(isBusy: boolean, isLocked: boolean): void {
    for (const name of ['undo', 'redo', 'cut', 'paste', 'clear-text', 'date']) {
        button(`${name}-button`).disabled = isBusy || isLocked || readOnly;
    }
    for (const name of ['copy', 'select-all']) {
        button(`${name}-button`).disabled = isBusy || isLocked;
    }
    button('read-only-button').disabled = isBusy;
    button('read-only-button').setAttribute('aria-pressed', String(readOnly));
    get('#read-only-tag').hidden = !readOnly;
}
