/* Kiểm thử toàn bộ giao diện bằng trình duyệt thật (Playwright).
 *
 * Cần: Node 18+, playwright (npm i -D playwright && npx playwright install chromium),
 *      wrangler để có máy chủ (npx wrangler pages dev . --d1 DB=local-db --binding DEV_USER=dev@local --persist-to .wrangler/e2e)
 *      và một máy chủ tĩnh (python -m http.server 5173).
 * Chạy:  BASE=http://localhost:8788 STATIC=http://localhost:5173 node tests/e2e.js
 *
 * Mạng ngoài (ô bản đồ, Nominatim, cdnjs) được giả lập để chạy được cả khi không có Internet.
 * LEAFLET_DIR: thư mục chứa leaflet.js / leaflet.css (mặc định node_modules/leaflet/dist).
 */
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = process.env.BASE || 'http://localhost:8788/';
const STATIC = process.env.STATIC || 'http://localhost:5173/';
const LEAFLET_DIR = process.env.LEAFLET_DIR || path.join(process.cwd(), 'node_modules/leaflet/dist');
const SHOTS = process.env.SHOTS || '';
const PNG = path.join(__dirname, '..', 'icons', 'icon-192.png');

let failures = 0;
let passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log('  ✓', msg); }
  else { failures++; console.log('  ✗', msg, extra !== undefined ? JSON.stringify(extra) : ''); }
};
const section = (s) => console.log('\n' + s);

async function newPage(browser, opts = {}, { blockOsm = false } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
  const page = await ctx.newPage();
  page.errors = [];
  page.dialogs = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => { page.dialogs.push(d.message()); (page.onDialog ? page.onDialog(d) : d.accept()); });
  await page.route(/cdnjs\.cloudflare\.com\/.*leaflet\.min\.(js|css)/, (r) =>
    r.fulfill({ path: path.join(LEAFLET_DIR, r.request().url().endsWith('.js') ? 'leaflet.js' : 'leaflet.css') }));
  // Bản đồ vector: thư viện lấy từ node_modules; kiểu bản đồ giả lập chỉ có nền (chặn khi blockOsm để thử dự phòng)
  const NM = path.join(LEAFLET_DIR, '..', '..');
  await page.route(/maplibre-gl\.min\.(js|css)$/, (r) => r.fulfill({ path: path.join(NM, 'maplibre-gl/dist', r.request().url().endsWith('.js') ? 'maplibre-gl.js' : 'maplibre-gl.css') }));
  await page.route(/leaflet-maplibre-gl\.min\.js$/, (r) => r.fulfill({ path: path.join(NM, '@maplibre/maplibre-gl-leaflet/leaflet-maplibre-gl.js') }));
  await page.route(/tiles\.openfreemap\.org/, (r) => (blockOsm ? r.abort() : r.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#f2efe9' } }] }) })));
  await page.route(/tile\.openstreetmap\.org/, (r) => (blockOsm ? r.abort() : r.fulfill({ path: PNG })));
  await page.route(/tile\.openstreetmap\.de|arcgisonline/, (r) => r.fulfill({ path: PNG }));
  // Photon: máy chủ tìm địa chỉ dự phòng khi Nominatim bị chặn
  await page.route(/photon\.komoot\.io/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [106.698, 10.7725] }, properties: { name: 'Chợ Bến Thành', street: 'Lê Lợi', district: 'Quận 1', city: 'Thành phố Hồ Chí Minh' } },
  ] }) }));
  await page.route(/nominatim\.openstreetmap\.org/, (r) => {
    if (blockOsm) return r.abort();
    const q = new URL(r.request().url()).searchParams.get('q') || '';
    const data = q.includes('khongco') ? [] : [
      { display_name: 'Chợ Bến Thành, Phường Bến Thành, Quận 1, TP Hồ Chí Minh', lat: '10.7725', lon: '106.6980' },
      { display_name: 'Nhà thờ Đức Bà, Quận 1, TP Hồ Chí Minh', lat: '10.7798', lon: '106.6990' },
    ];
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  return { ctx, page };
}

const txt = (p, sel) => p.textContent(sel).then((t) => (t || '').trim());
const count = (p, sel) => p.$$eval(sel, (els) => els.length);
const waitSync = (p, st = 'saved') => p.waitForFunction((s) => document.querySelector('#syncStatus').dataset.state === s, st, { timeout: 15000 }).then(() => true, () => false);
const clickMap = async (p, fx, fy) => {
  const box = await (await p.$('#map')).boundingBox();
  await p.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
};
const menu = async (p, act) => { await p.click('#btnMenu'); await p.click(`#menu [data-act="${act}"]`); };

(async () => {
  const browser = await chromium.launch();

  // ------------------------------------------------------------------
  section('1. Lần đầu mở, đặt kho, thêm đơn (máy tính, có máy chủ)');
  const A = await newPage(browser, { viewport: { width: 1280, height: 800 }, permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: 10.80, longitude: 106.65 } });
  let p = A.page;
  await p.goto(BASE);
  ok(await waitSync(p), 'kết nối máy chủ, biểu tượng ☁');
  ok((await p.$eval('.seg-btn.active', (e) => e.dataset.mode)) === 'depot', 'chưa có kho → chế độ Đặt kho');
  await clickMap(p, 0.5, 0.5);
  ok((await txt(p, '#depotLine')).includes('Kho'), 'chạm bản đồ đặt kho');
  ok((await p.$eval('.seg-btn.active', (e) => e.dataset.mode)) === 'order', 'đặt kho xong chuyển sang + Đơn');
  await p.click('#btnGeoDepot');
  await p.waitForFunction(() => document.querySelector('#depotLine').textContent.includes('vị trí hiện tại'));
  ok((await txt(p, '#depotLine')).includes('10.80000'), 'nút 📍 đặt kho tại vị trí hiện tại');
  for (const [fx, fy] of [[0.3, 0.3], [0.7, 0.3], [0.6, 0.7]]) await clickMap(p, fx, fy);
  ok((await txt(p, '#cntOrders')) === '3', 'chạm bản đồ thêm 3 đơn');
  ok(await p.waitForSelector('.leaflet-gl-layer canvas', { timeout: 8000 }).then(() => true, () => false), 'nền mặc định là bản đồ vector (OpenFreeMap)');
  await p.click('.base-ctl [data-base="sat"]');
  ok((await p.waitForSelector('img.leaflet-tile[src*="World_Imagery"]', { timeout: 5000 }).then(() => true, () => false)), 'đổi nền Vệ tinh');
  await p.click('.base-ctl [data-base="street"]');
  ok((await p.waitForSelector('img.leaflet-tile[src*="tile.openstreetmap.org"], img.leaflet-tile[src*="World_Street_Map"]', { timeout: 5000 }).then(() => true, () => false)) && !(await p.$('.leaflet-gl-layer')), 'đổi nền Đường phố');
  await p.click('.base-ctl [data-base="vector"]');
  ok(await p.waitForSelector('.leaflet-gl-layer canvas', { timeout: 8000 }).then(() => true, () => false), 'đổi lại nền Bản đồ');
  await clickMap(p, 0.45, 0.55);
  ok((await txt(p, '#cntOrders')) === '4', 'trên nền vector vẫn chạm bản đồ thêm đơn được');
  await p.click('#orderList .item:nth-child(4) [data-act="del"]');
  await p.fill('#orderList .item:nth-child(1) input.name', 'Khách A');
  await p.fill('#orderList .item:nth-child(1) [data-f="weight"]', '250');
  await p.fill('#orderList .item:nth-child(1) [data-f="volume"]', '1.5');
  ok((await txt(p, '#orderTotals')).includes('450'), 'tổng khối lượng cập nhật (250+100+100)', await txt(p, '#orderTotals'));
  await p.click('#orderList .item:nth-child(3) [data-act="del"]');
  ok((await txt(p, '#cntOrders')) === '2', 'xoá đơn');
  await p.click('#orderList .item:nth-child(1) [data-act="locate"]');
  ok(true, 'nút ◎ xem đơn trên bản đồ không lỗi');

  section('2. Tìm địa chỉ');
  await p.fill('#searchInput', 'Bến Thành');
  await p.waitForSelector('#searchResults li[data-i]');
  ok((await count(p, '#searchResults li[data-i]')) === 2, 'hiện kết quả tìm kiếm');
  await p.click('#searchResults li[data-i="0"]');
  ok((await txt(p, '#cntOrders')) === '3', 'chọn kết quả → thêm đơn');
  ok((await p.$eval('#orderList .item:nth-child(3) input.name', (e) => e.value)).startsWith('Chợ Bến Thành'), 'tên đơn lấy từ địa chỉ');
  await p.fill('#searchInput', 'khongco gi');
  await p.waitForTimeout(900);
  ok((await txt(p, '#searchResults')).includes('Không tìm thấy'), 'không có kết quả → báo Không tìm thấy');
  await p.click('.seg-btn[data-mode="depot"]');
  await p.fill('#searchInput', 'Nhà thờ');
  await p.waitForSelector('#searchResults li[data-i]');
  await p.click('#searchResults li[data-i="1"]');
  ok((await txt(p, '#depotLine')).includes('Nhà thờ Đức Bà'), 'chế độ Đặt kho + tìm địa chỉ → đổi kho');
  ok((await txt(p, '#cntOrders')) === '3', 'đổi kho không thêm đơn');

  section('2b. Tìm số nhà qua Goong (/api/geo)');
  {
    const G = await newPage(browser, { viewport: { width: 1280, height: 800 } });
    const g = G.page;
    const calls = [];
    await g.route(/\/api\/geo\?/, (r) => {
      const sp = new URL(r.request().url()).searchParams;
      calls.push(sp.get('q') ? 'q' : 'id');
      if (sp.get('q') && sp.get('q').includes('loi')) return r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"Goong HTTP 429"}' });
      if (sp.get('q')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [
        { id: 'g1', name: '114 Đường Vũ Tùng', address: '114 Đường Vũ Tùng, Gia Định, Hồ Chí Minh' },
      ] }) });
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ name: '114 Đường Vũ Tùng', address: '114 Đường Vũ Tùng, Gia Định, Hồ Chí Minh', lat: 10.8049, lng: 106.6990 }) });
    });
    await g.goto(BASE);
    await g.waitForTimeout(800);
    const n0 = Number(await txt(g, '#cntOrders'));
    await g.fill('#searchInput', '114 đường vũ tùng');
    await g.waitForSelector('#searchResults li[data-i]');
    ok((await txt(g, '#searchResults')).includes('114 Đường Vũ Tùng, Gia Định'), 'Goong trả về đúng số nhà', await txt(g, '#searchResults'));
    await g.click('#searchResults li[data-i="0"]');
    await g.waitForFunction((n) => Number(document.querySelector('#cntOrders').textContent) === n + 1, n0, { timeout: 5000 }).catch(() => null);
    ok(Number(await txt(g, '#cntOrders')) === n0 + 1, 'chọn kết quả Goong → hỏi toạ độ rồi thêm đơn');
    ok(calls.join(',') === 'q,id', 'gọi 1 lần gợi ý + 1 lần chi tiết', calls);
    ok((await g.$eval('#orderList .item:last-child input.name', (e) => e.value)).startsWith('114 Đường Vũ Tùng'), 'tên đơn có số nhà');
    await g.fill('#searchInput', 'Bến Thành loi');
    await g.waitForSelector('#searchResults li[data-i]');
    ok((await txt(g, '#searchResults')).includes('Chợ Bến Thành'), 'Goong lỗi/hết lượt → dùng máy chủ dự phòng', await txt(g, '#searchResults'));
    ok(!g.errors.length, 'không có lỗi JavaScript', g.errors);
    await G.ctx.close();
  }

  section('3. Xe');
  await p.click('.tab[data-tab="vehicles"]');
  const v0 = await count(p, '#vehicleList .item');
  await p.click('#btnAddVehicle');
  ok((await count(p, '#vehicleList .item')) === v0 + 1, 'thêm loại xe');
  await p.fill('#vehicleList .item:last-child [data-f="count"]', '4');
  ok((await txt(p, '#cntVehicles')) === '9', 'số xe trên tab cập nhật (3+2+4)', await txt(p, '#cntVehicles'));
  await p.click('#vehicleList .item:last-child [data-act="del"]');
  ok((await count(p, '#vehicleList .item')) === v0, 'xoá loại xe');

  section('4. Cài đặt');
  await p.click('.tab[data-tab="settings"]');
  await p.fill('#setTime', '99'); await p.press('#setTime', 'Tab');
  ok((await p.inputValue('#setTime')) === '60', 'thời gian tính tối đa 60 giây');
  await p.fill('#setTime', '2'); await p.press('#setTime', 'Tab');
  await p.fill('#setRoadFactor', '0.5'); await p.press('#setRoadFactor', 'Tab');
  ok(Number(await p.inputValue('#setRoadFactor')) >= 1, 'hệ số đường bộ không nhỏ hơn 1', await p.inputValue('#setRoadFactor'));
  await p.fill('#setRoadFactor', '1.35'); await p.press('#setRoadFactor', 'Tab');
  ok((await txt(p, '#syncInfo')).includes('máy chủ'), 'Cài đặt ghi rõ dữ liệu lưu trên máy chủ');

  section('5. Tối ưu và kết quả');
  const h0 = Number(await txt(p, '#cntHistory'));
  await p.click('#btnSolve');
  await p.waitForSelector('.route', { timeout: 15000 });
  ok((await count(p, '.route')) >= 1, 'có chuyến xe');
  const stops = await p.$$eval('.route .stops li', (l) => l.length);
  ok(stops === 3, 'mọi đơn đều được xếp (3 điểm)', stops);
  ok((await txt(p, '.kpi.main .v')).includes('đ'), 'hiện tổng chi phí');
  await p.click('.route');
  ok((await count(p, '.route.sel')) === 1, 'chạm chuyến → chọn chuyến');
  const href = await p.getAttribute('.route-actions a', 'href');
  ok(href && href.startsWith('https://www.google.com/maps/dir/') && href.includes('origin='), 'link Google Maps trên máy tính có điểm xuất phát', href);
  await p.click('[data-copy="0"]');
  await p.waitForTimeout(300);
  const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  ok(clip.includes('Chuyến 1') && clip.includes('google.com/maps'), 'Sao chép cho tài xế có nội dung + link', clip.slice(0, 80));
  ok(await p.waitForFunction((n) => Number(document.querySelector('#cntHistory').textContent) === n + 1, h0, { timeout: 5000 }).then(() => true, () => false), 'lịch sử ghi lần tối ưu');

  section('6. Lỗi đầu vào khi tối ưu');
  await menu(p, 'sample');
  await p.click('.tab[data-tab="orders"]');
  await p.fill('#orderList .item:nth-child(1) [data-f="weight"]', '99999');
  await p.click('#btnSolve');
  await p.waitForSelector('#resultBody .warn, #resultBody .route', { timeout: 15000 });
  ok((await txt(p, '#resultBody')).includes('Không xe nào chở được'), 'đơn quá nặng → cảnh báo rõ ràng', (await txt(p, '#resultBody')).slice(0, 120));
  await p.click('.tab[data-tab="orders"]');
  await p.fill('#orderList .item:nth-child(1) [data-f="weight"]', '420');

  section('6b. Bật/tắt xe');
  await p.click('.tab[data-tab="vehicles"]');
  await p.fill('#vehicleList .item:nth-child(1) [data-f="count"]', '10');
  await p.uncheck('#vehicleList .item:nth-child(2) [data-act="active"]');
  ok(await p.$eval('#vehicleList .item:nth-child(2)', (e) => e.classList.contains('off')), 'tắt xe → mục xe mờ đi, ghi "Tắt"');
  ok((await txt(p, '#cntVehicles')) === '10', 'số xe trên tab chỉ đếm xe đang hoạt động', await txt(p, '#cntVehicles'));
  await p.click('#btnSolve');
  await p.waitForSelector('.route', { timeout: 15000 });
  const names = await p.$$eval('.route', (l) => l.map((e) => e.textContent));
  ok(names.length > 0 && names.every((t) => t.includes('1.5 tấn') && !t.includes('3.5 tấn')), 'tối ưu không dùng xe đã tắt', names.map((t) => t.slice(0, 40)));
  await p.click('.tab[data-tab="vehicles"]');
  await p.uncheck('#vehicleList .item:nth-child(1) [data-act="active"]');
  await p.click('#btnSolve');
  await p.waitForTimeout(300);
  ok((await txt(p, '#toast')).includes('Tất cả xe đang tắt'), 'tắt hết xe → nhắc bật ít nhất 1 xe');
  await p.reload();
  ok(await waitSync(p), 'tải lại');
  await p.click('.tab[data-tab="vehicles"]');
  ok((await p.$$eval('#vehicleList [data-act="active"]', (l) => l.map((i) => i.checked))).join() === 'false,false', 'trạng thái bật/tắt được lưu');
  await p.check('#vehicleList .item:nth-child(1) [data-act="active"]');
  await p.check('#vehicleList .item:nth-child(2) [data-act="active"]');
  await p.fill('#vehicleList .item:nth-child(1) [data-f="count"]', '3');
  ok((await txt(p, '#cntVehicles')) === '5', 'bật lại → đếm lại đủ xe');

  section('7. Danh bạ điểm giao');
  await p.click('.tab[data-tab="orders"]');
  await p.click('#orderList .item:nth-child(1) [data-act="place"]');
  await p.click('#orderList .item:nth-child(2) [data-act="place"]');
  ok((await txt(p, '#btnPlaces')).includes('(2)'), 'lưu 2 điểm vào danh bạ');
  ok((await p.$eval('#orderList .item:nth-child(1) [data-act="place"]', (e) => e.textContent)) === '★', 'đơn đã lưu hiện ★');
  await menu(p, 'clearOrders');
  await p.click('#btnPlaces');
  ok((await count(p, '.place-row')) === 2, 'mở danh bạ thấy 2 điểm');
  await p.fill('#placesFilter', 'Q.3');
  ok((await count(p, '.place-row')) === 1, 'lọc danh bạ theo tên');
  await p.fill('#placesFilter', '');
  await p.click('.place-row:nth-child(1) input');
  await p.click('.place-row:nth-child(2) input');
  await p.click('#placesAdd');
  ok((await txt(p, '#cntOrders')) === '2', 'thêm 2 đơn từ danh bạ');
  await p.click('#btnPlaces');
  ok((await p.$$eval('.place-row input', (l) => l.every((i) => i.disabled))), 'điểm đã có trong đơn bị khoá chọn');
  await p.click('.place-row:nth-child(1) [data-act="del"]');
  ok((await count(p, '.place-row')) === 1, 'xoá điểm khỏi danh bạ');
  const left = await p.$eval('.place-row', (e) => e.textContent.trim());
  await p.click('#placesClose');
  await p.fill('#searchInput', left.split(' ')[0]);
  await p.waitForSelector('#searchResults li[data-p]').catch(() => null);
  ok((await count(p, '#searchResults li[data-p]')) >= 1, 'ô tìm kiếm gợi ý điểm trong danh bạ');
  await p.keyboard.press('Escape');
  await p.click('.tab[data-tab="orders"]');

  section('8. Xuất / nhập file');
  await menu(p, 'sample');
  const [dl] = await Promise.all([p.waitForEvent('download'), menu(p, 'export')]);
  const file = path.join(os.tmpdir(), 'xepxe-export.json');
  await dl.saveAs(file);
  const exp = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(exp.orders.length === 16 && Array.isArray(exp.places), 'xuất file có đơn và danh bạ');
  await menu(p, 'clearOrders');
  await p.setInputFiles('#fileInput', file);
  await p.waitForFunction(() => document.querySelector('#cntOrders').textContent === '16');
  ok(true, 'nhập lại file → 16 đơn');
  const bad = path.join(os.tmpdir(), 'xepxe-bad.json');
  fs.writeFileSync(bad, '{"x":1}');
  await p.setInputFiles('#fileInput', bad);
  await p.waitForTimeout(300);
  ok((await txt(p, '#toast')).includes('Không đọc được file'), 'file sai định dạng → báo lỗi, không mất dữ liệu');
  ok((await txt(p, '#cntOrders')) === '16', 'dữ liệu giữ nguyên sau file lỗi');

  section('9. Lịch sử');
  await p.click('#btnSolve');
  await p.waitForSelector('.route', { timeout: 15000 });
  const h1 = Number(await txt(p, '#cntHistory'));
  await p.click('#btnSolve');
  await p.waitForTimeout(3000);
  ok(Number(await txt(p, '#cntHistory')) === h1, 'tối ưu lại trong 15 phút không tạo mục mới');
  await p.click('.tab[data-tab="history"]');
  ok((await count(p, '.hist')) === h1, 'tab Lịch sử liệt kê các lần');
  await menu(p, 'clearOrders');
  await p.click('.tab[data-tab="history"]');
  await p.click('.hist:first-child [data-act="open"]');
  await p.waitForFunction(() => document.querySelector('#cntOrders').textContent === '16');
  ok((await count(p, '.route')) > 0, 'mở lại lần xếp → có đơn và kết quả');
  await p.click('.tab[data-tab="history"]');
  await p.click('.hist:last-child [data-act="del"]');
  ok(Number(await txt(p, '#cntHistory')) === h1 - 1, 'xoá một lần khỏi lịch sử');
  ok(await waitSync(p), 'đồng bộ xong');
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'desktop.png') });

  section('10. Điện thoại: dữ liệu từ máy chủ, bố cục, Google Maps cho tài xế');
  const B = await newPage(browser, { ...devices['iPhone 13'] });
  const q = B.page;
  await q.goto(BASE);
  ok(await waitSync(q), 'điện thoại kết nối máy chủ');
  await q.waitForTimeout(500);
  ok((await txt(q, '#cntOrders')) === '16', 'điện thoại thấy 16 đơn từ máy tính', await txt(q, '#cntOrders'));
  ok((await txt(q, '#cntHistory')) === String(h1 - 1), 'điện thoại thấy lịch sử', await txt(q, '#cntHistory'));
  const overflow = await q.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(overflow <= 0, 'không bị tràn ngang trên điện thoại', overflow);
  const mapBox = await (await q.$('#map')).boundingBox();
  const panelBox = await (await q.$('.panel')).boundingBox();
  ok(mapBox.y < panelBox.y && mapBox.height > 150, 'bản đồ ở trên, danh sách ở dưới', { mapBox, panelBox });
  // Khung dưới (bottom sheet): kéo xuống thu gọn, kéo lên mở rộng, chạm thanh nắm / tab để mở lại
  const mapH = () => q.$eval('.map-wrap', (e) => e.offsetHeight);
  const sheetDrag = async (dy) => {
    const hb = await (await q.$('#sheetHandle')).boundingBox();
    const x = hb.x + hb.width / 2, y = hb.y + hb.height / 2;
    await q.mouse.move(x, y); await q.mouse.down();
    for (let i = 1; i <= 8; i++) { await q.mouse.move(x, y + (dy * i) / 8); await q.waitForTimeout(40); }
    await q.mouse.up(); await q.waitForTimeout(400);
  };
  const sheetH0 = await mapH();
  await sheetDrag(250);
  const solveBox = await (await q.$('#btnSolve')).boundingBox();
  const vh = await q.evaluate(() => innerHeight);
  ok((await mapH()) > sheetH0 + 150 && solveBox.y + solveBox.height <= vh, 'kéo khung xuống → bản đồ rộng, vẫn thấy nút Tối ưu', { sheetH0, h: await mapH(), solveBox, vh });
  ok(await q.$eval('#orderList', (e) => !e.offsetParent), 'thu gọn → ẩn danh sách');
  await sheetDrag(-500);
  ok((await mapH()) < sheetH0 - 100, 'kéo khung lên → mở rộng', await mapH());
  await q.click('#sheetHandle'); await q.waitForTimeout(400);
  ok((await mapH()) > sheetH0 + 150, 'chạm thanh nắm → thu gọn', await mapH());
  const peekH = await q.$eval('.panel', (e) => e.getBoundingClientRect().height);
  ok(peekH <= 80 && (await q.$eval('.tabs', (e) => !e.offsetParent)), 'thu gọn → chỉ còn một dải mỏng (tóm tắt + nút Tối ưu)', peekH);
  ok((await txt(q, '#sheetPeek')).startsWith('16 đơn'), 'dải thu gọn hiện số đơn', await txt(q, '#sheetPeek'));
  await q.click('#sheetPeek'); await q.waitForTimeout(400);
  ok(Math.abs((await mapH()) - sheetH0) < 4, 'chạm dòng tóm tắt → mở lại nấc vừa', await mapH());
  const fs16 = await q.$eval('#orderList input[data-f="weight"]', (e) => parseFloat(getComputedStyle(e).fontSize));
  ok(fs16 >= 16, 'ô nhập ≥16px để iPhone không tự phóng to', fs16);
  await q.click('.tab[data-tab="result"]');
  const qhref = await q.getAttribute('.route-actions a', 'href');
  ok(qhref && !qhref.includes('origin='), 'link Google Maps trên điện thoại bỏ điểm xuất phát (có nút Start)', qhref);
  ok((await q.$$eval('.route:first-child .route-actions a', (l) => l.length)) >= 1, 'chuyến dài chia đoạn ≤3 điểm dừng');
  if (SHOTS) await q.screenshot({ path: path.join(SHOTS, 'phone.png') });

  section('11. Hai thiết bị sửa cùng lúc');
  await q.click('.tab[data-tab="vehicles"]');
  await q.click('#btnAddVehicle');
  ok(await waitSync(q), 'điện thoại lưu thay đổi');
  await p.reload();
  ok(await waitSync(p), 'máy tính tải lại');
  await p.waitForTimeout(500);
  ok((await count(p, '#vehicleList .item')) === v0 + 1, 'máy tính thấy xe điện thoại vừa thêm');
  await A.ctx.setOffline(true);
  await menu(p, 'clearOrders');
  await p.waitForTimeout(2500);
  ok(await waitSync(p, 'offline'), 'mất mạng → báo ⚠, vẫn sửa được');
  await q.fill('#vehicleList .item:first-child input.name', 'Xe sửa trên điện thoại');
  ok(await waitSync(q), 'điện thoại lưu trong lúc máy tính mất mạng');
  p.onDialog = (d) => d.dismiss(); // chọn giữ bản trên máy tính
  await A.ctx.setOffline(false);
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  ok(await waitSync(p), 'có mạng lại → đồng bộ');
  p.onDialog = null;
  ok(p.dialogs.some((m) => m.includes('thiết bị khác')), 'hỏi khi xung đột');
  ok((await txt(p, '#cntOrders')) === '0', 'chọn giữ bản máy tính → đơn vẫn trống');
  await q.reload();
  ok(await waitSync(q), 'điện thoại tải lại');
  await q.waitForTimeout(500);
  ok((await txt(q, '#cntOrders')) === '0', 'điện thoại nhận bản máy tính đã ghi đè');

  section('12. Xoá toàn bộ dữ liệu');
  await menu(p, 'reset');
  ok((await txt(p, '#cntOrders')) === '0' && (await txt(p, '#depotLine')).includes('Chưa có kho'), 'xoá toàn bộ → về trạng thái đầu');
  ok(Number(await txt(p, '#cntHistory')) === h1 - 1, 'lịch sử vẫn giữ');
  ok(await waitSync(p), 'xoá được đồng bộ lên máy chủ');
  ok(!A.page.errors.length && !B.page.errors.length, 'không có lỗi JavaScript', [...A.page.errors, ...B.page.errors]);
  await A.ctx.close(); await B.ctx.close();

  // ------------------------------------------------------------------
  section('13. Bản tĩnh không máy chủ: lưu trên máy, tải lại vẫn còn');
  const C = await newPage(browser, { viewport: { width: 1280, height: 800 } }, { blockOsm: true });
  const r = C.page;
  await r.goto(STATIC);
  await r.waitForTimeout(1500);
  ok(await r.$eval('#syncStatus', (e) => e.hidden), 'không có máy chủ → ẩn biểu tượng đồng bộ');
  await r.fill('#searchInput', 'Bến Thành');
  await r.waitForSelector('#searchResults li[data-i]', { timeout: 5000 }).catch(() => null);
  ok((await txt(r, '#searchResults')).includes('Chợ Bến Thành, Lê Lợi, Quận 1'), 'Nominatim bị chặn → tìm địa chỉ qua Photon', await txt(r, '#searchResults'));
  ok((await r.evaluate(() => localStorage.getItem('xepxe.geocoder'))) === 'photon', 'nhớ dùng Photon trên máy này');
  await r.click('#searchResults li[data-i="0"]');
  ok((await txt(r, '#depotLine')).includes('Chợ Bến Thành'), 'chọn kết quả Photon → đặt kho');
  await menu(r, 'sample');
  await r.click('#btnSolve');
  await r.waitForSelector('.route', { timeout: 15000 });
  await r.waitForTimeout(500);
  await r.reload();
  await r.waitForTimeout(800);
  ok((await txt(r, '#cntOrders')) === '16', 'tải lại vẫn còn đơn');
  ok((await count(r, '.route')) > 0, 'tải lại vẫn còn kết quả');
  ok((await txt(r, '#cntHistory')) === '1', 'lịch sử lưu trên máy');
  await r.waitForSelector('img.leaflet-tile', { timeout: 15000 }).catch(() => null);
  await r.waitForTimeout(1500);
  const host = await r.$eval('img.leaflet-tile', (i) => new URL(i.src).hostname).catch(() => 'none');
  ok(host === 'server.arcgisonline.com', 'OpenFreeMap và OSM bị chặn → tự dùng nền Esri', host);
  ok(!r.errors.length, 'không có lỗi JavaScript', r.errors);
  await C.ctx.close();

  section('14. Chế độ tối, service worker, mở khi mất mạng');
  const D = await newPage(browser, { colorScheme: 'dark', serviceWorkers: 'allow' });
  const s = D.page;
  await s.goto(STATIC);
  const bg = await s.$eval('body', (e) => getComputedStyle(e).backgroundColor);
  ok(bg !== 'rgb(255, 255, 255)' && bg !== 'rgb(245, 246, 244)', 'chế độ tối đổi màu nền', bg);
  await s.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => null);
  if (!(await s.evaluate(() => !!navigator.serviceWorker.controller))) { await s.reload(); await s.waitForTimeout(1000); }
  ok(await s.evaluate(() => !!navigator.serviceWorker.controller), 'service worker hoạt động');
  await D.ctx.setOffline(true);
  await s.reload().catch(() => null);
  ok((await s.title()) === 'Xếp Xe Tối Ưu', 'mất mạng vẫn mở được app');
  await D.ctx.close();

  await browser.close();
  console.log(`\n${passes} đạt, ${failures} lỗi`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
