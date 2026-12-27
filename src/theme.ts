import { get } from './dialogs.ts';
import { onResetSettings } from './settings-reset.ts';
import { load, remove, save } from './storage.ts';

const themes = ['system', 'light', 'dark'];

export function startTheme(): void {
    const select = get<HTMLSelectElement>('#theme-select');
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
        document.documentElement.dataset.theme = select.value === 'system' ? dark.matches ? 'dark' : 'light' : select.value;
        const background = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
        get('meta[name="theme-color"]').setAttribute('content', background);
    };
    const saved = load('theme');
    select.value = saved && themes.includes(saved) ? saved : 'system';
    select.addEventListener('change', () => {
        apply();
        save('theme', select.value);
    });
    onResetSettings(() => {
        remove('theme');
        select.value = 'system';
        apply();
    });
    dark.addEventListener('change', apply);
    apply();
}
