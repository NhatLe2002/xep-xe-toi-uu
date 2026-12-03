/* Đồng bộ dữ liệu với máy chủ (Cloudflare Pages Functions + D1).
 * - Luôn lưu trên máy trước (localStorage), máy chủ chỉ là bản sao để dùng chung giữa các thiết bị.
 * - Nếu app chạy ở nơi không có /api (GitHub Pages, python http.server) thì tự tắt, app vẫn chạy như cũ.
 * - Mỗi lần ghi gửi kèm phiên bản đã biết; máy chủ từ chối (409) nếu thiết bị khác đã ghi trước → hỏi người dùng.
 */
(function () {
  'use strict';

  const META_KEY = 'xepxe.sync';
  const HIST_KEY = 'xepxe.history';
  const LOCAL_HISTORY_MAX = 60;

  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };

  const firstRun = readJson(META_KEY, null) === null;
  let meta = Object.assign({ version: 0, dirty: false, enabled: false, pendingDeletes: [] }, readJson(META_KEY, {}));
  const saveMeta = () => writeJson(META_KEY, meta);

  let hooks = { hasLocalData: () => false, getData: () => ({}), applyData: () => {}, onStatus: () => {}, askConflict: async () => true, onHistory: () => {} };
  let status = 'off';
  let email = null;
  let inflight = null;
  let changeSeq = 0;
  let pushTimer = null;
  let lastPull = 0;

  function setStatus(s) { status = s; hooks.onStatus(s, email); }

  class ApiError extends Error { constructor(status, body) { super((body && body.error) || 'HTTP ' + status); this.status = status; this.body = body; } }

  // Phiên Cloudflare Access hết hạn → máy chủ chuyển hướng tới trang đăng nhập; redirect:'manual' để nhận ra điều đó
  async function api(method, path, body) {
    let res;
    try {
      res = await fetch(path, {
        method,
        credentials: 'same-origin',
        redirect: 'manual',
        cache: 'no-store',
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ApiError(0, { error: 'offline' });
    }
    if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) throw new ApiError(401, { error: 'login' });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) throw new ApiError(res.status === 200 ? 404 : res.status, { error: 'noapi' });
    const data = await res.json();
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  }

  function handleError(e) {
    if (e.status === 0) setStatus('offline');
    else if (e.status === 401) setStatus('login');
    else setStatus('error');
  }

  // ---------------- Dữ liệu làm việc ----------------
  async function pull(force) {
    if (!meta.enabled) return;
    if (!force && Date.now() - lastPull < 10000) return;
    lastPull = Date.now();
    try {
      const remote = await api('GET', 'api/state');
      if (remote.version === 0 || !remote.data) {
        // Máy chủ chưa có gì → đưa dữ liệu trên máy lên
        meta.version = 0; meta.dirty = true; saveMeta();
        await push();
      } else if (remote.version === meta.version) {
        if (meta.dirty) await push(); else setStatus('saved');
      } else if (!meta.dirty) {
        meta.version = remote.version; saveMeta();
        hooks.applyData(remote.data);
        setStatus('saved');
      } else {
        await resolveConflict(remote);
      }
      await syncHistory();
    } catch (e) { handleError(e); }
  }

  async function resolveConflict(remote) {
    const useServer = await hooks.askConflict(remote.updatedAt);
    if (useServer) {
      meta.version = remote.version; meta.dirty = false; saveMeta();
      hooks.applyData(remote.data);
      setStatus('saved');
    } else {
      await push(true);
    }
  }

  function markDirty() {
    changeSeq++;
    if (!meta.dirty) { meta.dirty = true; saveMeta(); }
    if (!meta.enabled) return;
    setStatus('pending');
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => push(), 1500);
  }

  async function push(force) {
    if (!meta.enabled) return;
    if (inflight) { await inflight.catch(() => {}); if (!meta.dirty) return; }
    clearTimeout(pushTimer);
    const seq = changeSeq;
    setStatus('saving');
    inflight = (async () => {
      try {
        const res = await api('PUT', 'api/state', { baseVersion: meta.version, data: hooks.getData(), force: !!force });
        meta.version = res.version;
        if (changeSeq === seq) meta.dirty = false;
        saveMeta();
        setStatus(meta.dirty ? 'pending' : 'saved');
        if (meta.dirty) pushTimer = setTimeout(() => push(), 1500);
      } catch (e) {
        if (e.status === 409 && e.body) {
          inflight = null;
          await resolveConflict(e.body);
          return;
        }
        handleError(e);
      }
    })();
    try { await inflight; } finally { inflight = null; }
  }

  // ---------------- Lịch sử các lần xếp xe ----------------
  // Mỗi mục: {id, createdAt, summary, snapshot?, synced, remoteOnly?}
  let history = readJson(HIST_KEY, []);
  function saveHistory() {
    // Bộ nhớ trình duyệt có hạn: giữ dữ liệu đầy đủ cho các lần gần nhất, cũ hơn chỉ giữ tóm tắt nếu đã lên máy chủ
    history.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    history = history.filter((h, i) => i < LOCAL_HISTORY_MAX || h.synced).map((h, i) => (i >= LOCAL_HISTORY_MAX && h.snapshot ? Object.assign({}, h, { snapshot: undefined, remoteOnly: true }) : h));
    while (!writeJson(HIST_KEY, history) && history.some((h) => h.snapshot)) {
      // Đầy bộ nhớ: bỏ dữ liệu đầy đủ của mục cũ nhất còn giữ
      const last = [...history].reverse().find((h) => h.snapshot);
      if (!last.synced) { history = history.filter((h) => h !== last); continue; }
      last.snapshot = undefined; last.remoteOnly = true;
    }
    hooks.onHistory(history);
  }

  function addHistory(entry) {
    const i = history.findIndex((h) => h.id === entry.id);
    const item = Object.assign({}, entry, { synced: false, remoteOnly: false });
    if (i >= 0) history[i] = item; else history.unshift(item);
    saveHistory();
    if (meta.enabled) syncHistory();
  }

  async function syncHistory() {
    if (!meta.enabled) return;
    try {
      for (const id of [...meta.pendingDeletes]) {
        await api('DELETE', 'api/history/' + encodeURIComponent(id));
        meta.pendingDeletes = meta.pendingDeletes.filter((x) => x !== id); saveMeta();
      }
      for (const h of history.filter((x) => !x.synced && x.snapshot)) {
        await api('POST', 'api/history', { id: h.id, createdAt: h.createdAt, summary: h.summary, snapshot: h.snapshot });
        h.synced = true;
      }
      const { items } = await api('GET', 'api/history');
      const local = new Map(history.map((h) => [h.id, h]));
      const remoteIds = new Set(items.map((x) => x.id));
      for (const it of items) {
        if (meta.pendingDeletes.includes(it.id)) continue;
        if (!local.has(it.id)) history.push({ id: it.id, createdAt: it.createdAt, summary: it.summary, synced: true, remoteOnly: true });
      }
      // Mục đã đồng bộ mà máy chủ không còn → đã bị xoá ở thiết bị khác
      history = history.filter((h) => !h.synced || remoteIds.has(h.id));
      saveHistory();
    } catch (e) { handleError(e); }
  }

  async function getHistory(id) {
    const h = history.find((x) => x.id === id);
    if (h && h.snapshot) return h;
    if (!meta.enabled) return null;
    const full = await api('GET', 'api/history/' + encodeURIComponent(id));
    return Object.assign({}, h, full);
  }

  function deleteHistory(id) {
    const h = history.find((x) => x.id === id);
    history = history.filter((x) => x.id !== id);
    if (h && h.synced) { meta.pendingDeletes.push(id); saveMeta(); }
    saveHistory();
    if (meta.enabled) syncHistory();
  }

  // ---------------- Khởi động ----------------
  async function init(h) {
    hooks = Object.assign(hooks, h);
    hooks.onHistory(history);
    // Lần đầu bật đồng bộ trên thiết bị đã có dữ liệu: coi như có thay đổi chưa lưu để không bị bản máy chủ ghi đè mà không hỏi
    if (firstRun && hooks.hasLocalData()) { meta.dirty = true; saveMeta(); }
    if (location.protocol === 'file:') return;
    if (meta.enabled) setStatus('checking');
    try {
      const me = await api('GET', 'api/me');
      email = me.email;
      if (!meta.enabled) { meta.enabled = true; saveMeta(); }
      await pull(true);
    } catch (e) {
      if (e.status === 404 || (e.body && e.body.error === 'noapi')) {
        // Không có máy chủ (bản tĩnh) → chỉ lưu trên máy
        if (meta.enabled) { meta.enabled = false; saveMeta(); }
        setStatus('off');
      } else if (meta.enabled) {
        handleError(e);
      } else if (e.status === 401 || e.status === 503) {
        handleError(e);
      }
    }
    if (!init._bound) {
      init._bound = true;
      // Mở lại app / có mạng lại → lấy thay đổi từ thiết bị khác và gửi thay đổi còn treo
      window.addEventListener('online', () => (meta.enabled ? pull(true) : init({})));
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && meta.enabled) pull(); });
    }
  }

  const api_ = { init, markDirty, pull: () => pull(true), push, addHistory, getHistory, deleteHistory, get status() { return status; }, get email() { return email; }, get enabled() { return meta.enabled; } };
  window.XSync = api_;
})();
