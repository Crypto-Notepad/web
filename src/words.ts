import wordsText from './words.txt';

let words: string[] | null = null;

/** The words of passphrases. The list is big, so it is made only when it is needed */
export const getWords = (): string[] => words ??= wordsText.split(/\r?\n/).filter(Boolean);
