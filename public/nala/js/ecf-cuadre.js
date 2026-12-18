/* Cuadre de los e-CF de un 606/607 contra la DGII. Lógica pura (sin pantalla) para poder probarla.
   Usa EcfDgii.consultaEstado con el token del certificado del contribuyente; nada se guarda en el servidor de Direct. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EcfCuadre = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX = 200;
  const isEcf = ncf => /^E\d{2}\d{10}$/i.test(String(ncf || '').trim());
  const digits = v => String(v || '').replace(/\D/g, '');
  const money = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // En el 606 (compras) emite el proveedor y compra la empresa; en el 607 (ventas) al revés.
  function parties(inv, clientRnc) {
    const cp = digits(inv.counterpart_id), me = digits(clientRnc);
    return inv.format === '607' ? { rncemisor: me, rnccomprador: cp } : { rncemisor: cp, rnccomprador: me };
  }

  // Resultado de una factura: ok | diff | noexiste | rechazado | condicional | revisar | error
  function judge(inv, resp) {
    const estado = String((resp && (resp.estado || resp.mensaje)) || '').trim();
    const notes = [];
    let status;
    if (/no\s+(fue\s+)?encontrad|inexist|no existe/i.test(estado)) status = 'noexiste';
    else if (/rechaz|anulad/i.test(estado)) status = 'rechazado';
    else if (/condicional/i.test(estado)) status = 'condicional';
    else if (/acept/i.test(estado)) status = 'ok';
    else status = 'revisar';
    if (status === 'ok' || status === 'condicional') {
      const t = resp.montoTotal, i = resp.totalITBIS;
      if (t != null && inv.total_dop != null && Math.abs(Number(t) - Number(inv.total_dop)) > 0.01) notes.push(`Total DGII ${money(t)} ≠ factura ${money(inv.total_dop)}`);
      if (i != null && inv.itbis_dop != null && Math.abs(Number(i) - Number(inv.itbis_dop)) > 0.01) notes.push(`ITBIS DGII ${money(i)} ≠ factura ${money(inv.itbis_dop)}`);
      if (notes.length && status === 'ok') status = 'diff';
    }
    return { status, estado, notes, dgiiTotal: resp && resp.montoTotal != null ? Number(resp.montoTotal) : null };
  }

  // Consulta de a pocas a la vez (para no saturar a la DGII) y reporta el avance.
  async function run({ invoices, clientRnc, consulta, onProgress, concurrency = 3 }) {
    const list = invoices.filter(i => isEcf(i.ncf)).slice(0, MAX);
    const rows = new Array(list.length); let next = 0, done = 0;
    const worker = async () => {
      while (next < list.length) {
        const k = next++; const inv = list[k]; const p = parties(inv, clientRnc);
        let row;
        if (!p.rncemisor || !p.rnccomprador) row = { inv, status: 'error', estado: '', notes: ['Falta el RNC de la contraparte o de la empresa.'] };
        else {
          try { row = { inv, ...judge(inv, await consulta({ rncemisor: p.rncemisor, encf: String(inv.ncf).toUpperCase(), rnccomprador: p.rnccomprador })) }; }
          catch (e) { row = { inv, status: 'error', estado: '', notes: [String((e && e.message) || e)] }; }
        }
        rows[k] = row; done++; if (onProgress) onProgress(done, list.length);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    return { rows, total: list.length, skipped: invoices.length - invoices.filter(i => isEcf(i.ncf)).length, capped: invoices.filter(i => isEcf(i.ncf)).length > MAX };
  }

  const LABEL = { ok: 'Coincide', diff: 'Montos distintos', noexiste: 'No existe en la DGII', rechazado: 'Rechazado/anulado', condicional: 'Aceptado condicional', revisar: 'Revisar', error: 'No se pudo consultar' };
  function summarize(rows) { const s = {}; for (const r of rows) s[r.status] = (s[r.status] || 0) + 1; return s; }

  function toCsv(rows) {
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const head = ['NCF', 'Formato', 'Contraparte', 'RNC contraparte', 'Total factura', 'Total DGII', 'Resultado', 'Estado DGII', 'Notas'];
    return '\ufeff' + [head.map(q).join(','), ...rows.map(r => [r.inv.ncf, r.inv.format, r.inv.counterpart_name, r.inv.counterpart_id, r.inv.total_dop, r.dgiiTotal, LABEL[r.status], r.estado, (r.notes || []).join(' | ')].map(q).join(','))].join('\r\n');
  }

  return { MAX, isEcf, parties, judge, run, summarize, toCsv, LABEL };
});
