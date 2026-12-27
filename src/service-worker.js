// Keeps the files of one version, so the app works offline and never gets files of different versions
const cacheName = 'crypto-notepad-{{hash}}';
const files = new Map({{files}}); // with their checksums

addEventListener('install', (event) => {
    event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll([...files].map(([file, integrity]) => new Request(file, { cache: 'reload', integrity })))));
});

addEventListener('activate', (event) => {
    event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith('crypto-notepad-') && name !== cacheName).map((name) => caches.delete(name)))));
});

addEventListener('message', (event) => {
    if (event.data === 'update') {
        skipWaiting();
    }
});

addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const scope = new URL(registration.scope);
    const path = url.origin === scope.origin && url.pathname.startsWith(scope.pathname) ? url.pathname.slice(scope.pathname.length) : null;
    const file = path === '' || path === 'index.html' ? './' : path;
    if (event.request.method === 'GET' && files.has(file)) {
        event.respondWith(caches.open(cacheName).then((cache) => cache.match(file)).then((response) => response ?? fetch(event.request)));
    }
});
