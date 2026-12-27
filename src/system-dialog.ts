// File windows of the system, the share sheet and permission questions can hide or blur the page.
// While one of them is open, the note must not be locked because of it
const maxTime = 5 * 60_000; // some browsers don't say that a window is closed, so the mark must not stay forever
let depth = 0;
let startedAt = 0;
let endedAt = 0;

export async function duringSystemDialog<Result>(action: () => Promise<Result>): Promise<Result> {
    depth++;
    startedAt = Date.now();
    try {
        return await action();
    } finally {
        depth--;
        endedAt = Date.now();
    }
}

export function isSystemDialogOpen(now = Date.now()): boolean {
    return depth > 0 && now - startedAt < maxTime;
}

/** The time when the last window was closed, 0 if there was none. The user was there at that time */
export function getSystemDialogEnd(): number {
    return endedAt;
}
