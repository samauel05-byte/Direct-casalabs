// Condominios — cálculos puros (sin base de datos), para poder probarlos.
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Fecha de vencimiento de una cuota AAAAMM con día de vencimiento 1–28.
function dueDateFor(period, dueDay) {
  const y = period.slice(0, 4); const m = period.slice(4, 6);
  return `${y}-${m}-${String(Math.min(28, Math.max(1, Number(dueDay) || 5))).padStart(2, '0')}`;
}

const daysBetween = (fromIso, toIso) => Math.floor((Date.parse(toIso + 'T00:00:00Z') - Date.parse(fromIso + 'T00:00:00Z')) / 86400000);

// Aplica los pagos y las notas de crédito sin asignación a los cargos más antiguos (FIFO).
// charges: [{id, period, amount, due_date}]; payments: [{amount}]. El excedente queda como saldo a favor.
// Las notas de crédito siguen siendo cargos negativos, no pagos ni dinero cobrado.
function allocate(charges, payments) {
  const sorted = [...charges].sort((a, b) => String(a.due_date || a.period).localeCompare(String(b.due_date || b.period)) || String(a.period).localeCompare(String(b.period)));
  const chargeCredits = sorted.reduce((s, c) => s + Math.max(0, -r2(c.amount)), 0);
  let credit = r2(payments.reduce((s, p) => s + Number(p.amount || 0), 0) + chargeCredits);
  const rows = sorted.map(c => {
    const amount = r2(c.amount);
    if (amount <= 0) return { ...c, amount, pending: 0 };      // crédito ya incluido en el saldo disponible
    const applied = Math.min(credit, amount);
    credit = r2(credit - applied);
    return { ...c, amount, pending: r2(amount - applied) };
  });
  return { rows, credit };
}

// Antigüedad de lo pendiente a la fecha `today` (AAAA-MM-DD).
function aging(rows, today) {
  const out = { corriente: 0, d30: 0, d60: 0, d90: 0, d90p: 0 };
  for (const r of rows) {
    if (r.pending <= 0) continue;
    const due = r.due_date || `${r.period.slice(0, 4)}-${r.period.slice(4, 6)}-28`;
    const d = daysBetween(due, today);
    const k = d <= 0 ? 'corriente' : d <= 30 ? 'd30' : d <= 60 ? 'd60' : d <= 90 ? 'd90' : 'd90p';
    out[k] = r2(out[k] + r.pending);
  }
  return out;
}

// Estado de cuenta de todas las unidades del condominio.
function accounts(units, charges, payments, today) {
  return units.map(u => {
    const cs = charges.filter(c => c.unit_id === u.id);
    const ps = payments.filter(p => p.unit_id === u.id);
    const { rows, credit } = allocate(cs, ps);
    const charged = r2(cs.reduce((s, c) => s + Number(c.amount), 0));
    const paid = r2(ps.reduce((s, p) => s + Number(p.amount), 0));
    const balance = r2(charged - paid);
    const overdue = rows.filter(r => r.pending > 0 && (r.due_date || '9999') < today);
    return {
      unit_id: u.id, code: u.code, owner_name: u.owner_name || '', owner_email: u.owner_email || '', owner_phone: u.owner_phone || '',
      charged, paid, balance, credit,
      overdue_amount: r2(overdue.reduce((s, r) => s + r.pending, 0)),
      overdue_months: overdue.filter(r => r.kind === 'cuota').length,
      aging: aging(rows, today),
    };
  });
}

// Presupuesto del año vs gastos reales por categoría.
function budgetVsActual(budget, expenses) {
  const map = new Map();
  for (const b of budget) map.set(b.category, { category: b.category, budget: r2(b.amount), actual: 0 });
  for (const e of expenses) {
    const row = map.get(e.category) || { category: e.category, budget: 0, actual: 0 };
    row.actual = r2(row.actual + Number(e.amount));
    map.set(e.category, row);
  }
  const rows = [...map.values()].sort((a, b) => a.category.localeCompare(b.category, 'es')).map(r => ({ ...r, diff: r2(r.budget - r.actual), pct: r.budget > 0 ? Math.round(r.actual / r.budget * 1000) / 10 : null }));
  const t = rows.reduce((s, r) => ({ budget: r2(s.budget + r.budget), actual: r2(s.actual + r.actual) }), { budget: 0, actual: 0 });
  return { rows, total: { ...t, diff: r2(t.budget - t.actual), pct: t.budget > 0 ? Math.round(t.actual / t.budget * 1000) / 10 : null } };
}

// ¿Chocan dos reservas del mismo área y día? Horas «HH:MM».
const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

// Últimos n meses (AAAA-MM), del más antiguo al actual.
function monthKeys(n, now = new Date()) {
  const out = []; let y = now.getUTCFullYear(); let m = now.getUTCMonth();
  for (let i = 0; i < n; i++) { out.unshift(`${y}-${String(m + 1).padStart(2, '0')}`); m -= 1; if (m < 0) { m = 11; y -= 1; } }
  return out;
}
// Facturado, cobrado y gastado por mes.
function series(keys, charges, payments, expenses) {
  return keys.map(k => {
    const p = k.replace('-', '');
    const sum = (a, f) => r2(a.reduce((s, x) => s + Number(f(x)), 0));
    return {
      month: k,
      billed: sum(charges.filter(c => c.period === p), c => c.amount),
      collected: sum(payments.filter(x => String(x.paid_at).startsWith(k)), x => x.amount),
      expenses: sum(expenses.filter(e => String(e.spent_at).startsWith(k)), e => e.amount),
    };
  });
}

module.exports = { monthKeys, series, r2, dueDateFor, allocate, aging, accounts, budgetVsActual, overlaps, daysBetween };
