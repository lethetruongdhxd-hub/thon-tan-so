/* Service worker thôn Tân Sở: chạy offline cơ bản + nhận thông báo đẩy (OneSignal) */
try { importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js'); } catch (e) {}
const CACHE = 'tanso-v15';
const CORE = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin || new URL(r.url).pathname.startsWith('/.netlify/')) return;
  if (r.mode === 'navigate') {
    const home = ['/', '/index.html'].includes(new URL(r.url).pathname);
    e.respondWith(fetch(r).then(res => { if (home && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put('/', cp)); } return res; }).catch(() => caches.match(r).then(h => h || caches.match('/'))));
    return;
  }
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); } return res; })));
});
