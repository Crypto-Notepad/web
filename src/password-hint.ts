import { estimateBits } from './password-estimate.ts';
import { describeStrength } from './passwords.ts';
import { getWords } from './words.ts';

const passwordNames = ['password', 'confirmation', 'old'];

/**
 * Warns about Caps Lock, and shows the strength of a new password.
 * Returns the function that shows the hint again after the fields are changed by the app
 */
export function startPasswordHint(form: HTMLFormElement): () => void {
    const input = form.querySelector<HTMLInputElement>('input[name="password"]');
    const error = form.querySelector('.error');
    if (!input || !error) {
        return () => undefined;
    }
    const isNew = form.querySelector('input[name="confirmation"]') !== null;
    const strength = document.createElement('span');
    const capsLock = document.createElement('span');
    const hint = document.createElement('p');
    hint.className = 'password-hint';
    hint.setAttribute('role', 'status');
    capsLock.className = 'medium';
    hint.append(strength, capsLock);
    error.before(hint);

    const show = () => {
        const level = isNew && input.value !== '' ? describeStrength(estimateBits(input.value, getWords())) : null;
        strength.textContent = level && `Strength: ${level}`;
        strength.className = level === 'very strong' ? 'strong' : level ?? '';
    };
    const checkCapsLock = (event: KeyboardEvent | MouseEvent) => {
        if (event.target instanceof HTMLInputElement && passwordNames.includes(event.target.name) && 'getModifierState' in event) {
            capsLock.textContent = event.getModifierState('CapsLock') ? 'Caps Lock is on' : '';
        }
    };
    input.addEventListener('input', show);
    form.addEventListener('keydown', checkCapsLock);
    form.addEventListener('keyup', checkCapsLock);
    form.addEventListener('click', checkCapsLock);
    return () => {
        capsLock.textContent = '';
        show();
    };
}
