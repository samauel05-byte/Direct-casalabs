const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../public/nala/js/ecf-cuadre.js');

const inv = (o = {}) => ({ id: o.ncf, ncf: 'E310000000001', format: '606', counterpart_id: '130-00000-1', counterpart_name: 'PROVEEDOR SRL', total_dop: 118, itbis_dop: 18, ...o });

test('isEcf reconoce solo e-NCF (E + tipo + 10 dígitos)', () => {
  assert.equal(C.isEcf('E310000000001'), true);
  assert.equal(C.isEcf('e450000000123'), true);
  assert.equal(C.isEcf('B0100000001'), false);
  assert.equal(C.isEcf('E31000'), false);
  assert.equal(C.isEcf(null), false);
});

test('parties: en el 606 emite el proveedor y en el 607 emite la empresa', () => {
  assert.deepEqual(C.parties(inv(), '131-88073-8'), { rncemisor: '130000001', rnccomprador: '131880738' });
  assert.deepEqual(C.parties(inv({ format: '607' }), '131-88073-8'), { rncemisor: '131880738', rnccomprador: '130000001' });
});

test('judge: coincide, montos distintos, no existe, rechazado, condicional y respuestas raras', () => {
  assert.equal(C.judge(inv(), { estado: 'Aceptado', montoTotal: 118, totalITBIS: 18 }).status, 'ok');
  const d = C.judge(inv(), { estado: 'Aceptado', montoTotal: 120, totalITBIS: 18 });
  assert.equal(d.status, 'diff'); assert.match(d.notes[0], /Total DGII 120\.00 ≠ factura 118\.00/);
  assert.equal(C.judge(inv(), { estado: 'Aceptado', montoTotal: 118, totalITBIS: 17 }).status, 'diff');
  assert.equal(C.judge(inv(), { estado: 'No fue encontrada la factura (e-CF).' }).status, 'noexiste');
  assert.equal(C.judge(inv(), { estado: 'Rechazado' }).status, 'rechazado');
  assert.equal(C.judge(inv(), { estado: 'Aceptado Condicional', montoTotal: 118 }).status, 'condicional');
  assert.equal(C.judge(inv(), { estado: 'algo raro' }).status, 'revisar');
  assert.equal(C.judge(inv(), {}).status, 'revisar');
});

test('run consulta solo los e-CF, con los RNC correctos, de a pocos, y no se cae por un error', async () => {
  const list = [inv({ ncf: 'E310000000001' }), inv({ ncf: 'B0100000009' }), inv({ ncf: 'E310000000002' }), inv({ ncf: 'E310000000003', counterpart_id: '' }), inv({ ncf: 'E310000000004', total_dop: 50 })];
  let active = 0, peak = 0; const asked = []; const prog = [];
  const consulta = async p => {
    active++; peak = Math.max(peak, active); asked.push(p); await new Promise(r => setTimeout(r, 5)); active--;
    if (p.encf.endsWith('2')) throw new Error('La DGII respondió 500.');
    return { estado: 'Aceptado', montoTotal: p.encf.endsWith('4') ? 60 : 118, totalITBIS: 18 };
  };
  const r = await C.run({ invoices: list, clientRnc: '131880738', consulta, onProgress: (d, t) => prog.push([d, t]), concurrency: 2 });
  assert.equal(r.total, 4); assert.equal(r.skipped, 1);
  assert.ok(peak <= 2);
  assert.ok(asked.every(p => p.rnccomprador === '131880738' && p.rncemisor === '130000001'));
  assert.deepEqual(r.rows.map(x => x.status), ['ok', 'error', 'error', 'diff']);
  assert.match(r.rows[2].notes[0], /Falta el RNC/);
  assert.deepEqual(prog[prog.length - 1], [4, 4]);
  assert.deepEqual(C.summarize(r.rows), { ok: 1, error: 2, diff: 1 });
});

test('run limita a MAX e-CF y toCsv escapa comillas y trae BOM', async () => {
  const many = Array.from({ length: C.MAX + 5 }, (_, i) => inv({ ncf: 'E31' + String(i).padStart(10, '0') }));
  const r = await C.run({ invoices: many, clientRnc: '131880738', consulta: async () => ({ estado: 'Aceptado', montoTotal: 118, totalITBIS: 18 }) });
  assert.equal(r.total, C.MAX); assert.equal(r.capped, true);
  const csv = C.toCsv([{ inv: inv({ counterpart_name: 'A "B" SRL' }), status: 'ok', estado: 'Aceptado', notes: ['x', 'y'], dgiiTotal: 118 }]);
  assert.ok(csv.startsWith('\ufeff"NCF"'));
  assert.ok(csv.includes('"A ""B"" SRL"') && csv.includes('"Coincide"') && csv.includes('"x | y"'));
});

test('la auditoría ofrece el botón del cuadre y carga el módulo', () => {
  const root = path.join(__dirname, '../..');
  const v = fs.readFileSync(path.join(root, 'public/nala/js/views-audit.js'), 'utf8');
  for (const t of ['id="ecf-cuadre"', 'EcfCuadre.run', 'Cuadrar e-CF con la DGII', 'cq-csv']) assert.ok(v.includes(t), t);
  assert.ok(fs.readFileSync(path.join(root, 'public/nala/index.html'), 'utf8').includes('/nala/js/ecf-cuadre.js'));
  // El manejador del botón tiene que estar dentro de la vista de lista (donde existe `invoices`), no en el detalle.
  const iList = v.indexOf('async function listView'), iHandler = v.indexOf("root.querySelector('#ecf-cuadre')"), iDetailPanel = v.indexOf("const ecfGo = root.querySelector('#ecf-go')");
  assert.ok(iList >= 0 && iHandler > iList && iHandler < iDetailPanel, 'el manejador va en listView');
});
