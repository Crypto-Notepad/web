// Chrome and Edge can save changes to the same file. In other browsers a saved file is downloaded
import { getDevice, isIos } from './device.ts';
import { duringSystemDialog } from './system-dialog.ts';

export interface OpenedFile {
    file: File;
    handle: FileSystemFileHandle | null;
}

interface PickerOptions {
    suggestedName?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
}

declare global {
    interface Window {
        showOpenFilePicker?(options?: PickerOptions): Promise<FileSystemFileHandle[]>;
        showSaveFilePicker?(options?: PickerOptions): Promise<FileSystemFileHandle>;
    }
    interface FileSystemFileHandle {
        requestPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
        remove?(): Promise<void>;
    }
    interface DataTransferItem {
        getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
    }
    interface Navigator {
        standalone?: boolean;
    }
}

export const canSaveToSameFile = window.showSaveFilePicker !== undefined && window.showOpenFilePicker !== undefined;

export const canDeleteFile = canSaveToSameFile && 'remove' in FileSystemFileHandle.prototype;

// Phones don't know this type of files and could make all of them unavailable
const isPhone = matchMedia('(pointer: coarse)').matches;
const pickerOptions: PickerOptions = isPhone ? {} :
    { types: [{ description: 'Crypto Notepad files', accept: { 'application/octet-stream': ['.cnp'] } }] };
// Text files can be opened too. Other files are in the "All files" of the window
const openOptions: PickerOptions = isPhone ? {} : { types: [{
    description: 'Crypto Notepad and text files',
    accept: { 'application/octet-stream': ['.cnp'], 'text/plain': ['.txt', '.text', '.md', '.markdown', '.log', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml', '.ini', '.cfg', '.conf'] }
}] };

function isCanceled(error: unknown): boolean {
    return error instanceof DOMException && error.name === 'AbortError';
}

/** Returns null if nothing is selected */
export async function pickFile(): Promise<OpenedFile | null> {
    if (canSaveToSameFile) {
        try {
            const handle = (await duringSystemDialog(() => window.showOpenFilePicker!(openOptions)))[0]!;
            return { file: await handle.getFile(), handle };
        } catch (error) {
            if (isCanceled(error)) {
                return null;
            }
            throw error;
        }
    }
    const file = await pickAnyFile();
    return file && { file, handle: null };
}

/** Any file, with the access to it, if the browser can give it */
export async function pickKeyFile(): Promise<OpenedFile | null> {
    if (!canSaveToSameFile) {
        const file = await pickAnyFile();
        return file && { file, handle: null };
    }
    try {
        const handle = (await duringSystemDialog(() => window.showOpenFilePicker!()))[0]!;
        return { file: await handle.getFile(), handle };
    } catch (error) {
        if (isCanceled(error)) {
            return null;
        }
        throw error;
    }
}

/** For a file with settings, and for the browsers that can't give the access to a file */
export function pickAnyFile(): Promise<File | null> {
    return duringSystemDialog(() => new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.hidden = true;
        input.addEventListener('change', () => finish(input.files?.[0] ?? null));
        input.addEventListener('cancel', () => finish(null));
        const finish = (file: File | null) => {
            input.remove();
            resolve(file);
        };
        document.body.append(input); // Safari ignores an input that is not on the page
        input.click();
    }));
}

export async function getDroppedFile(data: DataTransfer): Promise<OpenedFile | null> {
    const item = [...data.items].find((item) => item.kind === 'file');
    const file = item?.getAsFile();
    if (!item || !file) {
        return null;
    }
    const handle = canSaveToSameFile ? await item.getAsFileSystemHandle?.() : null;
    return { file, handle: handle?.kind === 'file' ? handle as FileSystemFileHandle : null };
}

/** Must be called before anything slow, because browsers ask for the permission only right after a click */
export async function requestWriting(handle: FileSystemFileHandle): Promise<void> {
    const permission = await duringSystemDialog(async () => handle.requestPermission?.({ mode: 'readwrite' }));
    if (permission !== undefined && permission !== 'granted') {
        throw new Error('The browser is not allowed to change this file.');
    }
}

/** For a file that was opened before a restart. The browser asks the user, so it must be called right after a click */
export async function isAccessAllowed(handle: FileSystemFileHandle): Promise<boolean> {
    try {
        await requestWriting(handle);
        return true;
    } catch {
        return false;
    }
}

export type SaveTarget = FileSystemFileHandle | 'canceled' | 'click-needed';

export async function pickSaveTarget(name: string): Promise<SaveTarget> {
    try {
        return await duringSystemDialog(() => window.showSaveFilePicker!({ ...pickerOptions, suggestedName: name }));
    } catch (error) {
        if (isCanceled(error)) {
            return 'canceled';
        }
        if (error instanceof DOMException && (error.name === 'SecurityError' || error.name === 'NotAllowedError')) {
            return 'click-needed'; // too much time has passed since the last click
        }
        throw error;
    }
}

/**
 * On a computer the browser writes to a temporary file first, so an interrupted saving can't destroy the previous content.
 * Android can't replace a file in one step, so there the file can stay empty, see keepWhileSaving
 */
export async function writeFile(handle: FileSystemFileHandle, content: string): Promise<void> {
    const stream = await handle.createWritable();
    try {
        await stream.write(content);
    } catch (error) {
        await stream.abort().catch(() => undefined);
        throw error;
    }
    await stream.close();
    const saved = await (await handle.getFile()).text();
    if (saved !== content) {
        throw new Error(saved === '' ? 'The file is empty, nothing was written to it.' : 'The saved file is different from the note.');
    }
}

export type DownloadResult = 'downloaded' | 'shared' | 'canceled' | 'click-needed';

/** The type of a note is not a text, so that a phone doesn't add .txt to its name */
export async function download(name: string, content: string, type = 'application/octet-stream'): Promise<DownloadResult> {
    const file = new File([content], name, { type });
    // An installed app on iPhone can't download files, but it can pass them to "Save to Files".
    // An app that is made by Safari on a Mac is `standalone` too, but it downloads files, and there is no such command in its menu
    if (navigator.standalone === true && isIos(getDevice()) && navigator.canShare?.({ files: [file] })) {
        try {
            await duringSystemDialog(() => navigator.share({ files: [file] }));
            return 'shared';
        } catch (error) {
            if (isCanceled(error)) {
                return 'canceled';
            }
            if (error instanceof DOMException && error.name === 'NotAllowedError') {
                return 'click-needed';
            }
            throw error;
        }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return 'downloaded';
}

/** Makes a name that is allowed in all systems and ends with .cnp */
export function toFileName(text: string): string {
    const name = text.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').trim().replace(/^\.+/, '').replace(/(\.cnp)?[. ]*$/i, '').trim();
    return `${name || 'Unnamed'}.cnp`;
}
