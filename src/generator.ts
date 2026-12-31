import { copyText } from './clipboard.ts';
import { get } from './dialogs.ts';
import { defaultSettings, describeStrength, generateList, getError, getStrength, limits, maxSeparatorLength, parseSettings } from './passwords.ts';
import { registerSettings } from './settings-store.ts';
import { load, save } from './storage.ts';
import { getWords } from './words.ts';

// Found when the app starts, not when the file is loaded, because the page can be replaced with a message
let dialog: HTMLDialogElement;
let form: HTMLFormElement;
let list: HTMLElement;
let useButton: HTMLButtonElement;
let actionButtons: HTMLButtonElement[];

let settings = defaultSettings;
/** They are only in the list of the window, and are removed when it is closed */
let passwords: string[] = [];
let selected = 0;
let answer: string | null = null;
let copiedTimer = 0;

const field = (name: string) => get<HTMLInputElement>(`[name="${name}"]`, form);

/**
 * Shows the window. Returns the password that the user chose with Use password, or null.
 * The button is shown only if canUse is true
 */
export function openGenerator(canUse: boolean): Promise<string | null> {
    settings = parseSettings(load('generator'));
    answer = null;
    useButton.hidden = !canUse;
    get('.cancel', dialog).textContent = canUse ? 'Cancel' : 'Close';
    showSettings();
    refresh();
    return new Promise((resolve) => {
        dialog.addEventListener('close', () => {
            clear();
            resolve(answer);
            answer = null;
        }, { once: true });
        dialog.showModal();
    });
}

/** The passwords must not stay on the page */
function clear(): void {
    clearTimeout(copiedTimer);
    resetCopyButtons();
    passwords = [];
    list.replaceChildren();
}

/**
 * Connects the buttons that open the window: the one in the toolbar and the ones in the windows where a password is set.
 * isAllowed tells if a command can be started now
 */
export function startGenerator(isAllowed: () => boolean): void {
    dialog = get<HTMLDialogElement>('#generator-dialog');
    form = get<HTMLFormElement>('form', dialog);
    list = get('#generator-list');
    useButton = get<HTMLButtonElement>('#generator-use');
    actionButtons = ['#generator-generate', '#generator-copy', '#generator-copy-all'].map((selector) => get<HTMLButtonElement>(selector));
    const openFromToolbar = () => {
        if (isAllowed() && !document.querySelector('dialog[open]')) {
            void openGenerator(false);
        }
    };
    get('#generator-button').addEventListener('click', openFromToolbar);
    addEventListener('keydown', (event) => {
        // With a non-Latin layout there is no letter, only the place of the key
        const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && letter === 'p') {
            event.preventDefault(); // otherwise the browser prints the page
            if (!event.repeat) {
                openFromToolbar();
            }
        }
    });
    document.addEventListener('click', (event) => {
        const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.generate-password') : null;
        if (button) {
            void fillPasswords(button);
        }
    });

    registerSettings({ names: ['generator'], show: () => undefined }); // the window reads its settings every time it is opened
    form.addEventListener('input', onInput);
    form.addEventListener('change', (event) => {
        // A number that is typed is used only if it is a whole number, and it is moved into the limits. The field shows what is used
        const input = event.target;
        if (input instanceof HTMLInputElement && input.type === 'number') {
            const name = input.name as keyof typeof limits;
            const number = Number(input.value);
            if (input.value.trim() !== '' && Number.isInteger(number)) {
                input.value = String(Math.max(limits[name].min, Math.min(limits[name].max, number)));
                onInput();
            }
            input.value = String(settings[name]);
        }
    });
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        use();
    });
    get('#generator-generate').addEventListener('click', refresh);
    get('#generator-copy').addEventListener('click', (event) => void copy(passwords[selected], event.currentTarget as HTMLElement));
    get('#generator-copy-all').addEventListener('click', (event) => void copy(passwords.join('\n'), event.currentTarget as HTMLElement));
    get('.cancel', dialog).addEventListener('click', () => {
        clear();
        dialog.close();
    });
    dialog.addEventListener('cancel', clear);
    list.addEventListener('click', (event) => {
        const item = event.target instanceof Element ? event.target.closest('li') : null;
        if (item) {
            select([...list.children].indexOf(item));
        }
    });
    list.addEventListener('dblclick', use);
    list.addEventListener('keydown', onListKey);
}

/** Puts the chosen password into both fields of the window where a password is set */
async function fillPasswords(button: HTMLElement): Promise<void> {
    const password = await openGenerator(true);
    button.focus(); // otherwise the focus is lost, and it must not go to a field, because iPhone would show the keyboard
    const passwordForm = button.closest('form');
    if (password === null || !passwordForm) {
        return;
    }
    for (const name of ['password', 'confirmation']) {
        passwordForm.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value = password;
    }
    passwordForm.querySelector('input[name="password"]')!.dispatchEvent(new Event('input', { bubbles: true })); // its strength
    // The user must see what is chosen
    const eye = passwordForm.querySelector<HTMLElement>('.eye');
    if (eye && !eye.classList.contains('on')) {
        eye.click();
    }
    passwordForm.querySelector('.error')!.textContent = '';
}

function showSettings(): void {
    form.querySelector<HTMLInputElement>(`[name="kind"][value="${settings.passphrase ? 'passphrase' : 'password'}"]`)!.checked = true;
    for (const name of ['uppercase', 'lowercase', 'digits', 'special', 'avoidSimilar', 'capitalize', 'addDigit'] as const) {
        field(name).checked = settings[name];
    }
    for (const name of ['length', 'minDigits', 'minSpecial', 'words', 'count'] as const) {
        field(name).value = String(settings[name]);
    }
    field('separator').value = settings.separator;
}

/** A number that is not right is skipped, the last right one stays */
function readNumber(name: keyof typeof limits): number {
    const text = field(name).value.trim();
    const number = Number(text);
    return text !== '' && Number.isInteger(number) && number >= limits[name].min && number <= limits[name].max ? number : settings[name];
}

function onInput(): void {
    settings = {
        passphrase: form.querySelector<HTMLInputElement>('[name="kind"][value="passphrase"]')!.checked,
        uppercase: field('uppercase').checked,
        lowercase: field('lowercase').checked,
        digits: field('digits').checked,
        special: field('special').checked,
        avoidSimilar: field('avoidSimilar').checked,
        capitalize: field('capitalize').checked,
        addDigit: field('addDigit').checked,
        separator: field('separator').value.slice(0, maxSeparatorLength),
        length: readNumber('length'),
        minDigits: readNumber('minDigits'),
        minSpecial: readNumber('minSpecial'),
        words: readNumber('words'),
        count: readNumber('count')
    };
    save('generator', JSON.stringify(settings));
    refresh();
}

/** Makes new passwords */
function refresh(): void {
    get('#password-rules').hidden = settings.passphrase;
    get('#passphrase-rules').hidden = !settings.passphrase;
    field('minDigits').disabled = !settings.digits;
    field('minSpecial').disabled = !settings.special;
    const error = getError(settings);
    passwords = error ? [] : generateList(settings, getWords());
    list.replaceChildren(...passwords.map((password, index) => {
        const item = document.createElement('li');
        item.id = `password-${index}`;
        item.setAttribute('role', 'option');
        item.textContent = password;
        return item;
    }));
    selected = 0;
    select(0);

    const strength = get('#generator-strength');
    if (error) {
        strength.textContent = error;
        strength.className = 'weak';
    } else {
        const bits = getStrength(settings, getWords().length);
        const level = describeStrength(bits);
        strength.textContent = `Strength: ${level} (${Math.floor(bits)} bits)`;
        strength.className = level === 'weak' ? 'weak' : level === 'medium' ? 'medium' : 'strong';
    }
    for (const button of [...actionButtons, useButton]) {
        button.disabled = error !== null;
    }
}

function select(index: number, scroll = false): void {
    const items = [...list.children];
    selected = Math.max(0, Math.min(items.length - 1, index));
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === selected)));
    if (items.length > 0) {
        list.setAttribute('aria-activedescendant', items[selected]!.id);
        if (scroll) {
            items[selected]!.scrollIntoView({ block: 'nearest' });
        }
    } else {
        list.removeAttribute('aria-activedescendant');
    }
}

function onListKey(event: KeyboardEvent): void {
    const moves: Record<string, number> = { ArrowUp: selected - 1, ArrowDown: selected + 1, Home: 0, End: list.children.length - 1, PageUp: selected - 5, PageDown: selected + 5 };
    if (event.key in moves) {
        event.preventDefault();
        select(moves[event.key]!, true);
    } else if (event.key === 'Enter' && !useButton.hidden) {
        event.preventDefault();
        use();
    } else if (event.key.toLowerCase() === 'c' && (event.ctrlKey || event.metaKey) && passwords.length > 0) {
        event.preventDefault();
        void copy(passwords[selected], get('#generator-copy'));
    }
}

function use(): void {
    if (!useButton.hidden && passwords.length > 0) {
        answer = passwords[selected]!;
        clear();
        dialog.close();
    }
}

/** Shows the result on the button that was pressed, because the status line can be out of sight on a small screen */
async function copy(text: string | undefined, button: HTMLElement): Promise<void> {
    if (text === undefined) {
        return;
    }
    const copied = await copyText(text);
    button.dataset.label ??= button.textContent!;
    button.textContent = copied ? 'Copied' : 'Not copied';
    get('#generator-copied').textContent = copied ? 'Copied' : 'Unable to copy';
    clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => resetCopyButtons(), 1500);
}

function resetCopyButtons(): void {
    for (const button of dialog.querySelectorAll<HTMLElement>('[data-label]')) {
        button.textContent = button.dataset.label!;
    }
    get('#generator-copied').textContent = '';
}
