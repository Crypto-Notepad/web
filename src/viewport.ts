/** Space that iPhone browsers other than Safari cover above the keyboard with the strip with the address, in CSS pixels */
export const stripHeight = 16;

/** The smallest change of the height that can be only the keyboard: the bars of Safari are lower */
const keyboardHeight = 150;

export interface Device {
    userAgent: string;
    platform: string;
    maxTouchPoints: number;
    /** Opened from the Home Screen or as an installed app */
    isInstalled: boolean;
    hasBraveApi: boolean;
}

export interface ViewportLike {
    width: number;
    height: number;
    offsetTop: number;
    scale: number;
}

/**
 * Whether the page is in an iPhone or iPad browser, in a tab, that draws something above the keyboard.
 * The signals, from the most reliable:
 * - the user agent of iOS has "iPhone" or "iPad", and "Macintosh" with a touch screen for iPad that asks for a computer page;
 * - Chrome, Firefox, Edge, Opera and some others tell about themselves in the user agent (CriOS, FxiOS, EdgiOS, OPT);
 * - Brave on iOS uses the user agent of Safari, so only `navigator.brave` can tell about it, if the browser has it;
 * - `navigator.standalone` and `display-mode` are true only in an installed app, which has no browser around it, and in Safari there is no strip.
 * Safari can't be recognized by its own sign, so it is every iOS browser that does none of the above.
 * The last sign is for a browser that hides itself: it makes the web view smaller for the keyboard (`hostResized`), Safari never does it.
 */
export function hasStrip(device: Device, hostResized: boolean): boolean {
    const isIos = /iPhone|iPad|iPod/.test(device.userAgent) || (device.platform === 'MacIntel' && device.maxTouchPoints > 1);
    if (!isIos || device.isInstalled) {
        return false;
    }
    return /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\/|YaBrowser|Brave/.test(device.userAgent) || device.hasBraveApi || hostResized;
}

export function getDevice(): Device {
    const isInstalled = navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some((mode) => matchMedia(`(display-mode: ${mode})`).matches);
    return {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        maxTouchPoints: navigator.maxTouchPoints,
        isInstalled,
        hasBraveApi: 'brave' in navigator
    };
}

/**
 * The on-screen keyboard of iPhone covers the page instead of resizing it, so the page follows `visualViewport`.
 * The browser can change it a moment after its events, so it is measured again after them.
 * Returns the function to call when something could change.
 */
export function trackViewport(viewport: ViewportLike, getLayoutHeight: () => number, device: Device, apply: (height: number, top: number) => void): () => void {
    let width = 0;
    let largestHeight = 0;
    let largestLayoutHeight = 0;
    let timers: ReturnType<typeof setTimeout>[] = [];

    const measure = () => {
        if (viewport.scale >= 1.01) { // enlarged with two fingers
            return;
        }
        const layoutHeight = getLayoutHeight();
        if (viewport.width !== width) { // turned
            width = viewport.width;
            largestHeight = largestLayoutHeight = 0;
        }
        largestHeight = Math.max(largestHeight, viewport.height);
        largestLayoutHeight = Math.max(largestLayoutHeight, layoutHeight);
        const isKeyboardOpen = largestHeight - viewport.height > keyboardHeight;
        const hostResized = largestLayoutHeight - layoutHeight > keyboardHeight;
        const reserve = isKeyboardOpen && hasStrip(device, hostResized) ? stripHeight : 0;
        apply(viewport.height - reserve, viewport.offsetTop);
    };

    return () => {
        measure();
        timers.forEach(clearTimeout);
        timers = [300, 800].map((delay) => setTimeout(measure, delay));
    };
}
