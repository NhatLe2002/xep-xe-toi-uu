/* Xếp Xe Tối Ưu — giao diện */
(function () {
  'use strict';

  const STORE_KEY = 'xepxe.v1';
  const COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#0f9d9a', '#c71585', '#808000', '#9a6324', '#000075', '#e6a100', '#2f4f4f'];

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const vnd = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('vi-VN') + ' đ' : '—');
  const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toLocaleString('vi-VN', { maximumFractionDigits: d }) : '—');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------- State ----------------
  const defaultState = () => ({
    depot: null,
    orders: [],
    vehicles: [
      { id: uid(), name: 'Xe tải 1.5 tấn', capacityKg: 1500, capacityM3: 8, fixedCost: 400000, costPerKm: 7000, count: 3, maxKm: '' },
      { id: uid(), name: 'Xe tải 3.5 tấn', capacityKg: 3500, capacityM3: 16, fixedCost: 700000, costPerKm: 10000, count: 2, maxKm: '' },
    ],
    settings: { roadFactor: 1.35, returnToDepot: true, timeLimitSec: 3 },
    places: [], // danh bạ điểm giao dùng lại được: {id, name, lat, lng, weight, volume}
    result: null,
  });
  // Chuẩn hoá dữ liệu đọc từ máy / máy chủ / file
  function normalize(s) {
    const d = defaultState();
    return Object.assign(d, s, {
      settings: Object.assign(d.settings, (s && s.settings) || {}),
      places: Array.isArray(s && s.places) ? s.places : [],
      orders: Array.isArray(s && s.orders) ? s.orders : [],
      vehicles: Array.isArray(s && s.vehicles) ? s.vehicles : d.vehicles,
    });
  }
  // Phần dữ liệu được đồng bộ lên máy chủ
  const syncData = () => ({ depot: state.depot, orders: state.orders, vehicles: state.vehicles, settings: state.settings, places: state.places, result: state.result });

  let state = load() || defaultState();
  let mode = 'order';
  let selectedRoute = -1;

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      return normalize(JSON.parse(raw));
    } catch (e) {
      return null;
    }
  }
  let saveTimer;
  function saveLocal() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* bộ nhớ không khả dụng */ }
    }, 200);
  }
  // Lưu trên máy ngay, rồi đồng bộ lên máy chủ (nếu có)
  function save() {
    saveLocal();
    if (window.XSync) XSync.markDirty();
  }
  function invalidateResult() {
    if (state.result) {
      state.result = null;
      selectedRoute = -1;
      renderResult();
      drawRoutes();
      refreshMarkers();
    }
  }

  function toast(msg, ms = 2400) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), ms);
  }

  // ---------------- Map ----------------
  const map = L.map('map', { zoomControl: true }).setView([16.0, 106.5], 6);
  // ---------------- Nền bản đồ ----------------
  // Mặc định: bản đồ vector OpenFreeMap (dữ liệu OpenStreetMap, miễn phí, không cần khoá API), nhìn gần giống
  // Google Maps và zoom mượt. Nếu máy không hỗ trợ WebGL hoặc không tải được thì dùng ảnh ô (raster):
  // thử lần lượt các máy chủ miễn phí (một số mạng chặn tile.openstreetmap.org) và nhớ máy chủ dùng được.
  // Người dùng đổi nền bằng nút lớp bản đồ ở góc phải dưới; lựa chọn lưu trên máy này.
  const BASE_KEY = 'xepxe.base';
  const TILE_KEY = 'xepxe.tiles3';
  const VECTOR_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
  const VECTOR_LIBS = [
    ['css', 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.css'],
    ['js', 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.js'],
    ['js', 'https://cdn.jsdelivr.net/npm/@maplibre/maplibre-gl-leaflet@0.0.22/leaflet-maplibre-gl.min.js'],
  ];
  const TILES = [
    ['osm', 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }],
    // Esri tải nhanh gấp ~2 lần openstreetmap.de khi đo từ Việt Nam (máy chủ CDN toàn cầu)
    ['esri', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Tiles &copy; Esri' }],
    ['osmde', 'https://tile.openstreetmap.de/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }],
  ];
  const SAT = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Ảnh vệ tinh &copy; Esri' }];
  const SAT_LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
  // Mượt hơn khi zoom/kéo: giữ thêm ô quanh khung nhìn, không tải ô trung gian trong lúc đang zoom
  const TILE_OPTS = { keepBuffer: 4, updateWhenZooming: false, updateWhenIdle: true };
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } };

  let baseLayer = null; // lớp nền đang hiện
  let baseName = ['vector', 'street', 'sat'].includes(lsGet(BASE_KEY)) ? lsGet(BASE_KEY) : 'vector';
  let baseToken = 0; // tăng mỗi lần đổi nền, để bỏ kết quả tải chậm của lần trước
  function clearBase() { if (baseLayer) { map.removeLayer(baseLayer); baseLayer = null; } }

  // Ảnh ô với chuỗi dự phòng
  let tileIdx = Math.max(0, TILES.findIndex((t) => t[0] === lsGet(TILE_KEY)));
  function useTiles(idx, token) {
    tileIdx = idx;
    clearBase();
    const layer = L.tileLayer(TILES[idx][1], Object.assign({}, TILE_OPTS, TILES[idx][2])).addTo(map);
    baseLayer = layer;
    if (idx >= TILES.length - 1) return;
    let ok = 0, fail = 0;
    layer.on('tileload', () => { ok++; });
    layer.on('tileerror', () => {
      fail++;
      // Chỉ đổi khi có mạng mà không tải được ô nào (mất mạng thì không đổi)
      if (!ok && fail >= 3 && navigator.onLine && token === baseToken && baseLayer === layer) {
        lsSet(TILE_KEY, TILES[idx + 1][0]);
        useTiles(idx + 1, token);
      }
    });
  }

  // Tải thư viện bản đồ vector khi cần (không làm chậm lúc mở app nếu dùng nền khác)
  let vectorLibs = null;
  function loadVectorLibs() {
    if (vectorLibs) return vectorLibs;
    vectorLibs = VECTOR_LIBS.reduce((p, [kind, url]) => p.then(() => new Promise((res, rej) => {
      const el = document.createElement(kind === 'css' ? 'link' : 'script');
      if (kind === 'css') { el.rel = 'stylesheet'; el.href = url; } else { el.src = url; }
      el.onload = res; el.onerror = () => rej(new Error('Không tải được ' + url));
      document.head.appendChild(el);
    })), Promise.resolve());
    vectorLibs.catch(() => { vectorLibs = null; });
    return vectorLibs;
  }
  const hasWebGL = () => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } };

  function useVector(token) {
    if (!hasWebGL()) return useTiles(tileIdx, token);
    const fallback = () => { if (token === baseToken) useTiles(tileIdx, token); };
    // Tải kiểu bản đồ trước rồi sửa nhãn: dùng tên gốc tiếng Việt (name) thay cho tên Latin/tiếng Anh
    // ("Lê Lợi" thay vì "Le Loi Boulevard"); chỉ đổi các nhãn tên, giữ số hiệu đường.
    // Ưu tiên tên tiếng Việt (name:vi); không có thì tên gốc nếu là chữ Latin, còn chữ Lào/Thái/Trung… thì tên Latin
    const VI_LABEL = ['coalesce', ['get', 'name:vi'], ['case', ['has', 'name:nonlatin'], ['get', 'name:latin'], ['coalesce', ['get', 'name'], ['get', 'name:latin']]]];
    const styleP = fetch(VECTOR_STYLE).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then((st) => {
      for (const l of st.layers || []) {
        const tf = l.layout && l.layout['text-field'];
        if (l.type === 'symbol' && tf && JSON.stringify(tf).includes('name')) l.layout['text-field'] = VI_LABEL;
      }
      return st;
    });
    Promise.all([loadVectorLibs(), styleP]).then(([, style]) => {
      if (token !== baseToken) return;
      if (!window.maplibregl || !L.maplibreGL) return fallback();
      clearBase();
      const layer = L.maplibreGL({
        style,
        attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> &copy; OpenStreetMap',
      }).addTo(map);
      baseLayer = layer;
      const gl = layer.getMaplibreMap();
      let loaded = false;
      gl.once('load', () => { loaded = true; });
      // Không tải được bản đồ trong 12 giây (mạng chặn, máy chủ lỗi) → dùng ảnh ô
      setTimeout(() => { if (!loaded && baseLayer === layer && navigator.onLine) fallback(); }, 12000);
      gl.on('error', () => { if (!loaded && baseLayer === layer && navigator.onLine) fallback(); });
    }, fallback);
  }

  function setBase(name) {
    baseName = name;
    lsSet(BASE_KEY, name);
    const token = ++baseToken;
    if (name === 'vector') return useVector(token);
    if (name === 'sat') {
      clearBase();
      baseLayer = L.layerGroup([
        L.tileLayer(SAT[0], Object.assign({}, TILE_OPTS, SAT[1])),
        L.tileLayer(SAT_LABELS, Object.assign({}, TILE_OPTS, { maxZoom: 19 })),
      ]).addTo(map);
      return;
    }
    useTiles(tileIdx, token);
  }

  // Nút chọn nền bản đồ (góc phải dưới)
  const BaseControl = L.Control.extend({
    // Điện thoại: góc trên bên phải, dưới ô tìm địa chỉ (góc dưới đã có nút chế độ + khung kéo)
    options: { position: window.matchMedia('(max-width: 820px)').matches ? 'topright' : 'bottomright' },
    onAdd() {
      const box = L.DomUtil.create('div', 'leaflet-bar base-ctl');
      box.innerHTML = [['vector', 'Bản đồ', 'Bản đồ'], ['street', 'Đường phố (Esri)', 'Esri'], ['sat', 'Vệ tinh', 'Vệ tinh']]
        .map(([k, t, short]) => `<button type="button" data-base="${k}" title="Nền: ${t}"><span class="full">${t}</span><span class="short">${short}</span></button>`).join('');
      L.DomEvent.disableClickPropagation(box);
      const mark = () => box.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.base === baseName));
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-base]'); if (b && b.dataset.base !== baseName) { setBase(b.dataset.base); mark(); } });
      mark();
      return box;
    },
  });
  new BaseControl().addTo(map);
  setBase(baseName);

  const orderLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  let depotMarker = null;
  const orderMarkers = new Map();

  function depotIcon() {
    return L.divIcon({ className: '', html: '<div class="depot-pin">⌂</div>', iconSize: [28, 28], iconAnchor: [14, 14] });
  }
  function pinIcon(label, color) {
    return L.divIcon({
      className: '',
      html: `<div class="pin" style="--c:${color}"><span>${esc(label)}</span></div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 26],
    });
  }

  // Thông tin tuyến của từng đơn (sau khi tối ưu): {color, seq}
  function routeInfoByOrder() {
    const m = new Map();
    if (!state.result || !state.result.ok) return m;
    state.result.routes.forEach((r, ri) => r.stops.forEach((oid, k) => m.set(oid, { color: COLORS[ri % COLORS.length], seq: k + 1, ri })));
    return m;
  }

  function refreshMarkers() {
    // Kho
    if (state.depot) {
      if (!depotMarker) {
        depotMarker = L.marker([state.depot.lat, state.depot.lng], { icon: depotIcon(), draggable: true, zIndexOffset: 1000 })
          .addTo(map)
          .bindTooltip('Kho');
        depotMarker.on('dragend', (e) => {
          const p = e.target.getLatLng();
          state.depot.lat = p.lat; state.depot.lng = p.lng;
          save(); renderDepot(); invalidateResult();
        });
      } else depotMarker.setLatLng([state.depot.lat, state.depot.lng]);
    } else if (depotMarker) {
      map.removeLayer(depotMarker);
      depotMarker = null;
    }
    // Đơn
    const info = routeInfoByOrder();
    const seen = new Set();
    state.orders.forEach((o, idx) => {
      seen.add(o.id);
      const ri = info.get(o.id);
      const color = ri ? ri.color : '#1f6f5c';
      const label = ri ? ri.seq : idx + 1;
      const dim = selectedRoute >= 0 && (!ri || ri.ri !== selectedRoute);
      let mk = orderMarkers.get(o.id);
      if (!mk) {
        mk = L.marker([o.lat, o.lng], { draggable: true }).addTo(orderLayer);
        mk.on('dragend', (e) => {
          const p = e.target.getLatLng();
          const ord = state.orders.find((x) => x.id === o.id);
          if (ord) { ord.lat = p.lat; ord.lng = p.lng; save(); invalidateResult(); }
        });
        mk.on('click', () => { switchTab('orders'); flashOrder(o.id); });
        orderMarkers.set(o.id, mk);
      }
      mk.setLatLng([o.lat, o.lng]);
      mk.setIcon(pinIcon(label, color));
      mk.setOpacity(dim ? 0.3 : 1);
      mk.unbindTooltip().bindTooltip(`${esc(o.name)} · ${fmt(o.weight, 0)} kg`);
    });
    for (const [id, mk] of orderMarkers) {
      if (!seen.has(id)) { orderLayer.removeLayer(mk); orderMarkers.delete(id); }
    }
  }

  function drawRoutes() {
    routeLayer.clearLayers();
    const r = state.result;
    if (!r || !r.ok || !state.depot) return;
    const byId = new Map(state.orders.map((o) => [o.id, o]));
    r.routes.forEach((route, ri) => {
      const pts = [[state.depot.lat, state.depot.lng]];
      route.stops.forEach((id) => { const o = byId.get(id); if (o) pts.push([o.lat, o.lng]); });
      if (state.settings.returnToDepot) pts.push([state.depot.lat, state.depot.lng]);
      const sel = selectedRoute === ri;
      const dim = selectedRoute >= 0 && !sel;
      L.polyline(pts, {
        color: COLORS[ri % COLORS.length],
        weight: sel ? 6 : 4,
        opacity: dim ? 0.15 : 0.85,
        dashArray: route.assigned ? null : '6 6',
      }).addTo(routeLayer).on('click', () => selectRoute(ri));
    });
  }

  // Bản đồ cần biết kích thước khung khi bố cục đổi (xoay điện thoại, đổi cỡ cửa sổ)
  if ('ResizeObserver' in window) new ResizeObserver(() => map.invalidateSize()).observe(map.getContainer());

  function fitAll() {
    map.invalidateSize();
    const pts = state.orders.map((o) => [o.lat, o.lng]);
    if (state.depot) pts.push([state.depot.lat, state.depot.lng]);
    if (pts.length === 1) map.setView(pts[0], 14);
    else if (pts.length) map.fitBounds(pts, { padding: [40, 40] });
  }

  map.on('click', (e) => {
    if (mode === 'depot') {
      setDepot(e.latlng.lat, e.latlng.lng);
    } else if (mode === 'order') {
      addOrder(e.latlng.lat, e.latlng.lng);
    }
  });

  function setDepot(lat, lng, name) {
    state.depot = { lat, lng, name: name || (state.depot && state.depot.name) || 'Kho' };
    save(); renderDepot(); refreshMarkers(); invalidateResult();
    toast('Đã đặt vị trí kho');
    setMode('order');
  }

  function addOrder(lat, lng, name) {
    const o = { id: uid(), name: name || `Đơn ${state.orders.length + 1}`, lat, lng, weight: 100, volume: 0.5 };
    state.orders.push(o);
    save(); renderOrders(); refreshMarkers(); invalidateResult();
    switchTab('orders');
    flashOrder(o.id, true);
  }

  // ---------------- Mode ----------------
  function setMode(m) {
    mode = m;
    $$('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    map.getContainer().style.cursor = m === 'none' ? '' : 'crosshair';
  }
  $$('.seg-btn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // Dòng tóm tắt ở khung thu gọn: "3 đơn · 6 xe · 1.234.000 đ"
  function updatePeek() {
    const el = $('#sheetPeek');
    if (!el) return;
    const r = state.result && state.result.ok ? state.result : null;
    el.innerHTML = `<b>${state.orders.length} đơn</b> · ${$('#cntVehicles').textContent} xe` + (r ? ` · <b>${vnd(r.totalCost)}</b>` : '');
  }

  // ---------------- Khung dưới vuốt lên/xuống (điện thoại) ----------------
  // Kéo thanh nắm hoặc dải tab: lên = mở rộng, xuống = thu gọn (còn tab + nút Tối ưu) để xem bản đồ.
  // Chạm thanh nắm: thu gọn ↔ vừa. Chỉ đổi chiều cao hàng bản đồ (--map-h), ResizeObserver lo phần Leaflet.
  const sheet = (() => {
    const layout = $('.layout');
    const handle = $('#sheetHandle');
    const tabs = $('.tabs');
    const mapWrap = $('.map-wrap');
    const mq = window.matchMedia('(max-width: 820px)');
    const ORDER = ['expanded', 'mid', 'collapsed']; // bản đồ thấp → cao
    const LIFT = 14; // .panel có margin-top: -14px (bo góc đè lên bản đồ)
    const api = { state: 'mid', set };
    const footer = $('.panel-footer');
    const peek = $('#sheetPeek');
    // Đo cả hai kiểu khung: đủ (thanh nắm + tab + nút Tối ưu) và mỏng (thu gọn: thanh nắm + một dòng)
    function heights() {
      const H = layout.clientHeight;
      const was = layout.classList.contains('sheet-collapsed');
      layout.classList.add('sheet-collapsed');
      const thin = handle.offsetHeight + footer.offsetHeight - LIFT;
      layout.classList.remove('sheet-collapsed');
      const full = handle.offsetHeight + tabs.offsetHeight + footer.offsetHeight - LIFT;
      layout.classList.toggle('sheet-collapsed', was);
      const mid = Math.round(H * 0.42);
      return {
        expanded: Math.min(mid, Math.max(72, Math.round(H * 0.12))), mid,
        collapsed: Math.max(mid, H - thin),
        fullMin: Math.max(mid, H - full), // kéo quá mức này thì chuyển sang khung mỏng
      };
    }
    function apply(px, anim) {
      layout.classList.toggle('sheet-anim', !!anim);
      layout.style.setProperty('--map-h', px + 'px');
    }
    function set(st, anim = true) {
      api.state = st;
      layout.classList.toggle('sheet-collapsed', st === 'collapsed');
      if (st === 'collapsed') updatePeek();
      handle.setAttribute('aria-expanded', String(st !== 'collapsed'));
      if (mq.matches) apply(heights()[st], anim);
      else layout.style.setProperty('--map-h', '');
    }
    let drag = null;
    function down(e) {
      if (!mq.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
      drag = { id: e.pointerId, el: e.currentTarget, x0: e.clientX, y0: e.clientY, h0: mapWrap.offsetHeight, h: heights(), moved: false, t: [] };
    }
    function move(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x0;
      const dy = e.clientY - drag.y0;
      if (!drag.moved) {
        // Trên dải tab, vuốt ngang là cuộn tab: chỉ bắt khi vuốt dọc rõ ràng
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) && drag.el !== handle) { drag = null; return; }
        if (Math.abs(dy) < 8) return;
        drag.moved = true;
        try { drag.el.setPointerCapture(e.pointerId); } catch (_) { /* bỏ qua */ }
      }
      const h = drag.h;
      const px = Math.min(h.collapsed, Math.max(h.expanded, drag.h0 + dy));
      // Gần đáy thì đổi sang khung mỏng để nút Tối ưu không bị đẩy ra khỏi màn hình
      const thin = px > h.fullMin - 20;
      if (thin && !layout.classList.contains('sheet-collapsed')) updatePeek();
      layout.classList.toggle('sheet-collapsed', thin);
      apply(px, false);
      drag.t.push([e.timeStamp, e.clientY]);
      if (drag.t.length > 5) drag.t.shift();
      e.preventDefault();
    }
    function up(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (!d.moved) return;
      d.el.dataset.dragged = '1'; // bỏ cú click trình duyệt gửi ngay sau khi thả tay
      setTimeout(() => { d.el.dataset.dragged = ''; }, 0);
      const cur = mapWrap.offsetHeight;
      const h = d.h;
      const a = d.t[0];
      const b = d.t[d.t.length - 1];
      const v = a && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0; // px/ms, dương = kéo xuống
      let st;
      if (v > 0.4) st = ORDER.find((k) => h[k] > cur + 1) || 'collapsed'; // vuốt nhanh xuống → nấc kế tiếp
      else if (v < -0.4) st = [...ORDER].reverse().find((k) => h[k] < cur - 1) || 'expanded';
      else st = ORDER.reduce((best, k) => (Math.abs(h[k] - cur) < Math.abs(h[best] - cur) ? k : best), 'mid');
      set(st);
    }
    // Theo dõi cả cửa sổ: chuột (cửa sổ máy tính thu hẹp) ra khỏi thanh nắm vẫn kéo tiếp được
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    for (const el of [handle, tabs, peek]) {
      el.addEventListener('pointerdown', down);
      el.addEventListener('click', (e) => { if (el.dataset.dragged) { e.stopPropagation(); e.preventDefault(); } }, true);
    }
    handle.addEventListener('click', () => set(api.state === 'collapsed' ? 'mid' : 'collapsed'));
    peek.addEventListener('click', () => set('mid'));
    // Danh sách kết quả tìm địa chỉ cần chỗ hiện: đang mở rộng thì hạ khung xuống nấc vừa
    $('#searchInput').addEventListener('focus', () => { if (api.state === 'expanded') set('mid'); });
    // Xoay máy / đổi cỡ cửa sổ: tính lại theo nấc đang chọn
    window.addEventListener('resize', () => { if (!drag) set(api.state, false); });
    set('mid', false);
    return api;
  })();

  // ---------------- Tabs ----------------
  function switchTab(name, open) {
    const changed = $('#tab-' + name).hidden;
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    $$('.tab-body').forEach((b) => (b.hidden = b.id !== 'tab-' + name));
    // Khung dưới đang thu gọn: mở ra khi sang tab khác (vd. xong Tối ưu → Kết quả) hoặc khi chạm tab.
    // Thêm đơn trên bản đồ vẫn ở tab Đơn hàng nên khung giữ nguyên thu gọn.
    if (sheet.state === 'collapsed' && (changed || open)) sheet.set('mid');
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab, true)));

  // ---------------- Orders tab ----------------
  function renderDepot() {
    const el = $('#depotLine');
    if (state.depot) {
      el.innerHTML = `<span class="dot"></span><span style="flex:1"><b>${esc(state.depot.name || 'Kho')}</b><br><small>${state.depot.lat.toFixed(5)}, ${state.depot.lng.toFixed(5)}</small></span><button class="btn" id="btnMoveDepot">Đổi</button>`;
    } else {
      el.innerHTML = `<span class="dot"></span><span style="flex:1">Chưa có kho — chạm bản đồ, tìm địa chỉ, hoặc dùng vị trí hiện tại</span><button class="btn primary" id="btnMoveDepot">Đặt kho</button>`;
    }
    el.insertAdjacentHTML('beforeend', '<button class="btn" id="btnGeoDepot" title="Đặt kho tại vị trí hiện tại">📍</button>');
    $('#btnMoveDepot').onclick = () => { setMode('depot'); toast('Chạm lên bản đồ hoặc tìm địa chỉ để đặt kho'); };
    $('#btnGeoDepot').onclick = () => {
      if (!navigator.geolocation) { toast('Thiết bị không hỗ trợ định vị'); return; }
      toast('Đang lấy vị trí…');
      navigator.geolocation.getCurrentPosition(
        (pos) => { map.setView([pos.coords.latitude, pos.coords.longitude], 16); setDepot(pos.coords.latitude, pos.coords.longitude, 'Kho (vị trí hiện tại)'); },
        (err) => toast(err.code === 1 ? 'Bạn chưa cho phép truy cập vị trí' : 'Không lấy được vị trí'),
        { enableHighAccuracy: true, timeout: 15000 }
      );
    };
  }

  function renderOrderTotals() {
    const w = state.orders.reduce((s, o) => s + (Number(o.weight) || 0), 0);
    const v = state.orders.reduce((s, o) => s + (Number(o.volume) || 0), 0);
    $('#orderTotals').innerHTML = state.orders.length
      ? `<span>Tổng: <b>${state.orders.length}</b> đơn</span><span><b>${fmt(w, 0)}</b> kg</span><span><b>${fmt(v, 2)}</b> m³</span>`
      : '';
    $('#cntOrders').textContent = state.orders.length;
    updatePeek();
  }

  function renderOrders() {
    renderOrderTotals();
    const ul = $('#orderList');
    if (!state.orders.length) {
      ul.innerHTML = '<li class="hint">Chưa có đơn nào.</li>';
      return;
    }
    ul.innerHTML = state.orders
      .map(
        (o, i) => `<li class="item" data-id="${o.id}">
        <div class="item-head">
          <span class="num">${i + 1}</span>
          <input class="name" data-f="name" value="${esc(o.name)}" aria-label="Tên đơn" />
          <button class="icon-btn star${placeOf(o) ? ' on' : ''}" data-act="place" title="${placeOf(o) ? 'Đã có trong danh bạ (chạm để cập nhật)' : 'Lưu vào danh bạ điểm giao'}">${placeOf(o) ? '★' : '☆'}</button>
          <button class="icon-btn" data-act="locate" title="Xem trên bản đồ">◎</button>
          <button class="icon-btn" data-act="del" title="Xoá">✕</button>
        </div>
        <div class="grid-fields">
          <label>Khối lượng (kg)<input type="number" inputmode="decimal" min="0" data-f="weight" value="${esc(o.weight)}" /></label>
          <label>Thể tích (m³)<input type="number" inputmode="decimal" min="0" step="0.1" data-f="volume" value="${esc(o.volume)}" /></label>
        </div>
      </li>`
      )
      .join('');
  }

  $('#orderList').addEventListener('input', (e) => {
    const f = e.target.dataset.f;
    const li = e.target.closest('.item');
    if (!f || !li) return;
    const o = state.orders.find((x) => x.id === li.dataset.id);
    if (!o) return;
    o[f] = f === 'name' ? e.target.value : e.target.value === '' ? '' : Number(e.target.value);
    save(); renderOrderTotals();
    if (f !== 'name') invalidateResult();
    else refreshMarkers();
  });
  $('#orderList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    const li = e.target.closest('.item');
    if (!btn || !li) return;
    const id = li.dataset.id;
    if (btn.dataset.act === 'del') {
      state.orders = state.orders.filter((x) => x.id !== id);
      save(); renderOrders(); refreshMarkers(); invalidateResult();
    } else if (btn.dataset.act === 'place') {
      const o = state.orders.find((x) => x.id === id);
      if (o) savePlace(o);
    } else if (btn.dataset.act === 'locate') {
      const o = state.orders.find((x) => x.id === id);
      if (o) { map.setView([o.lat, o.lng], Math.max(map.getZoom(), 15)); orderMarkers.get(id)?.openTooltip(); }
    }
  });

  function flashOrder(id, focus) {
    const li = document.querySelector(`#orderList .item[data-id="${id}"]`);
    if (!li) return;
    li.scrollIntoView({ block: 'center', behavior: 'smooth' });
    li.classList.remove('flash'); void li.offsetWidth; li.classList.add('flash');
    if (focus) {
      const w = li.querySelector('[data-f="weight"]');
      // Trên điện thoại không tự mở bàn phím để không che bản đồ
      if (w && window.matchMedia('(min-width: 821px)').matches) { w.focus(); w.select(); }
    }
  }

  // ---------------- Danh bạ điểm giao ----------------
  const placeOf = (o) => (o.placeId && state.places.find((p) => p.id === o.placeId)) || null;
  function savePlace(o) {
    const fields = { name: o.name, lat: o.lat, lng: o.lng, weight: o.weight, volume: o.volume };
    let p = placeOf(o);
    if (p) { Object.assign(p, fields); toast('Đã cập nhật "' + o.name + '" trong danh bạ'); }
    else {
      p = Object.assign({ id: uid() }, fields);
      state.places.push(p);
      o.placeId = p.id;
      toast('Đã lưu "' + o.name + '" vào danh bạ');
    }
    save(); renderOrders(); renderPlacesBtn();
  }
  function renderPlacesBtn() {
    $('#btnPlaces').textContent = `+ Từ danh bạ (${state.places.length})`;
  }
  function orderFromPlace(p) {
    return { id: uid(), placeId: p.id, name: p.name, lat: p.lat, lng: p.lng, weight: p.weight === '' ? 100 : p.weight, volume: p.volume === '' ? 0.5 : p.volume };
  }
  function renderPlacesDialog() {
    const q = $('#placesFilter').value.trim().toLowerCase();
    const inOrders = new Set(state.orders.map((o) => o.placeId).filter(Boolean));
    const list = state.places.filter((p) => !q || p.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    $('#placesList').innerHTML = list.length
      ? list.map((p) => `<li class="place-row" data-id="${p.id}">
          <label><input type="checkbox" ${inOrders.has(p.id) ? 'disabled checked' : ''} />
          <span><b>${esc(p.name)}</b><small>${fmt(p.weight, 0)} kg · ${fmt(p.volume, 2)} m³${inOrders.has(p.id) ? ' · đã có trong đơn' : ''}</small></span></label>
          <button class="icon-btn" data-act="del" title="Xoá khỏi danh bạ">✕</button>
        </li>`).join('')
      : `<li class="hint">${state.places.length ? 'Không có điểm nào khớp.' : 'Danh bạ trống. Bấm ☆ ở một đơn để lưu điểm giao hay dùng.'}</li>`;
    updatePlacesAddBtn();
  }
  function updatePlacesAddBtn() {
    const n = $$('#placesList input[type=checkbox]:checked:not(:disabled)').length;
    const b = $('#placesAdd');
    b.disabled = !n;
    b.textContent = n ? `Thêm ${n} đơn` : 'Chọn điểm để thêm';
  }
  $('#btnPlaces').addEventListener('click', () => {
    $('#placesFilter').value = '';
    renderPlacesDialog();
    $('#placesDialog').hidden = false;
  });
  $('#placesFilter').addEventListener('input', renderPlacesDialog);
  $('#placesList').addEventListener('change', updatePlacesAddBtn);
  $('#placesList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-act="del"]');
    if (!del) return;
    const id = del.closest('.place-row').dataset.id;
    const p = state.places.find((x) => x.id === id);
    if (!p || !confirm(`Xoá "${p.name}" khỏi danh bạ? (Đơn hiện tại không bị xoá)`)) return;
    state.places = state.places.filter((x) => x.id !== id);
    state.orders.forEach((o) => { if (o.placeId === id) o.placeId = undefined; });
    save(); renderPlacesDialog(); renderPlacesBtn(); renderOrders();
  });
  $('#placesAdd').addEventListener('click', () => {
    const ids = $$('#placesList input[type=checkbox]:checked:not(:disabled)').map((c) => c.closest('.place-row').dataset.id);
    const added = ids.map((id) => state.places.find((p) => p.id === id)).filter(Boolean).map(orderFromPlace);
    state.orders.push(...added);
    $('#placesDialog').hidden = true;
    save(); renderOrders(); refreshMarkers(); invalidateResult(); fitAll();
    switchTab('orders');
    toast(`Đã thêm ${added.length} đơn từ danh bạ`);
  });
  $('#placesClose').addEventListener('click', () => { $('#placesDialog').hidden = true; });
  $('#placesDialog').addEventListener('click', (e) => { if (e.target.id === 'placesDialog') e.target.hidden = true; });

  // Tìm địa chỉ: điểm trong danh bạ khớp tên được gợi ý trước (dùng được cả khi mất mạng)
  function matchPlaces(q) {
    const k = q.toLowerCase();
    return state.places.filter((p) => p.name.toLowerCase().includes(k)).slice(0, 4);
  }

  // ---------------- Vehicles tab ----------------
  const VFIELDS = [
    ['capacityKg', 'Tải trọng (kg)'],
    ['capacityM3', 'Thể tích (m³)'],
    ['fixedCost', 'Phí cố định/chuyến (đ)'],
    ['costPerKm', 'Chi phí/km (đ)'],
    ['count', 'Số xe'],
    ['maxKm', 'Km tối đa/chuyến'],
  ];
  // Xe đang hoạt động: active !== false (dữ liệu cũ không có trường này coi như đang hoạt động)
  const isActive = (v) => v.active !== false;
  const activeCount = () => state.vehicles.filter(isActive).reduce((s, v) => s + (Number(v.count) || 0), 0);
  function renderVehicles() {
    $('#cntVehicles').textContent = activeCount();
    updatePeek();
    const ul = $('#vehicleList');
    if (!state.vehicles.length) { ul.innerHTML = '<li class="hint">Chưa có loại xe nào.</li>'; return; }
    ul.innerHTML = state.vehicles
      .map(
        (v) => `<li class="item${isActive(v) ? '' : ' off'}" data-id="${v.id}">
        <div class="item-head">
          <input class="name" data-f="name" value="${esc(v.name)}" aria-label="Tên loại xe" />
          <label class="switch" title="${isActive(v) ? 'Đang hoạt động: dùng khi tối ưu' : 'Đã tắt: không dùng khi tối ưu'}">
            <input type="checkbox" data-act="active" ${isActive(v) ? 'checked' : ''} aria-label="Xe hoạt động" />
            <span>${isActive(v) ? 'Hoạt động' : 'Tắt'}</span>
          </label>
          <button class="icon-btn" data-act="del" title="Xoá">✕</button>
        </div>
        <div class="grid-fields">
          ${VFIELDS.map(([f, label]) => `<label>${label}<input type="number" inputmode="decimal" min="0" data-f="${f}" value="${esc(v[f])}" /></label>`).join('')}
        </div>
      </li>`
      )
      .join('');
  }
  $('#vehicleList').addEventListener('input', (e) => {
    const f = e.target.dataset.f;
    const li = e.target.closest('.item');
    if (!f || !li) return;
    const v = state.vehicles.find((x) => x.id === li.dataset.id);
    if (!v) return;
    v[f] = f === 'name' ? e.target.value : e.target.value === '' ? '' : Number(e.target.value);
    save();
    if (f === 'count') { $('#cntVehicles').textContent = activeCount(); updatePeek(); }
    invalidateResult();
  });
  $('#vehicleList').addEventListener('change', (e) => {
    if (e.target.dataset.act !== 'active') return;
    const li = e.target.closest('.item');
    const v = li && state.vehicles.find((x) => x.id === li.dataset.id);
    if (!v) return;
    v.active = e.target.checked;
    save(); renderVehicles(); invalidateResult();
    toast(v.active ? `Đã bật: ${v.name}` : `Đã tắt: ${v.name} (không dùng khi tối ưu)`);
  });
  $('#vehicleList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act="del"]');
    const li = e.target.closest('.item');
    if (!btn || !li) return;
    state.vehicles = state.vehicles.filter((x) => x.id !== li.dataset.id);
    save(); renderVehicles(); invalidateResult();
  });
  $('#btnAddVehicle').addEventListener('click', () => {
    state.vehicles.push({ id: uid(), name: 'Loại xe mới', capacityKg: 1000, capacityM3: 6, fixedCost: 300000, costPerKm: 6000, count: 1, maxKm: '', active: true });
    save(); renderVehicles(); invalidateResult();
  });

  // ---------------- Settings ----------------
  function renderSettings() {
    $('#setRoadFactor').value = state.settings.roadFactor;
    $('#setReturn').checked = !!state.settings.returnToDepot;
    $('#setTime').value = state.settings.timeLimitSec;
  }
  $('#setRoadFactor').addEventListener('input', (e) => { state.settings.roadFactor = Number(e.target.value) || 1.3; save(); invalidateResult(); });
  $('#setReturn').addEventListener('change', (e) => { state.settings.returnToDepot = e.target.checked; save(); invalidateResult(); });
  $('#setTime').addEventListener('input', (e) => { state.settings.timeLimitSec = Math.min(60, Math.max(1, Number(e.target.value) || 3)); save(); });
  // Khi rời ô nhập, hiện lại giá trị thực đang dùng (đã giới hạn trong khoảng hợp lệ)
  $('#setTime').addEventListener('change', renderSettings);
  $('#setRoadFactor').addEventListener('change', () => { if (state.settings.roadFactor < 1) state.settings.roadFactor = 1; save(); renderSettings(); });

  // ---------------- Solve ----------------
  let worker = null;
  try { worker = new Worker('js/worker.js'); } catch (e) { worker = null; }

  function runSolver(input) {
    return new Promise((resolve) => {
      if (worker) {
        const onMsg = (e) => { worker.removeEventListener('message', onMsg); resolve(e.data); };
        worker.addEventListener('message', onMsg);
        worker.postMessage(input);
      } else {
        setTimeout(() => resolve(VRP.solve(input)), 30);
      }
    });
  }

  $('#btnSolve').addEventListener('click', async () => {
    const btn = $('#btnSolve');
    if (!state.depot) { toast('Hãy đặt vị trí kho trước'); setMode('depot'); switchTab('orders'); return; }
    if (!state.orders.length) { toast('Hãy thêm ít nhất 1 đơn hàng'); switchTab('orders'); return; }
    if (!state.vehicles.length) { toast('Hãy khai báo ít nhất 1 loại xe'); switchTab('vehicles'); return; }
    if (!state.vehicles.some(isActive)) { toast('Tất cả xe đang tắt. Hãy bật ít nhất 1 loại xe'); switchTab('vehicles'); return; }
    btn.disabled = true;
    btn.textContent = `Đang tính… (${state.settings.timeLimitSec}s)`;
    const input = {
      depot: state.depot,
      orders: state.orders.map((o) => ({ id: o.id, name: o.name, lat: o.lat, lng: o.lng, weight: o.weight, volume: o.volume })),
      vehicles: state.vehicles.filter(isActive),
      options: {
        roadFactor: state.settings.roadFactor,
        returnToDepot: state.settings.returnToDepot,
        timeLimitMs: state.settings.timeLimitSec * 1000,
        seed: 7,
      },
    };
    try {
      const res = await runSolver(input);
      state.result = res;
      selectedRoute = -1;
      save();
      renderResult(); drawRoutes(); refreshMarkers();
      switchTab('result');
      if (!res.ok) toast(res.error);
      else { fitAll(); recordHistory(); }
    } catch (err) {
      toast('Lỗi khi tính: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Tối ưu';
    }
  });

  function selectRoute(ri) {
    selectedRoute = selectedRoute === ri ? -1 : ri;
    $$('.route').forEach((el) => el.classList.toggle('sel', Number(el.dataset.ri) === selectedRoute));
    drawRoutes(); refreshMarkers();
    if (selectedRoute >= 0) {
      const r = state.result.routes[selectedRoute];
      const byId = new Map(state.orders.map((o) => [o.id, o]));
      const pts = r.stops.map((id) => byId.get(id)).filter(Boolean).map((o) => [o.lat, o.lng]);
      pts.push([state.depot.lat, state.depot.lng]);
      map.fitBounds(pts, { padding: [40, 40] });
    }
  }

  // Google Maps giới hạn số điểm dừng trung gian trong 1 link: 3 trên trình duyệt điện thoại, 9 trên máy tính.
  // Chuyến dài được chia thành nhiều đoạn nối tiếp nhau (điểm cuối đoạn trước = điểm đầu đoạn sau).
  const isPhone = () => window.matchMedia('(max-width: 820px)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  // forDriver = true: bỏ tham số origin → Google Maps lấy vị trí hiện tại của điện thoại làm điểm đi,
  // nhờ vậy có nút "Bắt đầu/Start". Nếu đặt origin khác vị trí hiện tại, Google Maps chỉ cho "Xem trước/Preview".
  function gmapsLegs(route, maxWp, forDriver) {
    const byId = new Map(state.orders.map((o) => [o.id, o]));
    const ll = (p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
    const pts = [{ p: state.depot, label: 'Kho' }];
    route.stops.forEach((id, k) => { const o = byId.get(id); if (o) pts.push({ p: o, label: String(k + 1) }); });
    if (state.settings.returnToDepot) pts.push({ p: state.depot, label: 'Kho' });
    const legs = [];
    let start = 0;
    while (start < pts.length - 1) {
      const end = Math.min(start + maxWp + 1, pts.length - 1);
      const wps = pts.slice(start + 1, end).map((x) => ll(x.p)).join('|');
      legs.push({
        label: `${pts[start].label} → ${pts[end].label}`,
        href: `https://www.google.com/maps/dir/?api=1&travelmode=driving${forDriver ? '' : '&origin=' + encodeURIComponent(ll(pts[start].p))}&destination=${encodeURIComponent(ll(pts[end].p))}${wps ? '&waypoints=' + encodeURIComponent(wps) : ''}`,
      });
      start = end;
    }
    return legs;
  }

  function routeText(route, ri) {
    const byId = new Map(state.orders.map((o) => [o.id, o]));
    const lines = [`Chuyến ${ri + 1} – ${route.vehicleName}`, `Quãng đường ~${fmt(route.distanceKm)} km · ${fmt(route.loadKg, 0)} kg · Chi phí ${vnd(route.cost)}`];
    route.stops.forEach((id, k) => { const o = byId.get(id); if (o) lines.push(`${k + 1}. ${o.name} (${fmt(o.weight, 0)} kg)`); });
    // Tài xế mở trên điện thoại → luôn dùng giới hạn của điện thoại
    const legs = gmapsLegs(route, 3, true);
    if (legs.length === 1) lines.push('Dẫn đường (mở khi đang ở kho): ' + legs[0].href);
    else {
      lines.push('Dẫn đường: mở từng đoạn khi đã tới điểm đầu của đoạn đó.');
      legs.forEach((l, k) => lines.push(`Đoạn ${k + 1} (${l.label}): ${l.href}`));
    }
    return lines.join('\n');
  }

  // Sao chép: thử Clipboard API → execCommand → nếu đều bị chặn thì hiện hộp văn bản để người dùng tự chọn & sao chép
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* thử cách khác */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) return true;
    } catch (e) { /* bỏ qua */ }
    return false;
  }

  function showTextDialog(title, text) {
    const dlg = $('#textDialog');
    $('#textDialogTitle').textContent = title;
    const ta = $('#textDialogBody');
    ta.value = text;
    dlg.hidden = false;
    ta.focus();
    ta.select();
  }
  $('#textDialogClose').addEventListener('click', () => { $('#textDialog').hidden = true; });
  $('#textDialog').addEventListener('click', (e) => { if (e.target.id === 'textDialog') e.target.hidden = true; });

  function renderResult() {
    updatePeek();
    const el = $('#resultBody');
    const r = state.result;
    if (!r) { el.innerHTML = '<p class="hint">Bấm <b>Tối ưu</b> để chia đơn và xếp lộ trình.</p>'; return; }
    if (!r.ok) { el.innerHTML = `<div class="warn">${esc(r.error)}</div>`; return; }
    const byId = new Map(state.orders.map((o) => [o.id, o]));
    const saving = r.naiveCost > 0 ? 1 - r.totalCost / r.naiveCost : 0;
    let html = (r.warnings || []).map((w) => `<div class="warn">${esc(w)}</div>`).join('');
    html += `<div class="kpis">
      <div class="kpi main"><div class="k">Tổng chi phí</div><div class="v">${vnd(r.totalCost)}</div></div>
      <div class="kpi"><div class="k">Số chuyến xe</div><div class="v">${r.routes.length}</div></div>
      <div class="kpi"><div class="k">Tổng quãng đường</div><div class="v">${fmt(r.totalKm)} km</div></div>
      <div class="kpi"><div class="k">Nếu mỗi đơn 1 chuyến</div><div class="v">${vnd(r.naiveCost)}</div></div>
      <div class="kpi"><div class="k">Tiết kiệm</div><div class="v">${fmt(saving * 100, 0)}%</div></div>
    </div>
    <ul class="list">`;
    r.routes.forEach((route, ri) => {
      const c = COLORS[ri % COLORS.length];
      const uk = route.utilKg != null ? Math.min(1, route.utilKg) : null;
      const uv = route.utilM3 != null ? Math.min(1, route.utilM3) : null;
      html += `<li class="route${selectedRoute === ri ? ' sel' : ''}" style="--c:${c}" data-ri="${ri}">
        <div class="route-head"><b>Chuyến ${ri + 1} · ${esc(route.vehicleName)}</b><span class="route-cost">${vnd(route.cost)}</span></div>
        <div class="route-meta">${fmt(route.distanceKm)} km · ${route.stops.length} điểm · cố định ${vnd(route.fixedCost)} + chạy ${vnd(route.distanceCost)}</div>
        ${uk != null ? `<div class="bar-label"><span>Tải trọng</span><span>${fmt(route.loadKg, 0)} kg · ${fmt(uk * 100, 0)}%</span></div><div class="bar"><i style="width:${uk * 100}%"></i></div>` : ''}
        ${uv != null ? `<div class="bar-label"><span>Thể tích</span><span>${fmt(route.loadM3, 2)} m³ · ${fmt(uv * 100, 0)}%</span></div><div class="bar"><i style="width:${uv * 100}%"></i></div>` : ''}
        <ol class="stops">${route.stops.map((id) => { const o = byId.get(id); return o ? `<li>${esc(o.name)} <small>(${fmt(o.weight, 0)} kg)</small></li>` : ''; }).join('')}</ol>
        <div class="route-actions">
          ${(() => {
            const legs = gmapsLegs(route, isPhone() ? 3 : 9, isPhone());
            if (legs.length === 1) return `<a href="${legs[0].href}" target="_blank" rel="noopener">Dẫn đường Google Maps</a>`;
            return `<span class="legs-label">Dẫn đường Google Maps theo đoạn${isPhone() ? ' — mở đoạn tiếp theo khi đã tới điểm đầu của đoạn đó' : ''}:</span>` + legs.map((l, k) => `<a href="${l.href}" target="_blank" rel="noopener">Đoạn ${k + 1}: ${esc(l.label)}</a>`).join('');
          })()}
          <button data-copy="${ri}">${isPhone() && navigator.share ? 'Gửi cho tài xế' : 'Sao chép cho tài xế'}</button>
        </div>
      </li>`;
    });
    html += `</ul><p class="hint">Đã thử ${r.iterations} phương án trong ${fmt(r.elapsedMs / 1000)} giây. Chạm một chuyến để xem riêng trên bản đồ.</p>`;
    el.innerHTML = html;
  }
  $('#resultBody').addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const ri = Number(copy.dataset.copy);
      const text = routeText(state.result.routes[ri], ri);
      if (isPhone() && navigator.share) {
        try { await navigator.share({ title: `Chuyến ${ri + 1}`, text }); return; }
        catch (err) { if (err && err.name === 'AbortError') return; /* share lỗi → sao chép */ }
      }
      if (await copyText(text)) toast('Đã sao chép lộ trình — dán vào Zalo/SMS để gửi tài xế');
      else showTextDialog(`Chuyến ${ri + 1} – chọn và sao chép`, text);
      return;
    }
    if (e.target.closest('a')) return;
    const li = e.target.closest('.route');
    if (li) selectRoute(Number(li.dataset.ri));
  });

  // ---------------- Tìm địa chỉ (Goong qua /api/geo; dự phòng Photon/Nominatim) ----------------
  let searchTimer;
  const sInput = $('#searchInput');
  const sList = $('#searchResults');
  sInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = sInput.value.trim();
    if (q.length < 2) { sList.hidden = true; return; }
    showResults(q, null);
    if (q.length >= 3) searchTimer = setTimeout(() => doSearch(q), 600);
  });
  sInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); doSearch(sInput.value.trim()); } });
  // data = null: chỉ hiện điểm trong danh bạ (chưa có kết quả bản đồ); [] / mảng: kèm kết quả; 'err': lỗi mạng
  function showResults(q, data) {
    const places = mode === 'depot' ? [] : matchPlaces(q);
    let html = places.map((p) => `<li tabindex="0" data-p="${p.id}">★ ${esc(p.name)} <small>(danh bạ)</small></li>`).join('');
    if (Array.isArray(data)) {
      html += data.map((d, i) => `<li tabindex="0" data-i="${i}">${d.name && d.display_name.startsWith(d.name) ? `<b>${esc(d.name)}</b>${esc(d.display_name.slice(d.name.length))}` : esc(d.display_name)}</li>`).join('');
      if (!data.length && !places.length) html = '<li>Không tìm thấy</li>';
      sList._data = data;
    } else if (data === 'err') {
      html += '<li>Không tìm được địa chỉ (kiểm tra kết nối mạng)</li>';
    }
    sList.innerHTML = html;
    sList.hidden = !html;
  }
  // Tìm địa chỉ: thử Nominatim trước; một số mạng chặn máy chủ của OpenStreetMap (giống ô bản đồ),
  // khi đó dùng Photon (komoot, cũng dữ liệu OSM, miễn phí, không cần khoá) và nhớ lựa chọn trên máy này.
  const GEO_KEY = 'xepxe.geocoder';
  let geocoder = 'nominatim';
  try { if (localStorage.getItem(GEO_KEY) === 'photon') geocoder = 'photon'; } catch (e) { /* bỏ qua */ }
  async function geoNominatim(q) {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=vi&countrycodes=vn&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  async function geoPhoton(q) {
    const c = map.getCenter();
    // bbox = Việt Nam; lat/lon ưu tiên kết quả gần khu vực đang xem
    const url = `https://photon.komoot.io/api/?limit=6&bbox=102.1,8.2,109.6,23.4&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}&q=${encodeURIComponent(q)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return (j.features || []).map((f) => {
      const p = f.properties || {};
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const parts = [p.name, street, p.district, p.city || p.county, p.state].filter((x, i, a) => x && a.indexOf(x) === i);
      return { display_name: parts.join(', ') || q, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
    }).filter((d, i, a) => a.findIndex((x) => x.display_name === d.display_name) === i); // bỏ kết quả trùng
  }
  // Goong (goong.io): dữ liệu Việt Nam đầy đủ số nhà. Gọi qua máy chủ của app (/api/geo) để giấu khoá.
  // Không có máy chủ / chưa đặt khoá / chưa đăng nhập -> tắt Goong trong phiên này; Goong lỗi hoặc hết lượt
  // -> dùng Photon/Nominatim cho lần tìm đó.
  let goongOn = true;
  const goongCache = new Map(); // gói miễn phí ~1000 lượt/ngày: không hỏi lại câu đã tìm
  async function geoGoong(q) {
    if (!goongOn) return null;
    const ck = q.toLowerCase();
    if (goongCache.has(ck)) return goongCache.get(ck);
    const c = map.getCenter();
    let res;
    try {
      res = await fetch(`api/geo?q=${encodeURIComponent(q)}&lat=${c.lat.toFixed(4)}&lng=${c.lng.toFixed(4)}`, { headers: { Accept: 'application/json' } });
    } catch (e) { return null; }
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (!isJson || [401, 403, 404, 501, 503].includes(res.status)) { goongOn = false; return null; }
    if (!res.ok) return null;
    const j = await res.json();
    if (!Array.isArray(j.results)) return null;
    const out = j.results.map((r) => ({ id: r.id, name: r.name, display_name: r.address || r.name || q }));
    if (goongCache.size > 200) goongCache.clear();
    goongCache.set(ck, out);
    return out;
  }
  async function goongPlace(id) {
    const res = await fetch(`api/geo?id=${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  async function doSearch(q) {
    if (!q) return;
    let data = await geoGoong(q);
    if (data && data.length) {
      if (sInput.value.trim() === q) showResults(q, data);
      return;
    }
    try {
      data = geocoder === 'photon' ? await geoPhoton(q) : await geoNominatim(q);
    } catch (e) {
      try {
        // Máy chủ đang dùng lỗi: thử máy chủ còn lại
        const other = geocoder === 'photon' ? 'nominatim' : 'photon';
        data = other === 'photon' ? await geoPhoton(q) : await geoNominatim(q);
        geocoder = other;
        try { localStorage.setItem(GEO_KEY, other); } catch (err) { /* bỏ qua */ }
      } catch (e2) {
        if (sInput.value.trim() === q) showResults(q, 'err');
        return;
      }
    }
    if (sInput.value.trim() !== q) return; // người dùng đã gõ tiếp
    showResults(q, data);
  }
  sList.addEventListener('click', (e) => {
    const lp = e.target.closest('li[data-p]');
    if (lp) {
      const p = state.places.find((x) => x.id === lp.dataset.p);
      sList.hidden = true;
      sInput.value = '';
      if (!p) return;
      const o = orderFromPlace(p);
      state.orders.push(o);
      map.setView([o.lat, o.lng], Math.max(map.getZoom(), 15));
      save(); renderOrders(); refreshMarkers(); invalidateResult();
      switchTab('orders'); flashOrder(o.id, true);
      return;
    }
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    const d = sList._data[Number(li.dataset.i)];
    if (d.id && d.lat == null) {
      // Kết quả Goong chưa có toạ độ: hỏi thêm chi tiết địa điểm rồi mới đặt điểm
      if (li.classList.contains('loading')) return;
      li.classList.add('loading');
      goongPlace(d.id).then((p) => {
        d.lat = p.lat; d.lon = p.lng;
        if (!sList.hidden && sList._data && sList._data.includes(d)) pickResult(d);
      }).catch(() => { li.classList.remove('loading'); toast('Không lấy được vị trí địa chỉ này, thử lại'); });
      return;
    }
    pickResult(d);
  });
  function pickResult(d) {
    const lat = Number(d.lat), lng = Number(d.lon);
    const short = d.display_name.split(',').slice(0, 2).join(',').trim();
    sList.hidden = true;
    sInput.value = '';
    map.setView([lat, lng], 16);
    if (mode === 'depot') setDepot(lat, lng, short);
    else addOrder(lat, lng, short);
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) sList.hidden = true; });

  // ---------------- Lịch sử các lần xếp xe ----------------
  // Mỗi lần Tối ưu thành công được lưu lại. Bấm Tối ưu nhiều lần liên tiếp (chỉnh rồi tính lại)
  // trong vòng 15 phút thì chỉ giữ lần cuối, để lịch sử không bị đầy các bản nháp.
  const DRAFT_WINDOW_MS = 15 * 60 * 1000;
  let lastHistory = null; // {id, at} của lần lưu gần nhất trong phiên này
  let historyItems = [];
  function recordHistory() {
    if (!window.XSync || !state.result || !state.result.ok) return;
    const r = state.result;
    const now = Date.now();
    const id = lastHistory && now - lastHistory.at < DRAFT_WINDOW_MS ? lastHistory.id : 'h' + now.toString(36) + uid();
    lastHistory = { id, at: now };
    XSync.addHistory({
      id,
      createdAt: new Date(now).toISOString(),
      summary: { orders: state.orders.length, routes: r.routes.length, totalCost: r.totalCost, totalKm: r.totalKm, depot: state.depot ? state.depot.name : '' },
      snapshot: JSON.parse(JSON.stringify({ depot: state.depot, orders: state.orders, vehicles: state.vehicles, settings: state.settings, result: r })),
    });
  }
  function renderHistory() {
    const ul = $('#historyList');
    if (!historyItems.length) { ul.innerHTML = '<li class="hint">Chưa có lần xếp xe nào. Mỗi lần bấm Tối ưu sẽ được lưu ở đây.</li>'; return; }
    const dt = (iso) => new Date(iso).toLocaleString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    ul.innerHTML = historyItems.map((h) => {
      const m = h.summary || {};
      return `<li class="item hist" data-id="${esc(h.id)}">
        <div class="item-head"><b style="flex:1">${esc(dt(h.createdAt))}</b>
          ${h.synced ? '' : '<small class="muted" title="Chưa lưu lên máy chủ">⏳</small>'}
          <button class="icon-btn" data-act="del" title="Xoá khỏi lịch sử">✕</button></div>
        <div class="route-meta">${esc(m.depot || 'Kho')} · ${fmt(m.orders, 0)} đơn · ${fmt(m.routes, 0)} chuyến · ${fmt(m.totalKm)} km</div>
        <div class="hist-foot"><b>${vnd(m.totalCost)}</b><button class="btn" data-act="open">Mở lại</button></div>
      </li>`;
    }).join('');
  }
  $('#historyList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    const li = e.target.closest('.hist');
    if (!btn || !li) return;
    const id = li.dataset.id;
    if (btn.dataset.act === 'del') {
      if (confirm('Xoá lần xếp xe này khỏi lịch sử?')) XSync.deleteHistory(id);
      return;
    }
    if (!confirm('Mở lại lần xếp này? Kho, xe, đơn và kết quả hiện tại sẽ được thay bằng dữ liệu của lần đó (danh bạ giữ nguyên).')) return;
    try {
      const h = await XSync.getHistory(id);
      if (!h || !h.snapshot) { toast('Không tải được dữ liệu lần này (cần có mạng)'); return; }
      state = normalize(Object.assign({}, h.snapshot, { places: state.places }));
      lastHistory = null;
      afterDataChange();
      switchTab('result');
      toast('Đã mở lại lần xếp ' + new Date(h.createdAt).toLocaleString('vi-VN'));
    } catch (err) { toast('Không tải được: ' + err.message); }
  });

  // ---------------- Đồng bộ máy chủ ----------------
  const SYNC_TEXT = {
    off: ['', ''],
    checking: ['⟳', 'Đang kết nối máy chủ…'],
    pending: ['●', 'Có thay đổi chưa lưu lên máy chủ'],
    saving: ['⟳', 'Đang lưu lên máy chủ…'],
    saved: ['☁', 'Đã lưu lên máy chủ'],
    offline: ['⚠', 'Mất mạng: đang lưu trên máy, sẽ gửi lên máy chủ khi có mạng'],
    login: ['⚠', 'Phiên đăng nhập hết hạn: tải lại trang để đăng nhập'],
    error: ['⚠', 'Không lưu được lên máy chủ, sẽ thử lại'],
  };
  function onSyncStatus(st, email) {
    const el = $('#syncStatus');
    const [icon, text] = SYNC_TEXT[st] || SYNC_TEXT.off;
    el.hidden = st === 'off';
    el.dataset.state = st;
    el.textContent = icon;
    el.title = text + (email ? ' · ' + email : '');
    el.setAttribute('aria-label', el.title);
    $('#syncInfo').textContent = st === 'off'
      ? 'Dữ liệu chỉ lưu trên thiết bị này. Dùng menu ⋯ → Xuất/Nhập file để chuyển giữa máy tính và điện thoại.'
      : `${text}${email ? ' (' + email + ')' : ''}. Kho, xe, đơn, danh bạ, cài đặt và lịch sử được lưu trên máy chủ và dùng chung giữa các thiết bị đăng nhập cùng email.`;
  }
  $('#syncStatus').addEventListener('click', () => {
    const st = $('#syncStatus').dataset.state;
    if (st === 'login') location.reload();
    else { toast($('#syncStatus').title); XSync.pull(); }
  });
  function applyRemote(data) {
    state = normalize(Object.assign({}, data));
    selectedRoute = -1;
    saveLocal(); renderAll(); fitAll();
    if (mode === 'depot' && state.depot) setMode('order'); // thiết bị mới: đã có kho từ máy chủ
    toast('Đã tải dữ liệu mới nhất từ máy chủ');
  }
  async function askConflict(updatedAt) {
    const when = updatedAt ? new Date(updatedAt).toLocaleString('vi-VN') : 'gần đây';
    return confirm(`Dữ liệu trên máy chủ đã được sửa từ thiết bị khác (lúc ${when}), khác với dữ liệu trên máy này.\n\nOK: dùng dữ liệu trên máy chủ (bỏ thay đổi trên máy này).\nHuỷ: giữ dữ liệu trên máy này và ghi đè lên máy chủ.`);
  }

  // ---------------- Menu: sample / import / export ----------------
  const menu = $('#menu');
  $('#btnMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    $('#btnMenu').setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.top-actions')) menu.hidden = true; });
  menu.addEventListener('click', (e) => {
    const act = e.target.dataset.act;
    if (!act) return;
    menu.hidden = true;
    if (act === 'sample') loadSample();
    if (act === 'export') exportData();
    if (act === 'import') $('#fileInput').click();
    if (act === 'clearOrders' && confirm('Xoá tất cả đơn hàng?')) { state.orders = []; state.result = null; afterDataChange(); }
    if (act === 'reset' && confirm('Xoá toàn bộ dữ liệu làm việc (kho, xe, đơn, danh bạ, cài đặt)' + (XSync.enabled ? ' trên máy này và trên máy chủ' : ' trên thiết bị này') + '? Lịch sử vẫn được giữ.')) { state = defaultState(); afterDataChange(); }
  });

  function exportData() {
    const data = { app: 'xep-xe-toi-uu', version: 1, exportedAt: new Date().toISOString(), depot: state.depot, orders: state.orders, vehicles: state.vehicles, settings: state.settings, places: state.places };
    const fname = `xep-xe-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    // Trên điện thoại: mở bảng chia sẻ (gửi thẳng qua Zalo/Drive/email); nếu không được thì tải file về
    if (isPhone() && navigator.canShare) {
      const file = new File([blob], fname, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Dữ liệu Xếp Xe' }).catch((err) => { if (err.name !== 'AbortError') downloadBlob(blob, fname); });
        return;
      }
    }
    downloadBlob(blob, fname);
  }
  function downloadBlob(blob, fname) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('#fileInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!Array.isArray(d.orders) || !Array.isArray(d.vehicles)) throw new Error('File không đúng định dạng');
      state = normalize({
        depot: d.depot || null,
        orders: d.orders,
        vehicles: d.vehicles,
        settings: d.settings,
        places: Array.isArray(d.places) ? d.places : state.places,
        result: null,
      });
      afterDataChange();
      toast(`Đã nhập ${d.orders.length} đơn, ${d.vehicles.length} loại xe`);
    } catch (err) { toast('Không đọc được file: ' + err.message); }
  });

  function loadSample() {
    if (state.orders.length && !confirm('Thay dữ liệu hiện tại bằng dữ liệu mẫu (TP.HCM)?')) return;
    const depot = { lat: 10.8016, lng: 106.6526, name: 'Kho Tân Bình' };
    const pts = [
      ['Siêu thị Q.1', 10.7769, 106.7009, 420, 2.2], ['Cửa hàng Q.3', 10.7843, 106.6844, 180, 0.9],
      ['Đại lý Gò Vấp', 10.8387, 106.6653, 650, 3.1], ['Shop Bình Thạnh', 10.8106, 106.7091, 220, 1.2],
      ['Tạp hoá Phú Nhuận', 10.7991, 106.6803, 90, 0.4], ['Kho Q.7', 10.7340, 106.7218, 1200, 5.5],
      ['Nhà hàng Q.5', 10.7540, 106.6634, 260, 1.0], ['Cửa hàng Q.10', 10.7726, 106.6680, 150, 0.7],
      ['Đại lý Thủ Đức', 10.8494, 106.7537, 900, 4.0], ['Siêu thị Q.12', 10.8672, 106.6413, 520, 2.6],
      ['Shop Tân Phú', 10.7902, 106.6283, 310, 1.5], ['Đại lý Bình Tân', 10.7653, 106.6036, 780, 3.6],
      ['Cửa hàng Q.4', 10.7579, 106.7045, 130, 0.6], ['Tạp hoá Q.8', 10.7404, 106.6650, 240, 1.1],
      ['Nhà thuốc Q.6', 10.7480, 106.6352, 60, 0.3], ['Kho Hóc Môn', 10.8890, 106.5950, 1500, 7.0],
    ];
    state = Object.assign(defaultState(), {
      depot,
      orders: pts.map(([name, lat, lng, weight, volume]) => ({ id: uid(), name, lat, lng, weight, volume })),
      settings: state.settings,
      places: state.places,
    });
    afterDataChange();
    setMode('order');
    toast('Đã nạp 16 đơn mẫu — bấm Tối ưu');
  }

  function afterDataChange() {
    selectedRoute = -1;
    save(); renderAll(); fitAll();
  }

  function renderAll() {
    renderDepot(); renderOrders(); renderVehicles(); renderSettings(); renderResult(); renderPlacesBtn();
    refreshMarkers(); drawRoutes();
  }

  // ---------------- Init ----------------
  renderAll();
  if (state.depot || state.orders.length) fitAll();
  setMode(state.depot ? 'order' : 'depot');
  if (!state.depot && !state.orders.length) toast('Bắt đầu: chạm bản đồ để đặt kho, hoặc menu ⋯ → Nạp dữ liệu mẫu', 4500);

  // Xin trình duyệt không tự xoá dữ liệu của app khi máy thiếu dung lượng
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  XSync.init({
    hasLocalData: () => !!(state.depot || state.orders.length || state.places.length),
    getData: syncData,
    applyData: applyRemote,
    onStatus: onSyncStatus,
    askConflict,
    onHistory: (items) => { historyItems = items; $('#cntHistory').textContent = items.length; renderHistory(); },
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
