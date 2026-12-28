import { getDevice, isIos } from './device.ts';
import { ask, get } from './dialogs.ts';
import { registerSettings } from './settings-store.ts';
import { load, remove, save } from './storage.ts';
import { type ColorName, type Colors, dark, formatThemes, getContrast, getFreeName, getNameError, getStyles, light, maxNameLength, maxThemes, parseColor, parseThemes, type Theme } from './theme-colors.ts';

/** The rows of the window of colors */
const rows: [name: string, back: ColorName, text: ColorName | null][] = [
    ['Windows', 'windowBack', 'windowText'],
    ['Fields', 'fieldBack', null],
    ['Buttons', 'buttonBack', null],
    ['Editor', 'editorBack', 'editorText'],
    ['Toolbar', 'menuBack', 'menuText'],
    ['Search', 'searchBack', 'searchText'],
    ['Status', 'statusBack', 'statusText']
];
/** Text and its background, for the warning. The text of the windows is also in the fields and on the buttons */
const pairs: [text: ColorName, back: ColorName][] = [
    ...rows.flatMap(([, back, text]) => text ? [[text, back] as [ColorName, ColorName]] : []),
    ['windowText', 'fieldBack'], ['windowText', 'buttonBack']
];
const minContrast = 3;
const standard = ['system', 'light', 'dark'];

const darkDevice = matchMedia('(prefers-color-scheme: dark)');
let selected = 'system';
let barColor = '';
let themes: Theme[] = [];
let select: HTMLSelectElement;
const fields = new Map<ColorName, { picker: HTMLInputElement; code: HTMLInputElement }>();

const getCustom = () => themes.find(({ name }) => name === selected) ?? null;
const isDarkStandard = () => selected === 'dark' || selected !== 'light' && darkDevice.matches;
const getColors = (): Colors => getCustom()?.colors ?? (isDarkStandard() ? dark : light);

function apply(): void {
    const custom = getCustom();
    const root = document.documentElement;
    // The standard themes are in the styles of the page
    for (const [selector, values] of getStyles(getColors())) {
        const { style } = document.querySelector<HTMLElement>(selector)!;
        for (const [name, value] of Object.entries(values)) {
            if (custom) {
                style.setProperty(name, value);
            } else {
                style.removeProperty(name);
            }
        }
    }
    root.dataset.theme = custom ? root.style.colorScheme : isDarkStandard() ? 'dark' : 'light';
    root.toggleAttribute('data-custom-theme', custom !== null);
    const color = getComputedStyle(root).getPropertyValue('--panel').trim();
    if (color !== barColor) {
        barColor = color;
        get('meta[name="theme-color"]').setAttribute('content', color);
        refreshIosBar(color);
    }
}

/**
 * Since iOS 26 the strip with the clock has the color of the page and not of `theme-color`. WebKit looks at the color only when a fixed element
 * appears or disappears, so without it the strip keeps the color of the first moment, when the page was still light
 */
function refreshIosBar(color: string): void {
    if (!isIos(getDevice())) {
        return;
    }
    const strip = document.createElement('div');
    strip.className = 'ios-bar';
    strip.style.background = color;
    document.body.append(strip);
    requestAnimationFrame(() => requestAnimationFrame(() => strip.remove()));
}

function show(): void {
    apply();
    select.replaceChildren(...select.querySelectorAll('[data-standard]'), ...themes.map(({ name }) => new Option(name, name)));
    select.value = selected;
    const colors = getColors();
    const custom = getCustom();
    const canChange = custom !== null || themes.length < maxThemes;
    for (const [name, { picker, code }] of fields) {
        picker.value = colors[name].toLowerCase();
        code.value = colors[name];
        picker.disabled = code.disabled = !canChange;
    }
    const nameField = get<HTMLInputElement>('#theme-name');
    nameField.value = custom?.name ?? (isDarkStandard() ? 'Dark' : 'Light');
    nameField.disabled = custom === null;
    get<HTMLButtonElement>('#theme-new').disabled = themes.length >= maxThemes;
    get<HTMLButtonElement>('#theme-delete').disabled = custom === null;
    get('#theme-info').textContent = !canChange ? `The standard themes can't be changed, and you already have ${maxThemes} of your own. Select or delete one of them.` :
        custom === null ? 'If you change a color, a new theme is made from this one.' :
        pairs.some(([text, back]) => getContrast(colors[text], colors[back]) < minContrast) ? 'Some text can be hard to read with these colors.' : '';
}

const showNameError = (text: string) => { get('#theme-dialog .error').textContent = text; };

/** Selects the theme and remembers everything */
function change(name: string, newThemes = themes): void {
    if (newThemes !== themes) {
        themes = newThemes;
        if (themes.length > 0) {
            save('themes', formatThemes(themes));
        } else {
            remove('themes');
        }
    }
    selected = name;
    save('theme', name);
    showNameError('');
    show();
}

function add(colors = getColors()): void {
    const name = getFreeName(themes);
    change(name, [...themes, { name, colors: { ...colors } }]);
}

/** The standard themes are not changed, the user gets a copy */
function setColor(name: ColorName, value: string): void {
    if (getColors()[name] === value) {
        show();
        return;
    }
    const custom = getCustom();
    if (custom) {
        change(selected, themes.map((theme) => theme === custom ? { ...theme, colors: { ...theme.colors, [name]: value } } : theme));
    } else {
        add({ ...getColors(), [name]: value });
    }
}

function rename(name: string): void {
    const custom = getCustom();
    if (!custom || name === custom.name) {
        showNameError('');
        return;
    }
    const error = getNameError(name, themes.filter((theme) => theme !== custom));
    if (error) {
        showNameError(error);
        return;
    }
    change(name, themes.map((theme) => theme === custom ? { ...theme, name } : theme));
}

async function deleteTheme(): Promise<void> {
    const custom = getCustom();
    if (custom && await ask(`Delete the theme "${custom.name}"?`, 'Cancel', 'Delete') === 1) {
        change(document.documentElement.dataset.theme!, themes.filter((theme) => theme !== custom));
    }
}

function addColorFields(): void {
    get('#theme-colors').append(...rows.flatMap(([row, back, text]) => {
        const title = document.createElement('span');
        title.textContent = row;
        const cells = [[back, 'background'], [text, 'text']].map(([name, part]) => {
            const cell = document.createElement('span');
            if (!name) {
                return cell;
            }
            const picker = document.createElement('input');
            const code = document.createElement('input');
            cell.className = 'color';
            picker.type = 'color';
            picker.ariaLabel = `${row}, ${part}`;
            code.type = 'text';
            code.ariaLabel = `${row}, ${part}, code of the color`;
            code.maxLength = 40;
            code.autocomplete = 'off';
            code.spellcheck = false;
            picker.addEventListener('input', () => setColor(name as ColorName, picker.value.toUpperCase()));
            code.addEventListener('change', () => {
                const color = parseColor(code.value);
                if (color) {
                    setColor(name as ColorName, color);
                } else {
                    show();
                    get('#theme-info').textContent = 'Enter a color like #1E90FF, rgb(30, 144, 255) or hsl(210, 100%, 56%).';
                }
            });
            fields.set(name as ColorName, { picker, code });
            cell.append(picker, code);
            return cell;
        });
        return [title, ...cells];
    }));
}

function read(): void {
    themes = parseThemes(load('themes') ?? '');
    const saved = load('theme') ?? '';
    selected = standard.includes(saved) || themes.some(({ name }) => name === saved) ? saved : 'system';
    show();
}

export function startTheme(): void {
    select = get<HTMLSelectElement>('#theme-select');
    const dialog = get<HTMLDialogElement>('#theme-dialog');
    const settings = get<HTMLDialogElement>('#settings-dialog');
    const name = get<HTMLInputElement>('#theme-name');
    name.maxLength = maxNameLength;
    addColorFields();
    read();
    select.addEventListener('change', () => change(select.value));
    darkDevice.addEventListener('change', show);
    // The themes stay in the list, they are made by the user
    registerSettings({ names: ['theme'], kept: ['themes'], show: read });
    // Other windows of the app have the same look
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-theme' || event.key === 'crypto-notepad-themes') {
            read();
        }
    });

    // The settings are hidden, so the page is seen with the new colors
    get('#theme-edit').addEventListener('click', () => {
        settings.close();
        showNameError('');
        show();
        dialog.showModal();
        dialog.scrollTop = 0;
    });
    dialog.addEventListener('close', () => get('#settings-button').click());
    get('.cancel', dialog).addEventListener('click', () => dialog.close());
    get('#theme-new').addEventListener('click', () => add());
    get('#theme-delete').addEventListener('click', () => void deleteTheme());
    name.addEventListener('change', () => rename(name.value.trim()));
    get('form', dialog).addEventListener('submit', (event) => event.preventDefault());
}
