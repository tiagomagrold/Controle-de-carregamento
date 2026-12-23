const APP_VERSION = 'v5';
const CACHE_NAME = `controle-carregamentos-${APP_VERSION}`;
const VERSION_QUERY = `v=${APP_VERSION.slice(1)}`;
const APP_SHELL = [
  `./index.html?${VERSION_QUERY}`,
  `./styles.css?${VERSION_QUERY}`,
  `./app.js?${VERSION_QUERY}`,
  `./core.js?${VERSION_QUERY}`,
  `./manifest.webmanifest?${VERSION_QUERY}`,
  `./icons/icon.svg?${VERSION_QUERY}`,
];

async function fetchFresh(request) {
  // Evita reaproveitar uma resposta antiga do cache HTTP durante uma atualização.
  return fetch(request, { cache: 'no-cache' });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Baixa e valida o shell inteiro antes de gravá-lo. Se qualquer arquivo
    // falhar, a instalação desta versão falha e o service worker anterior
    // continua controlando o app, em vez de misturar arquivos de versões.
    const responses = await Promise.all(APP_SHELL.map(async (path) => {
      const request = new Request(new URL(path, self.registration.scope), { cache: 'reload' });
      const response = await fetch(request);
      if (!response.ok) throw new Error(`Falha ao baixar ${path}: ${response.status}`);
      return [request, response];
    }));
    await Promise.all(responses.map(([request, response]) => cache.put(request, response)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(event) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetchFresh(event.request);
    if (response.ok) {
      // A navegação é sempre guardada na chave versionada do shell atual.
      const cacheRequest = event.request.mode === 'navigate'
        ? new Request(new URL(`./index.html?${VERSION_QUERY}`, self.registration.scope))
        : event.request;
      event.waitUntil(cache.put(cacheRequest, response.clone()));
    }
    return response;
  } catch (error) {
    const cached = event.request.mode === 'navigate'
      ? await cache.match(`./index.html?${VERSION_QUERY}`)
      : await cache.match(event.request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first para todo o app shell: online, HTML/CSS/JS vêm juntos da
  // rede; offline, só cai para o cache versionado desta mesma versão.
  event.respondWith(networkFirst(event));
});
