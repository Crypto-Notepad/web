import { load } from './storage.ts';

export interface LockSettings {
    /** Minutes without activity, 0 if the note is not locked because of it */
    idleMinutes: number;
    /** Seconds in the background, 0 for at once, null if the note is not locked because of it */
    hiddenSeconds: number | null;
    /** The page is empty while it is in the background */
    hideText: boolean;
}

/** The time marks that are used to decide if the note has to be locked, in milliseconds of the wall clock */
export interface LockClock {
    lastActivity: number;
    /** When the page was hidden, null if it is visible or this was already handled */
    hiddenSince: number | null;
    /** When a window of the system was closed, the user was there at that time */
    dialogEndedAt: number;
}

type Options = readonly (readonly [value: string, text: string])[];

export const idleOptions: Options = [['0', 'Off'], ['1', '1 minute'], ['2', '2 minutes'], ['5', '5 minutes'], ['10', '10 minutes'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour']];
export const hiddenOptions: Options = [['off', 'Off'], ['0', 'At once'], ['30', '30 seconds'], ['60', '1 minute'], ['300', '5 minutes'], ['900', '15 minutes']];
export const clipboardOptions: Options = [['0', 'Off'], ['10', '10 seconds'], ['30', '30 seconds'], ['60', '1 minute'], ['120', '2 minutes']];

/** Locking is off by default, only the text is hidden */
export const defaultSettings = { idle: '0', hidden: 'off', hide: 'yes', clipboard: '0' };

// A value that is not in the list (a damaged or old setting) means the default
function choose(options: Options, value: string | null, fallback: string): string {
    return options.some(([option]) => option === value) ? value! : fallback;
}

export function parseLockSettings(idle: string | null, hidden: string | null, hide: string | null): LockSettings {
    const hiddenValue = choose(hiddenOptions, hidden, defaultSettings.hidden);
    return {
        idleMinutes: Number(choose(idleOptions, idle, defaultSettings.idle)),
        hiddenSeconds: hiddenValue === 'off' ? null : Number(hiddenValue),
        hideText: hide !== 'no'
    };
}

export const loadLockSettings = (): LockSettings => parseLockSettings(load('lock-idle'), load('lock-hidden'), load('hide-text'));

export const loadClipboardSeconds = (): number => Number(choose(clipboardOptions, load('clipboard-clear'), defaultSettings.clipboard));

/** A clock that was moved back by more than this is not trusted */
const clockTolerance = 60_000;

/** True if the limit is passed. If the clock was set far back, the answer is also true, because this is the safe side */
function isPassed(since: number, now: number, limit: number): boolean {
    const elapsed = now - since;
    return elapsed >= limit || elapsed < -clockTolerance;
}

/** Uses the wall clock, because timers stop when a phone sleeps or a page is frozen */
export function isLockDue(settings: LockSettings, clock: LockClock, now: number): boolean {
    if (settings.idleMinutes > 0 && isPassed(Math.max(clock.lastActivity, clock.dialogEndedAt), now, settings.idleMinutes * 60_000)) {
        return true;
    }
    return settings.hiddenSeconds !== null && clock.hiddenSince !== null && isPassed(Math.max(clock.hiddenSince, clock.dialogEndedAt), now, settings.hiddenSeconds * 1000);
}
