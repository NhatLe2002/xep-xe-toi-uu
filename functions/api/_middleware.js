import { authenticate, ensureSchema, json } from '../../server/auth.js';

// Chạy trước mọi route /api/*: xác thực, chuẩn bị bảng, gắn email vào context.data.user
export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'Chưa gắn cơ sở dữ liệu D1 (binding tên DB)' }, 503);
  try {
    context.data.user = await authenticate(request, env);
  } catch (err) {
    return json({ error: err.message }, err.status || 401);
  }
  try {
    await ensureSchema(env.DB);
    return await context.next();
  } catch (err) {
    return json({ error: 'Lỗi máy chủ: ' + err.message }, 500);
  }
}
