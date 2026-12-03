import { json } from '../../server/auth.js';

const MAX_BYTES = 1_500_000;

// GET: dữ liệu làm việc hiện tại (kho, xe, đơn, danh bạ, cài đặt, kết quả gần nhất)
export async function onRequestGet({ env, data }) {
  const row = await env.DB.prepare('SELECT version, data, updated_at FROM app_state WHERE user = ?').bind(data.user).first();
  if (!row) return json({ version: 0, data: null, updatedAt: null });
  return json({ version: row.version, data: JSON.parse(row.data), updatedAt: row.updated_at });
}

// PUT {baseVersion, data, force}: chỉ ghi khi baseVersion khớp bản trên máy chủ (tránh ghi đè sửa đổi từ thiết bị khác).
// force = true: ghi đè bất kể phiên bản (người dùng đã chọn giữ bản trên máy này).
export async function onRequestPut({ request, env, data }) {
  const text = await request.text();
  if (text.length > MAX_BYTES) return json({ error: 'Dữ liệu quá lớn' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'JSON không hợp lệ' }, 400); }
  if (!body || typeof body.data !== 'object' || body.data === null) return json({ error: 'Thiếu data' }, 400);
  const base = Number(body.baseVersion) || 0;
  const payload = JSON.stringify(body.data);
  const now = new Date().toISOString();
  const db = env.DB;

  const cur = await db.prepare('SELECT version FROM app_state WHERE user = ?').bind(data.user).first();
  const curVersion = cur ? cur.version : 0;
  if (!body.force && curVersion !== base) return conflict(db, data.user);

  const next = curVersion + 1;
  let res;
  if (!cur) {
    res = await db.prepare('INSERT INTO app_state (user, version, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user) DO NOTHING')
      .bind(data.user, next, payload, now).run();
  } else {
    res = await db.prepare('UPDATE app_state SET version = ?, data = ?, updated_at = ? WHERE user = ? AND version = ?')
      .bind(next, payload, now, data.user, curVersion).run();
  }
  // Có thiết bị khác ghi chen giữa lúc đọc và ghi
  if (!res.meta || res.meta.changes !== 1) return conflict(db, data.user);
  return json({ version: next, updatedAt: now });
}

async function conflict(db, user) {
  const row = await db.prepare('SELECT version, data, updated_at FROM app_state WHERE user = ?').bind(user).first();
  return json({ error: 'conflict', version: row ? row.version : 0, data: row ? JSON.parse(row.data) : null, updatedAt: row ? row.updated_at : null }, 409);
}
