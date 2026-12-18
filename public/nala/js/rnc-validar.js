/* Validación masiva de los RNC/cédulas de un 606/607 contra la Consulta RNC de la DGII (vía GET /api/nala/rnc/<id>).
   Lógica pura (sin pantalla) para poder probarla. La consulta individual ya guarda 24 h de caché en el servidor. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RncValidar = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX = 150;
  const digits = v => String(v == null ? '' : v).replace(/\D/g, '');
  const LABEL = { ok: 'Activo y coincide', nombre: 'Nombre distinto al de la DGII', inactivo: 'No está activo', noexiste: 'No existe en la DGII', invalido: 'RNC/cédula inválido', sinconsulta: 'No se pudo consultar', sinnombre: 'Activo (sin nombre para comparar)' };
  const ORDEN = { noexiste: 0, invalido: 1, inactivo: 2, nombre: 3, sinconsulta: 4, sinnombre: 5, ok: 6 };

  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\bS\.?\s?R\.?\s?L\.?\b/g, ' ').replace(/\bS\.?\s?A\.?\s?S\.?\b/g, ' ').replace(/\bS\.?\s?A\.?\b/g, ' ').replace(/\bE\.?\s?I\.?\s?R\.?\s?L\.?\b/g, ' ')
    .replace(/\b(SRL|SAS|SA|EIRL|CXA|LTD|LLC|INC|SRL)\b/g, ' ').replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Parecido de nombres (0–1): palabras en común sobre las del nombre más corto.
  function similar(a, b) {
    const A = new Set(norm(a).split(' ').filter(w => w.length > 1)), B = new Set(norm(b).split(' ').filter(w => w.length > 1));
    if (!A.size || !B.size) return null;
    let common = 0; for (const w of A) if (B.has(w)) common++;
    return common / Math.min(A.size, B.size);
  }

  // RNC distintos de una lista de facturas, con los nombres que tienen en las facturas.
  function uniques(invoices) {
    const map = new Map();
    for (const i of invoices) {
      const d = digits(i.counterpart_id); if (!d) continue;
      const e = map.get(d) || { rnc: d, names: new Set(), count: 0 }; e.count++; if (i.counterpart_name) e.names.add(String(i.counterpart_name)); map.set(d, e);
    }
    return [...map.values()].map(e => ({ rnc: e.rnc, names: [...e.names], count: e.count }));
  }

  // resp = respuesta de GET /api/nala/rnc/<id>
  function judge(item, resp) {
    const st = resp && resp.structure;
    if (!st || st.structureValid === false) return { status: 'invalido', estado: '', nombreDgii: '', note: (st && (st.message || (st.issues && st.issues[0]))) || 'No tiene 9 u 11 dígitos válidos.' };
    if (st.checkDigitValid === false) return { status: 'invalido', estado: '', nombreDgii: '', note: 'El dígito verificador de la cédula no es válido.' };
    const off = resp.official;
    if (!off || off.status !== 'ok') return { status: 'sinconsulta', estado: '', nombreDgii: '', note: (off && off.message) || 'La DGII no respondió.' };
    if (!off.found) return { status: 'noexiste', estado: '', nombreDgii: '', note: 'La DGII no tiene registrado este RNC/cédula.' };
    const d = off.data || {}; const estado = String(d.estado || '').trim(); const nombreDgii = String(d.nombre || d.nombre_comercial || '').trim();
    if (estado && !/activo/i.test(estado)) return { status: 'inactivo', estado, nombreDgii, note: `Estado en la DGII: ${estado}.` };
    if (!item.names.length) return { status: 'sinnombre', estado, nombreDgii, note: '' };
    const sims = item.names.map(n => similar(n, nombreDgii)).filter(x => x != null);
    if (!sims.length) return { status: 'sinnombre', estado, nombreDgii, note: '' };
    const best = Math.max(...sims);
    if (nombreDgii && best < 0.5) return { status: 'nombre', estado, nombreDgii, note: `Factura: «${item.names[0]}» · DGII: «${nombreDgii}».` };
    return { status: 'ok', estado, nombreDgii, note: '' };
  }

  async function run({ invoices, consulta, onProgress, concurrency = 3 }) {
    const all = uniques(invoices), list = all.slice(0, MAX);
    const rows = new Array(list.length); let next = 0, done = 0;
    const worker = async () => {
      while (next < list.length) {
        const k = next++, item = list[k]; let j;
        try { j = judge(item, await consulta(item.rnc)); } catch (e) { j = { status: 'sinconsulta', estado: '', nombreDgii: '', note: String((e && e.message) || e) }; }
        rows[k] = { ...item, ...j }; done++; if (onProgress) onProgress(done, list.length);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    return { rows, total: list.length, capped: all.length > MAX, all: all.length };
  }

  const summarize = rows => { const s = {}; for (const r of rows) s[r.status] = (s[r.status] || 0) + 1; return s; };
  function toCsv(rows) {
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    return '\ufeff' + [['RNC/Cédula', 'Nombre en facturas', 'Nombre en la DGII', 'Estado DGII', 'Facturas', 'Resultado', 'Nota'].map(q).join(','),
      ...rows.map(r => [r.rnc, r.names.join(' / '), r.nombreDgii, r.estado, r.count, LABEL[r.status], r.note].map(q).join(','))].join('\r\n');
  }
  return { MAX, LABEL, ORDEN, norm, similar, uniques, judge, run, summarize, toCsv };
});
