export interface Device {
    userAgent: string;
    platform: string;
    maxTouchPoints: number;
    /** Opened from the Home Screen or as an installed app */
    isInstalled: boolean;
    hasBraveApi: boolean;
}

/** iPhone and iPad. iPad that asks for a computer page says "Macintosh", but it is the only one of them with a touch screen */
export function isIos(device: Device): boolean {
    return /iPhone|iPad|iPod/.test(device.userAgent) || (device.platform === 'MacIntel' && device.maxTouchPoints > 1);
}

export function getDevice(): Device {
    const isInstalled = navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some((mode) => matchMedia(`(display-mode: ${mode})`).matches);
    return {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        maxTouchPoints: navigator.maxTouchPoints,
        isInstalled,
        hasBraveApi: 'brave' in navigator
    };
}
