import { load, remove, save } from './storage.ts';

/**
 * The look of the text, the same for all notes. Only fonts that every device has: nothing is loaded.
 * The first font of the list is the one of the page, so "system" is as the app was before the setting
 */
export const fonts = {
    system: { name: 'System', family: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif' },
    sans: { name: 'Sans Serif', family: 'Arial, Helvetica, "Liberation Sans", sans-serif' },
    serif: { name: 'Serif', family: 'ui-serif, Georgia, "Times New Roman", "Liberation Serif", serif' },
    mono: { name: 'Monospaced', family: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace' }
} as const;

export type FontName = keyof typeof fonts;

/** In CSS pixels */
export const sizes = [12, 14, 16, 18, 20, 22, 24, 28, 32];

/** In spaces */
export const tabWidths = [2, 3, 4, 5, 6, 7, 8];
/** The space on the left of the text, in CSS pixels */
export const paddings = [0, 4, 8, 12, 16, 24, 32, 48, 64];

export interface EditorSettings {
    font: FontName;
    size: number;
    tabWidth: number;
    padding: number;
    /** Long lines are wrapped. If not, the text is scrolled to the side */
    wrap: boolean;
    rightToLeft: boolean;
}

/** Sent to the document after the look of the text has changed, for the parts that measure the text */
export const changeEvent = 'editor-settings-change';

export const defaults: EditorSettings = { font: 'system', size: 16, tabWidth: 8, padding: 12, wrap: true, rightToLeft: false };

const names = { font: 'editor-font', size: 'editor-size', tabWidth: 'editor-tab-width', padding: 'editor-padding', wrap: 'editor-wrap', rightToLeft: 'editor-right-to-left' } as const;
export const settingNames = Object.values(names);

function isFontName(value: string | null): value is FontName {
    return value !== null && Object.hasOwn(fonts, value);
}

/** Wrong values, for example from an older version, are replaced with the default ones */
export function parseSettings(read: (name: string) => string | null): EditorSettings {
    const font = read(names.font);
    const readNumber = (name: 'size' | 'tabWidth' | 'padding', allowed: readonly number[]) => {
        const value = read(names[name]);
        return value && allowed.includes(Number(value)) ? Number(value) : defaults[name];
    };
    return {
        font: isFontName(font) ? font : defaults.font,
        size: readNumber('size', sizes),
        tabWidth: readNumber('tabWidth', tabWidths),
        padding: readNumber('padding', paddings),
        wrap: read(names.wrap) === 'no' ? false : defaults.wrap,
        rightToLeft: read(names.rightToLeft) === 'yes' ? true : defaults.rightToLeft
    };
}

export function loadSettings(): EditorSettings {
    return parseSettings(load);
}

/** Only the values that are not the default ones are kept, so the others follow the future versions */
export function saveSettings(settings: EditorSettings): void {
    const toText = (value: string | number | boolean) => typeof value === 'boolean' ? value ? 'yes' : 'no' : String(value);
    for (const key of Object.keys(names) as (keyof typeof names)[]) {
        if (settings[key] === defaults[key]) {
            remove(names[key]);
        } else {
            save(names[key], toText(settings[key]));
        }
    }
}
