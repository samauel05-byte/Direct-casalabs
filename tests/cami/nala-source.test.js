const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
const root = path.join(__dirname, '../..');
const stub = (rel, exp) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };

const DATA = {
  direct_clients: [{ id: 'c1', legal_name: 'EMPRESA PRUEBA SRL', rnc: '131557122', cedula: null, status: 'active' }],
  nala_members: [], nala_member_clients: [],
  nala_invoices: [
    { id: 'i1', client_id: 'c1', format: '606', period: '202609', status: 'approved', corrected_fields: [], fields: { ncf: 'B0100000001', fecha_comprobante: '2026-09-05', rnc_cedula: '101010101', tipo_bienes_servicios: '02', monto_servicios: '1000.00', monto_bienes: '0.00', itbis: '180.00', forma_pago: '01' }, counterpart_id: '101010101' },
    { id: 'i2', client_id: 'c1', format: '606', period: '202609', status: 'pending_review', corrected_fields: [], fields: { ncf: 'B0100000002', fecha_comprobante: '2026-09-06' } },
  ],
};
const query = table => {
  let rows = DATA[table] || []; const q = {
    select() { return q; }, eq(k, v) { rows = rows.filter(r => r[k] === undefined || r[k] === v); return q; }, in(k, vs) { rows = rows.filter(r => vs.includes(r[k])); return q; },
    neq(k, v) { rows = rows.filter(r => r[k] !== v); return q; }, limit() { return q; }, maybeSingle() { return Promise.resolve({ data: rows[0] || null, error: null }); },
    then(res) { return Promise.resolve({ data: rows, error: null }).then(res); },
  };
  return q;
};
stub('lib/supabase.js', { from: query });
stub('lib/nala/settings.js', { load: async () => ({ rules: {} }) });
const { handle } = require(path.join(root, 'lib/cami-nala.js'));

const run = (session, q) => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); }, end() { resolve({ code: this.code }); } };
  handle({ method: 'GET', query: q }, res, session);
});
const sess = { role: 'user', access_cami: true, tenantId: 't1', userId: 'u1' };

test('trae solo lo aprobado, con columnas oficiales, y cuenta los pendientes', async () => {
  const r = await run(sess, { rnc: '131-55712-2', periodo: '202609' });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.client.legal_name, 'EMPRESA PRUEBA SRL');
  const f = r.body.formatos['606'];
  assert.strictEqual(f.aprobados, 1); assert.strictEqual(f.pendientes, 1);
  assert.ok(f.headers.includes('NCF') && f.headers.includes('Tipo Bienes y Servicios Comprados') && f.headers.includes('Forma de Pago'));
  assert.strictEqual(f.rows.length, 1);
  assert.strictEqual(f.rows[0]['NCF'], 'B0100000001');
  assert.strictEqual(f.rows[0]['Monto Facturado en Servicios'], '1000.00');
  assert.strictEqual(r.body.formatos['607'].aprobados, 0);
});
test('sin permiso, sin RNC o período inválido, y empresa desconocida', async () => {
  assert.strictEqual((await run({ role: 'user', tenantId: 't1' }, { rnc: '1', periodo: '202609' })).code, 403);
  assert.strictEqual((await run(sess, { periodo: '202609' })).code, 400);
  assert.strictEqual((await run(sess, { rnc: '131557122', periodo: '2026-13' })).code, 400);
  const r = await run(sess, { rnc: '999999999', periodo: '202609' });
  assert.strictEqual(r.body.client, null);
});
test('un usuario con alcance limitado en NALA no ve empresas no asignadas', async () => {
  DATA.nala_members = [{ user_id: 'u1', all_clients: false }]; DATA.nala_member_clients = [];
  assert.strictEqual((await run(sess, { rnc: '131557122', periodo: '202609' })).code, 403);
  DATA.nala_member_clients = [{ user_id: 'u1', client_id: 'c1' }];
  assert.strictEqual((await run(sess, { rnc: '131557122', periodo: '202609' })).code, 200);
});

test('el RNC exacto gana sobre una cédula igual en otra empresa (YURY vs. AVANTSA)', async () => {
  DATA.nala_members = []; DATA.nala_member_clients = [];
  DATA.direct_clients = [
    { id: 'a1', legal_name: 'AVANTSA EIRL', rnc: '132088301', cedula: '00118598119', status: 'active' },
    { id: 'y1', legal_name: 'YURY PAOLA PINILLA VEGA', rnc: '00118598119', cedula: null, status: 'active' },
  ];
  assert.strictEqual((await run(sess, { rnc: '001-1859811-9', periodo: '202609' })).body.client.legal_name, 'YURY PAOLA PINILLA VEGA');
  assert.strictEqual((await run(sess, { rnc: '132088301', periodo: '202609' })).body.client.legal_name, 'AVANTSA EIRL');
  // si solo coincide por cédula, se sigue encontrando
  DATA.direct_clients = [DATA.direct_clients[0]];
  assert.strictEqual((await run(sess, { rnc: '00118598119', periodo: '202609' })).body.client.legal_name, 'AVANTSA EIRL');
});

test('«Ventas adicionales» de CAMI arranca en blanco y se vacía al cambiar de empresa o período', () => {
  const html = require('fs').readFileSync(path.join(root, 'public/cami/itbis-web.html'), 'utf8');
  for (const id of ['in-b02-count', 'in-b02-taxable', 'in-b02-exempt', 'in-b02-itbis', 'in-sale-cash', 'in-sale-transfer', 'in-sale-credit', 'in-sale-other'])
    assert.match(html, new RegExp(`id="${id}"[^>]*value=""`));
  assert.match(html, /function clearExtraSales\(\)/);
  assert.match(html, /function syncAnalysisKey\(\)/);
  assert.match(html, /addEventListener\('change',\(\)=>\{ syncAnalysisKey\(\); scheduleNala\(\); \}\)/);
});

test('CAMI respeta el orden de carga de NALA (documento subido primero va primero), no el id del documento', async () => {
  const base = { client_id: 'c1', format: '606', period: '202610', status: 'approved', corrected_fields: [], batch_id: 'b1' };
  DATA.direct_clients = [{ id: 'c1', legal_name: 'EMPRESA PRUEBA SRL', rnc: '131557122', cedula: null, status: 'active' }];
  DATA.nala_members = []; DATA.nala_member_clients = [];
  DATA.nala_batches = [{ id: 'b1', created_at: '2026-10-01T00:00:00Z' }];
  DATA.nala_documents = [{ id: 'zzz-primero', created_at: '2026-10-01T10:00:00Z' }, { id: 'aaa-segundo', created_at: '2026-10-01T11:00:00Z' }];
  DATA.nala_invoices.push(
    { ...base, id: 'i4', document_id: 'aaa-segundo', page_from: 1, page_to: 1, extraction_key: 'aaa-segundo:1:0', fields: { ncf: 'B0100000044', fecha_comprobante: '2026-10-05', rnc_cedula: '101010101', total: '20.00' } },
    { ...base, id: 'i3', document_id: 'zzz-primero', page_from: 1, page_to: 1, extraction_key: 'zzz-primero:1:0', fields: { ncf: 'B0100000033', fecha_comprobante: '2026-10-09', rnc_cedula: '101010101', total: '10.00' } },
  );
  const r = await run(sess, { rnc: '131557122', periodo: '202610' });
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body.formatos['606'].rows.map(x => x['NCF']), ['B0100000033', 'B0100000044']);
});
