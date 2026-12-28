declare module 'crypto-worker-source' {
    const source: string;
    export default source;
}

declare module '*.txt' {
    const text: string;
    export default text;
}

/** Set by build.mjs */
declare const VERSION: string;
declare const IS_SINGLE_FILE: boolean;
/** Where the original app is published, or an empty string if new versions of it are not checked */
declare const ORIGINAL_ADDRESS: string;
