import { getClipboardTime, watchClipboard } from './clipboard-clear.ts';
import { get } from './dialogs.ts';
import { isReadOnly } from './editor-commands.ts';
import { changeEvent } from './editor-settings.ts';
import { formatItems, formatSize, parseItems } from './panel-items.ts';
import { registerSettings } from './settings-store.ts';
import { load, save } from './storage.ts';

export interface StatusInfo {
    text: string;
    /** The encrypted content of the file, null if the note is not in a file */
    content: string | null;
    /** When the file was changed last, null if it is not known */
    modified: number | null;
}

const standard = 'name,length,lines,-size,-modified,-readonly,-wrap,-clipboard';
const names = standard.split(',').map((name) => name.replace('-', ''));

/** How long a message is shown if the status bar is hidden */
const messageTime = 4000;

let shown = new Set<string>();
let info: StatusInfo | null = null;
/** Counting the bytes of a big file on every key is slow */
let measured = { content: '', size: 0 };
let timer = 0;

function getSize(content: string): number {
    if (content !== measured.content) {
        measured = { content, size: new Blob([content]).size };
    }
    return measured.size;
}

function getValue(name: string, { text, content, modified }: StatusInfo): string | null {
    switch (name) {
        case 'length': return `Length: ${text.length}`;
        case 'lines': return `Lines: ${text.split('\n').length}`;
        case 'readonly': return isReadOnly() ? 'Read-Only' : null;
        case 'wrap': return document.documentElement.dataset.wrap === 'on' ? 'Word Wrap' : null;
        case 'size': return content === null ? null : `Size: ${formatSize(getSize(content))}`;
        default: return content === null || modified === null ? null : `Modified: ${new Date(modified).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}`;
    }
}

function showItem(name: string, value: string | null): void {
    const element = get(`#${name}`);
    element.hidden = value === null;
    element.textContent = value;
}

/** Also while the note is locked, because the text is still copied */
function showClipboard(): void {
    clearTimeout(timer);
    const seconds = shown.has('clipboard') ? getClipboardTime() : null;
    showItem('clipboard', seconds === null ? null : `Clipboard: ${seconds} s`);
    if (seconds) {
        timer = window.setTimeout(showClipboard, 1000);
    }
}

function show(): void {
    for (const name of names) {
        if (name !== 'clipboard' && name !== 'name') {
            showItem(name, info && shown.has(name) ? getValue(name, info) : null);
        }
    }
}

/** Null if the note is locked */
export function showStatus(newInfo: StatusInfo | null): void {
    info = newInfo;
    show();
}

/** Without the status bar its messages are shown over the page for a moment, otherwise nobody would know that the note is not saved */
function startMessages(footer: HTMLElement): void {
    const state = get('#state');
    let hideTimer = 0;
    new MutationObserver(() => {
        clearTimeout(hideTimer);
        const text = state.textContent!;
        footer.classList.toggle('message', text !== 'Ready');
        if (!text.endsWith('…')) { // it is not finished yet
            hideTimer = window.setTimeout(() => footer.classList.remove('message'), messageTime);
        }
    }).observe(state, { childList: true });
}

export function startStatusBar(): void {
    const checkboxes = names.map((name) => get<HTMLInputElement>(`#show-${name}`));
    const footer = document.querySelector('footer')!;
    const isShown = get<HTMLInputElement>('#show-status-bar');
    startMessages(footer);
    new ResizeObserver(() => document.documentElement.style.setProperty('--footer', `${footer.offsetHeight}px`)).observe(footer);
    const read = () => {
        isShown.checked = load('show-status-bar') !== 'no';
        document.documentElement.dataset.statusBar = isShown.checked ? 'on' : 'off';
        shown = new Set(parseItems(load('status-bar') ?? standard, names, (name) => name === 'name').filter(({ isShown }) => isShown).map(({ name }) => name));
        // More items than the standard ones don't fit in one line of a phone
        footer.classList.toggle('long', names.slice(3).some((name) => shown.has(name)));
        checkboxes.forEach((checkbox, i) => {
            checkbox.checked = shown.has(names[i]!);
            checkbox.disabled = !isShown.checked;
        });
        get('footer h1').hidden = !shown.has('name'); // it is written by main.ts, also for a locked note
        show();
        showClipboard();
    };
    for (const checkbox of checkboxes) {
        checkbox.addEventListener('change', () => {
            save('status-bar', formatItems(names.map((name, i) => ({ name, isShown: checkboxes[i]!.checked }))));
            read();
        });
    }
    isShown.addEventListener('change', () => {
        save('show-status-bar', isShown.checked ? 'yes' : 'no');
        read();
    });
    watchClipboard(showClipboard);
    document.addEventListener(changeEvent, show); // word wrap
    registerSettings({ names: ['status-bar', 'show-status-bar'], show: read });
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-status-bar' || event.key === 'crypto-notepad-show-status-bar') {
            read();
        }
    });
    read();
}
