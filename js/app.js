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
    result: null,
  });

  let state = load() || defaultState();
  let mode = 'order';
  let selectedRoute = -1;

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      return Object.assign(defaultState(), s, { settings: Object.assign(defaultState().settings, s.settings || {}) });
    } catch (e) {
      return null;
    }
  }
  let saveTimer;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* bộ nhớ không khả dụng */ }
    }, 200);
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
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(map);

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

  // ---------------- Tabs ----------------
  function switchTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    $$('.tab-body').forEach((b) => (b.hidden = b.id !== 'tab-' + name));
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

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

  // ---------------- Vehicles tab ----------------
  const VFIELDS = [
    ['capacityKg', 'Tải trọng (kg)'],
    ['capacityM3', 'Thể tích (m³)'],
    ['fixedCost', 'Phí cố định/chuyến (đ)'],
    ['costPerKm', 'Chi phí/km (đ)'],
    ['count', 'Số xe'],
    ['maxKm', 'Km tối đa/chuyến'],
  ];
  function renderVehicles() {
    $('#cntVehicles').textContent = state.vehicles.reduce((s, v) => s + (Number(v.count) || 0), 0);
    const ul = $('#vehicleList');
    if (!state.vehicles.length) { ul.innerHTML = '<li class="hint">Chưa có loại xe nào.</li>'; return; }
    ul.innerHTML = state.vehicles
      .map(
        (v) => `<li class="item" data-id="${v.id}">
        <div class="item-head">
          <input class="name" data-f="name" value="${esc(v.name)}" aria-label="Tên loại xe" />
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
    if (f === 'count') $('#cntVehicles').textContent = state.vehicles.reduce((s, x) => s + (Number(x.count) || 0), 0);
    invalidateResult();
  });
  $('#vehicleList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act="del"]');
    const li = e.target.closest('.item');
    if (!btn || !li) return;
    state.vehicles = state.vehicles.filter((x) => x.id !== li.dataset.id);
    save(); renderVehicles(); invalidateResult();
  });
  $('#btnAddVehicle').addEventListener('click', () => {
    state.vehicles.push({ id: uid(), name: 'Loại xe mới', capacityKg: 1000, capacityM3: 6, fixedCost: 300000, costPerKm: 6000, count: 1, maxKm: '' });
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
    btn.disabled = true;
    btn.textContent = `Đang tính… (${state.settings.timeLimitSec}s)`;
    const input = {
      depot: state.depot,
      orders: state.orders.map((o) => ({ id: o.id, name: o.name, lat: o.lat, lng: o.lng, weight: o.weight, volume: o.volume })),
      vehicles: state.vehicles,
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
      else fitAll();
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

  // ---------------- Address search (OpenStreetMap Nominatim) ----------------
  let searchTimer;
  const sInput = $('#searchInput');
  const sList = $('#searchResults');
  sInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = sInput.value.trim();
    if (q.length < 3) { sList.hidden = true; return; }
    searchTimer = setTimeout(() => doSearch(q), 600);
  });
  sInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); doSearch(sInput.value.trim()); } });
  async function doSearch(q) {
    if (!q) return;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=vi&countrycodes=vn&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      const data = await res.json();
      if (!data.length) { sList.innerHTML = '<li>Không tìm thấy</li>'; sList.hidden = false; return; }
      sList.innerHTML = data.map((d, i) => `<li tabindex="0" data-i="${i}">${esc(d.display_name)}</li>`).join('');
      sList.hidden = false;
      sList._data = data;
    } catch (e) {
      sList.innerHTML = '<li>Không tìm được (kiểm tra kết nối mạng)</li>';
      sList.hidden = false;
    }
  }
  sList.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    const d = sList._data[Number(li.dataset.i)];
    const lat = Number(d.lat), lng = Number(d.lon);
    const short = d.display_name.split(',').slice(0, 2).join(',').trim();
    sList.hidden = true;
    sInput.value = '';
    map.setView([lat, lng], 16);
    if (mode === 'depot') setDepot(lat, lng, short);
    else addOrder(lat, lng, short);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) sList.hidden = true; });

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
    if (act === 'reset' && confirm('Xoá toàn bộ dữ liệu (kho, xe, đơn, cài đặt) trên thiết bị này?')) { state = defaultState(); afterDataChange(); }
  });

  function exportData() {
    const data = { app: 'xep-xe-toi-uu', version: 1, exportedAt: new Date().toISOString(), depot: state.depot, orders: state.orders, vehicles: state.vehicles, settings: state.settings };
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
      state = Object.assign(defaultState(), {
        depot: d.depot || null,
        orders: d.orders,
        vehicles: d.vehicles,
        settings: Object.assign(defaultState().settings, d.settings || {}),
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
    renderDepot(); renderOrders(); renderVehicles(); renderSettings(); renderResult();
    refreshMarkers(); drawRoutes();
  }

  // ---------------- Init ----------------
  renderAll();
  if (state.depot || state.orders.length) fitAll();
  setMode(state.depot ? 'order' : 'depot');
  if (!state.depot && !state.orders.length) toast('Bắt đầu: chạm bản đồ để đặt kho, hoặc menu ⋯ → Nạp dữ liệu mẫu', 4500);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
