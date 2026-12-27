/** Searching and replacing in a text, in the same way as in the Windows app. Matches never overlap: "aa" is found twice in "aaaa" */

export interface SearchOptions {
    matchCase: boolean;
    wholeWord: boolean;
}

export interface Found {
    index: number;
    /** The search was continued from the other end of the text */
    wrapped: boolean;
}

const wordCharacter = /[\p{L}\p{N}\p{M}_]/u;

/** Letters, digits and marks of all alphabets, and the underscore */
function isWordCharacter(character: string): boolean {
    return wordCharacter.test(character);
}

function isWordBefore(text: string, index: number): boolean {
    if (index <= 0) {
        return false;
    }
    const code = text.charCodeAt(index - 1);
    const isLowSurrogate = code >= 0xDC00 && code <= 0xDFFF;
    return isWordCharacter(isLowSurrogate && index >= 2 ? text.slice(index - 2, index) : text[index - 1]);
}

function isWordAfter(text: string, index: number): boolean {
    return index < text.length && isWordCharacter(String.fromCodePoint(text.codePointAt(index)!));
}

/**
 * Lower case of the same length, so the places in the result are the places in the text.
 * A letter that changes its length (like "İ"), or depends on the letters near it (like the final "ς"), is not changed
 */
function fold(text: string): string {
    const lower = text.toLowerCase();
    if (lower.length === text.length && !text.includes('Σ')) {
        return lower;
    }
    let result = '';
    for (const character of text) {
        const folded = character.toLowerCase();
        result += folded.length === character.length ? folded : character;
    }
    return result;
}

/** A word is not a part of a longer one. An edge of the query that is not a letter doesn't need it */
function isWholeWord(text: string, index: number, length: number): boolean {
    const end = index + length;
    const startsWithWord = isWordCharacter(String.fromCodePoint(text.codePointAt(index)!));
    return !(startsWithWord && isWordBefore(text, index)) && !(isWordBefore(text, end) && isWordAfter(text, end));
}

/** The text and the query as they are compared */
function prepare(text: string, query: string, options: SearchOptions): [string, string] {
    return options.matchCase ? [text, query] : [fold(text), fold(query)];
}

function findFrom(text: string, query: string, from: number, options: SearchOptions): number {
    for (let index = text.indexOf(query, Math.max(from, 0)); index !== -1; index = text.indexOf(query, index + 1)) {
        if (!options.wholeWord || isWholeWord(text, index, query.length)) {
            return index;
        }
    }
    return -1;
}

function findBefore(text: string, query: string, end: number, options: SearchOptions): number {
    for (let from = end - query.length; from >= 0;) {
        const index = text.lastIndexOf(query, from);
        if (index === -1 || !options.wholeWord || isWholeWord(text, index, query.length)) {
            return index;
        }
        from = index - 1;
    }
    return -1;
}

/**
 * The next match after the selected text, or the previous one before it. The selection is from `start` to `end`, they are the same for a cursor.
 * Returns null if there are no matches
 */
export function find(text: string, query: string, start: number, end: number, backward: boolean, options: SearchOptions): Found | null {
    if (query === '') {
        return null;
    }
    const [haystack, needle] = prepare(text, query, options);
    const index = backward ? findBefore(haystack, needle, start, options) : findFrom(haystack, needle, end, options);
    if (index !== -1) {
        return { index, wrapped: false };
    }
    const wrapped = backward ? findBefore(haystack, needle, haystack.length, options) : findFrom(haystack, needle, 0, options);
    return wrapped === -1 ? null : { index: wrapped, wrapped: true };
}

/** Is the text from `start` to `end` a match? */
export function isMatch(text: string, query: string, start: number, end: number, options: SearchOptions): boolean {
    if (query === '' || end - start !== query.length) {
        return false;
    }
    const [haystack, needle] = prepare(text.slice(Math.max(start - 2, 0), end + 2), query, options);
    const offset = Math.min(start, 2);
    return haystack.startsWith(needle, offset) && (!options.wholeWord || isWholeWord(haystack, offset, needle.length));
}

/** The number of matches, and the number of the match that is selected (0 if the selected text is not a match) */
export function count(text: string, query: string, start: number, end: number, options: SearchOptions): { total: number; current: number } {
    let total = 0;
    let current = 0;
    if (query !== '') {
        const [haystack, needle] = prepare(text, query, options);
        for (let index = findFrom(haystack, needle, 0, options); index !== -1; index = findFrom(haystack, needle, index + needle.length, options)) {
            total++;
            if (index === start && index + needle.length === end) {
                current = total;
            }
        }
    }
    return { total, current };
}

/**
 * Replaces all matches. Only the part of the text from the first to the last match is changed, so the editor can replace
 * just this part, and one Undo restores all of it. Returns null if there are no matches
 */
export function replaceAll(text: string, query: string, replacement: string, options: SearchOptions): { start: number; end: number; text: string; count: number } | null {
    if (query === '') {
        return null;
    }
    const [haystack, needle] = prepare(text, query, options);
    const first = findFrom(haystack, needle, 0, options);
    if (first === -1) {
        return null;
    }
    const parts: string[] = [];
    let end = first;
    let total = 0;
    for (let index = first; index !== -1; index = findFrom(haystack, needle, end, options)) {
        parts.push(text.slice(end, index), replacement);
        end = index + needle.length;
        total++;
    }
    return { start: first, end, text: parts.slice(1).join(''), count: total };
}
