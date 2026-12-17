const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../../public/cami/itbis-web.html'), 'utf8');

test('CAMI 606: detalle de ITBIS retenido por factura (monto, % real y tipo) se calcula y se muestra', () => {
  assert.match(html, /const retDetalle=data\.map/);
  assert.match(html, /ret30,ret100,retDetalle,/);
  assert.match(html, /function renderRetDetalle606/);
  assert.match(html, /renderRetDetalle606\(s\.retDetalle\|\|\[\]\)/);
  assert.match(html, /Detalle de ITBIS retenido por factura \(compras\)/);
});

test('CAMI 606: el script de la página sigue siendo JavaScript válido', () => {
  const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const s of scripts) new Function(s);
});

const vm = require('vm');
test('CAMI 606: process606 devuelve el detalle de retenciones con % real y tipo (30 %, 100 %, informal)', () => {
  const grab = re => { const m = html.match(re); assert.ok(m); return m[0]; };
  const code = [grab(/const AL606 = \{[\s\S]*?\n\};/), grab(/function normKey\(s\) \{[\s\S]*?\n\}/), grab(/function detectCols\([\s\S]*?\n\}/), grab(/function cleanNum\(val\) \{[\s\S]*?\n\}/), grab(/function process606\(rows\) \{[\s\S]*?\n\}\n/)].join('\n');
  const ctx = { r2: v => Math.round(v * 100) / 100, sum: (a, k) => a.reduce((n, x) => n + (Number(x[k]) || 0), 0), detectNCFCode: () => '01', val: (p, c) => (c ? p[c] : ''), Math, Number, String, Object, Array, RegExp, Error };
  vm.createContext(ctx); vm.runInContext(code + '\nthis.process606 = process606;', ctx);
  let out;
  for (let i = 0; i < 30; i++) { try { out = ctx.process606([
    { RNC: '131083552', NCF: 'B0100000001', Servicios: '1000', Bienes: '0', Total: '1180', ITBIS: '180', 'ITBIS Retenido': '54' },
    { RNC: '131083552', NCF: 'B0100000002', Servicios: '1000', Bienes: '0', Total: '1180', ITBIS: '180', 'ITBIS Retenido': '180' },
    { RNC: '', NCF: 'B1100000003', Servicios: '1000', Bienes: '0', Total: '1180', ITBIS: '180', 'ITBIS Retenido': '0' },
    { RNC: '131083552', NCF: 'B0100000004', Servicios: '1000', Bienes: '0', Total: '1000', ITBIS: '0' },
  ]); break; } catch (e) { const m = /^(\w+) is not defined/.exec(e.message || ''); if (!m) throw e; ctx[m[1]] = () => ''; } }
  const d = out.summary.retDetalle;
  assert.equal(d.length, 3);
  assert.equal(d[0].pct, 30); assert.equal(d[0].tipo, '30 %'); assert.equal(d[0].tasa, 18); assert.equal(d[0].retenido, 54);
  assert.equal(d[1].pct, 100); assert.equal(d[1].tipo, '100 %'); assert.match(d[2].tipo, /informal.*calculada/); assert.equal(d[2].retenido, 180); assert.equal(d[2].pct, 100); assert.match(out.avisos.join(' '), /calcul/);
});

test('CAMI IT-1: el ITBIS retenido a proveedores se suma a lo que se paga y se muestra en el 606 (no en el IT-1)', () => {
  assert.doesNotMatch(html, /TOTAL A PAGAR A LA DGII/);
  assert.match(html, /ITBIS retenido a proveedores \(se suma a lo que pagas\)/);
  assert.match(html, /const tot=r2\(rows\.reduce/);
});

test('CAMI 606: la tabla de facturas muestra sobre qué monto de ITBIS sale la retención', () => {
  assert.match(html, /retBase:Math\.abs\(p\._itbis\)/);
  assert.match(html, /de ITBIS\$\{r\.retCalc/);
  assert.match(html, /Retenido \(sobre qué monto\)/);
});
