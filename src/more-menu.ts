import { get } from './dialogs.ts';

/**
 * On narrow screens the rare commands of the toolbar are in a menu, so the buttons stay big enough for a finger.
 * The buttons are the same elements in both cases, only the style changes
 */
export function startMoreMenu(): void {
    const toolbar = get('#toolbar');
    const button = get('#more-button');
    const menu = get('#more-menu');
    const setOpen = (isOpen: boolean) => {
        menu.style.setProperty('--menu-left', `${Math.min(button.offsetLeft, toolbar.clientWidth - 226)}px`); // the menu is 220 px wide
        menu.classList.toggle('open', isOpen);
        button.setAttribute('aria-expanded', String(isOpen));
    };
    button.addEventListener('click', () => setOpen(!menu.classList.contains('open')));
    // The command is started by its own button
    menu.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('button')) {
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
