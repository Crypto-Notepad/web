/** The commands of the menu of the icon of the installed app, they are in `manifest.webmanifest` */
const actions = ['new', 'open'] as const;
export type ShortcutAction = (typeof actions)[number];

declare global {
    interface Window {
        launchQueue?: { setConsumer(consumer: (params: { targetURL?: string; files?: readonly FileSystemHandle[] }) => void): void };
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

/** The app is started with a file from the system, it comes a moment later */
export function isFileLaunch(address: string): boolean {
    return new URL(address, 'https://localhost/').searchParams.get('action') === 'file';
}

/**
 * The page is opened with the address of a shortcut, and nothing is lost: it is new, or the browser asks before leaving a page with changes.
 * Where the browser supports it (`launch_handler` in the manifest), a shortcut is passed to a window that is already open instead,
 * so the handlers have to ask before they replace a note that is not saved.
 */
export function startShortcuts(handlers: Record<ShortcutAction, () => void>, openFile: (handle: FileSystemFileHandle) => void): void {
    const run = (address: string) => {
        const action = getAction(address);
        if (action) {
            handlers[action]();
        }
    };
    let launched: string | undefined = location.href;
    if (new URLSearchParams(location.search).has('action')) {
        history.replaceState(null, '', location.pathname + location.hash); // a reload must not repeat the command
    } else {
        launched = undefined;
    }
    if (launched) {
        run(launched);
    }
    // The first launch of the installed app is also passed here, but it is already done. A tab never gets any
    window.launchQueue?.setConsumer(({ targetURL, files }) => {
        if (files && files.length > 0) {
            files.filter((handle) => handle.kind === 'file').forEach((handle) => openFile(handle as FileSystemFileHandle));
        } else if (targetURL && targetURL !== launched) {
            run(targetURL);
        }
        launched = undefined;
    });
}
