/* Registre — service worker : app disponible hors ligne, photos privées, mises à jour. */
const VERSION = 'registre-v13';
const SHELL = ['./', 'index.html', 'sb.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
let auth = null, waiters = [];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== 'registre-photos' && k !== 'registre-cdn').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'skip') self.skipWaiting();
  if (d.type === 'auth') { auth = d; waiters.splice(0).forEach(r => r()); }
});

function getAuth() {
  if (auth) return Promise.resolve(auth);
  self.clients.matchAll().then(cs => cs.forEach(c => c.postMessage({ type: 'needAuth' })));
  return new Promise(res => { waiters.push(res); setTimeout(res, 6000); }).then(() => auth);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // Photos : /_blob/<chemin> -> stockage privé Supabase, avec le jeton de la session
  const i = url.pathname.indexOf('/_blob/');
  if (url.origin === location.origin && i >= 0) {
    const id = decodeURIComponent(url.pathname.slice(i + 7));
    e.respondWith((async () => {
      const cache = await caches.open('registre-photos');
      const hit = await cache.match(id);
      if (hit) return hit;
      const a = await getAuth();
      if (!a) return new Response('', { status: 503 });
      const r = await fetch(`${a.url}/storage/v1/object/authenticated/photos/${id.split('/').map(encodeURIComponent).join('/')}`, { headers: { Authorization: 'Bearer ' + a.token, apikey: a.key } });
      if (r.ok) cache.put(id, r.clone());
      return r;
    })());
    return;
  }

  // Bibliothèques et polices (CDN) : en cache après le premier chargement
  if (/cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/.test(url.host)) {
    e.respondWith(caches.open('registre-cdn').then(async c => {
      const hit = await c.match(e.request);
      const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }

  // App elle-même : réseau d'abord (toujours la dernière version), cache si hors ligne
  if (url.origin === location.origin) {
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) caches.open(VERSION).then(c => c.put(e.request, r.clone()));
      return r;
    }).catch(() => caches.match(e.request).then(h => h || caches.match('index.html'))));
  }
});
