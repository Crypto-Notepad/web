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
