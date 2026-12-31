import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { estimateBits } from '../../src/password-estimate.ts';
import { defaultSettings, describeStrength, generate } from '../../src/passwords.ts';

const words = readFileSync(new URL('../../src/words.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
const describePassword = (password: string) => describeStrength(estimateBits(password, words));

describe('strength of a typed password', () => {
    test('common passwords, words, repeats and sequences are weak', () => {
        for (const password of ['', 'a', '12345', 'Password1!', 'P@ssw0rd123', 'password1234', 'passwordpassword', 'qwertyuiopasdfghj', 'aaaaaaaaaaaaaaaaaa', 'Abcdef1234', 'йцукенгшщз', 'kT9kT9kT9kT9']) {
            assert.equal(describePassword(password), 'weak', password);
        }
    });

    test('random passwords and passphrases are not', () => {
        assert.equal(describePassword('kT9#vQ2xLm'), 'medium');
        assert.equal(describePassword('kT9#vQ2xLm7&Rw'), 'strong');
        for (let i = 0; i < 50; i++) {
            assert.equal(describePassword(generate(defaultSettings, words)), 'very strong');
            const phrase = generate({ ...defaultSettings, passphrase: true }, words);
            assert.notEqual(describePassword(phrase), 'weak', phrase);
        }
    });

    test('a long text is not slow', () => {
        const start = performance.now();
        estimateBits('aB3'.repeat(10_000), words);
        assert.ok(performance.now() - start < 300);
    });
});
