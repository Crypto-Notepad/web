/** The commands of the menu of the icon of the installed app, they are in `manifest.webmanifest` */
const actions = ['new', 'open'] as const;
export type ShortcutAction = (typeof actions)[number];

declare global {
    interface Window {
        launchQueue?: { setConsumer(consumer: (params: { targetURL?: string }) => void): void };
    }
}

export function getAction(address: string): ShortcutAction | null {
    try {
        const action = new URL(address, 'https://localhost/').searchParams.get('action');
        return actions.find((name) => name === action) ?? null;
    } catch {
        return null;
    }
}

/**
 * Where the browser supports it (`launch_handler` in the manifest), a shortcut is passed to the window that is already open,
 * so the handlers have to ask before they replace a note that is not saved. Otherwise the shortcut opens the page with the address,
 * and nothing is lost: the page is new, or the browser asks before leaving a page with changes.
 */
export function startShortcuts(handlers: Record<ShortcutAction, () => void>): void {
    const run = (address: string) => {
        const action = getAction(address);
        if (action) {
            handlers[action]();
        }
    };
    const address = location.href;
    if (new URLSearchParams(location.search).has('action')) {
        history.replaceState(null, '', location.pathname + location.hash); // a reload must not repeat the command
    }
    if (window.launchQueue) {
        window.launchQueue.setConsumer((params) => params.targetURL && run(params.targetURL));
    } else {
        run(address);
    }
}
