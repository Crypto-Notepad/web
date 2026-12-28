import { get } from './dialogs.ts';
import { getDevice, isIos } from './device.ts';

interface InstallPrompt extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
    interface WindowEventMap {
        beforeinstallprompt: InstallPrompt;
    }
}

/**
 * The Install button of the settings, only where the browser can show the question by itself, and a short instruction for iPhone.
 * Nothing offers the installation by itself: the browser banner is turned off, and the section is only in the settings.
 * It doesn't connect to anything: the app is saved from the files that the page already has.
 */
export function startInstall(): void {
    const device = getDevice();
    if (IS_SINGLE_FILE || device.isInstalled) {
        return;
    }
    const section = get('#install');
    const text = get('#install-text');
    const button = get<HTMLButtonElement>('#install-app-button');
    const buttons = get('#install-buttons');
    const show = (message: string, canInstall: boolean) => {
        text.textContent = message;
        text.hidden = message === '';
        buttons.hidden = !canInstall;
        section.hidden = false;
    };
    // After the installation, or if the browser can't do it, there is nothing to offer
    const hide = () => { section.hidden = true; };

    if (isIos(device)) { // the browsers there can't show the question
        show('Tap Share, then Add to Home Screen.', false);
        return;
    }
    let prompt: InstallPrompt | null = null;
    addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault(); // no banner of the browser
        prompt = event;
        show('', true);
    });
    addEventListener('appinstalled', () => {
        prompt = null;
        hide();
    });
    button.addEventListener('click', async () => {
        const choice = prompt;
        if (!choice) {
            return;
        }
        prompt = null; // it can be used only once
        button.disabled = true;
        try {
            await choice.prompt();
            if ((await choice.userChoice).outcome === 'dismissed') {
                hide(); // the browser doesn't ask twice
            }
        } catch {
            hide();
        } finally {
            button.disabled = false;
        }
    });
}
