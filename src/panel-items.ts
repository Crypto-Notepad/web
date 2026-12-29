/** A button of the toolbar or a part of the status bar. The settings have the same format as in the Windows app: "new,open,-save-as" */
export interface PanelItem {
    readonly name: string;
    readonly isShown: boolean;
}

/** Unknown names are left out, and something new after an update is added at the end */
export function parseItems(text: string, names: readonly string[], isNewShown: (name: string) => boolean = () => false): PanelItem[] {
    const items = new Map<string, PanelItem>();
    for (const part of text.split(',')) {
        const name = part.trim().replace(/^-/, '');
        if (names.includes(name) && !items.has(name)) {
            items.set(name, { name, isShown: !part.trim().startsWith('-') });
        }
    }
    return [...items.values(), ...names.filter((name) => !items.has(name)).map((name) => ({ name, isShown: isNewShown(name) }))];
}

export function formatItems(items: readonly PanelItem[]): string {
    return items.map(({ name, isShown }) => `${isShown ? '' : '-'}${name}`).join(',');
}

/** The same as in the Windows app: 1023 bytes, 1.0 KB, 1.5 MB */
export function formatSize(bytes: number, locale?: string): string {
    const units = ['bytes', 'KB', 'MB'];
    let unit = 0;
    let value = bytes;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    const digits = unit === 0 ? 0 : 1;
    return `${value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${units[unit]}`;
}
