import { get } from './dialogs.ts';
import { changeEvent } from './editor-settings.ts';
import { type Box, TextMeasurer } from './measure.ts';
import { count, find, isMatch, replaceAll, type SearchOptions } from './search.ts';

/**
 * The panel for finding and replacing text, below the text. Nothing that is typed here is kept: the query can be a part of the secret text,
 * so the panel is closed and cleared when the note is closed or locked
 */

const isApple = /Mac|iPhone|iPad/.test(navigator.platform);

let getEditor: () => HTMLTextAreaElement;
let panel: HTMLElement;
let findInput: HTMLInputElement;
let replaceInput: HTMLInputElement;
let status: HTMLElement;
const checkbox = (id: string) => get<HTMLInputElement>(`#${id}`);

interface Session {
    editor: HTMLTextAreaElement;
    measurer: TextMeasurer;
    layer: HTMLElement;
    marks: HTMLElement;
    stop: AbortController;
    observer: ResizeObserver;
}

/** Exists while the panel is open */
let session: Session | null = null;
/** The last found match: it is shown with a mark, because the text field doesn't show its selection without the focus */
let found: { start: number; end: number; boxes: Box[] } | null = null;
/** The place where the text was scrolled to show the match */
let scrolledTo = { top: 0, left: 0 };
let message = '';
let wrapNote = '';
let timer = 0;

function getOptions(): SearchOptions {
    return { matchCase: checkbox('find-case').checked, wholeWord: checkbox('find-word').checked };
}

function isOpen(): boolean {
    return session !== null;
}

function isReplaceShown(): boolean {
    return !get('#replace-row').hidden;
}

function canReplace(): boolean {
    return session !== null && !session.editor.readOnly && !session.editor.hidden;
}

function isInPanel(): boolean {
    return panel.contains(document.activeElement);
}

export function startFind(editorGetter: () => HTMLTextAreaElement): void {
    getEditor = editorGetter;
    panel = get('#find-panel');
    findInput = get<HTMLInputElement>('#find-input');
    replaceInput = get<HTMLInputElement>('#replace-input');
    status = get('#find-status');

    get('#find-button').addEventListener('click', () => toggle(false, true));
    get('#find-close').addEventListener('click', () => close(true));
    get('#find-next').addEventListener('click', () => findText(false));
    get('#find-previous').addEventListener('click', () => findText(true));
    get('#replace-button').addEventListener('click', replaceOne);
    get('#replace-all-button').addEventListener('click', replaceEverything);
    get('#replace-toggle').addEventListener('click', () => setReplaceShown(!isReplaceShown()));
    // The buttons must not take the focus, otherwise the keyboard of a phone is closed
    panel.addEventListener('mousedown', (event) => {
        if (event.target instanceof HTMLElement && event.target.closest('button')) {
            event.preventDefault();
        }
    });
    for (const id of ['find-case', 'find-word']) {
        checkbox(id).addEventListener('change', () => {
            forgetMatch(true);
            findInput.focus();
            showStatus();
        });
    }
    findInput.addEventListener('input', () => {
        forgetMatch(false);
        scheduleStatus();
    });
    for (const input of [findInput, replaceInput]) {
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing && findInput.value !== '') {
                event.preventDefault();
                if (input === replaceInput) {
                    replaceOne(event);
                } else {
                    findText(event.shiftKey);
                }
            }
        });
    }
    addEventListener('keydown', onKeyDown);
}

function onKeyDown(event: KeyboardEvent): void {
    const editor = getEditor();
    if (editor.hidden || document.querySelector('dialog[open]')) {
        return;
    }
    if (event.key === 'Escape' && isOpen() && !event.defaultPrevented) {
        event.preventDefault();
        close(true);
        return;
    }
    if (event.key === 'F3' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        findText(event.shiftKey);
        return;
    }
    // With a non-Latin layout there is no letter, only the place of the key
    const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
    if (event.repeat || event.shiftKey) {
        return;
    }
    // Cmd+H hides the browser on a Mac, and Ctrl+H is the Backspace there
    const isReplace = isApple ? event.metaKey && event.altKey && event.code === 'KeyF' : event.ctrlKey && !event.altKey && !event.metaKey && letter === 'h';
    const isFind = (isApple ? event.metaKey : event.ctrlKey) && !event.altKey && letter === 'f';
    if (isFind || isReplace) {
        event.preventDefault();
        if (!isReplace || !editor.readOnly) {
            toggle(isReplace, false);
        }
    }
}

/** The same as in the Windows app: the same command closes the panel */
function toggle(replace: boolean, fromButton: boolean): void {
    if (isOpen() && isReplaceShown() === replace && (fromButton || isInPanel())) {
        close(true);
    } else {
        open(replace);
    }
}

function open(replace: boolean): void {
    const editor = getEditor();
    if (editor.hidden || document.querySelector('dialog[open]')) {
        return;
    }
    if (!session) {
        const length = editor.selectionEnd - editor.selectionStart;
        const selected = length > 0 && length <= 1000 ? editor.value.slice(editor.selectionStart, editor.selectionEnd) : '';
        findInput.value = selected.includes('\n') ? '' : selected;
        session = bind(editor);
        panel.hidden = false;
    }
    setReplaceShown(replace);
    findInput.focus();
    findInput.select();
    showStatus();
}

/** Closes the panel and clears its fields, for example when another note is opened */
export function closeFind(): void {
    close(false);
}

function close(returnFocus: boolean): void {
    clearTimeout(timer);
    findInput.value = replaceInput.value = '';
    message = wrapNote = '';
    found = null;
    panel.hidden = true;
    if (!session) {
        return;
    }
    const { editor, measurer, layer, stop, observer } = session;
    session = null;
    stop.abort();
    observer.disconnect();
    measurer.remove();
    layer.remove();
    if (returnFocus && !editor.hidden) {
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(editor.selectionStart, editor.selectionStart);
    }
}

/** Called when the state of the note has changed */
export function refreshFind(): void {
    if (!panel) { // the panel is not started yet
        return;
    }
    get<HTMLButtonElement>('#find-button').disabled = Boolean(getEditor().hidden);
    const disabled = !canReplace();
    for (const id of ['replace-input', 'replace-button', 'replace-all-button']) {
        get<HTMLInputElement | HTMLButtonElement>(`#${id}`).disabled = disabled;
    }
}

function setReplaceShown(shown: boolean): void {
    get('#replace-row').hidden = !shown;
    const toggleButton = get('#replace-toggle');
    toggleButton.setAttribute('aria-expanded', String(shown));
    toggleButton.classList.toggle('on', shown);
    refreshFind();
}

function bind(editor: HTMLTextAreaElement): Session {
    const stop = new AbortController();
    const { signal } = stop;
    const layer = document.createElement('div');
    const marks = document.createElement('div');
    layer.id = 'find-layer';
    layer.append(marks);
    editor.after(layer);
    const redraw = () => {
        layer.hidden = found === null || document.activeElement === editor;
        if (!layer.hidden) {
            drawMarks();
        }
    };
    editor.addEventListener('input', () => {
        found = null;
        session?.measurer.clear();
        redraw();
        scheduleStatus();
    }, { signal });
    editor.addEventListener('focus', redraw, { signal });
    editor.addEventListener('blur', redraw, { signal });
    // The marks are not moved with the text, browsers show it with a delay. They are hidden if the user scrolls the text
    editor.addEventListener('scroll', () => {
        if (session && (Math.abs(editor.scrollTop - scrolledTo.top) > 1 || Math.abs(editor.scrollLeft - scrolledTo.left) > 1)) {
            session.layer.hidden = true;
        }
    }, { signal });
    const measureAgain = (reveal: boolean) => {
        if (session && found) {
            found.boxes = session.measurer.measure(found.start, found.end);
            if (reveal) {
                revealBoxes(editor, found.boxes);
            }
            redraw();
        }
    };
    const observer = new ResizeObserver(() => measureAgain(false));
    observer.observe(editor);
    // The size, the font, word wrap and the direction of the text change the places of the lines, and the match has to stay in view
    document.addEventListener(changeEvent, () => measureAgain(true), { signal });
    return { editor, measurer: new TextMeasurer(editor), layer, marks, stop, observer };
}

function forgetMatch(optionsChanged: boolean): void {
    message = wrapNote = '';
    if (session && found) {
        const { editor } = session;
        if (optionsChanged && editor.selectionStart === found.start && editor.selectionEnd === found.end) {
            editor.setSelectionRange(found.start, found.start); // as in the Windows app, the next search finds this match again
        }
        found = null;
        session.layer.hidden = true;
    }
    scheduleStatus();
}

function drawMarks(): void {
    if (!session || !found) {
        return;
    }
    const { editor, layer, marks } = session;
    layer.style.left = `${editor.offsetLeft + editor.clientLeft}px`;
    layer.style.top = `${editor.offsetTop + editor.clientTop}px`;
    layer.style.width = `${editor.clientWidth}px`;
    layer.style.height = `${editor.clientHeight}px`;
    marks.replaceChildren(...found.boxes.map((box) => {
        const mark = document.createElement('div');
        mark.style.left = `${box.left}px`;
        mark.style.top = `${box.top}px`;
        mark.style.width = `${box.right - box.left}px`;
        mark.style.height = `${box.bottom - box.top}px`;
        return mark;
    }));
    marks.style.transform = `translate(${-editor.scrollLeft}px, ${-editor.scrollTop}px)`;
}

/** Scrolls the text so that the match can be seen even if the focus is in the panel, if it is not seen yet */
function revealBoxes(editor: HTMLTextAreaElement, boxes: Box[]): void {
    if (boxes.length > 0) {
        const top = boxes[0].top;
        const bottom = boxes[boxes.length - 1].bottom;
        const margin = Math.min(editor.clientHeight / 6, 40);
        if (top < editor.scrollTop + margin || bottom > editor.scrollTop + editor.clientHeight - margin) {
            // In the middle if the match fits, otherwise its start is at the top
            editor.scrollTop = Math.max(0, bottom - top < editor.clientHeight - 2 * margin ? top - (editor.clientHeight - (bottom - top)) / 2 : top - margin);
        }
        // Without word wrap the line can be wider than the field. The text starts at the right in the reading from right to left, where the scroll is below zero
        if (editor.scrollWidth > editor.clientWidth) {
            const left = Math.min(...boxes.map((box) => box.left));
            const right = Math.max(...boxes.map((box) => box.right));
            const sideMargin = Math.min(editor.clientWidth / 6, 40);
            if (left < editor.scrollLeft + sideMargin || right > editor.scrollLeft + editor.clientWidth - sideMargin) {
                const fits = right - left < editor.clientWidth - 2 * sideMargin;
                const isRightToLeft = getComputedStyle(editor).direction === 'rtl';
                editor.scrollLeft = fits ? (left + right - editor.clientWidth) / 2 : isRightToLeft ? right - editor.clientWidth + sideMargin : left - sideMargin;
            }
        }
    }
    scrolledTo = { top: editor.scrollTop, left: editor.scrollLeft };
}

/** Selects the match, and scrolls the text so that it can be seen */
function showMatch(start: number, end: number): void {
    if (!session) {
        return;
    }
    const { editor, measurer } = session;
    editor.setSelectionRange(start, end);
    const boxes = measurer.measure(start, end);
    found = { start, end, boxes };
    revealBoxes(editor, boxes);
    session.layer.hidden = document.activeElement === editor;
    if (!session.layer.hidden) {
        drawMarks();
    }
}

function findText(backward: boolean): boolean {
    if (!isOpen()) {
        open(false);
        if (findInput.value === '' || !session) {
            return false;
        }
    }
    const { editor } = session!;
    const query = findInput.value;
    if (query === '') {
        findInput.focus();
        return false;
    }
    message = '';
    const result = find(editor.value, query, editor.selectionStart, editor.selectionEnd, backward, getOptions());
    if (!result) {
        found = null;
        session!.layer.hidden = true;
        wrapNote = '';
        showStatus();
        return false;
    }
    wrapNote = result.wrapped ? backward ? 'from the end' : 'from the start' : '';
    showMatch(result.index, result.index + query.length);
    showStatus();
    return true;
}

/** A big replacement that is made without the commands of the browser, which are too slow for it. Undo and Redo of such a replacement are made here */
interface Rewrite {
    before: string;
    after: string;
    caret: number;
}

const rewrites = new WeakMap<HTMLTextAreaElement, Rewrite>();
const maxNativeLength = 100_000;
const maxNativeLines = 300;

function setWholeText(editor: HTMLTextAreaElement, text: string, caret: number): void {
    const { scrollTop } = editor;
    editor.value = text;
    editor.setSelectionRange(caret, caret);
    editor.scrollTop = scrollTop;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Undoes or redoes a big replacement, if the text is as it was after it. Returns false if the browser has to do it */
export function restoreText(editor: HTMLTextAreaElement, undo: boolean): boolean {
    const rewrite = rewrites.get(editor);
    if (!rewrite || editor.value !== (undo ? rewrite.after : rewrite.before)) {
        return false;
    }
    setWholeText(editor, undo ? rewrite.before : rewrite.after, rewrite.caret);
    return true;
}

// The browser can't be asked: it has no history for the text that was replaced, and the history of the other fields can be used instead
function handleHistory(event: Event): void {
    const editor = event.currentTarget as HTMLTextAreaElement;
    if (editor.readOnly) {
        return;
    }
    let isUndo: boolean | null = null;
    if (event instanceof InputEvent && event.type === 'beforeinput') {
        isUndo = event.inputType === 'historyUndo' ? true : event.inputType === 'historyRedo' ? false : null;
    } else if (event instanceof KeyboardEvent && !event.altKey && (event.ctrlKey || event.metaKey)) {
        const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
        isUndo = letter === 'z' ? !event.shiftKey : letter === 'y' && event.ctrlKey ? false : null;
    }
    if (isUndo !== null && restoreText(editor, isUndo)) {
        event.preventDefault();
    }
}

function countLines(text: string): number {
    let lines = 0;
    for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
        lines++;
    }
    return lines;
}

/** Writes the text, so that Undo can restore the old text */
function writeText(editor: HTMLTextAreaElement, start: number, end: number, text: string): void {
    const before = editor.value;
    const after = before.slice(0, start) + text + before.slice(end);
    if (text.length > maxNativeLength || countLines(text) > maxNativeLines) {
        if (!rewrites.has(editor)) {
            editor.addEventListener('beforeinput', handleHistory);
            editor.addEventListener('keydown', handleHistory);
        }
        rewrites.set(editor, { before, after, caret: editor.selectionStart });
        setWholeText(editor, after, start + text.length);
        return;
    }
    const active = document.activeElement;
    editor.focus({ preventScroll: true }); // the command works only in the field with the focus
    editor.setSelectionRange(start, end);
    const done = text === '' ? document.execCommand('delete') : document.execCommand('insertText', false, text);
    if (!done || editor.value !== after) {
        // A browser that can't do it: the text is replaced, but can't be restored with Undo
        setWholeText(editor, after, start + text.length);
    }
    if (active instanceof HTMLElement && active !== editor) {
        active.focus({ preventScroll: true });
    }
}

function replaceOne(event?: Event): void {
    if (!canReplace() || !session) {
        return;
    }
    const { editor } = session;
    const query = findInput.value;
    if (query === '') {
        findInput.focus();
        return;
    }
    const { selectionStart: start, selectionEnd: end } = editor;
    const replaced = isMatch(editor.value, query, start, end, getOptions()) && (writeText(editor, start, end, replaceInput.value), true);
    const hasNext = findText(false);
    if (replaced && !hasNext) {
        message = 'No more matches';
        showStatus();
    }
    // As in the Windows app, after the button the focus is in the text, so Undo restores the text and not the field
    if (!(event instanceof KeyboardEvent)) {
        editor.focus({ preventScroll: true });
    }
}

function replaceEverything(): void {
    if (!canReplace() || !session) {
        return;
    }
    const { editor } = session;
    const query = findInput.value;
    if (query === '') {
        findInput.focus();
        return;
    }
    const result = replaceAll(editor.value, query, replaceInput.value, getOptions());
    found = null;
    session.layer.hidden = true;
    wrapNote = '';
    if (result) {
        const caret = editor.selectionStart;
        writeText(editor, result.start, result.end, result.text);
        const position = Math.min(caret, editor.value.length);
        editor.setSelectionRange(position, position);
    }
    message = result ? `Replaced: ${result.count}` : '';
    showStatus();
    editor.focus({ preventScroll: true });
}

function scheduleStatus(): void {
    clearTimeout(timer);
    timer = window.setTimeout(showStatus, 120);
}

/** The number of matches and the number of the selected one */
function showStatus(): void {
    clearTimeout(timer);
    status.classList.remove('warning');
    if (!session) {
        status.textContent = '';
        return;
    }
    const query = findInput.value;
    if (message !== '') {
        status.textContent = message;
    } else if (query === '') {
        status.textContent = '';
    } else {
        const { editor } = session;
        const { total, current } = count(editor.value, query, editor.selectionStart, editor.selectionEnd, getOptions());
        status.classList.toggle('warning', total === 0);
        const text = total === 0 ? 'Not found' : current > 0 ? `${current} of ${total}` : `${total} ${total === 1 ? 'match' : 'matches'}`;
        status.textContent = wrapNote !== '' && total > 0 ? `${text}, ${wrapNote}` : text;
    }
    refreshFind();
}
