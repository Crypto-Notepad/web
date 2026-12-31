import { pickAnyFile, pickKeyFile } from './files.ts';
import { type KeyFile, readKeyFile } from './key-file.ts';
import { getKeptKeyFile, isKeyFileKept, keepKeyFile, type KeptKeyFile } from './key-file-memory.ts';
import { duringSystemDialog } from './system-dialog.ts';
import { startPasswordHint } from './password-hint.ts';

export function get<Type extends HTMLElement = HTMLElement>(selector: string, parent: ParentNode = document): Type {
    const element = parent.querySelector<Type>(selector);
    if (!element) {
        throw new Error(`${selector} is not found`);
    }
    return element;
}

export function getErrorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** A password form: shows passwords, errors and the progress */
export class PasswordForm {
    readonly form: HTMLFormElement;
    private readonly keyFileInput: HTMLInputElement | null;
    private readonly resetHint: () => void;
    private selectedKeyFile: KeyFile | null = null;
    /** It is shown as selected, but it is read only when the user presses the button, because the browser can ask about the access */
    private keptKeyFile: KeptKeyFile | null = null;

    constructor(form: HTMLFormElement) {
        this.form = form;
        this.keyFileInput = form.querySelector('.key-file input');
        this.resetHint = startPasswordHint(form);
        const eyeButton = form.querySelector('.eye');
        eyeButton?.addEventListener('click', () => this.showPasswords(!eyeButton.classList.contains('on')));
        if (this.keyFileInput) {
            get('.select-key-file', form).addEventListener('click', () => this.selectKeyFile());
            this.keyFileInput.addEventListener('click', () => this.selectKeyFile());
            get('.clear-key-file', form).addEventListener('click', () => { this.keyFile = null; });
        }
    }

    input(name: string): HTMLInputElement {
        return get<HTMLInputElement>(`input[name="${name}"]`, this.form);
    }

    get keyFile(): KeyFile | null {
        return this.selectedKeyFile;
    }

    set keyFile(value: KeyFile | null) {
        this.selectedKeyFile = value;
        this.keptKeyFile = null;
        this.showKeyFile(value?.name ?? null);
    }

    private showKeyFile(name: string | null): void {
        if (this.keyFileInput) {
            this.keyFileInput.value = name ?? '';
            get<HTMLButtonElement>('.clear-key-file', this.form).hidden = name === null;
        }
    }

    /** Shows the last key file, if the user has turned it on. For the notes that need a key file */
    async suggestKeyFile(): Promise<void> {
        const kept = await getKeptKeyFile();
        if (kept && !this.selectedKeyFile && !this.isBusy) {
            this.keptKeyFile = kept;
            this.showKeyFile(kept.name);
        }
    }

    /** The selected or the last key file. Must be called right after a click */
    async readKeyFile(): Promise<KeyFile | null> {
        const kept = this.keptKeyFile;
        if (!kept) {
            return this.selectedKeyFile;
        }
        let permission: PermissionState | undefined;
        try {
            permission = await duringSystemDialog(async () => kept.handle.requestPermission?.({ mode: 'read' }));
        } catch {
            throw new Error('Press the button again to use the key file.'); // too much time has passed since the click
        }
        try {
            if (permission !== undefined && permission !== 'granted') {
                throw new Error('The access is not allowed.');
            }
            this.keyFile = await readKeyFile(await kept.handle.getFile());
        } catch (error) {
            this.keyFile = null;
            throw new Error(`Unable to read the key file "${kept.name}", select it again.\n${getErrorText(error)}`);
        }
        return this.selectedKeyFile;
    }

    /** Runs the action, shows its error in the form. Returns undefined after an error */
    async submit<Result>(action: () => Promise<Result>): Promise<Result | undefined> {
        const fieldset = get<HTMLFieldSetElement>('fieldset', this.form);
        const focused = document.activeElement;
        this.showError('');
        fieldset.disabled = true;
        try {
            return await action();
        } catch (error) {
            this.showError(getErrorText(error));
            return undefined;
        } finally {
            fieldset.disabled = false;
            // A disabled field loses the focus
            if (focused instanceof HTMLInputElement && this.form.contains(focused)) {
                focused.focus();
                focused.select();
            }
        }
    }

    get isBusy(): boolean {
        return get<HTMLFieldSetElement>('fieldset', this.form).disabled;
    }

    showError(text: string): void {
        get('.error', this.form).textContent = text;
    }

    /** Passwords must not stay on the page */
    clear(): void {
        this.showPasswords(false);
        this.form.reset();
        this.resetHint();
        this.keyFile = null;
        this.showError('');
    }

    private showPasswords(show: boolean): void {
        for (const input of this.form.querySelectorAll('input')) {
            if (input.name === 'password' || input.name === 'confirmation' || input.name === 'old') {
                input.type = show ? 'text' : 'password';
            }
        }
        const eyeButton = this.form.querySelector('.eye');
        eyeButton?.classList.toggle('on', show);
        eyeButton?.setAttribute('aria-pressed', String(show));
    }

    private async selectKeyFile(): Promise<void> {
        const picked = isKeyFileKept() ? await pickKeyFile() : { file: await pickAnyFile(), handle: null };
        const file = picked?.file;
        if (file) {
            await this.submit(async () => {
                this.keyFile = await readKeyFile(file);
                if (picked.handle) {
                    keepKeyFile(picked.handle);
                }
            });
        }
    }
}

/**
 * Shows a dialog with a password form until the action is successful or the user cancels it.
 * Returns null if it is canceled
 */
export function showForm<Result>(id: string, prepare: (form: PasswordForm) => void, action: (form: PasswordForm) => Promise<Result>): Promise<Result | null> {
    const dialog = get<HTMLDialogElement>(`#${id}`);
    const form = forms.get(id) ?? new PasswordForm(get<HTMLFormElement>('form', dialog));
    forms.set(id, form);
    form.clear();
    prepare(form);
    return new Promise((resolve) => {
        let result: Result | null = null;
        const events = new AbortController();
        const { signal } = events;
        form.form.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (form.isBusy) {
                return;
            }
            const value = await form.submit(() => action(form));
            if (value !== undefined) {
                result = value;
                dialog.close();
            }
        }, { signal });
        get('.cancel', dialog).addEventListener('click', () => dialog.close(), { signal });
        dialog.addEventListener('cancel', (event) => {
            if (form.isBusy) {
                event.preventDefault();
            }
        }, { signal });
        dialog.addEventListener('close', () => {
            events.abort();
            form.clear();
            resolve(result);
        }, { signal });
        dialog.showModal();
        [...form.form.querySelectorAll('input')].find((input) => input.offsetParent !== null)?.focus();
    });
}

const forms = new Map<string, PasswordForm>();

/** Returns the index of the pressed button, or -1 if the dialog is closed without a button. The last button is the main one */
export function ask(text: string, ...buttons: string[]): Promise<number> {
    const dialog = get<HTMLDialogElement>('#message-dialog');
    const form = get<HTMLFormElement>('form', dialog);
    get('#message-text').textContent = text;
    return new Promise((resolve) => {
        let result = -1;
        get('.buttons', dialog).replaceChildren(...buttons.map((name, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = name;
            button.className = index === buttons.length - 1 ? 'primary' : '';
            button.autofocus = index === buttons.length - 1;
            button.addEventListener('click', () => {
                result = index;
                dialog.close();
            });
            return button;
        }));
        form.onsubmit = (event) => event.preventDefault();
        dialog.addEventListener('close', () => resolve(result), { once: true });
        dialog.showModal();
    });
}

export async function showError(title: string, error: unknown): Promise<void> {
    await ask(`${title}\n${getErrorText(error)}`, 'OK');
}
