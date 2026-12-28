export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/**
 * Finds where a part of the text is inside a text field. The field doesn't tell it, and scrolling to the selection works
 * only while the field has the focus. So the same text is shown in a hidden element that wraps lines in the same way
 */
export class TextMeasurer {
    private readonly holder = document.createElement('div');
    private readonly mirror = document.createElement('div');
    private readonly field: HTMLTextAreaElement;
    private text: string | null = null;

    constructor(field: HTMLTextAreaElement) {
        this.field = field;
        this.holder.id = 'find-measure';
        this.holder.setAttribute('aria-hidden', 'true');
        this.mirror.id = 'find-mirror';
        this.holder.append(this.mirror);
        document.body.append(this.holder);
    }

    /** The boxes of the lines of the text from `start` to `end`, in the coordinates of the content of the field: they don't depend on its scrolling */
    measure(start: number, end: number, maxCount = 100): Box[] {
        const text = this.field.value;
        this.mirror.style.width = `${this.field.clientWidth}px`;
        if (text !== this.text) {
            this.mirror.textContent = this.text = text;
        }
        const node = this.mirror.firstChild;
        if (!node || start >= end) {
            return [];
        }
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, Math.min(end, text.length));
        const origin = this.mirror.getBoundingClientRect();
        return [...range.getClientRects()].slice(0, maxCount).map((box) => ({
            left: box.left - origin.left,
            top: box.top - origin.top,
            right: box.right - origin.left,
            bottom: box.bottom - origin.top
        }));
    }

    /** Forgets the text, for example after it was changed */
    clear(): void {
        this.mirror.textContent = '';
        this.text = null;
    }

    remove(): void {
        this.holder.remove();
        this.text = null;
    }
}

/** Scrolls the field so that this part of the text can be seen even without the focus, if it is not seen yet */
export function scrollToBoxes(editor: HTMLTextAreaElement, boxes: Box[]): void {
    if (boxes.length === 0) {
        return;
    }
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

/** The same for one time: the place of the selection or of the caret */
export function revealText(editor: HTMLTextAreaElement, start: number, end: number): void {
    if (editor.scrollHeight <= editor.clientHeight && editor.scrollWidth <= editor.clientWidth) {
        return;
    }
    const measurer = new TextMeasurer(editor);
    // A caret has no size, so the next character is used, and the last one at the end of the text
    const from = start === end ? Math.min(start, editor.value.length - 1) : start;
    scrollToBoxes(editor, measurer.measure(Math.max(0, from), Math.max(from + 1, end)));
    measurer.remove();
}
