import { ask, get } from './dialogs.ts';

/** The app works offline. A new version is used only after the user agrees, because the page has to be reloaded */
export function startUpdates(hasChanges: () => boolean): void {
    if (IS_SINGLE_FILE || !('serviceWorker' in navigator)) {
        return;
    }
    const container = navigator.serviceWorker;
    let waiting: ServiceWorker | null = null;
    let isUpdating = false;

    const offer = (worker: ServiceWorker) => {
        waiting = worker;
        get('#update-bar').hidden = false;
    };

    container.register('service-worker.js', { updateViaCache: 'none' }).then((registration) => {
        if (registration.waiting && container.controller) {
            offer(registration.waiting);
        }
        registration.addEventListener('updatefound', () => {
            const worker = registration.installing;
            worker?.addEventListener('statechange', () => {
                if (worker.state === 'installed' && container.controller) {
                    offer(worker);
                }
            });
        });
    }).catch(() => { /* the app works without it, but not offline */ });

    get('#update-button').addEventListener('click', async () => {
        if (hasChanges()) {
            await ask('Save the note before the update, the page will be reloaded.', 'OK');
            return;
        }
        isUpdating = true;
        waiting?.postMessage('update');
    });
    container.addEventListener('controllerchange', () => {
        if (isUpdating) {
            location.reload();
        }
    });
}
