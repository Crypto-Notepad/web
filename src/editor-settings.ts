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

export interface EditorSettings {
    font: FontName;
    size: number;
    /** Long lines are wrapped. If not, the text is scrolled to the side */
    wrap: boolean;
    rightToLeft: boolean;
}

/** Sent to the document after the look of the text has changed, for the parts that measure the text */
export const changeEvent = 'editor-settings-change';

export const defaults: EditorSettings = { font: 'system', size: 16, wrap: true, rightToLeft: false };

const names = { font: 'editor-font', size: 'editor-size', wrap: 'editor-wrap', rightToLeft: 'editor-right-to-left' } as const;
export const settingNames = Object.values(names);

function isFontName(value: string | null): value is FontName {
    return value !== null && Object.hasOwn(fonts, value);
}

/** Wrong values, for example from an older version, are replaced with the default ones */
export function parseSettings(read: (name: string) => string | null): EditorSettings {
    const font = read(names.font);
    const size = Number(read(names.size));
    return {
        font: isFontName(font) ? font : defaults.font,
        size: sizes.includes(size) ? size : defaults.size,
        wrap: read(names.wrap) === 'no' ? false : defaults.wrap,
        rightToLeft: read(names.rightToLeft) === 'yes' ? true : defaults.rightToLeft
    };
}

export function loadSettings(): EditorSettings {
    return parseSettings(load);
}

/** Only the values that are not the default ones are kept, so the others follow the future versions */
export function saveSettings(settings: EditorSettings): void {
    const values = { font: settings.font, size: String(settings.size), wrap: settings.wrap ? 'yes' : 'no', rightToLeft: settings.rightToLeft ? 'yes' : 'no' };
    const standard = { font: defaults.font, size: String(defaults.size), wrap: 'yes', rightToLeft: 'no' };
    for (const key of Object.keys(names) as (keyof typeof names)[]) {
        if (values[key] === standard[key]) {
            remove(names[key]);
        } else {
            save(names[key], values[key]);
        }
    }
}
