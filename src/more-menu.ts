import { get } from './dialogs.ts';

let arrangeAgain = () => undefined as void;

/** Called when a command is shown or hidden */
export function refreshMoreMenu(): void {
    arrangeAgain();
}

/**
 * The commands that don't fit in the toolbar are in a menu, the last ones first.
 * On a phone the toolbar has only icons, and the rare commands are always in the menu, so the buttons stay big enough for a finger
 */
export function startMoreMenu(): void {
    const toolbar = get('#toolbar');
    const button = get('#more-button');
    const menu = get('#more-menu');
    const commands = [...menu.querySelectorAll('button')]; // in the page they are in the menu
    const next = get('#lock-button');
    const phone = matchMedia('(max-width: 640px)');
    // In a low window the menu has two columns, and if it is still too high, it can be scrolled
    const fit = () => {
        menu.classList.remove('wide');
        menu.style.maxHeight = '';
        const room = document.body.getBoundingClientRect().bottom - menu.getBoundingClientRect().top - 6;
        if (menu.offsetHeight > room && toolbar.clientWidth >= 456) {
            menu.style.setProperty('--menu-rows', String(Math.ceil(menu.querySelectorAll('button:not([hidden])').length / 2)));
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
        if (phone.matches) {
            button.hidden = false;
            menu.replaceChildren(...commands);
            return;
        }
        button.hidden = true;
        for (const command of commands) {
            toolbar.insertBefore(command, next);
        }
        for (let count = commands.length; count > 0 && toolbar.scrollWidth > toolbar.clientWidth; count--) {
            button.hidden = false;
            menu.prepend(commands[count - 1]!);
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
