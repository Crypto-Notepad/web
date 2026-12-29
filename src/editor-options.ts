import { getDevice } from './device.ts';
import { get } from './dialogs.ts';
import { changeEvent, cleanFontName, type EditorSettings, type FontName, fonts, getFontFamily, loadSettings, ownFont, paddings, saveSettings, sizes, settingNames, tabWidths } from './editor-settings.ts';
import { registerSettings } from './settings-store.ts';
import { startZoomGuard } from './zoom-guard.ts';

function addOption(select: HTMLSelectElement, value: string, text: string): void {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.append(option);
}

/** Browsers don't say which fonts are installed, but a text has another width with a font that exists */
function hasFont(name: string): boolean {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) {
        return true;
    }
    const getWidth = (family: string) => {
        context.font = `72px ${family}`;
        return context.measureText('mmmmwwwwiiii.,@WQ 0123').width;
    };
    return ['monospace', 'serif', 'sans-serif'].some((family) => getWidth(`"${name}", ${family}`) !== getWidth(family));
}

/**
 * The font, the size, word wrap and the direction of the text, in the settings. The look is set with the style of the page,
 * so every note has it, also the notes that are opened later
 */
export function startEditorOptions(): void {
    const font = get<HTMLSelectElement>('#editor-font');
    const ownFontName = get<HTMLInputElement>('#editor-own-font');
    const ownFontInfo = get('#editor-own-font-info');
    const size = get<HTMLSelectElement>('#editor-size');
    const tabWidth = get<HTMLSelectElement>('#editor-tab-width');
    const padding = get<HTMLSelectElement>('#editor-padding');
    const wrap = get<HTMLInputElement>('#editor-wrap');
    const rightToLeft = get<HTMLInputElement>('#editor-rtl');
    const wrapButton = get('#word-wrap-button');
    for (const [value, { name }] of Object.entries(fonts)) {
        addOption(font, value, name);
    }
    addOption(font, ownFont, 'Other…');
    for (const value of sizes) {
        addOption(size, String(value), `${value} px`);
    }
    for (const value of tabWidths) {
        addOption(tabWidth, String(value), String(value));
    }
    for (const value of paddings) {
        addOption(padding, String(value), `${value} px`);
    }

    const show = (settings: EditorSettings) => {
        font.value = settings.font;
        ownFontName.value = settings.ownFontName;
        get('#editor-own-font-option').hidden = settings.font !== ownFont;
        const isMissing = settings.font === ownFont && settings.ownFontName !== '' && !hasFont(settings.ownFontName);
        ownFontInfo.textContent = isMissing ? 'The browser can\'t find this font, so the standard one is used.' : 'It has to be installed on this device.';
        ownFontInfo.classList.toggle('warning', isMissing);
        size.value = String(settings.size);
        tabWidth.value = String(settings.tabWidth);
        padding.value = String(settings.padding);
        wrap.checked = settings.wrap;
        rightToLeft.checked = settings.rightToLeft;
        wrapButton.setAttribute('aria-pressed', String(settings.wrap));
    };
    const apply = (settings: EditorSettings) => {
        const root = document.documentElement;
        root.style.setProperty('--editor-font', getFontFamily(settings));
        root.style.setProperty('--editor-size', `${settings.size}px`);
        root.style.setProperty('--editor-tab', String(settings.tabWidth));
        root.style.setProperty('--editor-padding', `${settings.padding}px`);
        root.dataset.wrap = settings.wrap ? 'on' : 'off';
        root.dataset.direction = settings.rightToLeft ? 'rtl' : 'ltr';
        show(settings);
        document.dispatchEvent(new Event(changeEvent));
    };
    const change = (settings: EditorSettings) => {
        apply(settings);
        saveSettings(settings);
    };
    const read = (): EditorSettings => ({ font: font.value as FontName, ownFontName: cleanFontName(ownFontName.value), size: Number(size.value), tabWidth: Number(tabWidth.value), padding: Number(padding.value), wrap: wrap.checked, rightToLeft: rightToLeft.checked });

    for (const control of [font, ownFontName, size, tabWidth, padding, wrap, rightToLeft]) {
        control.addEventListener('change', () => change(read()));
    }
    font.addEventListener('change', () => {
        if (font.value === ownFont && ownFontName.value === '') {
            ownFontName.focus();
        }
    });
    wrapButton.addEventListener('click', () => change({ ...read(), wrap: !wrap.checked }));
    registerSettings({ names: settingNames, show: () => apply(loadSettings()) });
    apply(loadSettings());
    startZoomGuard(getDevice());
}
