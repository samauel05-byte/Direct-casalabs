const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../../public/nala/js/rnc-validar.js');

const inv = (rnc, name) => ({ counterpart_id: rnc, counterpart_name: name });
const okResp = (nombre, estado = 'ACTIVO') => ({ structure: { structureValid: true, checkDigitValid: null }, official: { status: 'ok', found: true, data: { nombre, estado } } });

test('similar ignora sufijos societarios, acentos y signos', () => {
  assert.equal(R.norm('Ferretería Díaz, S.R.L.'), 'FERRETERIA DIAZ');
  assert.ok(R.similar('FERRETERIA DIAZ SRL', 'FERRETERÍA DÍAZ S.R.L.') >= 0.99);
  assert.ok(R.similar('TOTAL ENERGIES LA IBERICA SRL', 'TOTALENERGIES LA IBERICA') >= 0.5);
  assert.ok(R.similar('ALMACENES UNIDOS SAS', 'COMERCIAL PEREZ') < 0.5);
  assert.equal(R.similar('', 'X Y'), null);
});

test('uniques agrupa por RNC (solo dígitos) y junta los nombres', () => {
  const u = R.uniques([inv('130-00000-1', 'A SRL'), inv('130000001', 'A SRL'), inv('130000001', 'A (otro nombre)'), inv('', 'sin id'), inv('00112345678', 'PEDRO')]);
  assert.equal(u.length, 2);
  const a = u.find(x => x.rnc === '130000001');
  assert.equal(a.count, 3); assert.deepEqual(a.names.sort(), ['A (otro nombre)', 'A SRL']);
});

test('judge cubre cada resultado posible', () => {
  const item = { rnc: '130000001', names: ['FERRETERIA DIAZ SRL'], count: 2 };
  assert.equal(R.judge(item, okResp('FERRETERIA DIAZ SRL')).status, 'ok');
  assert.equal(R.judge(item, okResp('COMERCIAL PEREZ')).status, 'nombre');
  assert.equal(R.judge(item, okResp('FERRETERIA DIAZ SRL', 'SUSPENDIDO')).status, 'inactivo');
  assert.equal(R.judge(item, { structure: { structureValid: true }, official: { status: 'ok', found: false } }).status, 'noexiste');
  assert.equal(R.judge(item, { structure: { structureValid: false, message: 'Debe tener 9 dígitos' } }).status, 'invalido');
  assert.equal(R.judge(item, { structure: { structureValid: true, checkDigitValid: false }, official: { status: 'ok', found: true, data: {} } }).status, 'invalido');
  assert.equal(R.judge(item, { structure: { structureValid: true }, official: { status: 'unavailable', message: 'caída' } }).status, 'sinconsulta');
  assert.equal(R.judge({ rnc: '1', names: [], count: 1 }, okResp('X')).status, 'sinnombre');
  assert.equal(R.judge(item, null).status, 'invalido');
  assert.equal(R.judge({ rnc: '1', names: ['A SRL'], count: 1 }, okResp('B SRL')).status, 'sinnombre'); // nombres de una letra: no se puede comparar
});

test('run consulta cada RNC una sola vez, de a pocos, y un error no detiene a los demás', async () => {
  const list = [inv('130000001', 'FERRETERIA ALFA SRL'), inv('130000001', 'FERRETERIA ALFA SRL'), inv('130000002', 'COMERCIAL BETA SRL'), inv('130000003', 'TALLER GAMMA SRL'), inv('130000004', 'DISTRIBUIDORA DELTA SRL')];
  let active = 0, peak = 0; const asked = []; const prog = [];
  const consulta = async id => { active++; peak = Math.max(peak, active); asked.push(id); await new Promise(r => setTimeout(r, 5)); active--;
    if (id === '130000003') throw new Error('500'); if (id === '130000004') return okResp('OTRA COSA'); return okResp(id === '130000001' ? 'FERRETERIA ALFA SRL' : 'COMERCIAL BETA SRL'); };
  const r = await R.run({ invoices: list, consulta, onProgress: (d, t) => prog.push([d, t]), concurrency: 2 });
  assert.deepEqual(asked.sort(), ['130000001', '130000002', '130000003', '130000004']);
  assert.ok(peak <= 2);
  assert.deepEqual(r.rows.map(x => x.status), ['ok', 'ok', 'sinconsulta', 'nombre']);
  assert.deepEqual(prog[prog.length - 1], [4, 4]);
  assert.deepEqual(R.summarize(r.rows), { ok: 2, sinconsulta: 1, nombre: 1 });
});

test('run limita a MAX y toCsv escapa comillas', async () => {
  const many = Array.from({ length: R.MAX + 4 }, (_, i) => inv(String(130000000 + i), 'X'));
  const r = await R.run({ invoices: many, consulta: async () => okResp('X') });
  assert.equal(r.total, R.MAX); assert.equal(r.capped, true); assert.equal(r.all, R.MAX + 4);
  const csv = R.toCsv([{ rnc: '1', names: ['A "B"'], nombreDgii: 'C', estado: 'ACTIVO', count: 2, status: 'ok', note: '' }]);
  assert.ok(csv.startsWith('\ufeff"RNC/Cédula"') && csv.includes('"A ""B"""') && csv.includes('"Activo y coincide"'));
});

test('la auditoría ofrece el botón, carga el módulo y el manejador está en la vista de lista', () => {
  const root = path.join(__dirname, '../..');
  const v = fs.readFileSync(path.join(root, 'public/nala/js/views-audit.js'), 'utf8');
  for (const t of ['id="rnc-validar"', 'RncValidar.run', 'Validar RNC y cédulas en la DGII', 'rv-csv']) assert.ok(v.includes(t), t);
  assert.ok(fs.readFileSync(path.join(root, 'public/nala/index.html'), 'utf8').includes('/nala/js/rnc-validar.js'));
  const iList = v.indexOf('async function listView'), iH = v.indexOf("root.querySelector('#rnc-validar')"), iDetail = v.indexOf("const ecfGo = root.querySelector('#ecf-go')");
  assert.ok(iList >= 0 && iH > iList && iH < iDetail, 'el manejador va en listView');
});
