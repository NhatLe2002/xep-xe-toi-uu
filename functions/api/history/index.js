import { json } from '../../../server/auth.js';

const MAX_BYTES = 1_500_000;
const KEEP = 500; // giữ tối đa 500 lần xếp gần nhất cho mỗi người

// GET: danh sách tóm tắt (không kèm dữ liệu đầy đủ), mới nhất trước
export async function onRequestGet({ env, data }) {
  const { results } = await env.DB.prepare('SELECT id, created_at, summary FROM history WHERE user = ? ORDER BY created_at DESC LIMIT ?')
    .bind(data.user, KEEP).all();
  return json({ items: results.map((r) => ({ id: r.id, createdAt: r.created_at, summary: JSON.parse(r.summary) })) });
}

// POST {id, createdAt, summary, snapshot}: thêm hoặc cập nhật 1 lần xếp
export async function onRequestPost({ request, env, data }) {
  const text = await request.text();
  if (text.length > MAX_BYTES) return json({ error: 'Dữ liệu quá lớn' }, 413);
  let b;
  try { b = JSON.parse(text); } catch { return json({ error: 'JSON không hợp lệ' }, 400); }
  if (!b || typeof b.id !== 'string' || !/^[\w-]{1,64}$/.test(b.id)) return json({ error: 'id không hợp lệ' }, 400);
  if (!b.snapshot || typeof b.snapshot !== 'object') return json({ error: 'Thiếu snapshot' }, 400);
  const createdAt = isNaN(Date.parse(b.createdAt)) ? new Date().toISOString() : new Date(b.createdAt).toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO history (user, id, created_at, summary, data) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(user, id) DO UPDATE SET created_at = excluded.created_at, summary = excluded.summary, data = excluded.data`)
      .bind(data.user, b.id, createdAt, JSON.stringify(b.summary || {}), JSON.stringify(b.snapshot)),
    env.DB.prepare(`DELETE FROM history WHERE user = ? AND id NOT IN
                    (SELECT id FROM history WHERE user = ? ORDER BY created_at DESC LIMIT ?)`)
      .bind(data.user, data.user, KEEP),
  ]);
  return json({ ok: true });
}
