/**
 * Bedrock Addon Installer - Service Worker
 * Provides offline PWA support and caches static assets and external libraries.
 */

const CACHE_NAME = 'bedrock-addon-installer-v4';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './style.css',
    './script.js',
    './manifest.webmanifest',
    './fonts/jersey-20-latin-400-normal.woff2',
    './fonts/atkinson-hyperlegible-latin-400-normal.woff2',
    './fonts/atkinson-hyperlegible-latin-700-normal.woff2',
    'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(ASSETS_TO_CACHE);
        }).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            );
        }).then(() => self.clients.claim())
    );
});

async function fetchAndCache(request) {
    const response = await fetch(request);
    if (response.status === 200 && response.type !== 'opaque') {
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
    }
    return response;
}

// Site files: network first, so updates reach returning visitors. The cache is the offline copy.
async function networkFirst(request) {
    try {
        return await fetchAndCache(request);
    } catch (error) {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') return caches.match('./index.html');
        throw error;
    }
}

// CDN libraries: the version is in the URL, so the cached copy never goes stale.
async function cacheFirst(request) {
    return (await caches.match(request)) || fetchAndCache(request);
}

self.addEventListener('fetch', (event) => {
    // Only intercept GET requests
    if (event.request.method !== 'GET') return;

    // Do not intercept non-http(s) requests
    if (!event.request.url.startsWith('http')) return;

    const sameOrigin = new URL(event.request.url).origin === self.location.origin;
    event.respondWith(sameOrigin ? networkFirst(event.request) : cacheFirst(event.request));
});
