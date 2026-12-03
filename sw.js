// 홈 화면 앱용 서비스 워커: 화면 파일은 네트워크 우선, 끊기면 저장본 사용
const CACHE = 'bd-shell-0.1.2'; // 0.1.1 관제탑 통계 자리
const SHELL = ['./', './index.html', './css/app.css?v=0.1.2', './js/app.js?v=0.1.2', './js/admin.js', './js/engine.js', './js/firebase-config.js', './guide.html', './manifest.webmanifest', './icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/engine/')) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
