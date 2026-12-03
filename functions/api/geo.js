import { json } from '../../server/auth.js';

/* Tìm địa chỉ qua Goong (goong.io, dữ liệu Việt Nam, có số nhà). Khoá Goong nằm ở biến môi trường
 * GOONG_API_KEY của Cloudflare Pages nên không lộ ra trình duyệt; route này đi sau _middleware
 * nên chỉ người đã đăng nhập Cloudflare Access mới gọi được (tránh người lạ dùng hết lượt).
 *
 *   GET /api/geo?q=114 vũ tùng&lat=10.8&lng=106.7  -> { results: [{ id, name, address }] }
 *   GET /api/geo?id=<place_id>                       -> { name, address, lat, lng }
 *
 * Lỗi: 501 khi chưa đặt khoá (app tự dùng Photon), 502 khi Goong lỗi/hết lượt.
 */
const BASE = 'https://rsapi.goong.io/v2/place';

async function goong(path, params, key) {
  const url = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, v);
  url.searchParams.set('api_key', key);
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('Goong HTTP ' + res.status);
  const j = await res.json();
  const st = String(j.status || '').toUpperCase();
  if (st === 'ZERO_RESULTS') return {};
  if (st !== 'OK') throw new Error('Goong: ' + (j.error_message || j.status || 'lỗi'));
  return j;
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export async function onRequestGet({ request, env }) {
  const key = env.GOONG_API_KEY;
  if (!key) return json({ error: 'Chưa đặt GOONG_API_KEY' }, 501);
  const sp = new URL(request.url).searchParams;
  try {
    const id = (sp.get('id') || '').trim();
    if (id) {
      const j = await goong('detail', { place_id: id }, key);
      const r = j.result || {};
      const loc = (r.geometry && r.geometry.location) || {};
      if (num(loc.lat) == null || num(loc.lng) == null) throw new Error('Goong: thiếu toạ độ');
      return json({ name: r.name || '', address: r.formatted_address || '', lat: Number(loc.lat), lng: Number(loc.lng) });
    }
    const q = (sp.get('q') || '').trim().slice(0, 200);
    if (q.length < 2) return json({ results: [] });
    const lat = num(sp.get('lat')), lng = num(sp.get('lng'));
    const j = await goong('autocomplete', {
      input: q,
      limit: 6,
      location: lat != null && lng != null ? `${lat.toFixed(4)},${lng.toFixed(4)}` : null,
    }, key);
    const results = (j.predictions || []).filter((p) => p.place_id).map((p) => {
      const sf = p.structured_formatting || {};
      return { id: p.place_id, name: sf.main_text || '', address: p.description || [sf.main_text, sf.secondary_text].filter(Boolean).join(', ') };
    });
    return json({ results });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}
