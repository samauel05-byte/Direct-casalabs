const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const VR = require('../../public/js/vault-recovery');

// Base en memoria mínima + Auth y correo simulados.
function world({ mailOk = true } = {}) {
  const T = { direct_profiles: [{ id: 'u1', first_name: 'Marcela', contact_email: 'marcela@empresa.com', vault_pending: false }, { id: 'u2', contact_email: 'dos@empresa.com' }, { id: 'u3', contact_email: 'dos@empresa.com' }], direct_password_resets: [], direct_active_sessions: [{ user_id: 'u1', session_id: 's' }] };
  const sent = []; const pwChanges = [];
  const from = name => {
    const st = { f: [], op: 'select', patch: null, rows: null, lim: null };
    const api = {
      select() { return api; }, insert(r) { st.op = 'insert'; st.rows = [].concat(r); return api; }, update(p) { st.op = 'update'; st.patch = p; return api; }, delete() { st.op = 'delete'; return api; },
      eq(k, v) { st.f.push(r => r[k] === v); return api; }, is(k, v) { st.f.push(r => (r[k] ?? null) === v); return api; }, not(k, op, v) { st.f.push(r => (r[k] ?? null) !== v); return api; },
      limit(n) { st.lim = n; return api; }, maybeSingle() { st.one = true; return exec(); }, then(a, b) { return exec().then(a, b); },
    };
    async function exec() {
      const tbl = T[name]; let rows;
      if (st.op === 'insert') { rows = st.rows.map(r => ({ id: `id${tbl.length + 1}`, used_at: null, ...r })); tbl.push(...rows); }
      else { rows = tbl.filter(r => st.f.every(f => f(r))); if (st.op === 'update') rows.forEach(r => Object.assign(r, st.patch)); if (st.op === 'delete') rows.forEach(r => tbl.splice(tbl.indexOf(r), 1)); }
      if (st.lim != null) rows = rows.slice(0, st.lim);
      return st.one ? { data: rows[0] ? { ...rows[0] } : null, error: null } : { data: rows.map(r => ({ ...r })), error: null };
    }
    return api;
  };
  const stub = (m, exports) => { require.cache[require.resolve(m)] = { id: m, filename: m, loaded: true, exports }; };
  stub('../../lib/supabase', { from, auth: { admin: { getUserById: async id => ({ data: { user: { email: ({ u1: 'marcela@direct.local', u2: 'a@direct.local', u3: 'b@direct.local' })[id] } } }), updateUserById: async (id, o) => { pwChanges.push([id, o.password]); return { error: null }; } } } });
  stub('../../lib/db', {});
  stub('../../lib/auth', { authenticate: async () => ({ userId: 'u1' }), loadProfile: async () => ({ profile: {} }) });
  stub('../../lib/rate-limit', { allow: async () => true, clientKey: () => 'ip' });
  stub('../../lib/licenses', {});
  stub('../../lib/mail', { configured: () => true, send: async o => { sent.push(o); return mailOk ? { ok: true } : { ok: false, error: 'smtp' }; } });
  const file = require.resolve('../../api/auth/login.js'); delete require.cache[file];
  const handler = require(file);
  const call = async (method, body) => { const out = { code: 200, body: null }; const res = { status(c) { out.code = c; return res; }, json(b) { out.body = b; return res; }, end() { return res; } };
    await handler({ method, body, headers: { authorization: 'Bearer x' }, socket: {} }, res); return out; };
  return { T, sent, pwChanges, call };
}
const tokenFromMail = m => new URL(m.text.match(/https?:\/\/\S+/)[0]).searchParams.get('t');

test('correo registrado: se manda un enlace de un solo uso y solo se guarda el hash del token', async () => {
  const w = world();
  const r = await w.call('POST', { forgot: true, email: 'Marcela@Empresa.com' });
  assert.equal(r.code, 200); assert.match(r.body.message, /Si el correo está registrado/);
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0].to, 'marcela@empresa.com'); assert.match(w.sent[0].text, /usuario: marcela/);
  const tok = tokenFromMail(w.sent[0]);
  assert.equal(w.T.direct_password_resets.length, 1);
  assert.equal(w.T.direct_password_resets[0].token_hash, crypto.createHash('sha256').update(tok).digest('hex'));
  assert.ok(!JSON.stringify(w.T.direct_password_resets).includes(tok));
});

test('correo desconocido o compartido por dos usuarios: misma respuesta y no se manda nada', async () => {
  const w = world();
  const a = await w.call('POST', { forgot: true, email: 'nadie@empresa.com' });
  const b = await w.call('POST', { forgot: true, email: 'dos@empresa.com' });
  assert.deepEqual(a.body, b.body); assert.equal(w.sent.length, 0); assert.equal(w.T.direct_password_resets.length, 0);
  assert.equal((await w.call('POST', { forgot: true, email: 'no-es-correo@' })).code, 400);
});

test('restablecer: cambia la clave, deja la bóveda pendiente con la llave pública, cierra sesiones y el enlace no sirve dos veces', async () => {
  const w = world();
  await w.call('POST', { forgot: true, email: 'marcela@empresa.com' });
  const token = tokenFromMail(w.sent[0]);
  assert.equal((await w.call('POST', { resetCheck: true, token })).code, 200);
  const rec = await VR.makeRecovery('ClaveNueva#2026');
  const body = { reset: true, token, password: 'ClaveNueva#2026', pub: rec.pub, privIv: rec.privIv, privCt: rec.privCt, salt: rec.salt };
  const r = await w.call('POST', body);
  assert.equal(r.code, 200);
  assert.deepEqual(w.pwChanges, [['u1', 'ClaveNueva#2026']]);
  const p = w.T.direct_profiles.find(x => x.id === 'u1');
  assert.equal(p.vault_pending, true); assert.equal(p.recov_pub, rec.pub); assert.equal(p.vault_transfer_ct, null);
  assert.equal(w.T.direct_active_sessions.length, 0);
  assert.equal((await w.call('POST', body)).code, 400);                       // segundo uso
  assert.equal((await w.call('POST', { resetCheck: true, token })).code, 400);
});

test('restablecer: rechaza claves cortas, datos de llave inválidos, tokens falsos y enlaces vencidos', async () => {
  const w = world();
  await w.call('POST', { forgot: true, email: 'marcela@empresa.com' });
  const token = tokenFromMail(w.sent[0]); const rec = await VR.makeRecovery('ClaveNueva#2026');
  const ok = { reset: true, token, password: 'ClaveNueva#2026', pub: rec.pub, privIv: rec.privIv, privCt: rec.privCt, salt: rec.salt };
  assert.equal((await w.call('POST', { ...ok, password: 'corta' })).code, 400);
  assert.equal((await w.call('POST', { ...ok, pub: 'xx' })).code, 400);
  assert.equal((await w.call('POST', { ...ok, token: 'token-inventado-que-no-existe-12345' })).code, 400);
  assert.equal(w.pwChanges.length, 0);
  w.T.direct_password_resets[0].expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await w.call('POST', ok)).code, 400);                           // vencido
  assert.equal(w.pwChanges.length, 0);
});

test('terminar la recuperación: solo con bóveda pendiente y ya activada por un administrador', async () => {
  const w = world();
  const p = w.T.direct_profiles[0];
  const body = { finishRecovery: true, prevSalt: 'x', userSalt: 'v2$' + Buffer.alloc(16, 1).toString('base64'), vaultKeyIv: Buffer.alloc(12, 2).toString('base64'), vaultKeyCt: Buffer.alloc(48, 3).toString('base64') };
  let r = await w.call('PATCH', body); assert.equal(r.body.updated, 0);          // no está pendiente
  Object.assign(p, { vault_pending: true, recov_pub: 'p', vault_transfer_ct: null });
  r = await w.call('PATCH', body); assert.equal(r.body.updated, 0);             // el administrador aún no la activa
  p.vault_transfer_ct = 'ct';
  r = await w.call('PATCH', body); assert.equal(r.body.updated, 1);
  assert.equal(p.vault_pending, false); assert.equal(p.recov_pub, null); assert.equal(p.vault_transfer_ct, null);
});
