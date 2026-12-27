import { get } from './dialogs.ts';

const themes = ['system', 'light', 'dark'];
const storageKey = 'crypto-notepad-theme';

function load(): string {
    try {
        return localStorage.getItem(storageKey) ?? 'system';
    } catch {
        return 'system'; // the storage can be blocked
    }
}

export function startTheme(): void {
    const select = get<HTMLSelectElement>('#theme-select');
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
        document.documentElement.dataset.theme = select.value === 'system' ? dark.matches ? 'dark' : 'light' : select.value;
        const background = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
        get('meta[name="theme-color"]').setAttribute('content', background);
    };
    const saved = load();
    select.value = themes.includes(saved) ? saved : 'system';
    select.addEventListener('change', () => {
        apply();
        try {
            localStorage.setItem(storageKey, select.value);
        } catch { /* the theme is not remembered */ }
    });
    dark.addEventListener('change', apply);
    apply();
}
