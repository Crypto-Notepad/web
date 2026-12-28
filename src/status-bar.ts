import { get } from './dialogs.ts';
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

const standard = 'length,lines,-size,-modified';
const names = standard.split(',').map((name) => name.replace('-', ''));

let shown = new Set<string>();
let info: StatusInfo | null = null;
/** Counting the bytes of a big file on every key is slow */
let measured = { content: '', size: 0 };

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
        case 'size': return content === null ? null : `Size: ${formatSize(getSize(content))}`;
        default: return content === null || modified === null ? null : `Modified: ${new Date(modified).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}`;
    }
}

function show(): void {
    for (const name of names) {
        const element = get(`#${name}`);
        const value = info && shown.has(name) ? getValue(name, info) : null;
        element.hidden = value === null;
        element.textContent = value;
    }
}

/** Null if the note is locked */
export function showStatus(newInfo: StatusInfo | null): void {
    info = newInfo;
    show();
}

export function startStatusBar(): void {
    const checkboxes = names.map((name) => get<HTMLInputElement>(`#show-${name}`));
    const footer = document.querySelector('footer')!;
    new ResizeObserver(() => document.documentElement.style.setProperty('--footer', `${footer.offsetHeight}px`)).observe(footer);
    const read = () => {
        shown = new Set(parseItems(load('status-bar') ?? standard, names).filter(({ isShown }) => isShown).map(({ name }) => name));
        // Two more items don't fit in one line of a phone
        footer.classList.toggle('long', shown.has('size') || shown.has('modified'));
        checkboxes.forEach((checkbox, i) => { checkbox.checked = shown.has(names[i]!); });
        show();
    };
    for (const checkbox of checkboxes) {
        checkbox.addEventListener('change', () => {
            save('status-bar', formatItems(names.map((name, i) => ({ name, isShown: checkboxes[i]!.checked }))));
            read();
        });
    }
    registerSettings({ names: ['status-bar'], show: read });
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-status-bar') {
            read();
        }
    });
    read();
}
