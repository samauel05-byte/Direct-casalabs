const test = require('node:test');
const assert = require('node:assert/strict');

// Estimación Fiscal ← NALA: además de los totales, dice qué fechas cubre lo aprobado y cuándo cambió por última vez.
function load() {
  const approved = [
    { period: '202603', format: '606', subtotal_dop: '100.00', itbis_dop: '18.00', fields: { fecha_comprobante: '2026-03-15', tipo_bienes_servicios: '02' }, updated_at: '2026-04-01T10:00:00Z' },
    { period: '202611', format: '606', subtotal_dop: '50.00', itbis_dop: '9.00', fields: { fecha_comprobante: '2026-11-02', tipo_bienes_servicios: '02' }, updated_at: '2026-12-20T10:00:00Z' },
    { period: '202605', format: '607', subtotal_dop: '70.00', itbis_dop: '12.60', fields: { fecha_comprobante: '2026-05-09' }, updated_at: '2026-06-01T10:00:00Z' },
  ];
  const supabase = {
    from(table) {
      const st = { eq: [] };
      const api = { select() { return api; }, eq(k, v) { st.eq.push([k, v]); return api; }, gte() { return api; }, lte() { return api; }, in() { return api; }, neq() { return api; }, order() { return api; },
        limit() { return api; },
        then(res, rej) {
          let data = [];
          if (table === 'direct_clients') data = [{ id: 'c1', legal_name: 'ACME', rnc: '131793916', cedula: null, status: 'active' }];
          else if (table === 'nala_invoices') data = st.eq.some(e => e[0] === 'status' && e[1] === 'approved') ? approved : [];
          return Promise.resolve({ data, error: null }).then(res, rej);
        } };
      return api;
    },
  };
  const f = require.resolve('../../lib/supabase'); require.cache[f] = { id: f, filename: f, loaded: true, exports: supabase };
  const m = require.resolve('../../lib/nala/fiscal-summary'); delete require.cache[m];
  return require(m);
}

test('summarize: rango de fechas, meses y última actualización por formato (solo aprobado)', async () => {
  const r = await load().summarize({ tenantId: 't1', rnc: '131793916', anio: 2026 });
  const s6 = r.resumen['606'], s7 = r.resumen['607'];
  assert.equal(s6.fecha_desde, '2026-03-15'); assert.equal(s6.fecha_hasta, '2026-11-02');
  assert.equal(s6.periodo_desde, '202603'); assert.equal(s6.periodo_hasta, '202611');
  assert.equal(s6.actualizado, '2026-12-20T10:00:00Z');
  assert.equal(s7.fecha_desde, '2026-05-09'); assert.equal(s7.fecha_hasta, '2026-05-09');
  assert.equal(s6.aprobados, 2); assert.equal(s6.total_monto, '150.00');
});
