import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { characters, defaultSettings, describeStrength, generate, generateList, type GeneratorSettings, getError, getStrength, limits, parseSettings, randomBelow, similarCharacters } from '../../src/passwords.ts';

const words = readFileSync(new URL('../../src/words.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
const all = { ...defaultSettings, avoidSimilar: false };
const make = (changes: Partial<GeneratorSettings>): GeneratorSettings => ({ ...all, ...changes });
const count = (text: string, set: string) => [...text].filter((character) => set.includes(character)).length;

describe('password', () => {
    test('has every selected type, the minimums and the length', () => {
        for (const [length, minDigits, minSpecial] of [[4, 1, 1], [12, 3, 2], [12, 5, 5], [256, 20, 20]] as const) {
            const settings = make({ length, minDigits, minSpecial });
            for (let i = 0; i < 300; i++) {
                const password = generate(settings, words);
                assert.equal(password.length, length);
                assert.ok(count(password, characters.uppercase) >= 1 && count(password, characters.lowercase) >= 1, password);
                assert.ok(count(password, characters.digits) >= minDigits && count(password, characters.special) >= minSpecial, password);
                assert.ok([...password].every((character) => character > ' ' && character < '\x7f'), password);
            }
        }
    });

    test('has every type of every combination', () => {
        const types = ['uppercase', 'lowercase', 'digits', 'special'] as const;
        for (let mask = 1; mask < 16; mask++) {
            const selected = types.filter((_, index) => mask & 1 << index);
            const settings = make({ uppercase: false, lowercase: false, digits: false, special: false, length: 4, ...Object.fromEntries(selected.map((type) => [type, true])) });
            for (let i = 0; i < 200; i++) {
                const password = generate(settings, words);
                for (const type of types) {
                    assert.equal(count(password, characters[type]) > 0, selected.includes(type), `${password} ${type}`);
                }
            }
        }
    });

    test('with the shortest length has only the required characters', () => {
        const settings = make({ length: 6, minDigits: 3, minSpecial: 1 });
        for (let i = 0; i < 100; i++) {
            const password = generate(settings, words);
            assert.equal(count(password, characters.digits), 3, password);
            assert.equal(count(password, characters.special), 1, password);
            assert.equal(count(password, characters.uppercase), 1, password);
            assert.equal(count(password, characters.lowercase), 1, password);
        }
    });

    test('does not have similar characters when they are not wanted', () => {
        const settings = make({ avoidSimilar: true, length: 200 });
        const passwords = generateList({ ...settings, count: 100 }, words).join('');
        assert.equal(count(passwords, similarCharacters), 0);
        // 26 + 26 + 10 + 8 characters, without I l 1 O o 0 ("|" is not in the list)
        assert.equal(new Set(passwords).size, 70 - 6);
        assert.equal(new Set(generateList(make({ uppercase: false, lowercase: false, special: false, length: 200, avoidSimilar: true, count: 20 }), words).join('')).size, 8);
    });

    test('uses all selected characters with the same probability', () => {
        const passwords = generateList(make({ uppercase: false, lowercase: false, special: false, length: 256, count: 400 }), words).join('');
        const counts = [...characters.digits].map((digit) => count(passwords, digit));
        // 102400 characters, 10240 of every digit, the deviation is 96 (five of them is allowed)
        assert.ok(Math.min(...counts) > 9700 && Math.max(...counts) < 10800, counts.join());
    });

    test('has the required characters in different places', () => {
        const settings = make({ length: 8 });
        for (let place = 0; place < 8; place++) {
            assert.ok(Array.from({ length: 500 }, () => generate(settings, words)).some((password) => characters.digits.includes(password[place]!)), `place ${place}`);
        }
    });

    test('is not made with wrong settings', () => {
        assert.equal(getError(all), null);
        assert.equal(getError(make({ uppercase: false, lowercase: false, digits: false, special: false })), 'Select at least one type of characters');
        assert.equal(getError(make({ length: 5, minDigits: 3, minSpecial: 3 })), 'The length is too short');
        assert.equal(getError(make({ length: 6, minDigits: 3, minSpecial: 1 })), null);
        assert.equal(getError(make({ length: 6, minDigits: 3, minSpecial: 2 })), 'The length is too short');
        assert.equal(getError(make({ length: 6, minDigits: 3, minSpecial: 2, special: false })), null);
        for (const settings of [make({ length: 3 }), make({ length: 257 }), make({ length: 10.5 }), make({ minDigits: 0 }), make({ minSpecial: 21 }), make({ count: 0 }), make({ count: 1001 }), make({ words: 2, passphrase: true }), make({ separator: 'abcdef', passphrase: true })]) {
            assert.equal(getError(settings), 'The settings are wrong', JSON.stringify(settings));
            assert.throws(() => generate(settings, words));
        }
        assert.throws(() => generateList(make({ count: 1e9 }), words));
        assert.equal(getError(make({ length: limits.length.min })), null);
        assert.equal(getError(make({ length: limits.length.max, minDigits: 20, minSpecial: 20, count: limits.count.max })), null);
    });
});

describe('passphrase', () => {
    const phrase = (changes: Partial<GeneratorSettings> = {}) => make({ passphrase: true, separator: ' ', words: 5, ...changes });

    test('has the words and the separator', () => {
        for (let i = 0; i < 200; i++) {
            const parts = generate(phrase(), words).split(' ');
            assert.equal(parts.length, 5);
            assert.ok(parts.every((word) => words.includes(word)));
        }
        assert.equal(generate(phrase({ separator: '' }), words).length > 0, true);
        assert.equal(generate(phrase({ separator: '12345', words: 3 }), words).split('12345').length, 3);
        assert.equal(generate(phrase({ words: limits.words.max }), words).split(' ').length, 20);
        assert.equal(generate(phrase({ words: limits.words.min }), words).split(' ').length, 3);
    });

    test('has capital letters and a digit when it is asked', () => {
        for (let i = 0; i < 200; i++) {
            const text = generate(phrase({ capitalize: true, addDigit: true }), words);
            assert.ok(text.split(' ').every((word) => /^[A-Z]/.test(word)), text);
            assert.equal(count(text, characters.digits), 1, text);
        }
        const plain = generate(phrase(), words);
        assert.equal(plain, plain.toLowerCase());
        assert.equal(count(plain, characters.digits), 0);
    });

    test('is different every time and uses the whole list', () => {
        const passphrases = generateList(phrase({ count: 100 }), words);
        assert.equal(new Set(passphrases).size, 100);
        const used = new Set(generateList(phrase({ words: 20, count: 1000 }), words).join(' ').split(' '));
        assert.ok(used.size > 5000, String(used.size));
    });
});

describe('word list', () => {
    test('is the list of the Windows app', () => {
        assert.equal(words.length, 7776);
        assert.equal(new Set(words).size, 7776);
        assert.ok(words.every((word) => /^[a-z]+(-[a-z]+)?$/.test(word)));
        assert.deepEqual(words.filter((word) => word.includes('-')), ['drop-down', 'felt-tip', 't-shirt', 'yo-yo']);
    });
});

describe('random numbers', () => {
    test('have the same probability', () => {
        for (const size of [1, 2, 3, 10, 70, 7776]) {
            const numbers = new Array<number>(size).fill(0);
            for (let i = 0; i < size * 100; i++) {
                numbers[randomBelow(size)]!++;
            }
            assert.ok(Math.min(...numbers) > 40 && Math.max(...numbers) < 180, `${size}: ${Math.min(...numbers)}-${Math.max(...numbers)}`);
        }
    });

    test('skip the values that would make some numbers more probable', () => {
        const run = (size: number, values: number[]) => {
            const calls: number[] = [];
            const result = randomBelow(size, (array) => { array[0] = values[calls.length]!; calls.push(values[calls.length]!); });
            return { result, calls: calls.length };
        };
        // 2^32 is 1431655765 * 3 + 1, so only the last value can't be used
        assert.deepEqual(run(3, [0xffffffff, 0xfffffffe]), { result: 2, calls: 2 });
        assert.deepEqual(run(3, [0xfffffffe]), { result: 2, calls: 1 });
        assert.deepEqual(run(3, [3]), { result: 0, calls: 1 });
        // Only the values below 3e9 can be used, the others would make the first numbers twice more probable
        assert.deepEqual(run(3_000_000_000, [3_000_000_000, 4_294_967_295, 2_999_999_999]), { result: 2_999_999_999, calls: 3 });
        assert.deepEqual(run(2, [0xffffffff]), { result: 1, calls: 1 });
        assert.deepEqual(run(2 ** 32, [0xffffffff]), { result: 0xffffffff, calls: 1 });
        assert.equal(run(1, [12345]).result, 0);
    });

    test('are not made from wrong sizes', () => {
        for (const size of [0, -1, 1.5, NaN, Infinity, 2 ** 32 + 1]) {
            assert.throws(() => randomBelow(size), RangeError, String(size));
        }
    });

    test('come only from crypto.getRandomValues', () => {
        const original = Object.getOwnPropertyDescriptor(Math, 'random')!;
        const getRandomValues = crypto.getRandomValues.bind(crypto);
        let calls = 0;
        Math.random = () => { throw new Error('Math.random is not safe'); };
        Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (array: Uint32Array<ArrayBuffer>) => { calls++; return getRandomValues(array); } });
        try {
            generateList(make({ count: 5 }), words);
            generateList(make({ count: 5, passphrase: true, addDigit: true }), words);
            assert.ok(calls >= 1, String(calls));
        } finally {
            Object.defineProperty(Math, 'random', original);
            Reflect.deleteProperty(crypto, 'getRandomValues');
        }
        assert.ok(getRandomValues(new Uint32Array(1)).length === 1);
    });
});

describe('strength', () => {
    test('is counted as in the Windows app', () => {
        assert.ok(Math.abs(getStrength(make({ uppercase: false, lowercase: false, special: false, length: 10 }), 7776) - 10 * Math.log2(10)) < 1e-9);
        assert.ok(Math.abs(getStrength(make({ passphrase: true, words: 6 }), 7776) - 6 * Math.log2(7776)) < 1e-9);
        assert.ok(Math.abs(getStrength(make({ passphrase: true, words: 6, addDigit: true }), 7776) - (6 * Math.log2(7776) + Math.log2(60))) < 1e-9);
        assert.ok(getStrength(make({ length: 20 }), 7776) < 20 * Math.log2(70));
    });

    test('has names', () => {
        assert.deepEqual([0, 49.9, 50, 74.9, 75, 109.9, 110, 300].map(describeStrength), ['weak', 'weak', 'medium', 'medium', 'strong', 'strong', 'very strong', 'very strong']);
        assert.equal(describeStrength(getStrength(defaultSettings, 7776)), 'very strong');
    });
});

describe('settings', () => {
    test('are the same as in the Windows app by default', () => {
        assert.deepEqual(parseSettings(null), defaultSettings);
        assert.deepEqual(defaultSettings, { passphrase: false, length: 40, uppercase: true, lowercase: true, digits: true, special: true, minDigits: 1, minSpecial: 1, avoidSimilar: true, words: 6, separator: '-', capitalize: false, addDigit: false, count: 10 });
    });

    test('are restored from the saved text', () => {
        const settings = make({ passphrase: true, length: 12, special: false, separator: '. ', words: 9, capitalize: true, addDigit: true, count: 3 });
        assert.deepEqual(parseSettings(JSON.stringify(settings)), settings);
    });

    test('stay in the limits and have the right types', () => {
        assert.deepEqual(parseSettings('{"length":1,"minDigits":99,"minSpecial":-5,"words":2,"count":5000}'), { ...defaultSettings, length: 4, minDigits: 20, minSpecial: 1, words: 3, count: 1000 });
        assert.equal(parseSettings('{"length":300}').length, 256);
        assert.equal(parseSettings('{"length":"40","count":12.9,"words":null}').length, 40);
        assert.equal(parseSettings('{"count":12.9}').count, 12);
        assert.deepEqual(parseSettings('{"uppercase":"yes","passphrase":1,"separator":5}'), defaultSettings);
        assert.equal(parseSettings('{"separator":"abcdefgh"}').separator, 'abcde');
        for (const text of ['', 'abc', '[]', 'null', '5', '{"length":']) {
            assert.deepEqual(parseSettings(text), defaultSettings, text);
        }
    });

    test('always have a type of characters', () => {
        assert.equal(parseSettings('{"uppercase":false,"lowercase":false,"digits":false,"special":false}').lowercase, true);
        assert.equal(parseSettings('{"uppercase":false,"lowercase":false,"digits":true,"special":false}').lowercase, false);
    });
});
