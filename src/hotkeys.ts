import { getDevice } from './device.ts';
import { get } from './dialogs.ts';

const press = (selector: string) => get<HTMLElement>(selector).click();
const showAbout = () => {
    press('#settings-button');
    press('#about-tab');
};

/** The hotkeys of the Windows app that a tab of a browser uses itself. The names are shown next to the names of the buttons */
const hotkeys: Record<string, string | (() => void)> = {
    'Ctrl+N': '#new-button',
    'Alt+Shift+S': '#save-close-button',
    'Ctrl+Shift+D': '#delete-file-button',
    'Ctrl+Shift+P': '#password-button',
    'Ctrl+L': '#lock-button',
    'Ctrl+W': '#word-wrap-button',
    'Ctrl+R': '#read-only-button',
    'F5': '#date-button',
    'Ctrl+D': '#clear-clipboard-button',
    'Ctrl+Shift+T': '#settings-button',
    'F1': '#documentation-link',
    'Ctrl+Shift+A': showAbout,
    'Ctrl+U': () => {
        showAbout();
        if (!get('#updates').hidden) {
            press('#check-button');
        }
    }
};

/** These commands have other keys on a Mac, the system or the browser uses the usual ones */
const macKeys: Record<string, string> = { 'Ctrl+Y': 'Cmd+Shift+Z', 'Ctrl+H': 'Cmd+Option+F' };

function showMacKeys(): void {
    for (const button of document.querySelectorAll<HTMLElement>('button[title]')) {
        button.title = button.title.replace(/\((?:Ctrl|Alt)\+(?:Shift\+)?\w\)$/, (text) => {
            const keys = text.slice(1, -1);
            return `(${macKeys[keys] ?? keys.replace('Ctrl', 'Cmd').replace('Alt', 'Option')})`;
        });
    }
}

export function startHotkeys(): void {
    const isMac = navigator.platform.startsWith('Mac');
    if (getDevice().isInstalled) {
        startInstalledHotkeys(isMac);
    }
    if (isMac) {
        showMacKeys();
    }
}

/** An installed app has its own window without tabs, so the keys are free there */
function startInstalledHotkeys(isMac: boolean): void {
    if (isMac) {
        delete hotkeys['Ctrl+W']; // Cmd+W closes a window in every app
    }
    for (const [keys, action] of Object.entries(hotkeys)) {
        if (typeof action === 'string' && action.endsWith('-button')) {
            get(action).title += ` (${keys})`;
        }
    }
    addEventListener('keydown', (event) => {
        // With a non-Latin layout there is no letter, only the place of the key
        const key = /^(F\d+|[a-z])$/i.test(event.key) ? event.key.toUpperCase() : event.code.replace('Key', '');
        const keys = [(isMac ? event.metaKey : event.ctrlKey) && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
        const action = Object.hasOwn(hotkeys, keys) ? hotkeys[keys] : undefined;
        if (!action || isMac && event.ctrlKey) {
            return;
        }
        event.preventDefault(); // also in a dialog, otherwise the page would be reloaded or closed
        if (event.repeat || document.querySelector('dialog[open]')) {
            return;
        }
        if (typeof action === 'string') {
            press(action); // a disabled button does nothing
        } else {
            action();
        }
    });
}
