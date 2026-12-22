// Service worker: guarda la app para que abra sin internet (primero la caché).
// Al cambiar cualquier archivo de la app, subir la versión de CACHE.
const CACHE = 'respira-hrv-v21';
const ARCHIVOS = [
  './',
  './index.html',
  './estilos.css',
  './manifest.webmanifest',
  './iconos/icono-192.png',
  './iconos/icono-512.png',
  './fuentes/fraunces-latin-600-normal.woff2',
  './js/app.js',
  './js/adaptativo.js',
  './js/alinear.js',
  './js/ble.js',
  './js/calc.js',
  './js/chequeo.js',
  './js/colores.js',
  './js/comparar.js',
  './js/datos.js',
  './js/datos-memoria.js',
  './js/demo.js',
  './js/fin-coherencia.js',
  './js/fin-medidas.js',
  './js/guia.js',
  './js/interocepcion.js',
  './js/medidas-info.js',
  './js/medidas.js',
  './js/perfiles.js',
  './js/pantalla-comparar.js',
  './js/pantalla-perfiles.js',
  './js/noche.js',
  './js/pantalla-noche.js',
  './js/ble-nativo.js',
  './js/pantalla-sesion.js',
  './js/pantalla-tendencia.js',
  './js/pantalla-vas.js',
  './js/programas.js',
  './js/resumen.js',
  './js/retos.js',
  './js/sesion-retos.js',
  './js/sesion.js',
  './js/sonido.js',
  './js/util.js',
  './js/vas.js',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k.startsWith('respira-hrv-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const guardada = await cache.match(req, { ignoreSearch: true });
    if (guardada) return guardada;
    try {
      const resp = await fetch(req);
      if (resp.ok && resp.type === 'basic') cache.put(req, resp.clone());
      return resp;
    } catch (e) {
      if (req.mode === 'navigate') {
        const inicio = await cache.match('./index.html');
        if (inicio) return inicio;
      }
      throw e;
    }
  })());
});
