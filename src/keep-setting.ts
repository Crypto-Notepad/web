import { get } from './dialogs.ts';
import { confirmTurningOff, setDraftsOn } from './drafts.ts';
import { setOpenedOn } from './opened-note.ts';
import { onResetSettings, registerSettings } from './settings-store.ts';
import { load, remove, save } from './storage.ts';

const name = 'keep-note';
/** There were two settings before 1.1.1: for the note, and for its unsaved changes */
const oldNames = { opened: 'keep-opened', drafts: 'keep-changes' };

/**
 * What is kept on this device: the opened note, and the changes that are not saved.
 * Those who turned off only one of the old settings keep their choice until they use the new one, so an update never deletes unsaved text
 */
export function loadKept(): { opened: boolean; drafts: boolean } {
    const value = load(name);
    const isKept = (oldName: string) => (value ?? load(oldName)) !== 'no';
    return { opened: isKept(oldNames.opened), drafts: isKept(oldNames.drafts) };
}

function saveKept(value: 'yes' | 'no' | null): void {
    if (value) {
        save(name, value); // before the old ones are removed, because other pages follow every change
    } else {
        remove(name);
    }
    Object.values(oldNames).forEach(remove);
}

/** One setting for both. It is disabled if the browser can't keep anything */
export async function startKeepSetting(opened: Promise<boolean>, drafts: Promise<boolean>): Promise<void> {
    const checkbox = get<HTMLInputElement>('#keep-note');
    const lastCheckbox = get<HTMLInputElement>('#open-last');
    let isAvailable = true;
    const show = () => {
        const kept = loadKept();
        checkbox.checked = isAvailable && (kept.opened || kept.drafts);
        checkbox.disabled = lastCheckbox.disabled = !isAvailable;
        lastCheckbox.checked = checkbox.checked && kept.opened && load('open-last') === 'yes';
    };
    const apply = () => {
        const kept = loadKept();
        show();
        setOpenedOn(kept.opened);
        setDraftsOn(kept.drafts);
    };
    const ready = Promise.all([opened, drafts]);
    checkbox.addEventListener('change', async () => {
        await ready;
        if (!checkbox.checked && !await confirmTurningOff()) {
            checkbox.checked = true;
            return;
        }
        saveKept(checkbox.checked ? 'yes' : 'no');
        apply();
    });
    lastCheckbox.addEventListener('change', async () => {
        save('open-last', lastCheckbox.checked ? 'yes' : 'no');
        if (lastCheckbox.checked && !loadKept().opened) {
            await ready;
            saveKept('yes'); // there is nothing to open without it
            apply();
        }
    });
    registerSettings({ names: ['open-last'], show });
    // The other one is not in the file with settings, because turning it off deletes unsaved text. The reset deletes nothing: the standard value is "on"
    onResetSettings(() => {
        saveKept(null);
        apply();
    });
    // Other pages of the app follow the setting
    addEventListener('storage', ({ key }) => {
        if (['open-last', name, ...Object.values(oldNames)].some((item) => key === `crypto-notepad-${item}`)) {
            apply();
        }
    });
    show();
    isAvailable = (await ready).some(Boolean);
    get('#keep-unavailable').hidden = isAvailable;
    show();
}
