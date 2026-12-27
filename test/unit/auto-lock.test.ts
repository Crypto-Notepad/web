import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLockDue, type LockClock, type LockSettings, parseLockSettings } from '../../src/security-settings.ts';
import { duringSystemDialog, getSystemDialogEnd, isSystemDialogOpen } from '../../src/system-dialog.ts';

const minute = 60_000;
const off: LockSettings = { idleMinutes: 0, hiddenSeconds: null, hideText: true };
const clock = (changes: Partial<LockClock> = {}): LockClock => ({ lastActivity: 1_000_000, hiddenSince: null, dialogEndedAt: 0, ...changes });

test('reads the settings, a wrong value is the default', () => {
    assert.deepEqual(parseLockSettings(null, null, null), off);
    assert.deepEqual(parseLockSettings('5', '0', 'no'), { idleMinutes: 5, hiddenSeconds: 0, hideText: false });
    assert.deepEqual(parseLockSettings('60', '900', 'yes'), { idleMinutes: 60, hiddenSeconds: 900, hideText: true });
    assert.deepEqual(parseLockSettings('off', 'never', 'maybe'), off);
    for (const wrong of ['-1', '1e3', '7', ' 5', '5 ', '', 'NaN', '0x10', '1000000']) {
        assert.equal(parseLockSettings(wrong, wrong, null).idleMinutes, 0, wrong);
        assert.equal(parseLockSettings(wrong, wrong, null).hiddenSeconds, null, wrong);
    }
});

test('locks after the time without activity', () => {
    const settings = { ...off, idleMinutes: 5 };
    assert.equal(isLockDue(settings, clock(), 1_000_000 + 5 * minute - 1), false);
    assert.equal(isLockDue(settings, clock(), 1_000_000 + 5 * minute), true);
    assert.equal(isLockDue(settings, clock({ lastActivity: 1_000_000 + 4 * minute }), 1_000_000 + 8 * minute), false);
    assert.equal(isLockDue(off, clock(), 1_000_000 + 999 * minute), false, 'off');
});

test('locks in the background at once or after the time, also if timers did not work', () => {
    const at = 5_000_000;
    assert.equal(isLockDue({ ...off, hiddenSeconds: 0 }, clock({ lastActivity: at, hiddenSince: at }), at), true);
    assert.equal(isLockDue({ ...off, hiddenSeconds: 0 }, clock({ lastActivity: at }), at + minute), false, 'the page is visible');
    const settings = { ...off, hiddenSeconds: 60 };
    assert.equal(isLockDue(settings, clock({ lastActivity: at, hiddenSince: at }), at + 59_999), false);
    assert.equal(isLockDue(settings, clock({ lastActivity: at, hiddenSince: at }), at + 60_000), true);
    assert.equal(isLockDue({ ...off, hiddenSeconds: null }, clock({ lastActivity: at, hiddenSince: at }), at + 999 * minute), false, 'off');
});

test('the time without activity includes the time in the background', () => {
    const settings = { ...off, idleMinutes: 2, hiddenSeconds: null };
    assert.equal(isLockDue(settings, clock({ lastActivity: 0, hiddenSince: 1 * minute }), 3 * minute), true);
});

test('a window of the system counts as activity', () => {
    const settings = { ...off, idleMinutes: 1, hiddenSeconds: 30 };
    const marks = clock({ lastActivity: 0, hiddenSince: 0, dialogEndedAt: 10 * minute });
    assert.equal(isLockDue(settings, marks, 10 * minute + 29_000), false);
    assert.equal(isLockDue(settings, marks, 10 * minute + 30_000), true);
});

test('a clock that was moved far back locks, a small change does not', () => {
    const settings = { ...off, idleMinutes: 5, hiddenSeconds: 60 };
    assert.equal(isLockDue(settings, clock(), 1_000_000 - 2_000), false);
    assert.equal(isLockDue(settings, clock(), 1_000_000 - 2 * minute), true);
});

test('remembers that a window of the system is open, but not forever', async () => {
    assert.equal(isSystemDialogOpen(), false);
    assert.equal(getSystemDialogEnd(), 0);
    let finish!: (value: string) => void;
    const result = duringSystemDialog(() => new Promise<string>((resolve) => { finish = resolve; }));
    assert.equal(isSystemDialogOpen(), true);
    assert.equal(isSystemDialogOpen(Date.now() + 6 * minute), false, 'a window that is never reported as closed');
    finish('file');
    assert.equal(await result, 'file');
    assert.equal(isSystemDialogOpen(), false);
    assert.ok(getSystemDialogEnd() > 0);
    await assert.rejects(duringSystemDialog(() => Promise.reject(new Error('canceled'))), /canceled/);
    assert.equal(isSystemDialogOpen(), false);
});
