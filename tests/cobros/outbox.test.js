const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.COBROS_UNSUB_SECRET = 'test-secret-outbox';

const db = { cobros_outbox: [
  { id: 'o1', tenant_id: 't1', to_email: 'Servicios@Cargotecvn.com', to_name: '', subject: 'Nexo', body: 'Hola', sender: 'ventas', campaign_id: 'c1', status: 'queued', created_at: '1' },
  { id: 'o2', tenant_id: 't1', to_email: 'baja@x.com', to_name: '', subject: 'Nexo', body: 'Hola', sender: 'ventas', campaign_id: 'c1', status: 'queued', created_at: '2' },
  { id: 'o3', tenant_id: 't1', to_email: 'ya@x.com', to_name: '', subject: 'Nexo', body: 'Hola', sender: 'ventas', campaign_id: null, status: 'sent', created_at: '0' } ],
  cobros_optouts: [{ tenant_id: 't1', email: 'baja@x.com' }], cobros_clients: [], cobros_campaigns: [{ id: 'c1', sent_count: 0, failed_count: 0, status: 'sending' }] };
function from(table) {
  const f = []; let mode = 'select', patch = null, lim = 99;
  const q = {
    select() { return q; }, order() { return q; }, limit(n) { lim = n; return q; },
    eq(k, v) { f.push(r => r[k] === v); return q; }, update(p) { mode = 'update'; patch = p; return q; }, maybeSingle() { q._m = true; return q; },
    then(res, rej) {
      const rows = db[table].filter(r => f.every(fn => fn(r)));
      let out;
      if (mode === 'update') { rows.forEach(r => Object.assign(r, patch)); out = { data: rows.map(r => ({ id: r.id })), error: null }; }
      else out = { data: q._m ? (rows[0] || null) : rows.slice(0, lim), error: null };
      return Promise.resolve(out).then(res, rej);
    } };
  return q;
}
const sent = [];
const sbPath = require.resolve('../../lib/supabase'); require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { from } };
const mPath = require.resolve('../../lib/cobros/messaging');
require.cache[mPath] = { id: mPath, filename: mPath, loaded: true, exports: { providers: () => ({}), dispatch: async o => { sent.push(o); return { ok: true }; } } };
const api = require('../../lib/cobros/api');

test('cola de correos: sale por ventas@ con pie y cabeceras de baja, respeta bajas y no repite', async () => {
  const r = await api.runOutbox();
  assert.deepEqual(r, { sent: 1, failed: 0, skipped: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].via, 'quote'); assert.equal(sent[0].kind, 'promo'); assert.equal(sent[0].client.email, 'servicios@cargotecvn.com');
  assert.match(sent[0].body, /darte de baja aquí: https:\/\/app\.casalabs\.com\.do\/baja\?t=/);
  assert.match(sent[0].headers['List-Unsubscribe'], /api\/cobros\/unsubscribe\?t=/);
  assert.equal(db.cobros_outbox[0].status, 'sent'); assert.equal(db.cobros_outbox[1].status, 'skipped'); assert.equal(db.cobros_outbox[2].status, 'sent');
  assert.equal(db.cobros_campaigns[0].sent_count, 1);
  const again = await api.runOutbox(); assert.deepEqual(again, { sent: 0, failed: 0, skipped: 0 }); assert.equal(sent.length, 1);
});

test('cola de correos: la pasada del cron la ejecuta y el correo sale por el buzón de ventas', () => {
  const fs = require('fs'), path = require('path');
  assert.match(fs.readFileSync(path.join(__dirname, '../../api/cobros.js'), 'utf8'), /api\.runOutbox\(\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '../../supabase/migrations/202612150002_cobros_outbox.sql'), 'utf8'), /alter table public\.cobros_outbox enable row level security/);
});
