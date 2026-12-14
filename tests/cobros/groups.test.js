const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
process.env.COBROS_UNSUB_SECRET = 'test-secret';

// Supabase en memoria: solo lo que usan los grupos.
const db = { cobros_groups: [], cobros_campaigns: [{ id: 'c1', tenant_id: 't1', name: 'Topografía' }], cobros_log: [
  { tenant_id: 't1', campaign_id: 'c1', channel: 'email', recipient: 'a@x.com' }, { tenant_id: 't1', campaign_id: 'c1', channel: 'email', recipient: 'b@x.com' },
  { tenant_id: 't1', campaign_id: 'c1', channel: 'email', recipient: 'A@x.com' }, { tenant_id: 't2', campaign_id: 'c1', channel: 'email', recipient: 'otro@x.com' }] };
let ids = 0;
function from(table) {
  const f = []; let mode = 'select', patch = null, row = null;
  const q = {
    select() { return q; }, order() { return q; }, limit() { return q; },
    eq(k, v) { f.push(r => r[k] === v); return q; },
    ilike(k, v) { f.push(r => String(r[k]).toLowerCase() === String(v).toLowerCase()); return q; },
    insert(r) { mode = 'insert'; row = r; return q; }, update(p) { mode = 'update'; patch = p; return q; }, delete() { mode = 'delete'; return q; },
    single() { q._single = true; return q; }, maybeSingle() { q._maybe = true; return q; },
    then(res, rej) {
      let out;
      const rows = db[table].filter(r => f.every(fn => fn(r)));
      if (mode === 'insert') { const n = { id: 'g' + (++ids), ...row }; db[table].push(n); out = { data: n, error: null }; }
      else if (mode === 'update') { rows.forEach(r => Object.assign(r, patch)); out = { data: rows, error: null }; }
      else if (mode === 'delete') { db[table] = db[table].filter(r => !rows.includes(r)); out = { data: rows, error: null }; }
      else out = { data: q._maybe || q._single ? (rows[0] || null) : rows, error: null };
      return Promise.resolve(out).then(res, rej);
    },
  };
  return q;
}
const sbPath = require.resolve('../../lib/supabase');
require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { from } };
const api = require('../../lib/cobros/api');
const ctx = { tenantId: 't1' };

test('grupos: guardar, volver a guardar con el mismo nombre actualiza, listar y eliminar', async () => {
  const r1 = await api.saveGroup(ctx, { name: 'Ingenieros', emails: [{ email: 'A@x.com', name: 'Ana' }, { email: 'a@x.com' }, { email: 'malo' }] });
  assert.equal(r1.count, 1); assert.equal(r1.updated, false);
  const r2 = await api.saveGroup(ctx, { name: 'ingenieros', emails: [{ email: 'a@x.com' }, { email: 'b@x.com' }] });
  assert.equal(r2.updated, true);
  const { groups } = await api.listGroups(ctx);
  assert.equal(groups.length, 1); assert.equal(groups[0].count, 2);
  await assert.rejects(() => api.saveGroup(ctx, { name: '', emails: [{ email: 'a@x.com' }] }), /nombre/i);
  await assert.rejects(() => api.saveGroup(ctx, { name: 'Vacío', emails: [] }), /v[aá]lidos/i);
  await api.deleteGroup(ctx, groups[0].id);
  assert.equal((await api.listGroups(ctx)).groups.length, 0);
});

test('grupos: recuperar como grupo los correos de una campaña ya enviada (solo de esta firma, sin repetidos)', async () => {
  const r = await api.groupFromCampaign(ctx, { campaign_id: 'c1', name: 'Topografía' });
  assert.equal(r.count, 2);
  await assert.rejects(() => api.groupFromCampaign(ctx, { campaign_id: 'nope' }), /no encontrada/i);
});

test('grupos: la pantalla y las rutas existen y la tabla tiene RLS cerrada', () => {
  const root = path.join(__dirname, '../..');
  const ui = fs.readFileSync(path.join(root, 'public/cobros/index.html'), 'utf8');
  assert.match(ui, /Grupos guardados/); assert.match(ui, /id="grp-save"/); assert.match(ui, /groups\/from-campaign/);
  assert.match(fs.readFileSync(path.join(root, 'api/cobros.js'), 'utf8'), /\^groups\$/);
  assert.match(fs.readFileSync(path.join(root, 'supabase/migrations/202612150001_cobros_grupos.sql'), 'utf8'), /alter table public\.cobros_groups enable row level security/);
});
