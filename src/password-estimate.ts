/** The strength of a password that is typed by the user. It is the same as in the Windows app */

const maxLength = 128; // a longer password is strong anyway or repeats itself
const minWordLength = 3;
const maxWordLength = 13;
const commonBits = 7;
const patternBits = 3;

const common = [
    'password', 'passwort', 'passw', 'admin', 'administrator', 'welcome', 'letmein', 'login', 'master', 'monkey', 'dragon', 'iloveyou', 'sunshine',
    'princess', 'football', 'baseball', 'superman', 'batman', 'shadow', 'michael', 'trustno', 'hello', 'secret', 'changeme', 'default', 'guest',
    'user', 'test', 'root', 'qwerty', 'qwertz', 'azerty', 'crypto', 'notepad', 'love'
];
const keyboard = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', '1qaz2wsx3edc4rfv', 'йцукенгшщзхї', 'фівапролджє', 'ячсмитьбю'];
const rows = [...keyboard, ...keyboard.map((row) => [...row].reverse().join(''))];
const letters: Record<string, string> = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

let words: { source: readonly string[]; bits: Map<string, number> } | null = null;

function getWordBits(source: readonly string[]): Map<string, number> {
    if (words?.source !== source) {
        words = { source, bits: new Map([...source.map((word) => [word, Math.log2(source.length)] as const), ...common.map((word) => [word, commonBits] as const)]) };
    }
    return words.bits;
}

/** How many characters could be used at every place */
function getPoolSize(password: string): number {
    const types: [RegExp, number][] = [[/[a-z]/, 26], [/[A-Z]/, 26], [/[0-9]/, 10], [/[\0-/:-@[-`{-\x7f]/, 33], [/[^\0-\x7f]/, 64]];
    return types.reduce((sum, [type, size]) => sum + (type.test(password) ? size : 0), 0);
}

/** aaaa, abcd, 4321, qwerty, or the same as somewhere before */
function isPattern(text: string, start: number, end: number): boolean {
    const step = text.charCodeAt(start + 1) - text.charCodeAt(start);
    let isSequence = Math.abs(step) <= 1;
    for (let i = start + 2; i < end && isSequence; i++) {
        isSequence = text.charCodeAt(i) - text.charCodeAt(i - 1) === step;
    }
    const part = text.slice(start, end);
    return isSequence || rows.some((row) => row.includes(part)) || text.slice(0, start).includes(part);
}

/** A rough number of bits: words, repeats and sequences are much easier to guess than random characters */
export function estimateBits(password: string, wordList: readonly string[]): number {
    const text = password.slice(0, maxLength);
    if (text === '') {
        return 0;
    }
    const wordBits = getWordBits(wordList);
    const lower = text.replace(/[A-Z]/g, (letter) => letter.toLowerCase()); // the length must not change
    const plain = lower.replace(/[0134578@$!]/g, (sign) => letters[sign]!);
    const characterBits = Math.log2(getPoolSize(text));
    /** The easiest way to guess the first characters */
    const bits = [0];
    for (let end = 1; end <= text.length; end++) {
        let best = bits[end - 1]! + characterBits;
        for (let start = end - minWordLength; start >= 0; start--) {
            if (end - start <= maxWordLength) {
                const word = wordBits.get(lower.slice(start, end)) ?? wordBits.get(plain.slice(start, end));
                if (word !== undefined) {
                    // Capital letters and digits instead of letters are guessed too
                    const isChanged = text.slice(start, end) !== plain.slice(start, end);
                    best = Math.min(best, bits[start]! + word + (isChanged ? patternBits : 0));
                }
            }
            if (isPattern(lower, start, end)) {
                best = Math.min(best, bits[start]! + characterBits + patternBits);
            }
        }
        bits.push(best);
    }
    return bits[text.length]!;
}
