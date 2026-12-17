const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../../public/cami/itbis-web.html'), 'utf8');

test('CAMI 607: detalle de ITBIS retenido por factura (monto, % real y tipo) se calcula y se muestra', () => {
  assert.match(html, /const retDetalle=data\.map/);
  assert.match(html, /ret30,ret100,/); assert.match(html, /retDetalle,/);
  assert.match(html, /function renderRetDetalle607/);
  assert.match(html, /renderRetDetalle607\(s\.retDetalle\|\|\[\]\)/);
  assert.match(html, /Detalle de ITBIS retenido por factura/);
});

test('CAMI 607: el script de la página sigue siendo JavaScript válido', () => {
  const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const s of scripts) new Function(s);
});
