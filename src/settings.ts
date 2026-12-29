import { get } from './dialogs.ts';
import { onSwipeRight } from './swipe.ts';
import { phone, updateTopBar } from './top-bar.ts';

const names = ['general', 'editor', 'security', 'files', 'all', 'about'] as const;
type SettingsTab = (typeof names)[number];

const getDialog = () => get<HTMLDialogElement>('#settings-dialog');
const getTab = (name: SettingsTab) => get(`#${name}-tab`);

function selectTab(selected: SettingsTab): void {
    for (const name of names) {
        const tab = getTab(name);
        tab.ariaSelected = String(name === selected);
        tab.tabIndex = name === selected ? 0 : -1; // the arrow keys move between the tabs
        get(`#${name}-settings`).classList.toggle('selected', name === selected);
    }
    get('#section-title').textContent = getTab(selected).ariaLabel;
    get(`#${selected}-settings`).scrollTop = 0;
}

/** Opens the settings in a section. On a phone without it the list of the sections is shown */
export function openSettings(section?: SettingsTab): void {
    const dialog = getDialog();
    selectTab(section ?? 'general');
    dialog.classList.toggle('opened', section !== undefined);
    if (!dialog.open) {
        dialog.showModal();
        updateTopBar();
    }
}

export function startSettings(): void {
    const dialog = getDialog();
    /** The keyboard continues from the same section. After a touch the title gets the focus, because it has no frame */
    const goBack = (isTouch: boolean) => {
        dialog.classList.remove('opened');
        get(isTouch ? '#settings-title' : '[role=tab][aria-selected=true]', dialog).focus();
    };
    selectTab('general');
    get('#settings-button').addEventListener('click', () => openSettings());
    get('.cancel', dialog).addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', updateTopBar);
    phone.addEventListener('change', updateTopBar);
    get('#settings-back').addEventListener('click', ({ detail }) => goBack(detail > 0));
    // One step back: from a section to the list, and from the list to the note
    onSwipeRight(dialog, () => !phone.matches ? null : dialog.classList.contains('opened') ?
        { element: get('.section', dialog), action: () => goBack(true) } :
        { element: dialog, action: () => dialog.close() });
    // The Back button of Android, and Esc
    dialog.addEventListener('cancel', (event) => {
        if (event.target === dialog && phone.matches && dialog.classList.contains('opened')) {
            event.preventDefault();
            goBack(false);
        }
    });
    get('form', dialog).addEventListener('submit', (event) => event.preventDefault());

    for (const [index, name] of names.entries()) {
        const tab = getTab(name);
        tab.addEventListener('click', () => {
            selectTab(name);
            dialog.classList.add('opened');
            if (phone.matches) {
                get('#settings-back').focus();
            }
        });
        tab.addEventListener('keydown', (event) => {
            const next = { ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1, Home: 0, End: names.length - 1 }[event.key];
            if (next !== undefined) {
                event.preventDefault();
                const target = names[(next + names.length) % names.length]!;
                selectTab(target);
                getTab(target).focus();
            }
        });
    }
}
