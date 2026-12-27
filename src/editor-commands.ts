import { get } from './dialogs.ts';
import { formatDateTime, insertText, runHistory } from './editing.ts';
import { restoreText } from './find.ts';

/**
 * The commands of the text that are in the More menu: Undo, Redo, Insert Date Time and Read-Only.
 * Read-Only is the same as in the Windows app: it belongs to the window, not to the file. It is not remembered,
 * it stays while other notes are opened, and it is off when the page is opened again
 */
let readOnly = false;

export function isReadOnly(): boolean {
    return readOnly;
}

const button = (id: string) => get<HTMLButtonElement>(`#${id}`);

export function startEditorCommands(getEditor: () => HTMLTextAreaElement, update: () => void): void {
    const run = (command: (editor: HTMLTextAreaElement) => void) => () => {
        const editor = getEditor();
        if (!readOnly && !editor.hidden && !editor.readOnly) {
            command(editor);
            update();
        }
    };
    // Undo of a big replacement is made by the search, the other changes are undone by the browser
    button('undo-button').addEventListener('click', run((editor) => restoreText(editor, true) || runHistory(editor, true)));
    button('redo-button').addEventListener('click', run((editor) => restoreText(editor, false) || runHistory(editor, false)));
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
        if (event.target instanceof Element && event.target.closest('#undo-button, #redo-button, #date-button, #read-only-button, #more-button')) {
            event.preventDefault();
        }
    });
}

/** Called when the state of the note has changed */
export function refreshEditorCommands(isBusy: boolean, isLocked: boolean): void {
    for (const id of ['undo-button', 'redo-button', 'date-button']) {
        button(id).disabled = isBusy || isLocked || readOnly;
    }
    button('read-only-button').disabled = isBusy;
    button('read-only-button').setAttribute('aria-pressed', String(readOnly));
    get('#read-only-tag').hidden = !readOnly;
}
