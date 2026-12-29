// Static local app only. Never intercept the old calendar, its auth links or API.
const prefix = 'together-nearby:' + self.registration.scope + ':';
const cacheName = prefix + '4';
const shell = ['./','./index.html', './offline.js', ...[
  'route.js','app.js','android.js','records.js','storage.js','peer.js','pair.js','signal.js',
  'style.css','manifest.webmanifest','icon-192.png','icon-512.png','mark.svg','hills.svg',
  'vendor/dm-sans.woff2','vendor/qrcode.js','vendor/jsQR.js'
].map(path=>'./nearby/'+path)].map(path=>new URL(path,self.registration.scope).href);
self.addEventListener('install',event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await cache.addAll(shell.map(url => new Request(url,{cache:'reload'})));
})()));
self.addEventListener('activate',event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event => {
  const request = event.request;
  if (request.method !== 'GET' || !shell.includes(request.url)) return;
  event.respondWith(caches.open(cacheName).then(async cache => await cache.match(request) || fetch(request)));
});
