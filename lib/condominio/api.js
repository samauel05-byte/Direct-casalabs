// Condominios — lógica de servidor. Todo se filtra por tenant; el navegador nunca toca las tablas.
// Nada se borra: lo que se «elimina» queda anulado (status void/inactive).
const supabase = require('../supabase');
const h = require('../nala/http');
const calc = require('./calc');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const today = () => new Date().toISOString().slice(0, 10);

function isoDate(v, label, required = true) {
  const s = v === undefined || v === null || v === '' ? null : String(v).trim();
  if (!s) { if (required) h.fail(400, `${label} es obligatoria.`); return null; }
  if (!ISO.test(s) || new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s) h.fail(400, `${label} no es una fecha válida (AAAA-MM-DD).`);
  return s;
}
function amount(v, label, { min = 0, allowNegative = false } = {}) {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(n)) h.fail(400, `${label} no es un monto válido.`);
  if (!allowNegative && n < min) h.fail(400, `${label} no puede ser menor que ${min}.`);
  return calc.r2(n);
}
const opt = (v, max = 300) => { const s = typeof v === 'string' ? v.trim().slice(0, max) : ''; return s || null; };
const period = v => h.period(String(v || '').replace('-', ''), 'período');
const oneOf = (v, list, label) => { if (!list.includes(v)) h.fail(400, `${label} no es válido.`); return v; };

async function one(table, ctx, id, label) {
  const { data, error } = await supabase.from(table).select('*').eq('tenant_id', ctx.tenantId).eq('id', h.uuid(id, label)).maybeSingle();
  h.dbError(error);
  if (!data) h.fail(404, `${label} no encontrado.`);
  return data;
}
const getCondo = (ctx, id) => one('cd_condos', ctx, id, 'Condominio');
const getUnit = (ctx, id) => one('cd_units', ctx, id, 'Unidad');

async function list(table, ctx, condoId, { order = 'created_at', asc = false, filter } = {}) {
  let q = supabase.from(table).select('*').eq('tenant_id', ctx.tenantId).eq('condo_id', condoId);
  if (filter) q = filter(q);
  const { data, error } = await q.order(order, { ascending: asc }).limit(5000);
  h.dbError(error);
  return data || [];
}

// ── Condominios ───────────────────────────────────────────────────────────
function condoFields(b, partial) {
  const o = {};
  const set = (k, v) => { if (!partial || b[k] !== undefined) o[k] = v; };
  if (!partial || b.name !== undefined) o.name = h.text(b.name, { max: 180, min: 2, label: 'El nombre' });
  set('rnc', opt(b.rnc, 20)); set('address', opt(b.address)); set('contact', opt(b.contact)); set('notes', opt(b.notes, 2000));
  if (!partial || b.currency !== undefined) o.currency = oneOf(b.currency || 'DOP', ['DOP', 'USD'], 'La moneda');
  if (!partial || b.due_day !== undefined) { const d = Number(b.due_day ?? 5); if (!Number.isInteger(d) || d < 1 || d > 28) h.fail(400, 'El día de vencimiento debe estar entre 1 y 28.'); o.due_day = d; }
  if (!partial || b.default_fee !== undefined) o.default_fee = amount(b.default_fee ?? 0, 'La cuota base');
  if (!partial || b.areas !== undefined) o.areas = (Array.isArray(b.areas) ? b.areas : String(b.areas || '').split(/[\n,]/)).map(a => String(a).trim().slice(0, 80)).filter(Boolean).slice(0, 40);
  if (b.status !== undefined) o.status = oneOf(b.status, ['active', 'inactive'], 'El estado');
  return o;
}
async function listCondos(ctx) {
  const { data, error } = await supabase.from('cd_condos').select('*').eq('tenant_id', ctx.tenantId).order('name');
  h.dbError(error);
  const { data: units } = await supabase.from('cd_units').select('condo_id').eq('tenant_id', ctx.tenantId).eq('status', 'active');
  const n = {}; for (const u of units || []) n[u.condo_id] = (n[u.condo_id] || 0) + 1;
  return { condos: (data || []).map(c => ({ ...c, units: n[c.id] || 0 })) };
}
async function createCondo(ctx, b) {
  const fields = condoFields(b, false);
  const { data, error } = await supabase.from('cd_condos').insert({ ...fields, tenant_id: ctx.tenantId, created_by: ctx.userId }).select('*').single();
  h.dbError(error);
  return { condo: data };
}
async function updateCondo(ctx, id, b) {
  await getCondo(ctx, id);
  const { data, error } = await supabase.from('cd_condos').update({ ...condoFields(b, true), updated_at: new Date().toISOString() }).eq('tenant_id', ctx.tenantId).eq('id', id).select('*').single();
  h.dbError(error);
  return { condo: data };
}

// ── Unidades ──────────────────────────────────────────────────────────────
function unitFields(b, partial, condo) {
  const o = {};
  if (!partial || b.code !== undefined) o.code = h.text(b.code, { max: 40, min: 1, label: 'El código de la unidad' });
  for (const [k, max] of [['owner_name', 180], ['owner_id', 30], ['owner_email', 180], ['owner_phone', 40], ['occupant_name', 180], ['occupant_phone', 40], ['notes', 1000]]) if (!partial || b[k] !== undefined) o[k] = opt(b[k], max);
  if (o.owner_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.owner_email)) h.fail(400, 'El correo del propietario no es válido.');
  if (!partial || b.aliquot !== undefined) o.aliquot = amount(b.aliquot ?? 0, 'La alícuota');
  if (!partial || b.monthly_fee !== undefined) o.monthly_fee = b.monthly_fee === undefined || b.monthly_fee === '' || b.monthly_fee === null ? amount(condo?.default_fee ?? 0, 'La cuota') : amount(b.monthly_fee, 'La cuota mensual');
  if (b.status !== undefined) o.status = oneOf(b.status, ['active', 'inactive'], 'El estado');
  return o;
}
async function listUnits(ctx, condoId) {
  await getCondo(ctx, condoId);
  return { units: await list('cd_units', ctx, condoId, { order: 'code', asc: true }) };
}
async function createUnit(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const fields = unitFields(b, false, condo);
  const { data, error } = await supabase.from('cd_units').insert({ ...fields, tenant_id: ctx.tenantId, condo_id: condo.id }).select('*').single();
  h.dbError(error);
  return { unit: data };
}
async function updateUnit(ctx, id, b) {
  const u = await getUnit(ctx, id);
  const { data, error } = await supabase.from('cd_units').update({ ...unitFields(b, true, null), updated_at: new Date().toISOString() }).eq('tenant_id', ctx.tenantId).eq('id', u.id).select('*').single();
  h.dbError(error);
  return { unit: data };
}
// Importación masiva: crea las unidades nuevas y actualiza las que ya existen por código.
async function importUnits(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const rows = Array.isArray(b.units) ? b.units.slice(0, 2000) : [];
  if (!rows.length) h.fail(400, 'No hay unidades para importar.');
  const existing = await list('cd_units', ctx, condo.id);
  const byCode = new Map(existing.map(u => [u.code.toLowerCase(), u]));
  let created = 0; let updated = 0; const errors = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      const code = String(rows[i].code ?? '').trim().toLowerCase();
      const cur = byCode.get(code);
      const f = unitFields(rows[i], !!cur, condo);
      if (cur) { const { error } = await supabase.from('cd_units').update({ ...f, updated_at: new Date().toISOString() }).eq('id', cur.id).eq('tenant_id', ctx.tenantId); h.dbError(error); updated++; }
      else { const { data, error } = await supabase.from('cd_units').insert({ ...f, tenant_id: ctx.tenantId, condo_id: condo.id }).select('*').single(); h.dbError(error); byCode.set(code, data); created++; }
    } catch (e) { errors.push({ row: i + 1, error: e.message }); }
  }
  return { created, updated, errors };
}

// ── Cargos ────────────────────────────────────────────────────────────────
async function listCharges(ctx, condoId, q) {
  await getCondo(ctx, condoId);
  const rows = await list('cd_charges', ctx, condoId, { order: 'period', filter: x => { if (q.period) x = x.eq('period', period(q.period)); if (q.unit) x = x.eq('unit_id', h.uuid(q.unit, 'Unidad')); return x.eq('status', 'active'); } });
  return { charges: rows };
}
// Genera la cuota de mantenimiento del mes para todas las unidades activas (no duplica si ya existe).
async function generateCharges(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const per = period(b.period);
  const concept = h.text(b.concept || `Cuota de mantenimiento ${per.slice(4)}/${per.slice(0, 4)}`, { max: 200, min: 1 });
  const units = (await list('cd_units', ctx, condo.id)).filter(u => u.status === 'active' && Number(u.monthly_fee) > 0);
  const have = new Set((await list('cd_charges', ctx, condo.id, { filter: x => x.eq('period', per).eq('kind', 'cuota').eq('status', 'active') })).map(c => c.unit_id));
  const rows = units.filter(u => !have.has(u.id)).map(u => ({ tenant_id: ctx.tenantId, condo_id: condo.id, unit_id: u.id, period: per, kind: 'cuota', concept, amount: u.monthly_fee, due_date: calc.dueDateFor(per, condo.due_day), created_by: ctx.userId }));
  if (rows.length) { const { error } = await supabase.from('cd_charges').insert(rows); h.dbError(error); }
  return { created: rows.length, skipped: units.length - rows.length, total: calc.r2(rows.reduce((s, r) => s + Number(r.amount), 0)) };
}
async function createCharge(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const unit = await getUnit(ctx, b.unit_id);
  if (unit.condo_id !== condo.id) h.fail(400, 'La unidad no pertenece a este condominio.');
  const per = period(b.period || today().slice(0, 7));
  const kind = oneOf(b.kind || 'extra', ['extra', 'mora', 'otro'], 'El tipo de cargo');
  const row = { tenant_id: ctx.tenantId, condo_id: condo.id, unit_id: unit.id, period: per, kind, concept: h.text(b.concept, { max: 200, min: 1, label: 'El concepto' }), amount: amount(b.amount, 'El monto', { allowNegative: true }), due_date: isoDate(b.due_date, 'La fecha de vencimiento', false) || calc.dueDateFor(per, condo.due_day), created_by: ctx.userId };
  if (row.amount === 0) h.fail(400, 'El monto no puede ser cero.');
  const { data, error } = await supabase.from('cd_charges').insert(row).select('*').single();
  h.dbError(error);
  return { charge: data };
}
async function voidCharge(ctx, id) {
  const c = await one('cd_charges', ctx, id, 'Cargo');
  const { error } = await supabase.from('cd_charges').update({ status: 'void' }).eq('id', c.id).eq('tenant_id', ctx.tenantId);
  h.dbError(error);
  return { voided: true };
}

// ── Pagos ─────────────────────────────────────────────────────────────────
async function listPayments(ctx, condoId, q) {
  await getCondo(ctx, condoId);
  const rows = await list('cd_payments', ctx, condoId, { order: 'paid_at', filter: x => { if (q.unit) x = x.eq('unit_id', h.uuid(q.unit, 'Unidad')); return x.eq('status', 'active'); } });
  return { payments: rows };
}
async function createPayment(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const unit = await getUnit(ctx, b.unit_id);
  if (unit.condo_id !== condo.id) h.fail(400, 'La unidad no pertenece a este condominio.');
  const row = { tenant_id: ctx.tenantId, condo_id: condo.id, unit_id: unit.id, amount: amount(b.amount, 'El monto'), paid_at: isoDate(b.paid_at || today(), 'La fecha de pago'), method: oneOf(b.method || 'transferencia', ['efectivo', 'transferencia', 'cheque', 'tarjeta', 'otro'], 'El método'), reference: opt(b.reference, 120), notes: opt(b.notes, 500), created_by: ctx.userId };
  if (row.amount <= 0) h.fail(400, 'El pago debe ser mayor que cero.');
  const { data, error } = await supabase.from('cd_payments').insert(row).select('*').single();
  h.dbError(error);
  return { payment: data };
}
async function voidPayment(ctx, id) {
  const p = await one('cd_payments', ctx, id, 'Pago');
  const { error } = await supabase.from('cd_payments').update({ status: 'void' }).eq('id', p.id).eq('tenant_id', ctx.tenantId);
  h.dbError(error);
  return { voided: true };
}

// ── Cuentas por cobrar y estado de cuenta ─────────────────────────────────
async function loadLedger(ctx, condoId) {
  const [units, charges, payments] = await Promise.all([
    list('cd_units', ctx, condoId, { order: 'code', asc: true }),
    list('cd_charges', ctx, condoId, { filter: q => q.eq('status', 'active') }),
    list('cd_payments', ctx, condoId, { filter: q => q.eq('status', 'active') }),
  ]);
  return { units, charges, payments };
}
async function accounts(ctx, condoId) {
  const condo = await getCondo(ctx, condoId);
  const { units, charges, payments } = await loadLedger(ctx, condo.id);
  const rows = calc.accounts(units.filter(u => u.status === 'active'), charges, payments, today());
  const sum = k => calc.r2(rows.reduce((s, r) => s + r[k], 0));
  return { condo, accounts: rows, totals: { charged: sum('charged'), paid: sum('paid'), balance: sum('balance'), overdue_amount: sum('overdue_amount'), morosos: rows.filter(r => r.overdue_amount > 0).length } };
}
async function statement(ctx, unitId) {
  const unit = await getUnit(ctx, unitId);
  const condo = await getCondo(ctx, unit.condo_id);
  const [charges, payments] = await Promise.all([
    list('cd_charges', ctx, condo.id, { order: 'period', asc: true, filter: q => q.eq('unit_id', unit.id).eq('status', 'active') }),
    list('cd_payments', ctx, condo.id, { order: 'paid_at', asc: true, filter: q => q.eq('unit_id', unit.id).eq('status', 'active') }),
  ]);
  const acct = calc.accounts([unit], charges, payments, today())[0];
  const alloc = calc.allocate(charges, payments);
  return { condo, unit, charges: alloc.rows, payments, account: acct };
}

// ── Gastos y presupuesto ──────────────────────────────────────────────────
async function listExpenses(ctx, condoId, q) {
  await getCondo(ctx, condoId);
  const year = Number(q.year) || null;
  return { expenses: await list('cd_expenses', ctx, condoId, { order: 'spent_at', filter: x => { x = x.eq('status', 'active'); if (year) x = x.gte('spent_at', `${year}-01-01`).lte('spent_at', `${year}-12-31`); return x; } }) };
}
async function createExpense(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const row = { tenant_id: ctx.tenantId, condo_id: condo.id, spent_at: isoDate(b.spent_at || today(), 'La fecha'), category: h.text(b.category, { max: 80, min: 1, label: 'La categoría' }), vendor: opt(b.vendor, 180), vendor_rnc: opt(b.vendor_rnc, 20), ncf: opt(b.ncf, 20), description: opt(b.description, 500), amount: amount(b.amount, 'El monto'), created_by: ctx.userId };
  const { data, error } = await supabase.from('cd_expenses').insert(row).select('*').single();
  h.dbError(error);
  return { expense: data };
}
async function voidExpense(ctx, id) {
  const e = await one('cd_expenses', ctx, id, 'Gasto');
  const { error } = await supabase.from('cd_expenses').update({ status: 'void' }).eq('id', e.id).eq('tenant_id', ctx.tenantId);
  h.dbError(error);
  return { voided: true };
}
async function getBudget(ctx, condoId, q) {
  await getCondo(ctx, condoId);
  const year = Number(q.year) || new Date().getUTCFullYear();
  const [budget, expenses] = await Promise.all([
    list('cd_budget', ctx, condoId, { order: 'category', asc: true, filter: x => x.eq('year', year) }),
    list('cd_expenses', ctx, condoId, { filter: x => x.eq('status', 'active').gte('spent_at', `${year}-01-01`).lte('spent_at', `${year}-12-31`) }),
  ]);
  return { year, lines: budget, report: calc.budgetVsActual(budget, expenses) };
}
async function putBudget(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const year = Number(b.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) h.fail(400, 'El año no es válido.');
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 100).map(l => ({ tenant_id: ctx.tenantId, condo_id: condo.id, year, category: h.text(l.category, { max: 80, min: 1, label: 'La categoría' }), amount: amount(l.amount ?? 0, 'El monto presupuestado') }));
  const seen = new Set(); for (const l of lines) { const k = l.category.toLowerCase(); if (seen.has(k)) h.fail(400, `La categoría «${l.category}» está repetida.`); seen.add(k); }
  const del = await supabase.from('cd_budget').delete().eq('tenant_id', ctx.tenantId).eq('condo_id', condo.id).eq('year', year);
  h.dbError(del.error);
  if (lines.length) { const { error } = await supabase.from('cd_budget').insert(lines); h.dbError(error); }
  return getBudget(ctx, condo.id, { year });
}

// ── Resumen del condominio ────────────────────────────────────────────────
async function dashboard(ctx, condoId) {
  const condo = await getCondo(ctx, condoId);
  const now = new Date();
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const per = month.replace('-', '');
  const keys = calc.monthKeys(6, now);
  const { units, charges, payments } = await loadLedger(ctx, condo.id);
  const activeUnits = units.filter(u => u.status === 'active');
  const accts = calc.accounts(activeUnits, charges, payments, today());
  const yearStart = `${now.getUTCFullYear()}-01-01`;
  const since = keys[0] + '-01' < yearStart ? keys[0] + '-01' : yearStart;
  const exp = await list('cd_expenses', ctx, condo.id, { filter: x => x.eq('status', 'active').gte('spent_at', since) });
  const open = await list('cd_requests', ctx, condo.id, { filter: x => x.in('state', ['abierta', 'en_proceso']) });
  const books = await list('cd_bookings', ctx, condo.id, { order: 'day', asc: true, filter: x => x.eq('status', 'active').gte('day', today()) });
  const sum = (a, f) => calc.r2(a.reduce((s, x) => s + f(x), 0));
  const billed = sum(charges.filter(c => c.period === per), c => Number(c.amount));
  const collected = sum(payments.filter(p => String(p.paid_at).startsWith(month)), p => Number(p.amount));
  const cat = new Map();
  for (const e of exp.filter(e => String(e.spent_at) >= yearStart)) cat.set(e.category, calc.r2((cat.get(e.category) || 0) + Number(e.amount)));
  const code = id => units.find(u => u.id === id)?.code || '';
  return {
    condo, period: per,
    units: activeUnits.length,
    billed_month: billed, collected_month: collected,
    collection_rate: billed > 0 ? Math.min(100, Math.round(collected / billed * 100)) : null,
    receivable: sum(accts, a => Math.max(a.balance, 0)),
    overdue: sum(accts, a => a.overdue_amount),
    morosos: accts.filter(a => a.overdue_amount > 0).length,
    expenses_month: sum(exp.filter(e => String(e.spent_at).startsWith(month)), e => Number(e.amount)),
    open_requests: open.length,
    monthly: calc.series(keys, charges, payments, exp),
    top_debtors: accts.filter(a => a.overdue_amount > 0).sort((a, b) => b.overdue_amount - a.overdue_amount).slice(0, 5).map(a => ({ unit_id: a.unit_id, code: a.code, owner_name: a.owner_name, overdue_amount: a.overdue_amount, overdue_months: a.overdue_months })),
    expense_by_category: [...cat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount).slice(0, 6),
    upcoming_bookings: books.slice(0, 5).map(r => ({ id: r.id, area: r.area, day: r.day, start_time: String(r.start_time).slice(0, 5), end_time: String(r.end_time).slice(0, 5), unit: code(r.unit_id) })),
    recent_requests: open.slice(0, 4).map(r => ({ id: r.id, title: r.title, priority: r.priority, state: r.state, unit: code(r.unit_id) })),
  };
}

// ── Avisos / actas, solicitudes y reservas ────────────────────────────────
async function listNotices(ctx, condoId) { await getCondo(ctx, condoId); return { notices: await list('cd_notices', ctx, condoId, { filter: q => q.eq('status', 'active') }) }; }
async function createNotice(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const row = { tenant_id: ctx.tenantId, condo_id: condo.id, kind: oneOf(b.kind || 'aviso', ['aviso', 'acta'], 'El tipo'), title: h.text(b.title, { max: 200, min: 1, label: 'El título' }), body: opt(b.body, 8000), held_at: isoDate(b.held_at, 'La fecha', false), created_by: ctx.userId };
  const { data, error } = await supabase.from('cd_notices').insert(row).select('*').single();
  h.dbError(error);
  return { notice: data };
}
async function voidNotice(ctx, id) {
  const n = await one('cd_notices', ctx, id, 'Aviso');
  const { error } = await supabase.from('cd_notices').update({ status: 'void' }).eq('id', n.id).eq('tenant_id', ctx.tenantId);
  h.dbError(error);
  return { voided: true };
}
async function listRequests(ctx, condoId) { await getCondo(ctx, condoId); return { requests: await list('cd_requests', ctx, condoId) }; }
async function createRequest(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  let unitId = null; if (b.unit_id) { const u = await getUnit(ctx, b.unit_id); if (u.condo_id !== condo.id) h.fail(400, 'La unidad no pertenece a este condominio.'); unitId = u.id; }
  const row = { tenant_id: ctx.tenantId, condo_id: condo.id, unit_id: unitId, title: h.text(b.title, { max: 200, min: 1, label: 'El título' }), description: opt(b.description, 2000), priority: oneOf(b.priority || 'normal', ['baja', 'normal', 'alta'], 'La prioridad'), created_by: ctx.userId };
  const { data, error } = await supabase.from('cd_requests').insert(row).select('*').single();
  h.dbError(error);
  return { request: data };
}
async function updateRequest(ctx, id, b) {
  const r = await one('cd_requests', ctx, id, 'Solicitud');
  const u = { updated_at: new Date().toISOString() };
  if (b.state !== undefined) u.state = oneOf(b.state, ['abierta', 'en_proceso', 'resuelta', 'cerrada'], 'El estado');
  if (b.priority !== undefined) u.priority = oneOf(b.priority, ['baja', 'normal', 'alta'], 'La prioridad');
  const { data, error } = await supabase.from('cd_requests').update(u).eq('id', r.id).eq('tenant_id', ctx.tenantId).select('*').single();
  h.dbError(error);
  return { request: data };
}
async function listBookings(ctx, condoId, q) {
  await getCondo(ctx, condoId);
  return { bookings: await list('cd_bookings', ctx, condoId, { order: 'day', asc: true, filter: x => { x = x.eq('status', 'active'); if (q.from) x = x.gte('day', isoDate(q.from, 'Desde')); return x; } }) };
}
async function createBooking(ctx, condoId, b) {
  const condo = await getCondo(ctx, condoId);
  const area = h.text(b.area, { max: 80, min: 1, label: 'El área' });
  const day = isoDate(b.day, 'El día');
  const start = String(b.start_time || ''); const end = String(b.end_time || '');
  if (!TIME.test(start) || !TIME.test(end)) h.fail(400, 'Las horas deben tener formato HH:MM.');
  if (end <= start) h.fail(400, 'La hora final debe ser posterior a la inicial.');
  let unitId = null; if (b.unit_id) { const u = await getUnit(ctx, b.unit_id); if (u.condo_id !== condo.id) h.fail(400, 'La unidad no pertenece a este condominio.'); unitId = u.id; }
  const same = await list('cd_bookings', ctx, condo.id, { filter: x => x.eq('status', 'active').eq('day', day).ilike('area', area) });
  const clash = same.find(r => calc.overlaps(start, end, String(r.start_time).slice(0, 5), String(r.end_time).slice(0, 5)));
  if (clash) h.fail(409, `Ya hay una reserva de ${clash.area} ese día de ${String(clash.start_time).slice(0, 5)} a ${String(clash.end_time).slice(0, 5)}.`);
  const { data, error } = await supabase.from('cd_bookings').insert({ tenant_id: ctx.tenantId, condo_id: condo.id, unit_id: unitId, area, day, start_time: start, end_time: end, notes: opt(b.notes, 500), created_by: ctx.userId }).select('*').single();
  h.dbError(error);
  return { booking: data };
}
async function voidBooking(ctx, id) {
  const r = await one('cd_bookings', ctx, id, 'Reserva');
  const { error } = await supabase.from('cd_bookings').update({ status: 'void' }).eq('id', r.id).eq('tenant_id', ctx.tenantId);
  h.dbError(error);
  return { voided: true };
}

module.exports = { listCondos, createCondo, updateCondo, listUnits, createUnit, updateUnit, importUnits, listCharges, generateCharges, createCharge, voidCharge, listPayments, createPayment, voidPayment, accounts, statement, listExpenses, createExpense, voidExpense, getBudget, putBudget, dashboard, listNotices, createNotice, voidNotice, listRequests, createRequest, updateRequest, listBookings, createBooking, voidBooking };
