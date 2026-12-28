import { type Device, isIos } from './device.ts';

/** Why there is a new file, and how to save to the same one */
export function getDownloadInfo(device: Device): string {
    const isComputer = !isIos(device) && !/Android/.test(device.userAgent);
    const start = 'The note is saved to your downloads as a new file. ';
    return start + (isComputer && device.hasBraveApi
        ? 'Brave doesn\'t let apps change files, so every save makes a new one.\n\nTo save to the same file, open brave://flags/#file-system-access-api, select Enabled and restart Brave. Or use Chrome or Edge.'
        : 'This browser can\'t change files, so every save makes a new one.\n\nTo save to the same file, open the app in Chrome or Edge on a computer.');
}
