// NALA · datos del código QR (timbre) de un e-CF. El navegador decodifica el QR al subir el archivo y manda el texto;
// aquí se valida (formato DGII) y se usa para rellenar NCF, fecha, total y RNC con lo que dice la DGII. La IA completa el resto.
const { parseQr, buildUrl } = require('./ecf-timbre');

const MAX_QR = 60;
const SOLO_RATIO = 0.10;   // el QR ocupa al menos el 10 % de la imagen → es una foto «solo del QR»

// «DD-MM-AAAA» / «DD/MM/AAAA» (formato del QR) → «AAAA-MM-DD».
function isoDate(v) {
  const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(String(v || '').trim());
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Lo que manda el navegador: [{page, text}] → entradas válidas [{page, params, fecha}] (sin duplicados por NCF).
function sanitize(list) {
  if (!Array.isArray(list)) return [];
  const out = []; const seen = new Set();
  for (const e of list.slice(0, MAX_QR)) {
    const page = Math.max(1, Math.min(9999, parseInt(e && e.page, 10) || 1));
    const r = parseQr(String((e && e.text) || '').slice(0, 2000));
    if (!r.ok) continue;
    const key = r.params.encf + '|' + page;
    if (seen.has(key)) continue; seen.add(key);
    const ratio = Number(e && e.ratio);
    out.push({ page, params: r.params, fecha: isoDate(r.params.fechaemision), ...(Number.isFinite(ratio) && ratio >= SOLO_RATIO ? { solo: true } : {}) });
  }
  return out;
}

const num = v => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const same = (a, b) => a !== null && b !== null && Math.abs(a - b) < 0.005;

// Empareja cada factura leída por la IA (rango de páginas from..to) con su QR: primero por NCF, luego por página,
// y si es la única factura con el único QR del rango. Cada QR se usa una sola vez. Devuelve un arreglo alineado con `invoices`.
function match(qrs, invoices, from, to) {
  const inRange = (Array.isArray(qrs) ? qrs : []).filter(q => q && q.page >= from && q.page <= to);
  const used = new Set(); const result = new Array(invoices.length).fill(null);
  const ncfOf = inv => String((inv && inv.ncf) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  invoices.forEach((inv, i) => {
    const n = ncfOf(inv); if (!n) return;
    const q = inRange.find(x => !used.has(x) && x.params.encf === n);
    if (q) { used.add(q); result[i] = q; }
  });
  invoices.forEach((inv, i) => {
    if (result[i]) return;
    const page = from + (Number(inv && inv.pagina_desde) || 1) - 1;
    const cand = inRange.filter(x => !used.has(x) && x.page === page);
    if (cand.length === 1) { used.add(cand[0]); result[i] = cand[0]; }
  });
  const open = inRange.filter(x => !used.has(x));
  const free = result.map((r, i) => (r ? -1 : i)).filter(i => i >= 0);
  if (invoices.length === 1 && free.length === 1 && open.length === 1) result[free[0]] = open[0];
  return result;
}

// Aplica el QR a los campos de la factura: el NCF, la fecha, el total y el RNC de la otra parte salen del QR (DGII).
// `corrected`: campos que un humano ya corrigió (no se tocan). Devuelve el resumen para mostrar en pantalla.
function apply(fields, q, format, corrected = new Set()) {
  const p = q.params;
  const applied = []; const conflicts = [];
  const set = (key, qrValue, eq) => {
    if (qrValue === null || qrValue === undefined || qrValue === '' || corrected.has(key)) return;
    const prev = fields[key];
    if (prev !== null && prev !== undefined && String(prev) !== '' && !eq(prev, qrValue)) conflicts.push({ field: key, ia: String(prev), qr: String(qrValue) });
    fields[key] = qrValue; applied.push(key);
  };
  const strEq = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
  set('ncf', p.encf, strEq);
  set('fecha_comprobante', q.fecha, strEq);
  set('total', p.montototal ? Number(p.montototal).toFixed(2) : null, (a, b) => same(num(a), num(b)));
  const other = format === '606' ? ['emisor_id', p.rncemisor] : ['receptor_id', p.rnccomprador];
  set(other[0], other[1], (a, b) => String(a).replace(/\D/g, '') === String(b).replace(/\D/g, ''));
  return { applied, conflicts, page: q.page, url: buildUrl(p), codigoseguridad: p.codigoseguridad };
}

// ¿Todas las páginas de este rango son una foto solo del QR? Entonces no hay factura que leer con IA: se crea con lo que dice el QR.
function soloRange(qrs, from, to) {
  const inR = (Array.isArray(qrs) ? qrs : []).filter(q => q && q.page >= from && q.page <= to);
  const pages = new Set(inR.map(q => q.page));
  return inR.length > 0 && pages.size === (to - from + 1) && inR.every(q => q.solo === true);
}

// Un comprobante «crudo» (mismo formato que devuelve la IA) por cada QR. El QR trae NCF, fecha, total y RNC; no trae ITBIS ni base:
// para los e-CF de crédito fiscal/consumo/notas/gubernamental se SUGIEREN al 18 % (marcados para confirmar); en los demás se deja la base = total sin ITBIS.
function toRawInvoices(qrs, from) {
  return qrs.map(q => {
    const p = q.params, total = p.montototal ? Number(p.montototal) : null;
    const tipo = String(p.encf || '').slice(1, 3);
    const gravado = ['31', '32', '33', '34', '45'].includes(tipo);
    const cents = total === null ? null : Math.round(total * 100);
    const itbisC = cents !== null && gravado ? Math.round(cents * 18 / 118) : null;
    const fix = c => (c === null ? null : (c / 100).toFixed(2));
    const raw = {
      ncf: p.encf, fecha_emision: q.fecha || null, total: fix(cents),
      emisor: { nombre: null, rnc_cedula: p.rncemisor || null }, receptor: { nombre: null, rnc_cedula: p.rnccomprador || null },
      itbis: fix(itbisC), subtotal: fix(cents === null ? null : (itbisC === null ? cents : cents - itbisC)),
      monto_bienes: fix(cents === null ? null : (itbisC === null ? cents : cents - itbisC)),
      pagina_desde: (q.page - from) + 1, pagina_hasta: (q.page - from) + 1,
      _qr_only: true, _suggested: ['itbis', 'monto_bienes', 'monto_facturado'],
    };
    return raw;
  });
}

module.exports = { soloRange, toRawInvoices, sanitize, match, apply, isoDate, MAX_QR };
