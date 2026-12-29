import { getDevice, isIos } from './device.ts';
import { get } from './dialogs.ts';

/** There the settings cover the whole page */
export const phone = matchMedia('(max-width: 640px)');
let shown = '';

/** The strip of the phone above the page has the color of what is under it: of the toolbar, or of the settings on the whole screen */
export function updateTopBar(): void {
    const settings = get<HTMLDialogElement>('#settings-dialog');
    const isCovered = settings.open && phone.matches;
    const color = getComputedStyle(isCovered ? settings : document.documentElement).getPropertyValue('--panel').trim();
    if (color !== shown) {
        shown = color;
        get('meta[name="theme-color"]').setAttribute('content', color);
        // Nothing of the page is above an open dialog
        refreshIosBar(color, isCovered ? settings : document.body);
    }
}

/**
 * Since iOS 26 the strip with the clock has the color of the page and not of `theme-color`. WebKit looks at the color only when a fixed element
 * appears or disappears, so without it the strip keeps the color of the first moment, when the page was still light
 */
function refreshIosBar(color: string, parent: HTMLElement): void {
    if (!isIos(getDevice())) {
        return;
    }
    const strip = document.createElement('div');
    strip.className = 'ios-bar';
    strip.style.background = color;
    parent.append(strip);
    requestAnimationFrame(() => requestAnimationFrame(() => strip.remove()));
}
