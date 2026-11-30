# CLAUDE.md

Web app tĩnh (HTML/CSS/JS thuần, không build, không framework) để chia đơn hàng cho xe và tối ưu lộ trình theo chi phí. Giao diện và chú thích bằng tiếng Việt.

## Cấu trúc
- `index.html`, `css/style.css` — giao diện responsive: ≥821px bản đồ trái + panel phải; nhỏ hơn thì bản đồ trên, panel dưới.
- `js/app.js` — toàn bộ UI, state lưu `localStorage` (key `xepxe.v1`), bản đồ Leaflet 1.9.4 (cdnjs), tìm địa chỉ qua Nominatim.
- `js/optimizer.js` — bộ giải HFCVRP thuần (không phụ thuộc DOM); dùng được ở browser, Web Worker và Node (`module.exports`).
- `js/worker.js` — chạy optimizer trong Web Worker.
- `sw.js`, `manifest.webmanifest`, `icons/` — PWA. Khi đổi file trong app shell, tăng `CACHE` trong `sw.js`.
- `tests/optimizer.test.js` — chạy `node tests/optimizer.test.js`.

## Quy ước
- Tiền tệ VND, khối lượng kg, thể tích m³, quãng đường km.
- Mọi thay đổi optimizer phải giữ: mỗi đơn được phục vụ đúng 1 lần, không vượt tải trọng/thể tích, không vượt số xe mỗi loại. Chạy test sau khi sửa.
- Chạy thử: `python -m http.server 5173` rồi mở http://localhost:5173.
