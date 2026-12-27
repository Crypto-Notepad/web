import { get } from './dialogs.ts';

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
    const setOpen = (isOpen: boolean) => {
        menu.style.setProperty('--menu-left', `${Math.min(button.offsetLeft, toolbar.clientWidth - 226)}px`); // the menu is 220 px wide
        menu.classList.toggle('open', isOpen);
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
