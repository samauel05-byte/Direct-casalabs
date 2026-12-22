// Estimación Fiscal · meses del año sin comprobantes aprobados en NALA (para avisar que el estimado puede estar incompleto).
// Un mes «vence» cuando ya terminó: en el año en curso solo cuentan los meses completos anteriores al actual; años pasados: los 12; futuros: ninguno.
(function (root) {
  function esperados(anio, hoy) {
    const now = hoy || new Date();
    const y = Number(anio), cy = now.getFullYear();
    if (y < cy) return 12;
    if (y > cy) return 0;
    return now.getMonth(); // enero = 0 meses completos; febrero = 1…
  }
  // meses: lista de NALA_SRC.meses ({period:'AAAAMM', format, aprobados, pendientes}). Devuelve {faltan:[n…], enProceso:[n…], esperados}.
  function faltantes(meses, format, anio, hoy) {
    const n = esperados(anio, hoy);
    const rows = (Array.isArray(meses) ? meses : []).filter(m => m && m.format === format && String(m.period).startsWith(String(anio)));
    const byMonth = {};
    rows.forEach(m => { const k = parseInt(String(m.period).slice(4), 10); byMonth[k] = m; });
    const faltan = [], enProceso = [];
    for (let k = 1; k <= n; k++) {
      const m = byMonth[k];
      if (!m || !(m.aprobados > 0)) { if (m && m.pendientes > 0) enProceso.push(k); else faltan.push(k); }
      else if (m.pendientes > 0) enProceso.push(k);
    }
    return { faltan, enProceso, esperados: n };
  }
  const api = { esperados, faltantes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MesesNala = api;
})(typeof window !== 'undefined' ? window : globalThis);
