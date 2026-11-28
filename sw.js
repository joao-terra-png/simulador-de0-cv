/*
 * Service worker: permite usar o simulador sem internet depois da primeira visita.
 *  - arquivos do site: rede primeiro (pega atualizações), cópia salva se estiver offline
 *  - bibliotecas do jsDelivr (Yosys, netlistsvg, ELK): têm versão fixa, então cache primeiro
 */
const CACHE = 'de0cv-v1';
const LIBS = 'de0cv-libs-v1';

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html'])).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k !== LIBS) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'cdn.jsdelivr.net') { ev.respondWith(cacheFirst(req)); return; }
  if (url.origin === self.location.origin) ev.respondWith(networkFirst(req));
});

// a página pede para guardar as bibliotecas (Yosys, netlistsvg, ELK) mesmo que ainda não tenham sido usadas
self.addEventListener('message', ev => {
  const d = ev.data || {};
  if (d.type !== 'aquecer' || !Array.isArray(d.urls)) return;
  ev.waitUntil((async () => {
    const c = await caches.open(LIBS);
    for (const u of d.urls) {
      if (!/^https:\/\/cdn\.jsdelivr\.net\//.test(u) || await c.match(u, { ignoreVary: true })) continue;
      try { const res = await fetch(u); if (res.ok) await c.put(u, res); } catch (_) { /* tenta de novo na próxima visita */ }
    }
    if (ev.source) ev.source.postMessage({ type: 'aquecido' });
  })());
});

async function cacheFirst(req) {
  const c = await caches.open(LIBS);
  const hit = await c.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  // <script> sem crossorigin chega como resposta "opaca": também pode ser guardada
  if (res.ok || res.type === 'opaque') c.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) {
      await c.put(req, res.clone());
      // remove as cópias de versões antigas (?v=...) do mesmo arquivo
      const u = new URL(req.url);
      if (u.searchParams.has('v')) {
        for (const k of await c.keys()) {
          const ku = new URL(k.url);
          if (ku.pathname === u.pathname && ku.search !== u.search) await c.delete(k);
        }
      }
    }
    return res;
  } catch (e) {
    const hit = await c.match(req, { ignoreSearch: false }) || await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') { const idx = await c.match('./index.html'); if (idx) return idx; }
    throw e;
  }
}
