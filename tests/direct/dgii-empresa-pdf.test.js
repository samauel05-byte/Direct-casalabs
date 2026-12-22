const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

test('Estimación Fiscal: una sola caja «Empresa» (buscador) y el RNC ya no es un campo visible', () => {
  const html = read('public/dgii/index.html');
  assert.match(html, /id="co-input"[^>]*list="co-list"/);
  assert.match(html, /<input id="rnc-inp" type="hidden">/);
  assert.doesNotMatch(html, /id="co-select"/);
  assert.match(html, /function companyTyped/); assert.match(html, /function mergeCompanies/); assert.match(html, /function resetData/);
  // al cambiar de empresa o año se vacía TODO el estado (también DATA.ef), para no mezclar ni guardar datos en otra empresa
  assert.match(html, /function changeAnio\(y\)\{[^}]*resetData\(\)/);
  // sin empresa no se guarda, pero se avisa y se conserva el borrador
  assert.match(html, /Elige una empresa arriba/); assert.match(html, /KEEP_DRAFT/);
});

test('Estimación Fiscal: los reportes de la DGII, datos de terceros, TSS y el importador de Gastos NCF aceptan PDF', () => {
  const ex = read('public/dgii/estimacion.js'); const html = read('public/dgii/index.html');
  assert.equal((ex.match(/accept="\.xlsx,\.xls,\.xlsm,\.csv,\.pdf"/g) || []).length, 3);
  assert.match(ex, /async function pdfToAoa/); assert.match(ex, /parece escaneado/);
  assert.match(html, /id="ir2-file" accept="\.xlsx,\.xlsm,\.xls,\.pdf"/); assert.match(html, /async function importGastosPdf/);
});
