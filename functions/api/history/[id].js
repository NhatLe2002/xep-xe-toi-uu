import { json } from '../../../server/auth.js';

export async function onRequestGet({ env, data, params }) {
  const row = await env.DB.prepare('SELECT id, created_at, summary, data FROM history WHERE user = ? AND id = ?').bind(data.user, params.id).first();
  if (!row) return json({ error: 'Không tìm thấy' }, 404);
  return json({ id: row.id, createdAt: row.created_at, summary: JSON.parse(row.summary), snapshot: JSON.parse(row.data) });
}

export async function onRequestDelete({ env, data, params }) {
  await env.DB.prepare('DELETE FROM history WHERE user = ? AND id = ?').bind(data.user, params.id).run();
  return json({ ok: true });
}
