const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '../..');
const calc = require(path.join(root, 'lib/condominio/calc.js'));

test('dueDateFor limita el día a 1–28', () => {
  assert.equal(calc.dueDateFor('202603', 5), '2026-03-05');
  assert.equal(calc.dueDateFor('202602', 31), '2026-02-28');
});

test('los pagos se aplican a la deuda más antigua y el excedente es saldo a favor', () => {
  const charges = [{ id: 'b', period: '202602', amount: 100, due_date: '2026-02-05' }, { id: 'a', period: '202601', amount: 100, due_date: '2026-01-05' }];
  const r = calc.allocate(charges, [{ amount: 150 }]);
  assert.deepEqual(r.rows.map(x => [x.id, x.pending]), [['a', 0], ['b', 50]]);
  assert.equal(calc.allocate(charges, [{ amount: 250 }]).credit, 50);
});

test('antigüedad de saldos por días de atraso', () => {
  const rows = [{ period: '202601', pending: 10, due_date: '2026-01-05' }, { period: '202603', pending: 20, due_date: '2026-03-05' }, { period: '202604', pending: 5, due_date: '2026-04-05' }];
  const a = calc.aging(rows, '2026-04-01');
  assert.equal(a.d90, 10); assert.equal(a.d30, 20); assert.equal(a.corriente, 5);
});

test('accounts calcula saldo, vencido y meses atrasados por unidad', () => {
  const units = [{ id: 'u1', code: '101', owner_name: 'Ana' }, { id: 'u2', code: '102' }];
  const charges = [
    { id: 'c1', unit_id: 'u1', period: '202601', kind: 'cuota', amount: 100, due_date: '2026-01-05' },
    { id: 'c2', unit_id: 'u1', period: '202602', kind: 'cuota', amount: 100, due_date: '2026-02-05' },
    { id: 'c3', unit_id: 'u2', period: '202602', kind: 'cuota', amount: 100, due_date: '2026-02-05' },
  ];
  const payments = [{ unit_id: 'u1', amount: 100 }, { unit_id: 'u2', amount: 100 }];
  const [a, b] = calc.accounts(units, charges, payments, '2026-03-01');
  assert.equal(a.balance, 100); assert.equal(a.overdue_amount, 100); assert.equal(a.overdue_months, 1);
  assert.equal(b.balance, 0); assert.equal(b.overdue_amount, 0);
});

test('presupuesto vs gastos por categoría', () => {
  const r = calc.budgetVsActual([{ category: 'Seguridad', amount: 1000 }, { category: 'Limpieza', amount: 500 }], [{ category: 'Seguridad', amount: 250 }, { category: 'Seguridad', amount: 250 }, { category: 'Otros', amount: 40 }]);
  const seg = r.rows.find(x => x.category === 'Seguridad');
  assert.equal(seg.actual, 500); assert.equal(seg.pct, 50); assert.equal(seg.diff, 500);
  assert.equal(r.rows.find(x => x.category === 'Otros').pct, null);
  assert.equal(r.total.budget, 1500); assert.equal(r.total.actual, 540);
});

test('las reservas que se tocan chocan; las contiguas no', () => {
  assert.equal(calc.overlaps('18:00', '22:00', '20:00', '23:00'), true);
  assert.equal(calc.overlaps('18:00', '20:00', '20:00', '23:00'), false);
});

function loadApi(session, db = { from() { throw new Error('no debe tocar la base'); } }) {
  const stub = (rel, exports) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('lib/supabase.js', db);
  stub('lib/auth.js', { authenticate: async () => session });
  for (const m of ['api/condominio.js', 'lib/condominio/context.js', 'lib/condominio/api.js']) delete require.cache[require.resolve(path.join(root, m))];
  return require(path.join(root, 'api/condominio.js'));
}
const call = async (handler, { method = 'GET', route = 'me', body = {} } = {}) => {
  let code = 200, out; const res = { setHeader() {}, status(c) { code = c; return this; }, json(o) { out = o; return this; } };
  await handler({ method, query: { route }, body, headers: {} }, res); return { code, out };
};

test('sin sesión 401; sin acceso al módulo 403; administrador y con acceso entran', async () => {
  assert.equal((await call(loadApi(null))).code, 401);
  assert.equal((await call(loadApi({ role: 'user', tenantId: 't', userId: 'u', username: 'x' }))).code, 403);
  assert.equal((await call(loadApi({ role: 'user', access_condominio: true, tenantId: 't', userId: 'u', username: 'x' }))).code, 200);
  assert.equal((await call(loadApi({ role: 'admin', tenantId: 't', userId: 'u', username: 'x' }))).code, 200);
});

test('rutas desconocidas 404 y método incorrecto 405', async () => {
  const h = loadApi({ role: 'admin', tenantId: 't', userId: 'u', username: 'x' });
  assert.equal((await call(h, { route: 'nada' })).code, 404);
  assert.equal((await call(h, { method: 'DELETE', route: 'condos' })).code, 405);
});

test('validaciones se rechazan antes de tocar la base', async () => {
  const h = loadApi({ role: 'admin', tenantId: 't', userId: 'u', username: 'x' });
  const r = await call(h, { method: 'POST', route: 'condos', body: { name: 'A' } });
  assert.equal(r.code, 400);
  const r2 = await call(h, { method: 'POST', route: 'condos', body: { name: 'Torre Azul', due_day: 40 } });
  assert.equal(r2.code, 400);
});

test('monthKeys y series: últimos meses y totales por mes', () => {
  assert.deepEqual(calc.monthKeys(3, new Date('2026-01-15T00:00:00Z')), ['2025-11', '2025-12', '2026-01']);
  const s = calc.series(['2026-01', '2026-02'], [{ period: '202601', amount: 100 }, { period: '202602', amount: 50 }], [{ paid_at: '2026-01-10', amount: 30 }, { paid_at: '2026-02-03', amount: 20 }], [{ spent_at: '2026-02-20', amount: 7 }]);
  assert.deepEqual(s, [{ month: '2026-01', billed: 100, collected: 30, expenses: 0 }, { month: '2026-02', billed: 50, collected: 20, expenses: 7 }]);
});

test('una nota de crédito liquida la cuota vencida sin registrarla como pago', () => {
  const unit = { id: 'u1', code: '101' };
  const charges = [
    { id: 'cuota', unit_id: 'u1', kind: 'cuota', period: '202601', due_date: '2026-01-05', amount: 1000 },
    { id: 'nc', unit_id: 'u1', kind: 'extra', period: '202602', due_date: '2026-02-05', amount: -1000 },
  ];
  const a = calc.accounts([unit], charges, [], '2026-03-01')[0];
  assert.equal(a.balance, 0); assert.equal(a.overdue_amount, 0);
  assert.equal(a.overdue_months, 0); assert.equal(a.credit, 0); assert.equal(a.paid, 0);
  assert.deepEqual(a.aging, { corriente: 0, d30: 0, d60: 0, d90: 0, d90p: 0 });
  assert.deepEqual(calc.allocate(charges, []).rows.map(x => [x.id, x.amount, x.pending]), [['cuota', 1000, 0], ['nc', -1000, 0]]);
  assert.deepEqual(calc.series(['2026-02'], charges, [], []), [{ month: '2026-02', billed: -1000, collected: 0, expenses: 0 }]);
});

test('crédito parcial y pago se aplican a la cuota más antigua primero', () => {
  const charges = [
    { id: 'next', kind: 'cuota', period: '202603', due_date: '2026-03-05', amount: 500 },
    { id: 'nc', kind: 'extra', period: '202602', due_date: '2026-02-05', amount: -250 },
    { id: 'old', kind: 'cuota', period: '202601', due_date: '2026-01-05', amount: 1000 },
  ].map(c => ({ ...c, unit_id: 'u1' }));
  const payments = [{ unit_id: 'u1', amount: 400, paid_at: '2026-02-04' }];
  const a = calc.accounts([{ id: 'u1' }], charges, payments, '2026-02-20')[0];
  assert.equal(a.balance, 850); assert.equal(a.overdue_amount, 350);
  assert.equal(a.overdue_months, 1); assert.equal(a.aging.corriente, 500); assert.equal(a.aging.d60, 350);
  const r = calc.allocate(charges, payments);
  assert.deepEqual(r.rows.map(x => [x.id, x.pending]), [['old', 350], ['nc', 0], ['next', 500]]);
  assert.equal(a.balance, calc.r2(r.rows.reduce((s, x) => s + x.pending, 0) - r.credit));
  assert.equal(a.paid, 400);
  assert.equal(calc.series(['2026-02'], charges, payments, [])[0].collected, 400);
});

test('créditos excedentes y sobrepagos quedan como saldo a favor, aislados por unidad', () => {
  const charges = [
    { id: 'old1', unit_id: 'u1', kind: 'cuota', period: '202601', due_date: '2026-01-05', amount: 1000 },
    { id: 'nc1', unit_id: 'u1', kind: 'extra', period: '202602', due_date: '2026-02-05', amount: -1200.23 },
    { id: 'old2', unit_id: 'u2', kind: 'cuota', period: '202601', due_date: '2026-01-05', amount: 200 },
  ];
  const payments = [{ unit_id: 'u1', amount: 50.10 }];
  const [a, b] = calc.accounts([{ id: 'u1' }, { id: 'u2' }], charges, payments, '2026-03-01');
  assert.equal(a.balance, -250.33); assert.equal(a.credit, 250.33);
  assert.equal(a.overdue_amount, 0); assert.equal(a.overdue_months, 0);
  assert.equal(b.balance, 200); assert.equal(b.overdue_amount, 200);
  assert.equal(b.overdue_months, 1); assert.equal(b.credit, 0);
  const solo = calc.allocate([{ id: 'nc', period: '202601', amount: -75.01 }], []);
  assert.equal(solo.credit, 75.01); assert.equal(solo.rows[0].pending, 0);
});

// Réplica mínima de consultas SELECT, sin credenciales ni escrituras reales.
function ledgerDb(tables) {
  return {
    from(table) {
      assert.ok(Object.hasOwn(tables, table), table);
      let rows = [...tables[table]];
      const q = {
        select() { return q; },
        eq(k, v) { rows = rows.filter(r => r[k] === v); return q; },
        gte(k, v) { rows = rows.filter(r => r[k] >= v); return q; },
        in(k, v) { rows = rows.filter(r => v.includes(r[k])); return q; },
        order(k, { ascending }) { rows.sort((a, b) => (ascending ? 1 : -1) * String(a[k]).localeCompare(String(b[k]))); return q; },
        limit(n) { return Promise.resolve({ data: rows.slice(0, n), error: null }); },
        maybeSingle() { assert.ok(rows.length <= 1); return Promise.resolve({ data: rows[0] || null, error: null }); },
      };
      return q;
    },
  };
}

test('API Condominios: Resumen, cuentas y estado muestran crédito aplicado, no morosidad ni cobro ficticio', async () => {
  const tenant_id = 't';
  const condo_id = '10000000-0000-0000-0000-000000000001';
  const unit_id = '10000000-0000-0000-0000-000000000002';
  const base = { tenant_id, condo_id, unit_id, status: 'active' };
  const now = new Date().toISOString().slice(0, 7);
  const db = ledgerDb({
    cd_condos: [{ tenant_id, id: condo_id }],
    cd_units: [{ ...base, id: unit_id, code: '101' }],
    cd_charges: [
      { ...base, id: 'cuota', kind: 'cuota', period: '202001', due_date: '2020-01-05', amount: 1000 },
      { ...base, id: 'nc', kind: 'extra', period: now.replace('-', ''), due_date: now + '-05', amount: -850 },
      { ...base, id: 'anulada', kind: 'extra', period: now.replace('-', ''), amount: -500, status: 'void' },
    ],
    cd_payments: [{ ...base, amount: 150, paid_at: now + '-01' }],
    cd_expenses: [], cd_requests: [], cd_bookings: [],
  });
  const h = loadApi({ role: 'admin', tenantId: tenant_id, userId: 'u', username: 'demo' }, db);
  const results = await Promise.all([
    call(h, { route: 'condos/' + condo_id + '/accounts' }),
    call(h, { route: 'units/' + unit_id + '/statement' }),
    call(h, { route: 'condos/' + condo_id + '/dashboard' }),
  ]);
  assert.deepEqual(results.map(x => x.code), [200, 200, 200]);
  const [a, s, d] = results.map(x => x.out);
  assert.equal(a.totals.balance, 0); assert.equal(a.totals.overdue_amount, 0); assert.equal(a.totals.morosos, 0);
  assert.equal(a.totals.paid, 150); assert.equal(a.accounts[0].overdue_months, 0);
  assert.equal(s.account.balance, 0); assert.equal(s.account.overdue_amount, 0);
  assert.deepEqual(s.charges.map(x => [x.id, x.pending]), [['cuota', 0], ['nc', 0]]);
  assert.equal(s.payments.length, 1);
  assert.equal(d.receivable, 0); assert.equal(d.overdue, 0); assert.equal(d.morosos, 0);
  assert.deepEqual(d.top_debtors, []); assert.equal(d.collected_month, 150);
  assert.equal(d.monthly.at(-1).collected, 150);
});
