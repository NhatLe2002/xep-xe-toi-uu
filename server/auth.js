/* Xác thực Cloudflare Access + tạo bảng D1 khi cần. Dùng chung cho mọi route /api. */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS app_state (
     user TEXT PRIMARY KEY,
     version INTEGER NOT NULL,
     data TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS history (
     user TEXT NOT NULL,
     id TEXT NOT NULL,
     created_at TEXT NOT NULL,
     summary TEXT NOT NULL,
     data TEXT NOT NULL,
     PRIMARY KEY (user, id)
   )`,
  `CREATE INDEX IF NOT EXISTS history_user_time ON history (user, created_at DESC)`,
];

let schemaReady = false;
export async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}

export function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

// ---- Kiểm tra JWT do Cloudflare Access ký (RS256) ----
const b64urlToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

let certCache = { team: null, at: 0, keys: new Map() };
async function getKey(team, kid) {
  const fresh = certCache.team === team && Date.now() - certCache.at < 3600_000;
  if (!fresh || !certCache.keys.has(kid)) {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error('Không tải được khoá của Cloudflare Access');
    const { keys } = await res.json();
    const map = new Map();
    for (const jwk of keys || []) {
      map.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
    }
    certCache = { team, at: Date.now(), keys: map };
  }
  return certCache.keys.get(kid);
}

export async function verifyAccessJwt(token, team, aud) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('JWT sai định dạng');
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (header.alg !== 'RS256') throw new Error('JWT sai thuật toán');
  const key = await getKey(team, header.kid);
  if (!key) throw new Error('Không có khoá cho JWT');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('Chữ ký JWT không hợp lệ');
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now) throw new Error('Phiên đăng nhập đã hết hạn');
  if (payload.nbf && payload.nbf > now + 60) throw new Error('JWT chưa có hiệu lực');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new Error('JWT không dành cho ứng dụng này');
  if (payload.iss !== `https://${team}`) throw new Error('JWT sai nơi cấp');
  if (!payload.email) throw new Error('JWT không có email');
  return String(payload.email).toLowerCase();
}

/** Trả về email người dùng, hoặc ném lỗi kèm mã HTTP. */
export async function authenticate(request, env) {
  // Chỉ dùng khi chạy thử trên máy (wrangler pages dev, file .dev.vars). KHÔNG đặt biến này trên Cloudflare.
  if (env.DEV_USER) return String(env.DEV_USER).toLowerCase();
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const aud = env.ACCESS_AUD || '';
  if (!team || !aud) {
    const e = new Error('Máy chủ chưa cấu hình ACCESS_TEAM_DOMAIN và ACCESS_AUD');
    e.status = 503;
    throw e;
  }
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || readCookie(request, 'CF_Authorization');
  if (!token) {
    const e = new Error('Chưa đăng nhập');
    e.status = 401;
    throw e;
  }
  try {
    return await verifyAccessJwt(token, team, aud);
  } catch (err) {
    err.status = 401;
    throw err;
  }
}

function readCookie(request, name) {
  const c = request.headers.get('Cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}
