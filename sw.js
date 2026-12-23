// Service worker: funzionamento offline + (se attivo) notifiche OneSignal
try {
  importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js');
} catch (e) { /* notifiche non disponibili offline: nessun problema */ }

const CACHE = 'turni-v3';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'demo-data.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'img/edificio.jpg', 'img/logo.svg', 'fonts/jost-latin-300-normal.woff2', 'fonts/jost-latin-400-normal.woff2',
  'fonts/jost-latin-500-normal.woff2', 'fonts/jost-latin-600-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('turni-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// File dell'app: prima la rete (così gli aggiornamenti arrivano subito), poi la cache.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
