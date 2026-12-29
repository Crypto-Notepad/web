// Keeps the files of one version, so the app works offline and never gets files of different versions.
// Browsers compare this file with the one on the website by themselves. So it doesn't depend on the version:
// a new version is requested and downloaded only when the page asks, and the page asks only if the user wants it
const prefix = 'crypto-notepad-';
const stateCache = `${prefix}state`;
const scope = new URL(registration.scope);
const stateUrl = new URL('current-version', scope).href;
const paths = new Set({{paths}});

async function getCurrentCache() {
    const state = await (await caches.open(stateCache)).match(stateUrl);
    return state ? state.text() : null;
}

async function getLatest() {
    const response = await fetch(new URL('version.json', scope), { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`The website answered with the error ${response.status}.`);
    }
    return response.json();
}

async function install() {
    const { hash, files } = await getLatest();
    const name = prefix + hash;
    if (name !== await getCurrentCache()) {
        try {
            // Files with other checksums are refused, for example if only a part of the new version is published
            await (await caches.open(name)).addAll(files.map(([path, integrity]) => new Request(new URL(path, scope), { cache: 'reload', integrity })));
        } catch {
            await caches.delete(name);
            throw new Error('Unable to download the new version, try again later.');
        }
        await (await caches.open(stateCache)).put(stateUrl, new Response(name));
    }
}

// Files that another app has shared. They wait for the page only in the memory, so nothing is written to the disk
let shared = [];

async function receiveShared(request) {
    try {
        shared = (await request.formData()).getAll('file').filter((file) => file instanceof File);
    } catch {
        shared = []; // the page says that nothing has come
    }
    return Response.redirect(new URL('./?action=share', scope), 303);
}

// The passwords of the notes that are opened again after an update. Only in the memory, for one answer or 15 seconds
const secrets = new Map();

function keepSecret(id, secret) {
    // The browser doesn't stop the service worker while the promise is waiting
    return new Promise((resolve) => {
        const remove = () => {
            clearTimeout(timer);
            secrets.delete(id);
            resolve();
        };
        const timer = setTimeout(remove, 15000);
        secrets.get(id)?.remove();
        secrets.set(id, { secret, remove });
    });
}

function takeSecret(id) {
    const kept = secrets.get(id);
    kept?.remove();
    return kept?.secret ?? null;
}

async function deleteOldCaches() {
    const current = await getCurrentCache();
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(prefix) && name !== stateCache && name !== current).map((name) => caches.delete(name)));
}

const commands = {
    async takeShared() {
        const files = shared;
        shared = [];
        return files;
    },
    async check() {
        const latest = await getLatest();
        return { ...latest, isInstalled: prefix + latest.hash === await getCurrentCache() };
    },
    async install() {
        await install();
        await deleteOldCaches();
    }
};

addEventListener('install', (event) => {
    event.waitUntil(getCurrentCache().then((current) => current ?? install()));
});

addEventListener('activate', (event) => {
    event.waitUntil(deleteOldCaches());
});

addEventListener('message', (event) => {
    if (event.data === 'update') {
        skipWaiting(); // it is sent by 0.1.0-alpha.1
        return;
    }
    const [port] = event.ports;
    if (port && event.data?.command === 'keepSecret') {
        event.waitUntil(keepSecret(event.data.id, event.data.secret));
        port.postMessage({ result: true });
        return;
    }
    if (port && event.data?.command === 'takeSecret') {
        port.postMessage({ result: takeSecret(event.data.id) });
        return;
    }
    const command = Object.hasOwn(commands, event.data) ? commands[event.data] : null;
    if (port && command) {
        event.waitUntil(command().then((result) => port.postMessage({ result }), (error) => port.postMessage({ error: error.message })));
    }
});

addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const path = url.origin === scope.origin && url.pathname.startsWith(scope.pathname) ? url.pathname.slice(scope.pathname.length) : null;
    const file = path === '' || path === 'index.html' ? './' : path;
    if (event.request.method === 'POST' && file === './' && url.searchParams.get('action') === 'share') {
        event.respondWith(receiveShared(event.request));
    } else if (event.request.method === 'GET' && paths.has(file)) {
        event.respondWith((async () => {
            const current = await getCurrentCache();
            return current && await (await caches.open(current)).match(new URL(file, scope).href) || fetch(event.request);
        })());
    }
});
