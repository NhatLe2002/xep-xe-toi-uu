# CLAUDE.md

Web app tĩnh (HTML/CSS/JS thuần, không build, không framework) để chia đơn hàng cho xe và tối ưu lộ trình theo chi phí. Giao diện và chú thích bằng tiếng Việt.

## Cấu trúc
- `index.html`, `css/style.css` — giao diện responsive: ≥821px bản đồ trái + panel phải; nhỏ hơn thì bản đồ trên, panel dưới.
- `js/app.js` — toàn bộ UI, state lưu `localStorage` (key `xepxe.v1`), bản đồ Leaflet 1.9.4 (cdnjs), tìm địa chỉ qua Nominatim.
- `js/optimizer.js` — bộ giải HFCVRP thuần (không phụ thuộc DOM); dùng được ở browser, Web Worker và Node (`module.exports`).
- `js/worker.js` — chạy optimizer trong Web Worker.
- `js/sync.js` — đồng bộ với máy chủ (`/api/*`): dữ liệu làm việc có phiên bản (409 khi thiết bị khác ghi trước), lịch sử lưu local key `xepxe.history`, meta key `xepxe.sync`. Không có `/api` thì tự tắt.
- `functions/api/*` — Cloudflare Pages Functions + D1 (binding `DB`); `server/auth.js` kiểm JWT Cloudflare Access (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`), `DEV_USER` chỉ dùng khi chạy thử. `functions/api/geo.js` tìm địa chỉ qua Goong (khoá ở biến `GOONG_API_KEY`); thiếu khoá/lỗi thì app dùng Photon/Nominatim. Hướng dẫn triển khai: `DEPLOY.md`.
- `sw.js`, `manifest.webmanifest`, `icons/` — PWA. Khi đổi file trong app shell, tăng `CACHE` trong `sw.js`.
- `tests/optimizer.test.js` — chạy `node tests/optimizer.test.js`.
- `tests/e2e.js` — kiểm thử giao diện bằng Playwright (máy tính + iPhone, đồng bộ 2 thiết bị, bản tĩnh, service worker). Cần wrangler (:8788) và máy chủ tĩnh (:5173); xem đầu file.

## Quy ước
- Tiền tệ VND, khối lượng kg, thể tích m³, quãng đường km.
- Mọi thay đổi optimizer phải giữ: mỗi đơn được phục vụ đúng 1 lần, không vượt tải trọng/thể tích, không vượt số xe mỗi loại. Chạy test sau khi sửa.
- Chạy thử: `python -m http.server 5173` rồi mở http://localhost:5173 (không có máy chủ). Có máy chủ: `npx wrangler pages dev . --d1 DB=local-db --binding DEV_USER=dev@local` rồi mở http://localhost:8788.
