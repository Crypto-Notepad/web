import { get } from './dialogs.ts';
import { findLink } from './editing.ts';
import { registerSettings } from './settings-store.ts';
import { load, remove, save } from './storage.ts';

const isMac = navigator.platform.startsWith('Mac');
/** There is no Ctrl on a phone, so this choice is the same as "Never" there */
const isPhone = matchMedia('(pointer: coarse)').matches;

/** Links of the text are opened in a new tab with Ctrl+click, a click or never. The other website doesn't get the address of the app */
export function startLinks(): void {
    const select = get<HTMLSelectElement>('#editor-links');
    const options = { ...!isPhone && { key: isMac ? 'Cmd+Click' : 'Ctrl+Click' }, click: isPhone ? 'Tap' : 'Click', no: 'Never' };
    select.append(...Object.entries(options).map(([value, name]) => new Option(name, value)));
    const read = () => {
        const value = load('editor-links');
        select.value = value === 'click' || value === 'no' || isPhone ? value === 'click' ? 'click' : 'no' : 'key';
    };
    select.addEventListener('change', () => {
        if (select.value === 'key') {
            remove('editor-links');
        } else {
            save('editor-links', select.value);
        }
    });
    get('main').addEventListener('click', (event) => {
        const editor = event.target;
        const isAsked = select.value === 'click' || select.value === 'key' && (isMac ? event.metaKey : event.ctrlKey);
        if (isAsked && editor instanceof HTMLTextAreaElement && editor.id === 'editor' && editor.selectionStart === editor.selectionEnd) {
            const link = findLink(editor.value, editor.selectionStart);
            if (link) {
                window.open(link, '_blank', 'noopener,noreferrer');
            }
        }
    });
    registerSettings({ names: ['editor-links'], show: read });
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-editor-links') {
            read();
        }
    });
    read();
}
