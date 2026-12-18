const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.COBROS_UNSUB_SECRET = 'test-secret-repeats';

let seq = 0;
const db = { cobros_repeats: [], cobros_outbox: [], cobros_campaigns: [], cobros_optouts: [{ tenant_id: 't1', email: 'baja@x.com' }], cobros_clients: [{ tenant_id: 't1', email: 'no@x.com', opt_in_email: false }] };
function from(table) {
  const f = []; let mode = 'select', patch = null, lim = 999, single = false, maybe = false;
  const q = {
    select() { return q; }, order() { return q; }, limit(n) { lim = n; return q; },
    eq(k, v) { f.push(r => r[k] === v); return q; }, lte(k, v) { f.push(r => String(r[k]) <= String(v)); return q; },
    in(k, v) { f.push(r => v.includes(r[k])); return q; },
    update(p) { mode = 'update'; patch = p; return q; }, insert(p) { mode = 'insert'; patch = p; return q; }, delete() { mode = 'delete'; return q; },
    single() { single = true; return q; }, maybeSingle() { maybe = true; return q; },
    then(res, rej) {
      let out;
      if (mode === 'insert') { const arr = (Array.isArray(patch) ? patch : [patch]).map(r => ({ id: 'id' + (++seq), ...r })); db[table].push(...arr); out = { data: single ? arr[0] : arr, error: null }; }
      else {
        const rows = db[table].filter(r => f.every(fn => fn(r)));
        if (mode === 'update') { rows.forEach(r => Object.assign(r, patch)); out = { data: rows.map(r => ({ id: r.id })), error: null }; }
        else if (mode === 'delete') { db[table] = db[table].filter(r => !rows.includes(r)); out = { data: null, error: null }; }
        else out = { data: single || maybe ? (rows[0] || null) : rows.slice(0, lim), error: null };
      }
      return Promise.resolve(out).then(res, rej);
    } };
  return q;
}
const sbPath = require.resolve('../../lib/supabase'); require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { from } };
const mPath = require.resolve('../../lib/cobros/messaging');
require.cache[mPath] = { id: mPath, filename: mPath, loaded: true, exports: { providers: () => ({}), dispatch: async () => ({ ok: true }) } };
const api = require('../../lib/cobros/api');
const ctx = { tenantId: 't1', userId: 'u1' };
const base = { name: 'Nexo semanal', auto: true, offer: 'nexo', every_days: 7, duration_days: 30, confirm: true, emails: [{ email: 'a@x.com', name: 'Ana' }, { email: 'baja@x.com' }, { email: 'no@x.com' }, { email: 'b@x.com' }] };

test('envíos repetidos: se validan frecuencia, duración y confirmación', async () => {
  await assert.rejects(api.createRepeat(ctx, { ...base, confirm: false }), /Confirma/);
  await assert.rejects(api.createRepeat(ctx, { ...base, every_days: 0 }), /cada cuántos días/);
  await assert.rejects(api.createRepeat(ctx, { ...base, duration_days: 400 }), /cuánto tiempo/);
  await assert.rejects(api.createRepeat(ctx, { ...base, auto: false }), /asunto y el mensaje/);
});

test('envíos repetidos: encola sin bajas, se repite cada N días y termina al pasar el tiempo', async () => {
  const t0 = Date.now();
  const c = await api.createRepeat(ctx, base); assert.match(c.message, /cada 7 días durante 30 días/);
  const r1 = await api.runRepeats(t0 + 1000);
  assert.equal(r1.series, 1); assert.equal(r1.queued, 2); assert.equal(r1.skipped, 2);
  assert.deepEqual(db.cobros_outbox.map(o => o.to_email).sort(), ['a@x.com', 'b@x.com']);
  assert.ok(db.cobros_outbox.every(o => o.status === 'queued' && o.sender === 'noreply' && o.campaign_id));
  // Antes de que pasen 7 días no se repite.
  assert.equal((await api.runRepeats(t0 + 3 * 864e5)).series, 0);
  // Quien se da de baja entre una vuelta y otra ya no entra.
  db.cobros_optouts.push({ tenant_id: 't1', email: 'b@x.com' });
  const r2 = await api.runRepeats(t0 + 8 * 864e5);
  assert.equal(r2.queued, 1); assert.equal(db.cobros_outbox.length, 3);
  assert.equal(db.cobros_repeats[0].runs, 2);
  // Pasado el tiempo elegido, termina y no encola más.
  const r3 = await api.runRepeats(t0 + 40 * 864e5);
  assert.equal(r3.queued, 0); assert.equal(db.cobros_repeats[0].status, 'finished'); assert.equal(db.cobros_outbox.length, 3);
});

test('envíos repetidos: detener y eliminar; la pasada del cron y la pantalla lo usan', async () => {
  const c = await api.createRepeat(ctx, { ...base, name: 'Otro' });
  await api.stopRepeat(ctx, c.id);
  assert.equal((await api.runRepeats(Date.now() + 864e5)).series, 0);
  await api.deleteRepeat(ctx, c.id);
  assert.ok(!db.cobros_repeats.some(r => r.id === c.id));
  const fs = require('fs'), path = require('path'), rd = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
  assert.match(rd('api/cobros.js'), /api\.runRepeats\(\)/);
  assert.match(rd('public/cobros/index.html'), /Repetir este envío automáticamente/);
  assert.match(rd('supabase/migrations/202612180001_cobros_repeticiones.sql'), /alter table public\.cobros_repeats enable row level security/);
});
