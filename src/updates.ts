import { ask, get, getErrorText } from './dialogs.ts';
import { onResetSettings } from './settings-store.ts';
import { load, save } from './storage.ts';
import { registerServiceWorker } from './trusted-types.ts';
import { isNewer, parseVersionInfo, type VersionInfo } from './version.ts';

const day = 24 * 60 * 60 * 1000;
const checkTimeout = 30_000;
const installTimeout = 3 * 60_000; // the whole app is downloaded, also with a slow connection
const guideUrl = 'https://github.com/Crypto-Notepad/web#ways-to-use-it';
const releasesUrl = 'https://github.com/Crypto-Notepad/web/releases';

type Update = VersionInfo & { way: 'install' | 'sync' | 'download' };

/** Null if the browser can't keep the app for working offline, then it always opens the version from the website */
let worker: Promise<ServiceWorker | null> = Promise.resolve(null);

/** The service worker can be stopped by the browser and never answer */
function withTimeout<Result>(promise: Promise<Result>, time: number): Promise<Result> {
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('There is no answer, try again.')), time);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function askWorker(command: 'check' | 'install'): Promise<any> {
    return worker.then((worker) => new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }) => data.error === undefined ? resolve(data.result) : reject(new Error(data.error));
        worker!.postMessage(command, [port2]);
    }));
}

/** This copy of the app is up to date, but it is unknown if the original one is newer */
class OriginalError extends Error {}

/**
 * The only place where the app uses the internet by itself.
 * It must be called only after the user pressed the button or turned on the setting
 */
async function check(): Promise<Update | null> {
    const isCopyChecked = !IS_SINGLE_FILE && await worker !== null;
    if (isCopyChecked) {
        const latest = await askWorker('check');
        if (!latest.isInstalled) {
            return { ...parseVersionInfo(latest), way: 'install' };
        }
    }
    if (!ORIGINAL_ADDRESS || location.href.startsWith(ORIGINAL_ADDRESS)) {
        return null;
    }
    let info: VersionInfo;
    try {
        const response = await fetch(`${ORIGINAL_ADDRESS}version.json`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) {
            throw new Error(`The website answered with the error ${response.status}.`);
        }
        info = parseVersionInfo(await response.json());
    } catch (error) {
        throw isCopyChecked ? new OriginalError() : error;
    }
    return isNewer(info.version, VERSION) ? { ...info, way: IS_SINGLE_FILE ? 'download' : 'sync' } : null;
}

export interface UpdatesHost {
    /** Asks about the changes that are not saved. False if the user doesn't want to update now */
    prepare(): Promise<boolean>;
    reload(): Promise<void>;
}

export async function startUpdates(host: UpdatesHost): Promise<void> {
    const bar = get('#update-bar');
    const checkbox = get<HTMLInputElement>('#check-updates');
    const checkButton = get<HTMLButtonElement>('#check-button');
    const installButton = get<HTMLButtonElement>('#install-button');
    const state = get('#update-state');
    const dialog = get<HTMLDialogElement>('#update-dialog');
    const installError = get('.error', dialog);

    if (!IS_SINGLE_FILE && 'serviceWorker' in navigator) {
        worker = registerServiceWorker()
            .then(() => navigator.serviceWorker.ready).then((registration) => registration.active)
            .catch(() => null); // the app works without it, but not offline
    }

    const fillDialog = (update: Update) => {
        get('#update-title').textContent = `Version ${update.version} is available`;
        get('#update-news').hidden = update.changes.length === 0;
        get('#update-changes').replaceChildren(...update.changes.map((change) => {
            const item = document.createElement('li');
            item.textContent = change;
            return item;
        }));
        installError.textContent = '';
        installButton.hidden = update.way !== 'install';
        get('#update-help').hidden = update.way === 'install';
        if (update.way !== 'install') {
            const link = get<HTMLAnchorElement>('#update-link');
            const isFile = update.way === 'download';
            get('#update-advice').textContent = isFile ? 'Download the new HTML file and use it instead of this one.' : 'This is a copy of the app. Its owner can update it with the Sync fork button on GitHub.';
            link.textContent = isFile ? 'Releases' : 'How to update';
            link.href = isFile ? releasesUrl : guideUrl;
            get('#update-checksum').textContent = isFile ? `SHA-256: ${update.sha256}` : '';
        }
    };

    const runCheck = async (isAutomatic: boolean) => {
        checkButton.disabled = true;
        state.textContent = 'Checking…';
        try {
            const update = await withTimeout(check(), checkTimeout);
            save('last-check', String(Date.now()));
            state.textContent = update ? `Version ${update.version} is available.` : 'You have the latest version.';
            get('#update-text').textContent = state.textContent;
            bar.hidden = !isAutomatic || !update;
            if (update) {
                fillDialog(update);
                if (!isAutomatic) {
                    dialog.showModal();
                }
            }
        } catch (error) {
            state.textContent = isAutomatic ? '' : error instanceof OriginalError ? 'You have the latest version of this copy. Unable to check the original website.' : navigator.onLine ? `Unable to check: ${getErrorText(error)}` : 'Unable to check: there is no internet.';
        } finally {
            checkButton.disabled = false;
        }
    };

    checkbox.addEventListener('change', () => save('check-updates', checkbox.checked ? 'yes' : 'no'));
    // "no" is also the answer to the question of the first start, so it is not asked again
    onResetSettings(() => {
        checkbox.checked = false;
        save('check-updates', 'no');
    });
    checkButton.addEventListener('click', () => runCheck(false));
    const address = [...new Set([IS_SINGLE_FILE ? '' : location.host, ORIGINAL_ADDRESS && new URL(ORIGINAL_ADDRESS).host])].filter(Boolean).join(' and ');
    if (!address) {
        get('#updates').hidden = true;
        return;
    }

    get('#details-button').addEventListener('click', () => {
        bar.hidden = true;
        dialog.showModal();
    });
    get('#close-update-bar').addEventListener('click', () => { bar.hidden = true; });
    get('.cancel', dialog).addEventListener('click', () => dialog.close());
    get('form', dialog).addEventListener('submit', (event) => event.preventDefault());

    installButton.addEventListener('click', async () => {
        if (!await host.prepare()) {
            return;
        }
        installButton.disabled = true;
        installButton.textContent = 'Downloading…';
        installError.textContent = '';
        try {
            await withTimeout(askWorker('install'), installTimeout);
            await host.reload();
        } catch (error) {
            installError.textContent = getErrorText(error);
            installButton.textContent = 'Update';
            installButton.disabled = false;
        }
    });

    // It is asked once, and nothing is requested before the answer
    const answer = load('check-updates');
    if (answer === null && save('check-updates', 'no')) {
        const text = `Check for new versions once a day?\n\nThe app will ask ${address} for the latest version number. Nothing about you is sent. You can change it in the settings.`;
        checkbox.checked = await ask(text, 'Yes', 'No') === 0;
        save('check-updates', checkbox.checked ? 'yes' : 'no');
    } else {
        checkbox.checked = answer === 'yes';
    }
    const elapsed = Date.now() - Number(load('last-check') ?? 0);
    if (checkbox.checked && (elapsed > day || elapsed < 0)) {
        await runCheck(true);
    }
}
