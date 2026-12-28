const prefix = 'crypto-notepad-';

/** Returns null if there is no such setting or the storage is blocked */
export function load(name: string): string | null {
    try {
        return localStorage.getItem(prefix + name);
    } catch {
        return null;
    }
}

/** Returns false if the setting is not remembered */
export function save(name: string, value: string): boolean {
    try {
        localStorage.setItem(prefix + name, value);
        return true;
    } catch {
        return false;
    }
}

/** Returns the setting to its default value */
export function remove(name: string): void {
    try {
        localStorage.removeItem(prefix + name);
    } catch {
        // the storage is blocked, so there is nothing to remove
    }
}
