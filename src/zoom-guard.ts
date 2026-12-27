import { type Device, isIos } from './device.ts';

/** iPhone enlarges the page when a field with smaller text gets the focus */
const smallestSize = 16;

/** The enlarged page is not touched: the user has enlarged it, and the browser doesn't enlarge it more */
export function needsGuard(device: Device, fontSize: number, pageScale: number): boolean {
    return isIos(device) && fontSize < smallestSize && pageScale < 1.01;
}

/**
 * Text smaller than 16 px can be chosen for the editor, and on iPhone it enlarges the page every time the text gets the focus.
 * The size of the text can't be kept at 16 px, so while a small field has the focus, the page can't be enlarged by the browser itself.
 * The user can still enlarge it with two fingers: iPhone doesn't take this limit as a ban, and it is removed when the focus is gone
 */
export function startZoomGuard(device: Device): void {
    const viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport || !isIos(device)) {
        return;
    }
    const normal = viewport.getAttribute('content') ?? '';
    document.addEventListener('focusin', (event) => {
        const field = event.target;
        if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && needsGuard(device, parseFloat(getComputedStyle(field).fontSize), window.visualViewport?.scale ?? 1)) {
            viewport.setAttribute('content', `${normal}, maximum-scale=1`);
        }
    });
    document.addEventListener('focusout', () => viewport.setAttribute('content', normal));
}
