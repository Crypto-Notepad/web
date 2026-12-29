import { loadClipboardSeconds } from './security-settings.ts';

let report: (text: string) => void = () => undefined;
let timer = 0;
/** The text of the last copy is waiting for the clearing */
let isWaiting = false;
/** The time has passed, but the browser didn't allow the clearing, so it is tried again when the user returns or touches the page */
let isLate = false;
/** When it will be cleared */
let end = 0;
let onChange = () => undefined as void;

/** The seconds until the clipboard is cleared, 0 if it waits for the user, or null if there is nothing to clear */
export function getClipboardTime(): number | null {
    return isWaiting ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : null;
}

/** The listener is called when something is copied from the app or cleared */
export function watchClipboard(listener: () => void): void {
    onChange = listener;
}

/**
 * Clears the clipboard some seconds after something was copied from the app. A newer copy replaces the older one, so only the last one is cleared.
 * The clipboard is not read for it, because the browser would ask the user. It is also not known if something was copied in another app,
 * so if the page was in the background, the clipboard is cleared when the user returns
 */
export function scheduleClipboardClear(): void {
    clearTimeout(timer);
    const seconds = loadClipboardSeconds();
    isWaiting = seconds > 0;
    isLate = false;
    if (isWaiting) {
        timer = window.setTimeout(() => {
            isLate = true;
            void clearNow();
        }, seconds * 1000);
        end = Date.now() + seconds * 1000;
    }
    onChange();
}

async function clearNow(): Promise<void> {
    // Browsers allow it only for a page that is in front
    if (!isWaiting || !isLate || document.hidden || !document.hasFocus()) {
        return;
    }
    try {
        await navigator.clipboard.writeText('');
    } catch {
        return; // Firefox and Safari want a tap or a key, then it works
    }
    if (isLate) { // not copied again while it was working
        isWaiting = isLate = false;
        onChange();
        report('Clipboard cleared');
    }
}

/** Empties it at once. False if the browser doesn't allow it */
export async function clearClipboard(): Promise<boolean> {
    try {
        await navigator.clipboard.writeText('');
    } catch {
        return false;
    }
    clearTimeout(timer);
    isWaiting = isLate = false;
    onChange();
    return true;
}

/** True if the user has really copied something, because browsers send the event also for nothing selected */
function hasSelection(target: EventTarget | null): boolean {
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        return target.selectionStart !== target.selectionEnd;
    }
    return getSelection()?.isCollapsed === false;
}

/** The report shows a short message in the status line */
export function startClipboardClear(show: (text: string) => void): void {
    report = show;
    // The text of the note is copied with the keys or the menu of the browser, not by the app
    const onCopy = (event: Event) => {
        if (hasSelection(event.target)) {
            scheduleClipboardClear();
        }
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    // A key together with Ctrl or Cmd can be a new copy, which must not be cleared
    addEventListener('keydown', (event) => event.ctrlKey || event.metaKey || void clearNow(), { capture: true, passive: true });
    for (const name of ['pointerup', 'touchend']) {
        addEventListener(name, () => void clearNow(), { capture: true, passive: true });
    }
    for (const name of ['focus', 'pageshow']) {
        addEventListener(name, () => void clearNow());
    }
    document.addEventListener('visibilitychange', () => void clearNow());
}
