/** Random passwords and passphrases. The rules and the limits are the same as in the generator of the Windows app */

export const limits = {
    length: { min: 4, max: 256 },
    minDigits: { min: 1, max: 20 },
    minSpecial: { min: 1, max: 20 },
    words: { min: 3, max: 20 },
    count: { min: 1, max: 1000 }
} as const;
export const maxSeparatorLength = 5;

export const characters = {
    uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    lowercase: 'abcdefghijklmnopqrstuvwxyz',
    digits: '0123456789',
    special: '!@#$%^&*'
};
/** Characters that are easy to mix up */
export const similarCharacters = 'Il1|O0o';

export interface GeneratorSettings {
    passphrase: boolean;
    length: number;
    uppercase: boolean;
    lowercase: boolean;
    digits: boolean;
    special: boolean;
    minDigits: number;
    minSpecial: number;
    avoidSimilar: boolean;
    words: number;
    separator: string;
    capitalize: boolean;
    addDigit: boolean;
    /** How many passwords are made at once */
    count: number;
}

export const defaultSettings: GeneratorSettings = {
    passphrase: false,
    length: 40,
    uppercase: true,
    lowercase: true,
    digits: true,
    special: true,
    minDigits: 1,
    minSpecial: 1,
    avoidSimilar: true,
    words: 6,
    separator: '-',
    capitalize: false,
    addDigit: false,
    count: 10
};

type NumberName = keyof typeof limits;
type BooleanName = { [Name in keyof GeneratorSettings]: GeneratorSettings[Name] extends boolean ? Name : never }[keyof GeneratorSettings];

const numberNames = Object.keys(limits) as NumberName[];
const booleanNames: BooleanName[] = ['passphrase', 'uppercase', 'lowercase', 'digits', 'special', 'avoidSimilar', 'capitalize', 'addDigit'];

/** Restores the settings from the text that was saved. Wrong or missing values are replaced with the default ones */
export function parseSettings(text: string | null): GeneratorSettings {
    let data: Record<string, unknown> = {};
    try {
        const parsed: unknown = JSON.parse(text ?? '');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            data = parsed as Record<string, unknown>;
        }
    } catch {
        // the default settings
    }
    const settings = { ...defaultSettings };
    for (const name of booleanNames) {
        const value = data[name];
        settings[name] = typeof value === 'boolean' ? value : defaultSettings[name];
    }
    for (const name of numberNames) {
        settings[name] = clamp(name, data[name]);
    }
    if (typeof data.separator === 'string') {
        settings.separator = data.separator.slice(0, maxSeparatorLength);
    }
    // Something must be selected
    settings.lowercase ||= !settings.uppercase && !settings.digits && !settings.special;
    return settings;
}

/** A whole number between the limits, or the default one if it is not a number */
function clamp(name: NumberName, value: unknown): number {
    const number = typeof value === 'number' ? Math.trunc(value) : NaN;
    return Number.isNaN(number) ? defaultSettings[name] : Math.max(limits[name].min, Math.min(limits[name].max, number));
}

/** The characters of every selected type, and how many of them the password must have */
function getTypes(settings: GeneratorSettings): { characters: string; minimum: number }[] {
    const types: { characters: string; minimum: number }[] = [];
    const add = (selected: boolean, all: string, minimum: number) => {
        if (selected) {
            types.push({ characters: settings.avoidSimilar ? [...all].filter((character) => !similarCharacters.includes(character)).join('') : all, minimum });
        }
    };
    add(settings.uppercase, characters.uppercase, 1);
    add(settings.lowercase, characters.lowercase, 1);
    add(settings.digits, characters.digits, settings.minDigits);
    add(settings.special, characters.special, settings.minSpecial);
    return types;
}

function isInLimits(name: NumberName, value: number): boolean {
    return Number.isInteger(value) && value >= limits[name].min && value <= limits[name].max;
}

/** Why a password can't be made, or null if everything is fine */
export function getError(settings: GeneratorSettings): string | null {
    if (!isInLimits('words', settings.words) || !isInLimits('count', settings.count) || settings.separator.length > maxSeparatorLength) {
        return 'The settings are wrong';
    }
    if (settings.passphrase) {
        return null;
    }
    if (!isInLimits('length', settings.length) || !isInLimits('minDigits', settings.minDigits) || !isInLimits('minSpecial', settings.minSpecial)) {
        return 'The settings are wrong';
    }
    const types = getTypes(settings);
    if (types.length === 0) {
        return 'Select at least one type of characters';
    }
    return types.reduce((sum, type) => sum + type.minimum, 0) > settings.length ? 'The length is too short' : null;
}

/** How many bits of randomness the password has, if the attacker knows the rules */
export function getStrength(settings: GeneratorSettings, wordCount: number): number {
    if (settings.passphrase) {
        return settings.words * Math.log2(wordCount) + (settings.addDigit ? Math.log2(10 * settings.words) : 0);
    }
    const types = getTypes(settings);
    const required = types.reduce((sum, type) => sum + type.minimum, 0);
    const all = types.reduce((sum, type) => sum + type.characters.length, 0);
    // The places of the required characters are not counted, so the real strength is a little higher
    return types.reduce((sum, type) => sum + type.minimum * Math.log2(type.characters.length), 0) + (settings.length - required) * Math.log2(all);
}

export function describeStrength(bits: number): 'weak' | 'medium' | 'strong' | 'very strong' {
    return bits < 50 ? 'weak' : bits < 75 ? 'medium' : bits < 110 ? 'strong' : 'very strong';
}

type Fill = (array: Uint32Array<ArrayBuffer>) => unknown;

// A thousand long passwords need a lot of numbers, and one call for every number is slow
const pool = new Uint32Array(2048);
let poolPosition = pool.length;
const fillRandom: Fill = (array) => {
    if (poolPosition === pool.length) {
        crypto.getRandomValues(pool);
        poolPosition = 0;
    }
    array[0] = pool[poolPosition]!;
    pool[poolPosition++] = 0; // a number is used once
};

/**
 * A random whole number from 0 to count - 1, all of them have the same probability.
 * The numbers that would make some results more probable are skipped. The second argument is for tests
 */
export function randomBelow(count: number, fill: Fill = fillRandom): number {
    if (!Number.isInteger(count) || count < 1 || count > 2 ** 32) {
        throw new RangeError('The count must be a whole number from 1 to 2^32');
    }
    const limit = 2 ** 32 - 2 ** 32 % count;
    const number = new Uint32Array(1);
    do {
        fill(number);
    } while (number[0]! >= limit);
    return number[0]! % count;
}

/** One password or passphrase. It throws an error if the settings are wrong */
export function generate(settings: GeneratorSettings, words: readonly string[]): string {
    const error = getError(settings);
    if (error) {
        throw new Error(error);
    }
    if (settings.passphrase) {
        const phrase = Array.from({ length: settings.words }, () => {
            const word = words[randomBelow(words.length)]!;
            return settings.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word;
        });
        if (settings.addDigit) {
            phrase[randomBelow(phrase.length)] += randomBelow(10);
        }
        return phrase.join(settings.separator);
    }
    const types = getTypes(settings);
    const all = types.map((type) => type.characters).join('');
    const password: string[] = [];
    for (const type of types) {
        for (let i = 0; i < type.minimum; i++) {
            password.push(type.characters[randomBelow(type.characters.length)]!);
        }
    }
    while (password.length < settings.length) {
        password.push(all[randomBelow(all.length)]!);
    }
    // The required characters are at the start, so the places are mixed
    for (let i = password.length - 1; i > 0; i--) {
        const j = randomBelow(i + 1);
        [password[i], password[j]] = [password[j]!, password[i]!];
    }
    return password.join('');
}

export function generateList(settings: GeneratorSettings, words: readonly string[]): string[] {
    const error = getError(settings);
    if (error) {
        throw new Error(error);
    }
    return Array.from({ length: settings.count }, () => generate(settings, words));
}
