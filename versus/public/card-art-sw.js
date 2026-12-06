import {localArtImage} from './card-art-store.js';

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.destination !== 'image') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/versus/')) return;
  if ([...url.searchParams.keys()].some(key => key !== 'v')) return;
  event.respondWith((async () => {
    const blob = await localArtImage(url).catch(() => null);
    return blob ? new Response(blob, {headers:{'Content-Type':blob.type,'Cache-Control':'no-store'}}) : fetch(request);
  })());
});
