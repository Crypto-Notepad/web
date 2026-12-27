/** The same as the Insert Date Time command of the Windows app: the short date and the long time of the user, as in `DateTime.ToString()` */
export function formatDateTime(date: Date, locale?: string): string {
    // Newer browsers separate the time and AM or PM with a narrow space, but Windows uses a normal one
    return `${date.toLocaleDateString(locale)} ${date.toLocaleTimeString(locale)}`.replace(/[\u202f\u00a0]/g, ' ');
}

/**
 * Runs a command of the browser that works only in a text field with the focus.
 * The focus is given for a moment and returned, and the field has no keyboard then, so on a phone nothing opens, jumps or is enlarged
 */
export function withFocus<Result>(field: HTMLTextAreaElement, command: () => Result): Result {
    const active = document.activeElement;
    if (active === field) {
        return command();
    }
    const { inputMode } = field;
    field.inputMode = 'none';
    field.focus({ preventScroll: true });
    try {
        return command();
    } finally {
        if (active instanceof HTMLElement && active !== document.body) {
            active.focus({ preventScroll: true });
        } else {
            field.blur();
        }
        field.inputMode = inputMode;
    }
}

/** Undo or Redo of the browser. Returns false if there was nothing to do or the browser can't */
export function runHistory(field: HTMLTextAreaElement, isUndo: boolean): boolean {
    return withFocus(field, () => document.execCommand(isUndo ? 'undo' : 'redo'));
}

/** Writes the text instead of the selection, so that Undo can restore the old text */
export function insertText(field: HTMLTextAreaElement, text: string): void {
    const { selectionStart: start, selectionEnd: end, value } = field;
    withFocus(field, () => document.execCommand('insertText', false, text));
    if (field.value === value) {
        // A browser that can't do it: the text is written, but can't be restored with Undo
        field.setRangeText(text, start, end, 'end');
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }
}
