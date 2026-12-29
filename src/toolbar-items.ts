import { get } from './dialogs.ts';
import { arrangeToolbar, commandNames, getCommand, getStandardItems, isUsual } from './more-menu.ts';
import { formatItems, type PanelItem, parseItems } from './panel-items.ts';
import { openSettings } from './settings.ts';
import { registerSettings } from './settings-store.ts';
import { load, remove, save } from './storage.ts';

/** In 0.9.3-beta the commands that were off stayed in the More menu, so they are not hidden now, but are the last ones */
function convertOldItems(): string | null {
    const text = load('toolbar');
    if (text === null) {
        return null;
    }
    remove('toolbar');
    const items = parseItems(text, commandNames.filter(isUsual)); // there were no others
    const result = formatItems([...items.filter(({ isShown }) => isShown), ...items.filter(({ isShown }) => !isShown)].map(({ name }) => ({ name, isShown: true })));
    save('commands', result);
    return result;
}

/** The list of the commands: which ones are shown, and in what order */
export function startToolbarItems(): void {
    const settings = get<HTMLDialogElement>('#settings-dialog');
    const dialog = get<HTMLDialogElement>('#toolbar-dialog');
    const list = get('#toolbar-items');
    const rows = new Map(commandNames.map((name) => [name, createRow(name)]));
    const getRows = () => [...list.children].filter((row) => !(row as HTMLElement).hidden);
    const getCheckbox = (row: Element) => get<HTMLInputElement>('input', row);

    function createRow(name: string): HTMLElement {
        const command = getCommand(name);
        const text = command.textContent!.trim();
        const row = document.createElement('li');
        row.dataset.name = name;
        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'handle';
        handle.title = 'Drag, or press the up and down arrows';
        const label = document.createElement('label');
        const title = document.createElement('span');
        title.textContent = text;
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.addEventListener('change', apply);
        label.append(command.querySelector('svg')!.cloneNode(true), title, checkbox);
        row.append(handle, label);
        startMoving(row, handle);
        return row;
    }

    function setLabels(): void {
        const shown = getRows();
        shown.forEach((row, i) => get('.handle', row).setAttribute('aria-label', `Move ${get('span', row).textContent}, ${i + 1} of ${shown.length}`));
    }

    /** The rows around it are moved, because an element that is moved itself loses the finger and the focus */
    function move(row: Element, step: -1 | 1): boolean {
        const shown = getRows();
        const other = shown[shown.indexOf(row) + step];
        if (!other) {
            return false;
        }
        // A hidden row between them goes together with the other one
        const all = [...list.children];
        const [from, to] = [all.indexOf(row), all.indexOf(other)];
        if (step < 0) {
            row.after(...all.slice(to, from));
        } else {
            row.before(...all.slice(from + 1, to + 1));
        }
        return true;
    }

    function startMoving(row: HTMLElement, handle: HTMLElement): void {
        let pointer: { id: number; y: number } | null = null;
        let isMoved = false;
        let frame = 0;
        const follow = () => {
            if (!pointer) {
                return;
            }
            const { top, bottom } = row.getBoundingClientRect();
            if (pointer.y < top && move(row, -1) || pointer.y > bottom && move(row, 1)) {
                isMoved = true;
            }
            // The list is scrolled while the finger is at its edge
            const box = dialog.getBoundingClientRect();
            const edge = box.bottom - get('.buttons', dialog).offsetHeight - 24;
            dialog.scrollTop += pointer.y < box.top + 24 ? -8 : pointer.y > edge ? 8 : 0;
            frame = requestAnimationFrame(follow);
        };
        const stop = () => {
            if (pointer) {
                pointer = null;
                cancelAnimationFrame(frame);
                row.classList.remove('moving');
                if (isMoved) {
                    apply();
                }
            }
        };
        handle.addEventListener('pointerdown', (event) => {
            if (event.button === 0 && !pointer) {
                handle.setPointerCapture(event.pointerId);
                pointer = { id: event.pointerId, y: event.clientY };
                isMoved = false;
                row.classList.add('moving');
                frame = requestAnimationFrame(follow);
            }
        });
        handle.addEventListener('pointermove', (event) => {
            if (event.pointerId === pointer?.id) {
                pointer.y = event.clientY;
            }
        });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
            handle.addEventListener(type, (event) => event.pointerId === pointer?.id && stop());
        }
        handle.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                if (move(row, event.key === 'ArrowUp' ? -1 : 1)) {
                    apply();
                    handle.scrollIntoView({ block: 'nearest' });
                }
            }
        });
    }

    function apply(): void {
        const items = [...list.children].map((row): PanelItem => ({ name: (row as HTMLElement).dataset.name!, isShown: getCheckbox(row).checked }));
        save('commands', formatItems(items));
        arrangeToolbar(items);
        setLabels();
    }

    const showItems = (items: readonly PanelItem[]) => {
        for (const { name, isShown } of items) {
            const row = rows.get(name)!;
            row.hidden = getCommand(name).hidden; // Recent files can be turned off
            getCheckbox(row).checked = isShown;
        }
        list.replaceChildren(...items.map(({ name }) => rows.get(name)!));
        setLabels();
    };
    const read = () => {
        const text = load('commands') ?? convertOldItems();
        const items = text === null ? null : parseItems(text, commandNames, isUsual);
        arrangeToolbar(items);
        showItems(items ?? getStandardItems());
    };

    get('#toolbar-edit').addEventListener('click', () => {
        settings.close();
        read();
        dialog.showModal();
        dialog.scrollTop = 0;
    });
    get('#toolbar-reset').addEventListener('click', () => {
        remove('commands');
        read();
    });
    get('.cancel', dialog).addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => openSettings('general'));
    get('form', dialog).addEventListener('submit', (event) => event.preventDefault());
    registerSettings({ names: ['commands'], show: read });
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-commands') {
            read();
        }
    });
    read();
}
