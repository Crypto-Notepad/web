declare module 'crypto-worker-source' {
    const source: string;
    export default source;
}

/** Set by build.mjs */
declare const VERSION: string;
declare const IS_SINGLE_FILE: boolean;
