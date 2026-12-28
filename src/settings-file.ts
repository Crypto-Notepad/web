/** The settings as a file, to move them to another device or browser. It has no notes, no passwords and no names of files */
export const settingsFileName = 'Crypto Notepad settings.json';
const app = 'Crypto Notepad Web';

export function formatSettings(settings: readonly (readonly [name: string, value: string | null])[]): string {
    return `${JSON.stringify({ app, settings: Object.fromEntries(settings.filter(([, value]) => value !== null)) }, null, 4)}\n`;
}

/** The values are not checked here: every module replaces a wrong value with the standard one, as it does with a damaged storage */
export function parseSettingsFile(text: string): Map<string, string> {
    try {
        const file = JSON.parse(text);
        if (file.app === app && typeof file.settings === 'object' && file.settings !== null) {
            return new Map(Object.entries(file.settings).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
        }
    } catch {
        // it is not even JSON
    }
    throw new Error('This is not a file with settings of Crypto Notepad.');
}
