/* Service worker: cho phép mở app khi không có mạng (bản đồ nền cần mạng). */
const CACHE = 'xepxe-v11';
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/app.js', 'js/optimizer.js', 'js/sync.js', 'js/worker.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
// Thư viện bản đồ từ CDN: cố gắng lưu, nhưng CDN lỗi thì vẫn cài được service worker
// (trước đây chỉ cần CDN chập chờn một lần là app không mở được khi mất mạng).
const CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.js',
  'https://cdn.jsdelivr.net/npm/@maplibre/maplibre-gl-leaflet@0.0.22/leaflet-maplibre-gl.min.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all([
    c.addAll(SHELL),
    ...CDN.map((u) => c.add(u).catch(() => {})),
  ])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))) // xoá cả cache ô bản đồ cũ
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Ô bản đồ: để trình duyệt tự tải và dùng bộ nhớ đệm HTTP của nó. Trước đây service worker chặn từng ô
  // (mở cache, tìm, rồi mới tải) nhưng ô ảnh khác tên miền là phản hồi "opaque" nên không bao giờ được lưu,
  // chỉ làm chậm mỗi lần zoom.
  if (url.hostname.endsWith('tile.openstreetmap.org') || url.hostname === 'tile.openstreetmap.de' || url.hostname === 'server.arcgisonline.com' || url.hostname === 'tiles.openfreemap.org') return;
  if (url.hostname.includes('nominatim') || url.hostname === 'photon.komoot.io') return; // tìm địa chỉ luôn cần mạng
  if (url.origin === location.origin && url.pathname.includes('/api/')) return; // dữ liệu máy chủ: không bao giờ lấy từ cache
  if (url.pathname.startsWith('/cdn-cgi/')) return; // trang đăng nhập Cloudflare Access
  // App shell: mạng trước (để luôn có bản mới), mất mạng thì lấy cache
  e.respondWith(
    fetch(e.request)
      .then((r) => { if (r.ok && (url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com')) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
