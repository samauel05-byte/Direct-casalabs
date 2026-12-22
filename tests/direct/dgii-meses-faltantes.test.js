const test = require('node:test');
const assert = require('node:assert/strict');
const { faltantes, esperados } = require('../../public/dgii/meses.js');

const meses = [
  { period: '202610', format: '606', aprobados: 22, pendientes: 0 },
  { period: '202611', format: '606', aprobados: 14, pendientes: 3 },
  { period: '202610', format: '607', aprobados: 4, pendientes: 0 },
];

test('meses esperados: año pasado 12, futuro 0, en curso solo los meses ya terminados', () => {
  const hoy = new Date(2026, 11, 22); // 22-dic-2026
  assert.equal(esperados(2025, hoy), 12); assert.equal(esperados(2027, hoy), 0); assert.equal(esperados(2026, hoy), 11);
  assert.equal(esperados(2026, new Date(2026, 0, 10)), 0);
});

test('faltantes: meses sin aprobados y meses con pendientes, por formato', () => {
  const hoy = new Date(2026, 11, 22);
  const c = faltantes(meses, '606', 2026, hoy);
  assert.deepEqual(c.faltan, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(c.enProceso, [11]);           // noviembre tiene 3 por aprobar
  const v = faltantes(meses, '607', 2026, hoy);
  assert.deepEqual(v.faltan, [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]); assert.deepEqual(v.enProceso, []);
  assert.deepEqual(faltantes([], '606', 2026, new Date(2026, 1, 5)).faltan, [1]);
  assert.deepEqual(faltantes(meses, '606', 2027, hoy), { faltan: [], enProceso: [], esperados: 0 });
});
