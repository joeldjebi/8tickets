// Garde sur le téléphone les pages « contrôle » et « billet », pour qu'elles s'ouvrent sans réseau.
// Le réseau d'abord ; la copie si rien ne répond en 3 secondes. Les appels à l'API passent toujours par le réseau.
const CACHE = 'porte-1';
const POLICES = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const garde = (u) =>
  u.origin === location.origin ? /^\/(_next\/static\/|controle\/|billet\/|api\/covers\/|logo\.png|m\.png)/.test(u.pathname) : POLICES.includes(u.hostname);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const c of await caches.keys()) if (c.startsWith('porte-') && c !== CACHE) await caches.delete(c);
      await self.clients.claim();
    })(),
  ),
);
async function ranger(req, res) {
  if (res.ok || res.type === 'opaque') await (await caches.open(CACHE)).put(req, res.clone());
  return res;
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !garde(u)) return;
  const reseau = fetch(e.request).then((res) => ranger(e.request, res));
  reseau.catch(() => {});
  e.respondWith(
    (async () => {
      const copie = await caches.match(e.request, { cacheName: CACHE, ignoreVary: true });
      if (!copie) return reseau;
      // Les fichiers en ligne portent une empreinte dans leur nom : la copie est toujours la bonne.
      if (u.pathname.startsWith('/_next/static/') && location.hostname !== 'localhost') return copie;
      return Promise.race([reseau.catch(() => copie), new Promise((r) => setTimeout(r, 3000, copie))]);
    })(),
  );
});
// À la première visite, la page s'est chargée avant ce fichier : elle envoie la liste de ce qu'elle utilise.
self.addEventListener('message', (e) => {
  if (!Array.isArray(e.data)) return;
  e.waitUntil(
    Promise.allSettled(
      e.data
        .map((x) => new URL(x, location.href))
        .filter(garde)
        .map(async (u) => {
          const req = new Request(u, { mode: u.origin === location.origin ? 'same-origin' : 'cors' });
          return ranger(req, await fetch(req));
        }),
    ),
  );
});
