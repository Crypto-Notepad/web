/** Reading and writing plain text files. The rules are the same as in the Windows app (`PlainText.cs`), as far as a browser can do it */

export type NewLine = '\r\n' | '\n' | '\r';

export interface TextFile {
    /** With `\n` as the line break */
    text: string;
    /** The name of the encoding, as it is shown to the user */
    encoding: string;
    /** False if the encoding is only a guess, so the text could be wrong */
    isCertain: boolean;
    /** The line breaks of the file, to use them when the text is exported */
    newLine: NewLine;
}

/** The text of the error is shown to the user */
export class NotTextError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'NotTextError';
    }
}

/** Windows uses the code page of its language for a file that is not Unicode. A browser doesn't know it, so it is guessed by the language */
const fallbackEncodings: [encoding: string, languages: string[]][] = [
    ['windows-1250', ['cs', 'sk', 'pl', 'hu', 'ro', 'hr', 'sl', 'sq', 'bs']],
    ['windows-1251', ['ru', 'uk', 'be', 'bg', 'mk', 'sr', 'kk', 'ky', 'tg', 'mn', 'tt']],
    ['windows-1253', ['el']],
    ['windows-1254', ['tr', 'az', 'uz']],
    ['windows-1255', ['he']],
    ['windows-1256', ['ar', 'fa', 'ur']],
    ['windows-1257', ['et', 'lv', 'lt']],
    ['windows-1258', ['vi']],
    ['windows-874', ['th']],
    ['shift_jis', ['ja']],
    ['euc-kr', ['ko']]
];

export function getFallbackEncoding(language: string): string {
    const [name = '', ...parts] = language.toLowerCase().split('-');
    if (name === 'zh') {
        return parts.some((part) => ['tw', 'hk', 'mo', 'hant'].includes(part)) ? 'big5' : 'gbk';
    }
    if (name === 'sr' && parts.includes('latn')) {
        return 'windows-1250';
    }
    return fallbackEncodings.find(([, languages]) => languages.includes(name))?.[0] ?? 'windows-1252';
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function hasPrefix(bytes: Uint8Array, ...prefix: number[]): boolean {
    return prefix.every((value, index) => bytes[index] === value);
}

function decodeUnicode(bytes: Uint8Array): { text: string; encoding: string } | null {
    if (hasPrefix(bytes, 0xFF, 0xFE, 0, 0) || hasPrefix(bytes, 0, 0, 0xFE, 0xFF)) {
        throw new NotTextError('The text is in UTF-32. Only UTF-8 and UTF-16 are supported.');
    }
    const marks: [prefix: number[], encoding: string][] = [[[0xEF, 0xBB, 0xBF], 'UTF-8'], [[0xFF, 0xFE], 'UTF-16 LE'], [[0xFE, 0xFF], 'UTF-16 BE']];
    const found = marks.find(([prefix]) => hasPrefix(bytes, ...prefix));
    if (!found) {
        return null;
    }
    const [prefix, encoding] = found;
    try {
        const label = encoding === 'UTF-8' ? 'utf-8' : encoding === 'UTF-16 LE' ? 'utf-16le' : 'utf-16be';
        return { text: new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(prefix.length)), encoding };
    } catch {
        throw new NotTextError(`The file starts as ${encoding} with a byte order mark, but its text is damaged.`);
    }
}

/** A binary file has control characters that are not white space, the same rule as in the Windows app (`char.IsControl` and `char.IsWhiteSpace`) */
function isPrintable(text: string): boolean {
    return !/[\u0000-\u0008\u000E-\u001B\u007F-\u0084\u0086-\u009F]/.test(text);
}

function getNewLine(text: string): NewLine {
    return text.includes('\r\n') ? '\r\n' : text.includes('\n') ? '\n' : text.includes('\r') ? '\r' : '\r\n';
}

/**
 * UTF-8 and UTF-16 with a byte order mark are known for sure, and so is UTF-8 without it: other files are almost never valid in it.
 * Anything else is read in the encoding of the language, which is only a guess.
 * @throws {NotTextError} for a binary file and for a file that is damaged
 */
export function readTextFile(bytes: Uint8Array, language: string): TextFile {
    let decoded = decodeUnicode(bytes);
    let isCertain = true;
    if (!decoded) {
        try {
            decoded = { text: utf8.decode(bytes), encoding: 'UTF-8' };
        } catch {
            const encoding = getFallbackEncoding(language);
            try {
                decoded = { text: new TextDecoder(encoding, { fatal: true }).decode(bytes), encoding };
            } catch {
                throw new NotTextError('This is not a text file.');
            }
            isCertain = false;
        }
    }
    if (!isPrintable(decoded.text)) {
        throw new NotTextError('This is not a text file.');
    }
    return { text: decoded.text.replace(/\r\n?/g, '\n'), encoding: decoded.encoding, isCertain, newLine: getNewLine(decoded.text) };
}

/** The text of the file for exporting, as it is passed to a file (it is written in UTF-8) */
export function toTextContent(text: string, newLine: NewLine): string {
    return newLine === '\n' ? text : text.replaceAll('\n', newLine);
}

/** True if the file has to be opened as an encrypted note, and its own errors are shown if it is damaged or old */
export function isEncryptedNote(fileName: string, bytes: Uint8Array): boolean {
    return /\.cnp$/i.test(fileName) || /^\s*CNP[0-9]+:/.test(new TextDecoder().decode(bytes.subarray(0, 64)));
}

/** The name for a note that was opened from a text file, without the extension: "notes.txt" becomes "notes" */
export function removeExtension(fileName: string): string {
    return fileName.replace(/(?<=.)\.[^.]*$/, '');
}

/** The name of the file for exporting: "notes.cnp" becomes "notes.txt" */
export function toTextFileName(noteName: string): string {
    return `${noteName.replace(/\.cnp$/i, '') || 'Unnamed'}.txt`;
}
