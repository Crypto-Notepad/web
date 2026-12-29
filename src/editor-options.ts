import { getDevice } from './device.ts';
import { get } from './dialogs.ts';
import { changeEvent, type EditorSettings, type FontName, fonts, loadSettings, paddings, saveSettings, sizes, settingNames, tabWidths } from './editor-settings.ts';
import { registerSettings } from './settings-store.ts';
import { startZoomGuard } from './zoom-guard.ts';

function addOption(select: HTMLSelectElement, value: string, text: string): void {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.append(option);
}

/**
 * The font, the size, word wrap and the direction of the text, in the settings. The look is set with the style of the page,
 * so every note has it, also the notes that are opened later
 */
export function startEditorOptions(): void {
    const font = get<HTMLSelectElement>('#editor-font');
    const size = get<HTMLSelectElement>('#editor-size');
    const tabWidth = get<HTMLSelectElement>('#editor-tab-width');
    const padding = get<HTMLSelectElement>('#editor-padding');
    const wrap = get<HTMLInputElement>('#editor-wrap');
    const rightToLeft = get<HTMLInputElement>('#editor-rtl');
    const wrapButton = get('#word-wrap-button');
    for (const [value, { name }] of Object.entries(fonts)) {
        addOption(font, value, name);
    }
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
        size.value = String(settings.size);
        tabWidth.value = String(settings.tabWidth);
        padding.value = String(settings.padding);
        wrap.checked = settings.wrap;
        rightToLeft.checked = settings.rightToLeft;
        wrapButton.setAttribute('aria-pressed', String(settings.wrap));
    };
    const apply = (settings: EditorSettings) => {
        const root = document.documentElement;
        root.style.setProperty('--editor-font', fonts[settings.font].family);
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
    const read = (): EditorSettings => ({ font: font.value as FontName, size: Number(size.value), tabWidth: Number(tabWidth.value), padding: Number(padding.value), wrap: wrap.checked, rightToLeft: rightToLeft.checked });

    for (const control of [font, size, tabWidth, padding, wrap, rightToLeft]) {
        control.addEventListener('change', () => change(read()));
    }
    wrapButton.addEventListener('click', () => change({ ...read(), wrap: !wrap.checked }));
    registerSettings({ names: settingNames, show: () => apply(loadSettings()) });
    apply(loadSettings());
    startZoomGuard(getDevice());
}
