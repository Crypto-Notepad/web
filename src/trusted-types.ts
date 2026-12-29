interface ScriptPolicy {
    createScriptURL(url: string): string;
}

declare global {
    interface Window {
        /** Null in the browsers that don't have it */
        trustedTypes?: { createPolicy(name: string, rules: ScriptPolicy): ScriptPolicy };
    }
}

const serviceWorkerPath = 'service-worker.js';

/**
 * The content security policy of the page forbids to make a script or HTML from a text, whatever the code does.
 * This is the only exception: the address of the encryption, which is made by the page itself, and of the service worker
 */
function checkUrl(url: string): string {
    if (url !== serviceWorkerPath && !url.startsWith('blob:')) {
        throw new TypeError('This script is not allowed.');
    }
    return url;
}

const rules: ScriptPolicy = { createScriptURL: checkUrl };
const policy = window.trustedTypes?.createPolicy('crypto-notepad', rules) ?? rules;

export const startWorker = (url: string) => new Worker(policy.createScriptURL(url));
export const registerServiceWorker = () => navigator.serviceWorker.register(policy.createScriptURL(serviceWorkerPath), { updateViaCache: 'all' });
