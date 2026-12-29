import { get } from './dialogs.ts';

const names = ['general', 'editor', 'security', 'files', 'about'] as const;
type SettingsTab = (typeof names)[number];

const getTab = (name: SettingsTab) => get(`#${name}-tab`);

function selectTab(selected: SettingsTab): void {
    for (const name of names) {
        const tab = getTab(name);
        tab.ariaSelected = String(name === selected);
        tab.tabIndex = name === selected ? 0 : -1; // the arrow keys move between the tabs
        get(`#${name}-settings`).classList.toggle('selected', name === selected);
    }
    get('#settings-dialog').scrollTop = 0;
}

export function startSettings(): void {
    const dialog = get<HTMLDialogElement>('#settings-dialog');
    selectTab('general');
    get('#settings-button').addEventListener('click', () => {
        selectTab('general');
        dialog.showModal();
    });
    get('.cancel', dialog).addEventListener('click', () => dialog.close());
    get('form', dialog).addEventListener('submit', (event) => event.preventDefault());

    for (const [index, name] of names.entries()) {
        const tab = getTab(name);
        tab.addEventListener('click', () => selectTab(name));
        tab.addEventListener('keydown', (event) => {
            const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: names.length - 1 }[event.key];
            if (next !== undefined) {
                event.preventDefault();
                const target = names[(next + names.length) % names.length]!;
                selectTab(target);
                getTab(target).focus();
            }
        });
    }
}
