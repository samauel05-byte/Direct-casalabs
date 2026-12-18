const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../lib/cobros/logic');
const today = L.todayDO();
const iso = n => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const db = {
  cobros_invoices: [
    { id: 'i1', client_id: 'c1', concept: 'Mantenimiento', amount: 1000, currency: 'DOP', status: 'overdue', due_date: iso(-5), paid_at: null },
    { id: 'i2', client_id: 'c2', concept: 'Plan', amount: 500, currency: 'DOP', status: 'pending', due_date: iso(2), paid_at: null },
    { id: 'i3', client_id: 'c2', concept: 'Lejano', amount: 700, currency: 'DOP', status: 'pending', due_date: iso(90), paid_at: null },
    { id: 'i4', client_id: 'c1', concept: 'Pagado', amount: 300, currency: 'DOP', status: 'paid', due_date: iso(-20), paid_at: new Date().toISOString() },
    { id: 'i5', client_id: 'c1', concept: 'USD', amount: 50, currency: 'USD', status: 'paid', due_date: iso(-20), paid_at: new Date().toISOString() } ],
  cobros_clients: [{ id: 'c1', name: 'Ana SRL' }, { id: 'c2', name: 'Luis SA' }], cobros_log: [{ id: 'l1', kind: 'promo', status: 'sent', created_at: new Date().toISOString() }],
  cobros_repeats: [{ id: 'r1', status: 'active' }], cobros_replies: [{ id: 'p1', status: 'new' }], cobros_optouts: [{ email: 'a@x.com' }, { email: 'b@x.com' }] };
function from(table) {
  let head = false; const q = {
    select(_c, o) { head = !!(o && o.head); return q; }, eq() { return q; }, in() { return q; }, gte() { return q; }, order() { return q; }, limit() { return q; },
    then(res, rej) { const rows = db[table] || []; return Promise.resolve(head ? { count: rows.length, data: null, error: null } : { data: rows, error: null }).then(res, rej); } };
  return q;
}
const sbPath = require.resolve('../../lib/supabase'); require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { from } };
const mPath = require.resolve('../../lib/cobros/messaging');
require.cache[mPath] = { id: mPath, filename: mPath, loaded: true, exports: { providers: () => ({}), dispatch: async () => ({ ok: true }) } };
const api = require('../../lib/cobros/api');

test('resumen de Cobros: vencidos, próximos, cobrado por mes y estado de promociones', async () => {
  const d = await api.dashboard({ tenantId: 't1' });
  assert.equal(d.overdue.length, 1); assert.equal(d.overdue[0].client, 'Ana SRL'); assert.equal(d.overdue[0].days, -5);
  assert.deepEqual(d.upcoming.map(r => r.concept), ['Plan']);               // el de 90 días queda fuera
  assert.equal(d.monthly.length, 6); const cur = d.monthly[5]; assert.equal(cur.month, today.slice(0, 7)); assert.equal(cur.DOP, 300); assert.equal(cur.USD, 50);
  assert.equal(d.openCount, 3); assert.equal(d.paidCount, 2);
  assert.equal(d.promo.sent30, 1); assert.equal(d.promo.repeatsActive, 1); assert.equal(d.promo.repliesNew, 1); assert.equal(d.promo.optouts, 2);
  assert.equal(d.totals.DOP.receivable, 2200);
});

test('Cobros: la pantalla muestra el resumen nuevo (tarjetas, gráfico, vencimientos y promociones)', () => {
  const ui = require('fs').readFileSync(require('path').join(__dirname, '../../public/cobros/index.html'), 'utf8');
  for (const t of ['Cobrado por mes', 'Vencen pronto', 'Promociones y respuestas', 'Diagnóstico de buzones', 'class="stats"']) assert.ok(ui.includes(t), t);
});

test('Cobros: pestaña Clientes con resumen, búsqueda y filtros', () => {
  const ui = require('fs').readFileSync(require('path').join(__dirname, '../../public/cobros/index.html'), 'utf8');
  for (const t of ['id="cli-q"', 'id="cli-tag"', 'id="cli-cons"', 'Aceptan correos', 'Sin consentimiento', 'data-optout', 'data-delcli', '+ Nuevo cliente']) assert.ok(ui.includes(t), t);
});
