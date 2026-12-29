/**
 * Themes of the user: the same colors in the same order, and the same text, as in the settings of the Windows app.
 * The other colors of the page are made from them
 */
export const colorNames = ['windowBack', 'windowText', 'fieldBack', 'buttonBack', 'editorBack', 'editorText', 'menuBack', 'menuText', 'searchBack', 'searchText', 'statusBack', 'statusText'] as const;
export type ColorName = (typeof colorNames)[number];
export type Colors = Record<ColorName, string>;

export interface Theme {
    name: string;
    colors: Colors;
}

export const maxThemes = 3;
export const maxNameLength = 30;
const standardNames = ['light', 'dark', 'system'];

export const light = parseTheme('Light:FFFFFF,000000,FFFFFF,F0F0F0,FFFFFF,000000,F0F0F0,000000,F0F0F0,000000,F0F0F0,000000')!.colors;
export const dark = parseTheme('Dark:2B2B2B,DCDCDC,1E1E1E,464646,1E1E1E,DCDCDC,2D2D2D,DCDCDC,2D2D2D,DCDCDC,2D2D2D,DCDCDC')!.colors;

/** They are saved with a prefix, because the user could already have a theme with the same name */
export const extraThemes = new Map([
    'Paper:F7F0E0,2B2219,FFFBF1,EADFC8,FCF6E8,2B2219,EFE6D3,2B2219,EFE6D3,2B2219,EFE6D3,2B2219',
    'Midnight:1B2438,D7E0F0,121929,32415F,121929,D7E0F0,1B2438,D7E0F0,1B2438,D7E0F0,1B2438,D7E0F0',
    'Black:101010,D8D8D8,000000,303030,000000,D8D8D8,000000,D8D8D8,000000,D8D8D8,000000,D8D8D8'
].map((text) => {
    const theme = parseTheme(text)!;
    return [`standard-${theme.name.toLowerCase()}`, theme];
}));

/** Returns null if the text is damaged */
function parseTheme(text: string): Theme | null {
    const [name, codes, ...others] = text.split(':');
    const values = codes?.split(',') ?? [];
    if (!name || others.length > 0 || values.length !== colorNames.length || !values.every((code) => /^[0-9a-f]{6}$/i.test(code))) {
        return null;
    }
    try {
        return { name: decodeURIComponent(name).slice(0, maxNameLength), colors: Object.fromEntries(colorNames.map((color, i) => [color, `#${values[i]!.toUpperCase()}`])) as Colors };
    } catch {
        return null;
    }
}

export function parseThemes(text: string): Theme[] {
    const themes: Theme[] = [];
    for (const theme of text.split('/').map(parseTheme)) {
        if (theme && themes.length < maxThemes && getNameError(theme.name, themes) === null) {
            themes.push(theme);
        }
    }
    return themes;
}

export function formatThemes(themes: Theme[]): string {
    return themes.map(({ name, colors }) => `${encodeURIComponent(name)}:${colorNames.map((color) => colors[color].slice(1)).join(',')}`).join('/');
}

/** Returns null if a theme can have this name */
export function getNameError(name: string, others: Theme[]): string | null {
    if (name.trim() === '') {
        return 'Enter a name.';
    }
    const isSame = (other: string) => other.toLowerCase() === name.trim().toLowerCase();
    return standardNames.some(isSame) || others.some((theme) => isSame(theme.name)) ? 'This name is already used.' : null;
}

export function getFreeName(themes: Theme[]): string {
    for (let i = 1; ; i++) {
        const name = i === 1 ? 'My theme' : `My theme ${i}`;
        if (getNameError(name, themes) === null) {
            return name;
        }
    }
}

type Channels = [red: number, green: number, blue: number];

const toChannels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as Channels;
const toHex = (channels: number[]) => `#${channels.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** HEX, RGB, HSL or HSV, as in the window of colors of the Windows app. Returns null if the text is not a color */
export function parseColor(text: string): string | null {
    const code = text.trim();
    const hex = /^#?([0-9a-f]{6})$/i.exec(code)?.[1] ?? /^#([0-9a-f]{3})$/i.exec(code)?.[1]?.replace(/./g, '$&$&');
    if (hex) {
        return `#${hex.toUpperCase()}`;
    }
    const match = /^(?:(rgb|hsl|hsv|hsb)a?\s*\()?\s*(\d{1,3}(?:\.\d+)?)(?:°|deg)?[\s,;]+(\d{1,3}(?:\.\d+)?)%?[\s,;]+(\d{1,3}(?:\.\d+)?)%?\s*\)?$/i.exec(code);
    if (!match) {
        return null;
    }
    const format = match[1]?.toLowerCase() ?? 'rgb';
    const [first, second, third] = match.slice(2).map(Number) as Channels;
    if (format === 'rgb') {
        return Math.max(first, second, third) <= 255 ? toHex([first, second, third]) : null;
    }
    if (first > 360 || second > 100 || third > 100) {
        return null;
    }
    const saturation = second / 100;
    const last = third / 100;
    // Both are the same circle of colors, with other names for how light the color is
    const value = format === 'hsl' ? last + saturation * Math.min(last, 1 - last) : last;
    const range = format === 'hsl' ? 2 * (value - last) : last * saturation;
    return toHex([5, 3, 1].map((n) => {
        const k = (n + first / 60) % 6;
        return 255 * (value - range * Math.max(0, Math.min(k, 4 - k, 1)));
    }));
}

export function isDark(color: string): boolean {
    const channels = toChannels(color);
    return Math.max(...channels) + Math.min(...channels) < 255;
}

export function blend(color: string, other: string, part: number): string {
    const target = toChannels(other);
    return toHex(toChannels(color).map((value, i) => value + (target[i]! - value) * part));
}

/** From 1 to 21, as in the recommendations for readable pages */
export function getContrast(first: string, second: string): number {
    const [darker, lighter] = [first, second].map((color) => {
        const [red, green, blue] = toChannels(color).map((value) => value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4) as Channels;
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05;
    }).sort((a, b) => a - b) as [number, number];
    return lighter / darker;
}

/** The rest of the colors of the standard themes, they are chosen by the background */
const shades = {
    light: { '--accent': '#0067C0', '--accent-text': '#FFFFFF', '--error': '#B3261E', '--blue': '#1F6FD0', '--amber': '#B8780A', '--red': '#C93434', '--green': '#2C8A43' },
    dark: { '--accent': '#4AA3F0', '--accent-text': '#10151F', '--error': '#FF8F87', '--blue': '#6CB2FF', '--amber': '#F0B84A', '--red': '#FF7B7B', '--green': '#6FD08A' }
};

function getSurface(back: string, text: string, button: string): Record<string, string> {
    const soft = blend(text, back, 0.33);
    return {
        'color-scheme': isDark(back) ? 'dark' : 'light',
        ...shades[isDark(back) ? 'dark' : 'light'],
        '--panel': back,
        '--text': text,
        '--soft': soft,
        '--gray': soft,
        '--line': blend(text, back, 0.63),
        '--divider': blend(text, back, 0.8),
        '--button-hover': blend(button, text, 0.12)
    };
}

/** The colors for the parts of the page, by their selectors */
export function getStyles(colors: Colors): Map<string, Record<string, string>> {
    const page: Record<string, string> = {
        ...getSurface(colors.windowBack, colors.windowText, colors.buttonBack),
        '--panel': colors.menuBack, // the empty places of the page belong to the toolbar
        '--window': colors.windowBack,
        '--field': colors.fieldBack,
        '--button': colors.buttonBack,
        '--field-text': colors.windowText
    };
    const menu = getSurface(colors.menuBack, colors.menuText, colors.menuBack);
    const bar = { ...menu, '--button-hover': page['--button-hover']! };
    return new Map([
        [':root', page],
        ['#toolbar', menu],
        ['#more-menu', { ...page, '--button-hover': blend(colors.windowBack, colors.windowText, 0.12) }],
        ['#update-bar', bar],
        ['#password-bar', bar],
        ['main', { ...getSurface(colors.editorBack, colors.editorText, colors.buttonBack), '--field': colors.editorBack }],
        ['#lock-panel', page],
        ['#find-panel', getSurface(colors.searchBack, colors.searchText, colors.buttonBack)],
        ['footer', getSurface(colors.statusBack, colors.statusText, colors.buttonBack)]
    ]);
}
