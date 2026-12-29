import { ask, get, showError } from './dialogs.ts';
import { download, pickAnyFile } from './files.ts';
import { formatSettings, parseSettingsFile, settingsFileName } from './settings-file.ts';
import { load, remove, save } from './storage.ts';

interface Settings {
    names: readonly string[];
    /** These ones are made by the user, so the reset keeps them */
    kept?: readonly string[];
    /** Uses and shows what is saved */
    show: () => void;
}

const all: Settings[] = [];
const resets: (() => void)[] = [];

/**
 * Every module with settings registers them here, so a new setting is included in the reset and in the file with settings by itself.
 * Nothing here may touch notes or saved copies of the text
 */
export function registerSettings(settings: Settings): void {
    all.push(settings);
}

/** For a setting that is not moved to other devices: connections to the internet need the answer of the user on every device */
export function onResetSettings(reset: () => void): void {
    resets.push(reset);
}

async function resetAll(): Promise<void> {
    if (await ask('Reset all settings?', 'Cancel', 'Reset') === 1) {
        all.flatMap(({ names }) => names).forEach(remove);
        [...all.map(({ show }) => show), ...resets].forEach((show) => show());
    }
}

const getNames = () => all.flatMap(({ names, kept = [] }) => [...names, ...kept]);

async function exportAll(): Promise<void> {
    const content = formatSettings(getNames().map((name) => [name, load(name)] as const));
    if (await download(settingsFileName, content, 'application/json') === 'click-needed' && await ask('The file is ready.', 'Cancel', 'Save the file') === 1) {
        await download(settingsFileName, content, 'application/json');
    }
}

async function importAll(): Promise<void> {
    const file = await pickAnyFile();
    if (!file) {
        return;
    }
    const settings = parseSettingsFile(file.size > 1_000_000 ? '' : await file.text());
    if (await ask('Replace all settings with the ones from the file, also the settings of security?', 'Cancel', 'Replace') !== 1) {
        return;
    }
    for (const name of getNames()) {
        const value = settings.get(name);
        if (value === undefined) {
            remove(name);
        } else {
            save(name, value);
        }
    }
    all.forEach(({ show }) => show());
}

export function startSettingsStore(): void {
    get('#reset-settings').addEventListener('click', () => void resetAll());
    get('#export-settings').addEventListener('click', () => void exportAll().catch((error) => showError('Unable to export the settings.', error)));
    get('#import-settings').addEventListener('click', () => void importAll().catch((error) => showError('Unable to import the settings.', error)));
}
