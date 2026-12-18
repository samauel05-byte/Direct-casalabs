const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

test('Estimación Fiscal (módulo DGII): pestañas nuevas, script y estilos', () => {
  const html = read('public/dgii/index.html');
  for (const t of ['📊 Resumen', 'Compras vs DGII', 'Ventas vs Terceros', 'Nómina TSS', 'Anticipos y capital', 'id="sx0"', 'id="sx4"', '/dgii/estimacion.js']) assert.ok(html.includes(t), t);
  assert.match(html, /function receiveCapturedEnvios\(text\)\{\s*sw\(9\);/);          // «Consulta Envíos 606» ahora es la pestaña 9
  assert.equal((html.match(/onclick="sw\(\d+\)"/g) || []).length, 11);
  for (const [src] of [['public/dgii/estimacion.js']]) new vm.Script(read(src));
});

test('Estimación Fiscal: cifras y IR-2 estimado con datos de NALA, nómina y anticipos', () => {
  const store = {};
  const el = id => store[id] || (store[id] = { id, innerHTML: '', textContent: '', addEventListener() {}, classList: { toggle() {} } });
  const ctx = {
    document: { getElementById: el, activeElement: null }, console, Math, Number, String, Object, Array, JSON, Set, Map, RegExp, Date,
    DATA: { gastos: [{ tipo_gasto: '02 - Gastos por trabajos', monto: 200000, cantidad_ncf: 20 }, { tipo_gasto: '09 - Costo de venta', monto: 150000, cantidad_ncf: 11 }],
      ef: { ant: [1000, 0, 0, 0, 2500, 0, 0, 0, 0, 0, 0, 0], cap: 1000000, invI: 100, invF: 50, adj: {}, tss: [{ nombre: 'Ana', doc: '1', meses: 2, salario: 100000, otras: 5000, retrib: 1000, isr: 0 }], tssFiles: ['a.csv'] } },
    NALA_SRC: { meses: [{ period: '202601', format: '607', aprobados: 30, total_monto: 400000, itbis: 0 }, { period: '202602', format: '607', aprobados: 35, total_monto: 450000, itbis: 0 }, { period: '202601', format: '606', aprobados: 10, total_monto: 120000, itbis: 0 }] },
    renderAll() {}, renderNala() {}, loadXlsxLib() {}, markDirty() {}, parseNumDO: s => parseFloat(String(s).replace(/,/g, '')), TIPOS_GASTO: { '02': 'Trabajos', '09': 'Costo' },
    exportEstimacion() {}, RNC: '1', ANIO: 2026, API: '/x', authH: () => ({}), token: () => 't', requestRefresh() {}, setTimeout, window: null };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('public/dgii/estimacion.js'), ctx);
  const F = ctx.EX_figures();
  assert.equal(F.ventas, 850000); assert.equal(F.compras, 350000);
  assert.equal(F.nomina, 106000); assert.equal(F.usaTss, true);               // la nómina de la TSS manda sobre el tipo 01
  assert.equal(F.costo, 150050);                                              // inv. inicial + compras 09 − inv. final
  assert.equal(F.otros, 200000);
  assert.equal(F.utilidad, r2(850000 - 150050 - 106000 - 200000));
  assert.equal(F.ant, 3500); assert.equal(F.antA, 1000); assert.equal(F.antB, 2500);
  assert.equal(F.isr, r2(F.renta * 0.27)); assert.equal(F.resultado, r2(F.isr - 3500));
  assert.match(store.sx0.innerHTML, /IR-2 estimado/); assert.match(store.sx3.innerHTML, /Ana/); assert.match(store.sx1.innerHTML, /Compras del año por tipo de gasto/);
});
const r2 = v => Math.round(v * 100) / 100;
