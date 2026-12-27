import { getDevice } from './device.ts';
import { get } from './dialogs.ts';
import { changeEvent, defaults, type EditorSettings, type FontName, fonts, loadSettings, saveSettings, sizes } from './editor-settings.ts';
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
    const wrap = get<HTMLInputElement>('#editor-wrap');
    const rightToLeft = get<HTMLInputElement>('#editor-rtl');
    const reset = get<HTMLButtonElement>('#reset-editor');
    for (const [value, { name }] of Object.entries(fonts)) {
        addOption(font, value, name);
    }
    for (const value of sizes) {
        addOption(size, String(value), `${value} px`);
    }

    const show = (settings: EditorSettings) => {
        font.value = settings.font;
        size.value = String(settings.size);
        wrap.checked = settings.wrap;
        rightToLeft.checked = settings.rightToLeft;
        reset.disabled = (Object.keys(defaults) as (keyof EditorSettings)[]).every((key) => settings[key] === defaults[key]);
    };
    const apply = (settings: EditorSettings) => {
        const root = document.documentElement;
        root.style.setProperty('--editor-font', fonts[settings.font].family);
        root.style.setProperty('--editor-size', `${settings.size}px`);
        root.dataset.wrap = settings.wrap ? 'on' : 'off';
        root.dataset.direction = settings.rightToLeft ? 'rtl' : 'ltr';
        show(settings);
        document.dispatchEvent(new Event(changeEvent));
    };
    const change = (settings: EditorSettings) => {
        apply(settings);
        saveSettings(settings);
    };
    const read = (): EditorSettings => ({ font: font.value as FontName, size: Number(size.value), wrap: wrap.checked, rightToLeft: rightToLeft.checked });

    for (const control of [font, size, wrap, rightToLeft]) {
        control.addEventListener('change', () => change(read()));
    }
    reset.addEventListener('click', () => change(defaults));
    apply(loadSettings());
    startZoomGuard(getDevice());
}
