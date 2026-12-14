const test = require('node:test');
const assert = require('node:assert/strict');

function load({ mailOk = true, configured = true, allowed = () => true } = {}) {
  const sent = [];
  const stub = (m, exports) => { require.cache[require.resolve(m)] = { id: m, filename: m, loaded: true, exports }; };
  stub('../../lib/supabase', { from() { throw new Error('no se usa'); } });
  stub('../../lib/db', {});
  stub('../../lib/auth', { authenticate: async () => null, loadProfile: async () => ({}) });
  stub('../../lib/rate-limit', { allow: async (req, scope, max, win, id) => allowed(scope, id), clientKey: () => 'ip' });
  stub('../../lib/licenses', {});
  stub('../../lib/mail', { configured: () => configured, send: async o => { sent.push(o); return mailOk ? { ok: true } : { ok: false, error: 'smtp' }; } });
  const file = require.resolve('../../api/auth/login.js'); delete require.cache[file];
  const handler = require(file);
  const call = async body => { const out = { code: 200, body: null }; const res = { status(c) { out.code = c; return res; }, json(b) { out.body = b; return res; }, end() { return res; } };
    await handler({ method: 'POST', body, headers: {}, socket: {} }, res); return out; };
  return { call, sent };
}

test('«¿Olvidaste tu clave?» avisa por correo al administrador con el usuario y no cambia nada', async () => {
  const w = load();
  const r = await w.call({ forgot: true, username: 'Marcela', note: 'WhatsApp 809-000-0000' });
  assert.equal(r.code, 200); assert.equal(r.body.ok, true);
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.sent[0].to, ['info@casalabs.com.do']);
  assert.match(w.sent[0].subject, /marcela/); assert.match(w.sent[0].text, /Restablecer clave/); assert.match(w.sent[0].text, /809-000-0000/);
});

test('no revela si el usuario existe y valida el formato del usuario', async () => {
  const w = load();
  assert.equal((await w.call({ forgot: true, username: 'ab' })).code, 400);
  assert.equal((await w.call({ forgot: true, username: 'x<script>' })).code, 400);
  assert.equal((await w.call({ forgot: true, username: 'usuarioquenoexiste' })).code, 200);   // misma respuesta exista o no
});

test('límite por usuario: la segunda vez responde igual pero no manda otro correo; mucha frecuencia por conexión da 429', async () => {
  const w = load({ allowed: scope => scope !== 'forgot-user' });
  const r = await w.call({ forgot: true, username: 'ana' });
  assert.equal(r.code, 200); assert.equal(w.sent.length, 0);
  const w2 = load({ allowed: scope => scope !== 'forgot' });
  assert.equal((await w2.call({ forgot: true, username: 'ana' })).code, 429);
});

test('si el correo no está configurado o falla, lo dice sin inventar éxito', async () => {
  assert.equal((await load({ configured: false }).call({ forgot: true, username: 'ana' })).code, 503);
  assert.equal((await load({ mailOk: false }).call({ forgot: true, username: 'ana' })).code, 502);
});
