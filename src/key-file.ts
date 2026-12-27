export interface KeyFile {
    name: string;
    hash: Uint8Array;
}

const maxSize = 100 * 1024 * 1024;

// The rules are the same as in the Windows app
export async function readKeyFile(file: File): Promise<KeyFile> {
    if (/\.cnp$/i.test(file.name)) {
        throw new Error('A .cnp file can\'t be a key file, because it changes every time it is saved.');
    }
    if (file.size === 0) {
        throw new Error('The key file is empty.');
    }
    if (file.size > maxSize) {
        throw new Error('The key file is larger than 100 MB.');
    }
    return { name: file.name, hash: new Uint8Array(await crypto.subtle.digest('SHA-512', await file.arrayBuffer())) };
}
