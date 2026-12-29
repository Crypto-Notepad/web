import { refreshAutoLock } from './auto-lock.ts';
import { get } from './dialogs.ts';
import { clipboardOptions, defaultSettings, hiddenOptions, idleOptions } from './security-settings.ts';
import { registerSettings } from './settings-store.ts';
import { load, save } from './storage.ts';

/** The settings of locking and clearing the clipboard. Locking is off by default */
export function startLockSettings(): void {
    const selects = [
        ['#lock-idle', 'lock-idle', idleOptions, defaultSettings.idle],
        ['#lock-hidden', 'lock-hidden', hiddenOptions, defaultSettings.hidden],
        ['#clipboard-clear', 'clipboard-clear', clipboardOptions, defaultSettings.clipboard]
    ] as const;
    const show = () => {
        for (const [selector, name, options, fallback] of selects) {
            get<HTMLSelectElement>(selector).value = options.some(([value]) => value === load(name)) ? load(name)! : fallback;
        }
        refreshAutoLock();
    };
    for (const [selector, name, options] of selects) {
        const select = get<HTMLSelectElement>(selector);
        select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
        select.addEventListener('change', () => {
            save(name, select.value);
            refreshAutoLock();
        });
    }
    registerSettings({ names: selects.map(([, name]) => name), show });
    show();
}
