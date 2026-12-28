import { revealText } from './measure.ts';

/**
 * Undo and Redo of the text. The ones of the browsers lose text: Chrome forgets the first line after the whole text was replaced,
 * and Safari undoes several steps at once and doesn't restore all of them.
 * The text before and after every change is compared, so it doesn't matter what has made the change: a keyboard, a menu or an extension.
 * The history is only in the memory, and it disappears together with the text field when the note is closed or locked
 */

type Selection = readonly [start: number, end: number];

interface Step {
    start: number;
    removed: string;
    inserted: string;
    before: Selection;
    after: Selection;
    /** The next changes can be joined to this one, so that Undo works with words and not with letters */
    kind: 'typing' | 'deleting' | 'other';
}

/** What has to be written in the field, and the whole text after it */
interface Edit {
    start: number;
    end: number;
    inserted: string;
    text: string;
}

/** Characters in all steps, the oldest ones are forgotten */
const maxSize = 20_000_000;
const stepSize = 100;

/** @param caret The end of the change. Without it "aaa" that becomes "aa" doesn't tell which letter was deleted */
export function compare(before: string, after: string, caret: number): Pick<Step, 'start' | 'removed' | 'inserted'> {
    const maxEnd = Math.min(before.length, after.length - Math.min(caret, after.length));
    let end = 0;
    while (end < maxEnd && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) {
        end++;
    }
    const maxStart = Math.min(before.length, after.length) - end;
    let start = 0;
    while (start < maxStart && before.charCodeAt(start) === after.charCodeAt(start)) {
        start++;
    }
    return { start, removed: before.slice(start, before.length - end), inserted: after.slice(start, after.length - end) };
}

export class TextHistory {
    private text: string;
    private readonly undone: Step[] = [];
    private readonly done: Step[] = [];
    private size = 0;
    /** An input method changes the same word many times, it is one step */
    private composition: { text: string; before: Selection | null; hasStep: boolean } | null = null;
    private isComposing = false;

    constructor(text: string) {
        this.text = text;
    }

    startComposition(): void {
        this.composition = null;
        this.isComposing = true;
    }

    endComposition(): void {
        this.isComposing = false; // some browsers send the last change after it, its type tells that it belongs to the same word
    }

    /** @param inputType As in the event of the browser */
    add(text: string, before: Selection | null, after: Selection, inputType = ''): void {
        if (text === this.text) {
            return;
        }
        const isComposition = /composition/i.test(inputType) || this.isComposing;
        if (isComposition && this.composition?.hasStep) {
            this.drop();
        } else {
            this.composition = isComposition ? { text: this.text, before, hasStep: false } : null;
        }
        const base = this.composition?.text ?? this.text;
        this.text = text;
        if (text === base) {
            this.composition!.hasStep = false;
            return;
        }
        const change = compare(base, text, after[1]);
        const isShort = change.inserted.length <= 2;
        const kind = isComposition || (inputType === 'insertText' || inputType === 'insertLineBreak') && isShort ? 'typing' :
            /^deleteContent/.test(inputType) && change.inserted === '' && change.removed.length <= 2 ? 'deleting' : 'other';
        const end = change.start + change.removed.length;
        this.push({ ...change, kind, before: (this.composition ? this.composition.before : before) ?? [end, end], after }, !isComposition);
        if (this.composition) {
            this.composition.hasStep = true;
        }
    }

    /** Returns what has to be written, or null if there is nothing to do */
    move(isUndo: boolean): (Edit & { selection: Selection }) | null {
        this.composition = null;
        const step = (isUndo ? this.done : this.undone).pop();
        if (!step) {
            return null;
        }
        (isUndo ? this.undone : this.done).push(step);
        const { start, removed, inserted } = step;
        const [from, to] = isUndo ? [inserted, removed] : [removed, inserted];
        const end = start + from.length;
        this.text = this.text.slice(0, start) + to + this.text.slice(end);
        const last = this.done.at(-1);
        if (last) {
            last.kind = 'other'; // what is typed after Undo or Redo is a new step
        }
        return { start, end, inserted: to, text: this.text, selection: isUndo ? step.before : step.after };
    }

    private push(step: Step, canJoin: boolean): void {
        this.undone.splice(0).forEach((old) => { this.size -= getSize(old); });
        const last = this.done.at(-1);
        const joined = canJoin && last ? join(last, step) : null;
        if (joined) {
            this.drop();
            if (joined.removed === joined.inserted) {
                return; // the same text was typed instead of the old one
            }
        }
        this.done.push(joined ?? step);
        this.size += getSize(joined ?? step);
        while (this.size > maxSize && this.done.length > 1) {
            this.size -= getSize(this.done.shift()!);
        }
    }

    private drop(): void {
        this.size -= getSize(this.done.pop()!);
    }
}

function getSize({ removed, inserted }: Step): number {
    return removed.length + inserted.length + stepSize;
}

function join(last: Step, next: Step): Step | null {
    if (last.kind !== next.kind || next.kind === 'other') {
        return null;
    }
    if (next.kind === 'typing') {
        const isNewWord = /\s$/.test(last.inserted) && /^\S/.test(next.inserted);
        return next.removed === '' && next.start === last.start + last.inserted.length && !isNewWord ?
            { ...last, inserted: last.inserted + next.inserted, after: next.after } : null;
    }
    // Backspace goes to the left, Delete stays in the same place
    return next.start + next.removed.length === last.start ? { ...last, start: next.start, removed: next.removed + last.removed, after: next.after } :
        next.start === last.start ? { ...last, removed: last.removed + next.removed, after: next.after } : null;
}

const histories = new WeakMap<HTMLTextAreaElement, TextHistory>();
/** The changes that are made here are already in the history */
let isWriting = false;

/** Called when the field already has the text of the note */
export function startHistory(field: HTMLTextAreaElement): void {
    const history = new TextHistory(field.value);
    histories.set(field, history);
    let before: Selection | null = null;
    field.addEventListener('beforeinput', (event) => {
        if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') { // from the menu of the browser
            event.preventDefault();
            moveHistory(field, event.inputType === 'historyUndo');
            return;
        }
        before = getSelection(field);
    });
    field.addEventListener('compositionstart', () => history.startComposition());
    field.addEventListener('compositionend', () => history.endComposition());
    field.addEventListener('input', (event) => {
        if (!isWriting) {
            history.add(field.value, before, getSelection(field), event instanceof InputEvent ? event.inputType : '');
        }
        before = null;
    });
    field.addEventListener('keydown', (event) => {
        if (event.altKey || event.isComposing || !event.ctrlKey && !event.metaKey) {
            return;
        }
        // With a non-Latin layout there is no letter, only the place of the key
        const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
        if (letter === 'z' || letter === 'y' && event.ctrlKey && !event.shiftKey) {
            event.preventDefault(); // also if there is nothing to undo, otherwise the browser undoes something in another field
            moveHistory(field, letter === 'z' && !event.shiftKey);
        }
    });
}

function getSelection(field: HTMLTextAreaElement): Selection {
    return [field.selectionStart, field.selectionEnd];
}

// The commands of the browser change only a part of the field, so they are fast in a big text. But they are slow if many lines are inserted
const maxNativeLength = 100_000;
const maxNativeLines = 300;

function write(field: HTMLTextAreaElement, { start, end, inserted, text }: Edit, selection: Selection): void {
    const isNative = inserted.length <= maxNativeLength && inserted.split('\n', maxNativeLines + 2).length <= maxNativeLines + 1;
    isWriting = true;
    try {
        if (isNative) {
            withFocus(field, () => {
                field.setSelectionRange(start, end);
                document.execCommand(inserted === '' ? 'delete' : 'insertText', false, inserted);
                field.setSelectionRange(...selection);
            });
        }
        if (field.value !== text) {
            const { scrollTop, scrollLeft } = field;
            field.value = text;
            field.setSelectionRange(...selection);
            field.scrollTop = scrollTop;
            field.scrollLeft = scrollLeft;
            field.dispatchEvent(new Event('input', { bubbles: true }));
        }
    } finally {
        isWriting = false;
    }
}

/**
 * The commands of the browser work only in a text field with the focus. It is given for a moment and returned,
 * and the field has no keyboard then, so on a phone nothing opens, jumps or is enlarged
 */
function withFocus(field: HTMLTextAreaElement, command: () => void): void {
    const active = document.activeElement;
    if (active === field) {
        command();
        return;
    }
    const { inputMode } = field;
    field.inputMode = 'none';
    field.focus({ preventScroll: true });
    try {
        command();
    } finally {
        if (active instanceof HTMLElement && active !== document.body) {
            active.focus({ preventScroll: true });
        } else {
            field.blur();
        }
        field.inputMode = inputMode;
    }
}

/** Undo or Redo */
export function moveHistory(field: HTMLTextAreaElement, isUndo: boolean): void {
    if (field.readOnly) {
        return;
    }
    const history = histories.get(field)!;
    history.add(field.value, null, getSelection(field)); // if something has changed the text without an event
    const edit = history.move(isUndo);
    if (edit) {
        write(field, edit, edit.selection);
        revealText(field, ...edit.selection);
    }
}

/** Writes the text instead of a part of the old one, as one step of the history */
export function replaceText(field: HTMLTextAreaElement, start: number, end: number, inserted: string, caret = start + inserted.length): void {
    const { value } = field;
    const text = value.slice(0, start) + inserted + value.slice(end);
    histories.get(field)!.add(text, getSelection(field), [caret, caret]);
    write(field, { start, end, inserted, text }, [caret, caret]);
}

/** Writes the text instead of the selection */
export function insertText(field: HTMLTextAreaElement, text: string): void {
    replaceText(field, field.selectionStart, field.selectionEnd, text);
}
