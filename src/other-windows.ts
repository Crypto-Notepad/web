/** Windows of the app tell each other which files are open in them. Nothing leaves the browser, and only the access to the file is sent, not its text */
interface Message {
    type: 'question' | 'answer';
    id: string;
    handle?: FileSystemFileHandle;
}

const maxWait = 200;
let channel: BroadcastChannel | null = null;

export function startOtherWindows(getHandle: () => FileSystemFileHandle | null): void {
    try {
        channel = new BroadcastChannel('crypto-notepad-files');
    } catch {
        return; // the browser doesn't have it, so there is no warning
    }
    channel.addEventListener('message', async ({ data }: MessageEvent<Message>) => {
        const own = getHandle();
        if (data.type === 'question' && data.handle && own && await own.isSameEntry(data.handle).catch(() => false)) {
            channel!.postMessage({ type: 'answer', id: data.id } satisfies Message);
        }
    });
}

export function isOpenElsewhere(handle: FileSystemFileHandle): Promise<boolean> {
    return new Promise((resolve) => {
        if (!channel) {
            resolve(false);
            return;
        }
        const id = crypto.randomUUID();
        const finish = (result: boolean) => {
            clearTimeout(timer);
            channel!.removeEventListener('message', listener);
            resolve(result);
        };
        const listener = ({ data }: MessageEvent<Message>) => {
            if (data.type === 'answer' && data.id === id) {
                finish(true);
            }
        };
        const timer = setTimeout(() => finish(false), maxWait);
        channel.addEventListener('message', listener);
        try {
            channel.postMessage({ type: 'question', id, handle } satisfies Message);
        } catch {
            finish(false); // the browser can't send the access to a file
        }
    });
}

/** Must be called right after a click. Returns false if the browser doesn't open windows */
export function openInNewWindow(handle: FileSystemFileHandle): boolean {
    const child = window.open(`${location.pathname}?action=file`, '_blank', 'popup,width=900,height=650');
    if (!child) {
        return false;
    }
    const listener = (event: MessageEvent) => {
        if (event.source === child && event.origin === location.origin && event.data === 'ready') {
            removeEventListener('message', listener);
            child.postMessage(handle, location.origin);
        }
    };
    addEventListener('message', listener);
    return true;
}

/** In the window that was opened by the function above */
export function receiveFile(open: (handle: FileSystemFileHandle) => void): void {
    const { opener } = window;
    if (!opener) {
        return;
    }
    addEventListener('message', (event) => {
        if (event.source === opener && event.origin === location.origin && event.data instanceof FileSystemFileHandle) {
            window.opener = null;
            open(event.data);
        }
    });
    opener.postMessage('ready', location.origin);
}
