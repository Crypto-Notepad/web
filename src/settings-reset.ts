import { ask, get } from './dialogs.ts';

const resets: (() => void)[] = [];

/**
 * Every module with settings registers a function that returns them to the standard values and shows them,
 * so a new setting is included in the reset by itself. It must not touch notes or saved copies of the text
 */
export function onResetSettings(reset: () => void): void {
    resets.push(reset);
}

export function startSettingsReset(): void {
    get('#reset-settings').addEventListener('click', async () => {
        if (await ask('Reset all settings?', 'Cancel', 'Reset') === 1) {
            resets.forEach((reset) => reset());
        }
    });
}
