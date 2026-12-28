import { get } from './dialogs.ts';
import text from './icon-sets.txt';
import { onResetSettings } from './settings-reset.ts';
import { load, remove, save } from './storage.ts';

/** The page has the icons of the standard set, "Fluent Color". Only their outlines are replaced, so nothing else has to know about the sets */
const sets = ['color', 'line', 'tabler'];
const outlines = new Map(text.split('\n').filter((line) => line && !line.startsWith('#')).map((line) => {
    const [set, name, size, ...path] = line.split(' ');
    return [`${set} ${name}`, { box: `0 0 ${size} ${size}`, path: path.join(' ') }];
}));
const standard = new Map<Element, { box: string; path: string }>();

function apply(set: string): void {
    for (const icon of document.querySelectorAll('svg[data-icon]')) {
        const path = icon.firstElementChild!;
        if (!standard.has(icon)) {
            standard.set(icon, { box: icon.getAttribute('viewBox')!, path: path.getAttribute('d')! });
        }
        const outline = outlines.get(`${set} ${icon.getAttribute('data-icon')}`) ?? standard.get(icon)!;
        icon.setAttribute('viewBox', outline.box);
        path.setAttribute('d', outline.path);
    }
    document.documentElement.dataset.icons = set;
}

export function startIconSets(): void {
    const select = get<HTMLSelectElement>('#icons-select');
    const show = (set: string | null) => {
        const known = set && sets.includes(set) ? set : 'color';
        select.value = known;
        if (known !== (document.documentElement.dataset.icons ?? 'color')) {
            apply(known);
        }
    };
    select.addEventListener('change', () => {
        save('icons', select.value);
        show(select.value);
    });
    onResetSettings(() => {
        remove('icons');
        show(null);
    });
    addEventListener('storage', (event) => {
        if (event.key === 'crypto-notepad-icons') {
            show(event.newValue);
        }
    });
    show(load('icons'));
}
