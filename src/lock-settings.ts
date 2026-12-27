import { refreshAutoLock } from './auto-lock.ts';
import { get } from './dialogs.ts';
import { clipboardOptions, defaultSettings, hiddenOptions, idleOptions } from './security-settings.ts';
import { onResetSettings } from './settings-reset.ts';
import { load, remove, save } from './storage.ts';

/** The settings of locking and clearing the clipboard. Locking is off by default, only the text is hidden */
export function startLockSettings(): void {
    const selects = [
        ['#lock-idle', 'lock-idle', idleOptions, defaultSettings.idle],
        ['#lock-hidden', 'lock-hidden', hiddenOptions, defaultSettings.hidden],
        ['#clipboard-clear', 'clipboard-clear', clipboardOptions, defaultSettings.clipboard]
    ] as const;
    const hideText = get<HTMLInputElement>('#hide-text');
    const show = () => {
        for (const [selector, name, options, fallback] of selects) {
            get<HTMLSelectElement>(selector).value = options.some(([value]) => value === load(name)) ? load(name)! : fallback;
        }
        hideText.checked = load('hide-text') !== 'no';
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
    hideText.addEventListener('change', () => {
        save('hide-text', hideText.checked ? 'yes' : 'no');
        refreshAutoLock();
    });
    onResetSettings(() => {
        for (const [, name] of selects) {
            remove(name);
        }
        remove('hide-text');
        show();
    });
    show();
}
