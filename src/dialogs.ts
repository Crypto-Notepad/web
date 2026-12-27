import { pickAnyFile } from './files.ts';
import { type KeyFile, readKeyFile } from './key-file.ts';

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
    private selectedKeyFile: KeyFile | null = null;

    constructor(form: HTMLFormElement) {
        this.form = form;
        this.keyFileInput = form.querySelector('.key-file input');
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
        if (this.keyFileInput) {
            this.keyFileInput.value = value?.name ?? '';
            get<HTMLButtonElement>('.clear-key-file', this.form).hidden = value === null;
        }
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
        const file = await pickAnyFile();
        if (file) {
            await this.submit(async () => { this.keyFile = await readKeyFile(file); });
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
