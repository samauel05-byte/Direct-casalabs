const test = require('node:test');
const assert = require('node:assert/strict');
const qr = require('../../lib/nala/qr-ecf');

const url = (o = {}) => 'https://ecf.dgii.gov.do/ecf/consultatimbre?' + new URLSearchParams({
  rncemisor: '131793916', rnccomprador: '101010101', encf: 'E310000000123', fechaemision: '05-12-2026', montototal: '1180.00', fechafirma: '05-12-2026 10:11:12', codigoseguridad: 'AbC123', ...o }).toString();

test('sanitize: acepta QR de la DGII, descarta basura y repetidos', () => {
  const r = qr.sanitize([{ page: 1, text: url() }, { page: 1, text: url() }, { page: 2, text: 'https://otro.com/x' }, { page: 3, text: 'hola' }, { page: 2, text: url({ encf: 'E310000000124' }) }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].fecha, '2026-12-05');
  assert.equal(r[1].params.encf, 'E310000000124');
  assert.deepEqual(qr.sanitize(null), []);
});

test('match: por NCF, por página y único con único', () => {
  const qrs = qr.sanitize([{ page: 1, text: url() }, { page: 2, text: url({ encf: 'E310000000124' }) }]);
  // por NCF (aunque el orden cambie)
  let m = qr.match(qrs, [{ ncf: 'E310000000124', pagina_desde: 1 }, { ncf: 'E310000000123', pagina_desde: 2 }], 1, 2);
  assert.equal(m[0].params.encf, 'E310000000124'); assert.equal(m[1].params.encf, 'E310000000123');
  // por página cuando la IA leyó mal el NCF
  m = qr.match(qrs, [{ ncf: 'E31000000O123', pagina_desde: 1 }, { ncf: null, pagina_desde: 2 }], 1, 2);
  assert.equal(m[0].page, 1); assert.equal(m[1].page, 2);
  // único con único
  m = qr.match([qrs[0]], [{ ncf: null, pagina_desde: 1 }], 1, 1);
  assert.equal(m[0].page, 1);
  // fuera del rango → nada; un QR se usa una sola vez
  assert.equal(qr.match(qrs, [{ ncf: 'E310000000123' }], 5, 6)[0], null);
  m = qr.match([qrs[0]], [{ ncf: 'E310000000123' }, { ncf: 'E310000000123' }], 1, 1);
  assert.ok(m[0] && !m[1]);
});

test('apply (606): NCF, fecha, total y RNC del emisor salen del QR; las diferencias con la IA quedan anotadas', () => {
  const [q] = qr.sanitize([{ page: 1, text: url() }]);
  const f = { ncf: 'E310000000128', fecha_comprobante: '2026-12-06', total: '1150.00', emisor_id: '131793916', receptor_id: '101010101', itbis: '180.00' };
  const r = qr.apply(f, q, '606');
  assert.equal(f.ncf, 'E310000000123'); assert.equal(f.fecha_comprobante, '2026-12-05'); assert.equal(f.total, '1180.00');
  assert.equal(f.itbis, '180.00', 'lo que no trae el QR no se toca');
  assert.deepEqual(r.applied.sort(), ['emisor_id', 'fecha_comprobante', 'ncf', 'total']);
  assert.deepEqual(r.conflicts.map(c => c.field).sort(), ['fecha_comprobante', 'ncf', 'total']);
  assert.match(r.url, /consultatimbre\?.*encf=E310000000123/);
});

test('apply (607): el RNC del comprador va en receptor_id; sin comprador no se inventa; lo corregido a mano no se toca', () => {
  const [q] = qr.sanitize([{ page: 1, text: url({ rnccomprador: '' }) }]);
  const f = { ncf: null, fecha_comprobante: null, total: null, receptor_id: null, emisor_id: '131793916' };
  const r = qr.apply(f, q, '607', new Set(['total']));
  assert.equal(f.receptor_id, null); assert.equal(f.total, null);
  assert.ok(!r.applied.includes('total') && !r.applied.includes('receptor_id'));
  assert.equal(f.ncf, 'E310000000123'); assert.equal(r.conflicts.length, 0);
});

// «Rellenar con el QR» en un documento ya subido (POST documents/:id/qr).
test('documentQr: sin QR válido → 400; con QR lo guarda en el documento y encola la revalidación del lote', async () => {
  const calls = { updates: [], jobs: [], events: [] };
  const supabase = {
    from(table) {
      const st = { eq: [] };
      const api = { select() { return api; }, eq(k, v) { st.eq.push([k, v]); return api; },
        maybeSingle() { return Promise.resolve({ data: table === 'nala_documents' ? { id: DOC, batch_id: BATCH, original_name: 'f.pdf' } : null, error: null }); },
        update(p) { calls.updates.push({ table, p }); return api; }, then(res, rej) { return Promise.resolve({ error: null }).then(res, rej); } };
      return api;
    },
    rpc: async () => ({ data: null, error: null }),
  };
  const DOC = '11111111-1111-4111-8111-111111111111', BATCH = '22222222-2222-4222-8222-222222222222';
  const stub = (m, exports) => { const f = require.resolve(m); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('../../lib/supabase', supabase);
  stub('../../lib/nala/storage', {});
  stub('../../lib/nala/settings', {});
  stub('../../lib/nala/store', { logEvent: async (c, e) => calls.events.push(e), getClient: async () => ({}), getBatch: async () => ({ id: BATCH, client_id: 'c1' }), refreshPeers: async () => {} });
  stub('../../lib/nala/pipeline', { enqueue: async j => calls.jobs.push(j), docPath: () => 'x' });
  const f = require.resolve('../../lib/nala/api/batches.js'); delete require.cache[f];
  const batches = require(f);
  const ctx = { tenantId: 't1', userId: 'u1', require() {} };
  await assert.rejects(() => batches.documentQr(ctx, DOC, { qr: [{ page: 1, text: 'hola' }] }), e => e.status === 400 || /QR/.test(e.message));
  const r = await batches.documentQr(ctx, DOC, { qr: [{ page: 1, text: url() }] });
  assert.equal(r.queued, true); assert.equal(r.qr, 1);
  assert.equal(calls.updates[0].table, 'nala_documents'); assert.equal(calls.updates[0].p.qr[0].params.encf, 'E310000000123');
  assert.equal(calls.jobs[0].kind, 'revalidate'); assert.equal(calls.events[0].action, 'qr_applied');
});

// Foto SOLO del código QR: el comprobante se crea con lo que dice el QR (sin IA).
test('QR grande (foto solo del QR) → solo:true; QR pequeño dentro de una factura → no', () => {
  const r = qr.sanitize([{ page: 1, text: url(), ratio: 0.4 }, { page: 2, text: url({ encf: 'E310000000124' }), ratio: 0.02 }, { page: 3, text: url({ encf: 'E310000000125' }) }]);
  assert.equal(r[0].solo, true); assert.equal(r[1].solo, undefined); assert.equal(r[2].solo, undefined);
});
test('soloRange: exige que TODAS las páginas del rango sean fotos solo-QR', () => {
  const a = qr.sanitize([{ page: 1, text: url(), ratio: 0.5 }, { page: 2, text: url({ encf: 'E310000000124' }), ratio: 0.5 }]);
  assert.equal(qr.soloRange(a, 1, 2), true); assert.equal(qr.soloRange(a, 1, 3), false);
  const b = qr.sanitize([{ page: 1, text: url(), ratio: 0.5 }, { page: 2, text: url({ encf: 'E310000000124' }), ratio: 0.01 }]);
  assert.equal(qr.soloRange(b, 1, 2), false); assert.equal(qr.soloRange([], 1, 1), false); assert.equal(qr.soloRange(undefined, 1, 1), false);
});
test('toRawInvoices: NCF, fecha, total y RNC del QR; ITBIS y base sugeridos al 18 % solo en e-CF gravados', () => {
  const [g] = qr.toRawInvoices(qr.sanitize([{ page: 1, text: url({ montototal: '1180.00' }), ratio: 0.5 }]), 1);
  assert.equal(g.ncf, 'E310000000123'); assert.equal(g.fecha_emision, '2026-12-05'); assert.equal(g.total, '1180.00');
  assert.equal(g.itbis, '180.00'); assert.equal(g.subtotal, '1000.00'); assert.equal(g.emisor.rnc_cedula, '131793916'); assert.equal(g._qr_only, true);
  const [x] = qr.toRawInvoices(qr.sanitize([{ page: 1, text: url({ encf: 'E440000000007', montototal: '500.00' }), ratio: 0.5 }]), 1);
  assert.equal(x.itbis, null); assert.equal(x.subtotal, '500.00');
});
test('toRawInvoices → toFields: el comprobante queda armado para 606 y 607', () => {
  const ex = require('../../lib/nala/extractor');
  const raw = qr.toRawInvoices(qr.sanitize([{ page: 1, text: url({ montototal: '1180.00' }), ratio: 0.5 }]), 1)[0];
  const f6 = ex.toFields('606', raw, {}).fields; const f7 = ex.toFields('607', raw, {}).fields;
  assert.equal(f6.ncf, 'E310000000123'); assert.equal(f6.total, '1180.00'); assert.equal(f6.itbis, '180.00'); assert.equal(f6.monto_bienes, '1000.00'); assert.equal(f6.emisor_id, '131793916');
  assert.equal(f7.monto_facturado, '1000.00'); assert.equal(f7.receptor_id, '101010101');
});
