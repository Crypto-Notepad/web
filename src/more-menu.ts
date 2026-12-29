import { get } from './dialogs.ts';
import type { PanelItem } from './panel-items.ts';

/** The commands that can be moved. The settings stay in their place, so they are always found */
export const commandNames = ['new', 'open', 'save', 'recent', 'save-as', 'save-close', 'delete-file', 'password', 'generator', 'export', 'undo', 'redo',
    'cut', 'copy', 'paste', 'select-all', 'clear-text', 'date', 'word-wrap', 'read-only', 'clear-clipboard', 'lock', 'find'];
/** They are off until the user turns them on */
const rareNames = ['save-close', 'delete-file', 'cut', 'copy', 'paste', 'select-all', 'clear-text', 'word-wrap', 'clear-clipboard'];
export const isUsual = (name: string) => !rareNames.includes(name);
const mainNames = ['new', 'open', 'save', 'lock', 'find'];

const phone = matchMedia('(max-width: 640px)');
const visible = 'button:not([hidden], [data-off])';
let customItems: readonly PanelItem[] | null = null;
let arrangeAgain = () => undefined as void;

export const getCommand = (name: string) => get(`#${name}-button`);

/** On a phone the main commands are the first ones, so they stay on the toolbar when the user changes something */
export function getStandardItems(): PanelItem[] {
    const names = phone.matches ? [...mainNames, ...commandNames.filter((name) => !mainNames.includes(name))] : commandNames;
    return names.map((name) => ({ name, isShown: isUsual(name) }));
}

/** Null for the standard ones, which depend on the size of the window */
export function arrangeToolbar(items: readonly PanelItem[] | null): void {
    customItems = items;
    arrangeAgain();
}

/** Called when a command is shown or hidden */
export function refreshMoreMenu(): void {
    arrangeAgain();
}

/**
 * The commands that don't fit in the toolbar are in a menu, the last ones first. The main commands stay, unless the user has selected own ones.
 * The ones that the user has turned off are nowhere. On a phone the toolbar has only icons, and the rare commands are always in the menu, so the buttons stay big enough for a finger
 */
export function startMoreMenu(): void {
    const toolbar = get('#toolbar');
    const button = get('#more-button');
    const menu = get('#more-menu');
    // In a low window the menu has two columns, and if it is still too high, it can be scrolled
    const fit = () => {
        menu.classList.remove('wide');
        menu.style.maxHeight = '';
        const room = document.body.getBoundingClientRect().bottom - menu.getBoundingClientRect().top - 6;
        if (menu.offsetHeight > room && toolbar.clientWidth >= 456) {
            menu.style.setProperty('--menu-rows', String(Math.ceil(menu.querySelectorAll(visible).length / 2)));
            menu.classList.add('wide');
        }
        menu.style.maxHeight = `${room}px`;
        menu.style.setProperty('--menu-left', `${Math.max(6, Math.min(button.offsetLeft, toolbar.clientWidth - menu.offsetWidth - 6))}px`);
    };
    const setOpen = (isOpen: boolean) => {
        menu.classList.toggle('open', isOpen);
        if (isOpen) {
            fit();
        }
        button.setAttribute('aria-expanded', String(isOpen));
    };
    const arrange = () => {
        setOpen(false);
        const items = customItems ?? getStandardItems();
        const allowed = items.filter(({ isShown }) => isShown).map(({ name }) => name);
        const shown = customItems || !phone.matches ? allowed : mainNames.slice();
        const extra = shown.filter((name) => customItems || !mainNames.includes(name));
        const place = () => {
            for (const { name, isShown } of items) {
                const command = getCommand(name);
                command.toggleAttribute('data-off', !isShown);
                if (shown.includes(name)) {
                    toolbar.insertBefore(command, button);
                } else {
                    menu.append(command);
                }
            }
            menu.append(...menu.querySelectorAll('[data-off]')); // the first one must be a visible one
            button.hidden = !menu.querySelector(visible);
        };
        menu.classList.toggle('standard', !customItems);
        place();
        while (extra.length > 0 && toolbar.scrollWidth > toolbar.clientWidth) {
            shown.splice(shown.indexOf(extra.pop()!), 1);
            place();
        }
    };
    let width = -1;
    new ResizeObserver(() => {
        if (toolbar.clientWidth !== width) {
            width = toolbar.clientWidth;
            arrange();
        }
    }).observe(toolbar);
    arrange();
    arrangeAgain = arrange;
    // Not the event of the window: on a phone the page gets its new height after it
    new ResizeObserver(() => {
        if (menu.classList.contains('open')) {
            fit();
        }
    }).observe(document.body);

    button.addEventListener('click', () => setOpen(!menu.classList.contains('open')));
    // The command is started by its own button. A button of the toolbar closes the menu too
    toolbar.addEventListener('click', (event) => {
        const pressed = event.target instanceof Element ? event.target.closest('button') : null;
        if (pressed && pressed !== button) {
            setOpen(false);
        }
    });
    document.addEventListener('pointerdown', (event) => {
        if (!(event.target instanceof Node && toolbar.contains(event.target))) {
            setOpen(false);
        }
    });
    toolbar.addEventListener('focusout', (event) => {
        if (event.relatedTarget instanceof Node && !toolbar.contains(event.relatedTarget)) {
            setOpen(false);
        }
    });
    // Safari doesn't give the focus to a button that is pressed, so the key can't be caught on the toolbar
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && menu.classList.contains('open')) {
            setOpen(false);
            button.focus();
        }
    });
}
