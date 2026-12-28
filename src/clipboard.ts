import { scheduleClipboardClear } from './clipboard-clear.ts';

/**
 * Puts the text into the clipboard. Returns false if the browser doesn't allow it.
 * All copying in the app goes through this function
 */
export async function copyText(text: string): Promise<boolean> {
    let copied: boolean;
    try {
        await navigator.clipboard.writeText(text);
        copied = true;
    } catch {
        copied = copyBySelection(text);
    }
    if (copied) {
        scheduleClipboardClear();
    }
    return copied;
}

/** For browsers that refuse the clipboard API, for example when the page is not focused */
function copyBySelection(text: string): boolean {
    const previous = document.activeElement;
    const field = document.createElement('textarea');
    field.className = 'clipboard-helper';
    field.value = text;
    field.readOnly = true;
    field.setAttribute('aria-hidden', 'true');
    // Outside of an open modal window nothing can get the focus
    (previous?.closest('dialog') ?? document.body).append(field);
    try {
        field.select();
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        field.remove();
        if (previous instanceof HTMLElement) {
            previous.focus({ preventScroll: true });
        }
    }
}
