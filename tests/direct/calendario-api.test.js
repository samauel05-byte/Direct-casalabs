// Prueba del endpoint /api/calendario con sus dependencias simuladas (sin base de datos ni correo reales).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '../..');

function load({ session, sub, mailOk = true, configured = true, allowed = true, sendResult = { ok: true } }) {
  const sent = [];
  const stub = (rel, exports) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('lib/supabase.js', { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: sub, error: null }) }) }), upsert: async () => ({ error: null }) }) });
  stub('lib/auth.js', { authenticate: async () => session });
  stub('lib/mail.js', { configured: () => configured, send: async m => { sent.push(m); return sendResult; } });
  stub('lib/rate-limit.js', { allow: async () => allowed });
  delete require.cache[require.resolve(path.join(root, 'api/calendario.js'))];
  return { handler: require(path.join(root, 'api/calendario.js')), sent };
}
const call = async (handler, { method = 'POST', route = 'alerts/test', body = {}, headers = {} } = {}) => {
  let code = 200, out; const res = { setHeader() {}, status(c) { code = c; return this; }, json(o) { out = o; return this; } };
  await handler({ method, query: { route }, body, headers }, res); return { code, out };
};
const user = { userId: 'u1', role: 'user', access_mora: true, tenantId: 't1' };
const sub = { user_id: 'u1', email: 'yo@ejemplo.com', enabled: true, days: [3, 1, 0], cierre: 12, grupos: ['itbis', 'formatos'] };

test('sin sesión: 401; sin acceso a Intereses moratorios: 403', async () => {
  assert.equal((await call(load({ session: null }).handler)).code, 401);
  assert.equal((await call(load({ session: { ...user, access_mora: false } }).handler)).code, 403);
  assert.equal((await call(load({ session: { ...user, access_mora: false, role: 'admin' }, sub }).handler)).code, 200);
});

test('la prueba se manda al correo guardado, aunque la petición traiga otra dirección', async () => {
  const { handler, sent } = load({ session: user, sub });
  const r = await call(handler, { body: { to: 'otro@x.com', email: 'otro@x.com' } });
  assert.equal(r.code, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'yo@ejemplo.com');
  assert.match(sent[0].subject, /Correo de prueba/);
});

test('la prueba falla con mensajes claros: sin buzón, sin suscripción, límite y error de envío', async () => {
  const a = await call(load({ session: user, sub, configured: false }).handler);
  assert.equal(a.code, 409); assert.match(a.out.error, /no está configurado/);
  const b = await call(load({ session: user, sub: null }).handler);
  assert.equal(b.code, 400); assert.match(b.out.error, /Guarda primero/);
  const c = await call(load({ session: user, sub, allowed: false }).handler);
  assert.equal(c.code, 429);
  const d = await call(load({ session: user, sub, sendResult: { ok: false, error: 'smtp: x' } }).handler);
  assert.equal(d.code, 502); assert.ok(!/smtp/.test(d.out.error), 'no filtra detalles internos');
  assert.equal((await call(load({ session: user, sub }).handler, { method: 'GET' })).code, 405);
});

test('el cron exige el secreto', async () => {
  const { handler } = load({ session: null });
  assert.equal((await call(handler, { method: 'GET', route: 'cron' })).code, 401);
  assert.equal((await call(handler, { method: 'GET', route: 'cron', headers: { authorization: 'Bearer malo' } })).code, 401);
});
