/* Service worker: cho phép mở app khi không có mạng (bản đồ nền cần mạng). */
const CACHE = 'xepxe-v6';
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/app.js', 'js/optimizer.js', 'js/sync.js', 'js/worker.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Ô bản đồ: lưu tạm những ô đã xem để dùng lại khi mất mạng
  if (url.hostname.endsWith('tile.openstreetmap.org') || url.hostname === 'tile.openstreetmap.de' || url.hostname === 'server.arcgisonline.com') {
    e.respondWith(
      caches.open('xepxe-tiles').then(async (c) => {
        const hit = await c.match(e.request);
        if (hit) return hit;
        try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }
        catch (err) { return hit || Response.error(); }
      })
    );
    return;
  }
  if (url.hostname.includes('nominatim')) return; // tìm địa chỉ luôn cần mạng
  if (url.origin === location.origin && url.pathname.includes('/api/')) return; // dữ liệu máy chủ: không bao giờ lấy từ cache
  if (url.pathname.startsWith('/cdn-cgi/')) return; // trang đăng nhập Cloudflare Access
  // App shell: mạng trước (để luôn có bản mới), mất mạng thì lấy cache
  e.respondWith(
    fetch(e.request)
      .then((r) => { if (r.ok && (url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com')) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
