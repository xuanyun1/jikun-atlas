'use strict';
const VERSION = '__BUILD_VERSION__';
const CACHE = 'fullmapvision-mobile-' + VERSION;
const SHELL = [
  '/', '/index.html', '/mobile.css', '/app.js', '/store-logic.js',
  '/shared/entity-catalog.js', '/shared/entity-shields.js', '/shared/entity-groups.js', '/shared/entity-sources.js', '/shared/entity-custom-names.js', '/shared/entity-toadstool.js', '/shared/entity-links.js', '/shared/entity-highlights.js', '/shared/map-render-index.js',
  '/shared/map-renderer.js', '/shared/map-export.js', '/manifest.webmanifest',
  '/assets/icons/icon-192.png', '/assets/icons/icon-512.png', '/assets/icons/apple-touch-icon.png',
  '/game-assets/manifest.json',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('fullmapvision-mobile-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put('/index.html', response.clone());
        }
        return response;
      } catch {
        return (await caches.match('/index.html')) || (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return cached || Response.error();
    }
  })());
});
