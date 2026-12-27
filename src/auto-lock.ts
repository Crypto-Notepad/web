import { isLockDue, type LockClock, type LockSettings, loadLockSettings } from './security-settings.ts';
import { getSystemDialogEnd, isSystemDialogOpen } from './system-dialog.ts';

export interface AutoLockHost {
    /** "nothing": locked, or a new note without text. "no-password": it has text, but can't be encrypted */
    getState(): 'ready' | 'no-password' | 'nothing';
    isBusy(): boolean;
    /** Locks the note, throws an error if it is not locked */
    lock(): Promise<void>;
    /** Shows a short message in the status line */
    report(text: string): void;
    showError(error: unknown): Promise<void>;
}

const retryDelay = 60_000; // after an error the next try is made later, not at once
const maxWait = 60_000; // for a command that is working
const stuckTime = 30_000; // the encryption does not answer, for example because the browser stopped it in the background
const activityEvents = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'input', 'scroll'];

const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

let refresh = () => { /* the module is not started */ };

/** Must be called after the settings are changed */
export function refreshAutoLock(): void {
    refresh();
}

/**
 * Locks the note after some time without activity or in the background, and empties the page while it is in the background.
 * Timers stop on phones, so the wall clock is checked when the page is shown, before the text becomes visible
 */
export function startAutoLock(host: AutoLockHost): void {
    const root = document.documentElement;
    let settings: LockSettings = loadLockSettings();
    const now = Date.now();
    const clock: LockClock = { lastActivity: now, hiddenSince: document.hidden ? now : null, dialogEndedAt: 0 };
    let working = false;
    let isStuck = false;
    let retryAt = 0;
    let interval = 0;
    let stuckTimer = 0;

    /** The page is empty if the note is being locked, or if it is in the background and this is asked, or a lock can be due when it returns */
    function showCover(): void {
        clearTimeout(stuckTimer);
        if (working && !isStuck && !document.hidden) {
            stuckTimer = window.setTimeout(() => { isStuck = true; showCover(); }, stuckTime);
        }
        const mode = working && !isStuck ? 'locking' : document.hidden && (settings.hideText || settings.hiddenSeconds !== null) ? 'hidden' : null;
        if (mode) {
            root.dataset.concealed = mode;
        } else {
            delete root.dataset.concealed;
        }
    }

    /** The user was there, or the lock was done: the next one is after the whole time */
    function restartClock(): void {
        clock.lastActivity = Date.now();
        clock.hiddenSince = null;
    }

    /** Dialogs have to be closed, because they could use the text or the password. Their commands are canceled, and nothing is lost */
    function closeDialogs(): void {
        for (const dialog of [...document.querySelectorAll('dialog[open]')].reverse()) {
            (dialog as HTMLDialogElement).close();
        }
    }

    async function lockNow(): Promise<void> {
        for (let waited = 0; host.getState() === 'ready'; waited += 100) {
            closeDialogs();
            if (!host.isBusy()) {
                try {
                    await host.lock();
                } catch (error) {
                    retryAt = Date.now() + retryDelay;
                    host.report('Not locked');
                    working = false;
                    showCover(); // the message must be visible
                    await host.showError(error);
                }
                break;
            }
            if (waited >= maxWait) {
                retryAt = Date.now() + retryDelay;
                host.report('Not locked');
                break;
            }
            await sleep(100);
        }
        restartClock();
    }

    function check(): Promise<void> {
        const time = Date.now();
        const state = host.getState();
        if (working || time < retryAt || state === 'nothing' || isSystemDialogOpen(time)) {
            return Promise.resolve();
        }
        clock.dialogEndedAt = getSystemDialogEnd();
        if (!isLockDue(settings, clock, time)) {
            return Promise.resolve();
        }
        if (state === 'no-password') {
            host.report('Not locked, the note has no password');
            restartClock();
            return Promise.resolve();
        }
        working = true;
        isStuck = false;
        showCover(); // before anything else, the text must not be seen for a moment
        return lockNow().finally(() => {
            working = false;
            showCover();
        });
    }

    function hide(): void {
        clock.hiddenSince ??= Date.now();
        showCover();
        void check();
    }

    function show(): void {
        void check(); // it starts with an empty page, if the time is over
        clock.hiddenSince = null;
        showCover();
    }

    const onVisibility = () => document.hidden ? hide() : show();
    document.addEventListener('visibilitychange', onVisibility);
    addEventListener('pagehide', hide);
    addEventListener('pageshow', () => document.hidden || show());
    // The page is stopped to save the memory or the battery
    document.addEventListener('freeze', hide);
    document.addEventListener('resume', () => document.hidden || show());
    for (const name of activityEvents) {
        addEventListener(name, () => { clock.lastActivity = Date.now(); }, { capture: true, passive: true });
    }

    refresh = () => {
        settings = loadLockSettings();
        clearInterval(interval);
        if (settings.idleMinutes > 0 || settings.hiddenSeconds !== null) {
            interval = window.setInterval(() => void check(), 1000);
        }
        showCover();
    };
    refresh();
}
