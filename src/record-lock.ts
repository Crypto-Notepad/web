/**
 * Holds the right on a record until the page is closed or the returned function is called. Null if another page has it.
 * A page that is closed loses it, so a record that nobody holds is left from a page that is gone
 */
export function holdRecord(kind: 'draft' | 'note', id: string): Promise<(() => void) | null> {
    return new Promise((resolve) => {
        navigator.locks.request(`crypto-notepad-${kind}-${id}`, { ifAvailable: true }, (lock) => {
            if (!lock) {
                resolve(null);
                return undefined;
            }
            return new Promise<void>((release) => resolve(() => release()));
        }).catch(() => resolve(null));
    });
}

/** Rejects if the browser can't tell which records are in use */
export async function checkLocks(): Promise<void> {
    await navigator.locks.request('crypto-notepad-probe', { ifAvailable: true }, () => undefined);
}
