const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

// Extrae de la página las funciones de lectura del 606 y las ejecuta sin navegador.
function loadCami(file) {
  const html = read(file);
  const grab = (re, label) => { const m = html.match(re); assert.ok(m, 'no se encontró ' + label); return m[0]; };
  const code = [
    grab(/const AL606 = \{[\s\S]*?\n\};/, 'AL606'), grab(/function normKey\(s\) \{[\s\S]*?\n\}/, 'normKey'), grab(/function detectCols\([\s\S]*?\n\}/, 'detectCols'),
    grab(/function cleanNum\(val\) \{[\s\S]*?\n\}/, 'cleanNum'), grab(/function process606\(rows\) \{[\s\S]*?\n\}\n/, 'process606'),
  ].join('\n');
  const ctx = { r2: v => Math.round(v * 100) / 100, sum: (a, k) => a.reduce((n, x) => n + (Number(x[k]) || 0), 0), detectNCFCode: () => '01', val: (p, c) => (c ? p[c] : ''), Math, Number, String, Object, Array, RegExp, Error };
  vm.createContext(ctx);
  vm.runInContext(code + '\nthis.process606 = process606;', ctx);
  // La página trae más utilidades (clasificación de NCF, etc.): las que falten se sustituyen por funciones vacías al vuelo.
  const wrapped = ctx.process606;
  ctx.process606 = rows => { for (let i = 0; i < 30; i++) { try { return wrapped(rows); } catch (e) { const m = /^(\w+) is not defined/.exec(e.message || ''); if (!m) throw e; ctx[m[1]] = () => ''; } } throw new Error('demasiadas utilidades faltantes'); };
  return ctx;
}

for (const file of ['public/cami/itbis-web.html', 'public/cami/index.html']) {
  test(`CAMI (${file}): reconoce variantes del encabezado «ITBIS llevado al costo» y avisa si no encuentra la columna`, () => {
    const html = read(file);
    assert.match(html, /fzCol = re => headers\.find/); assert.match(html, /No encontré la columna del ITBIS llevado al costo/);
    const ctx = loadCami(file);
    const row = costoHeader => ({ RNC: '131083552', NCF: 'B0100000001', Servicios: '1000', Bienes: '0', Total: '1000', ITBIS: '180', [costoHeader]: '180' });
    for (const h of ['ITBIS llevado al Costo', 'ITBIS al costo', 'ITBIS Llevado a Costo (RD$)', 'Costo del ITBIS']) {
      const out = ctx.process606([row(h)]); assert.equal(out.summary.totCosto, 180, h); assert.equal(out.summary.totAdel, 0, h); assert.equal((out.avisos || []).length, 0, h);
    }
    const bad = ctx.process606([row('ITBIS no deducible')]);
    assert.equal(bad.summary.totCosto, 0); assert.equal(bad.summary.totAdel, 180); assert.match(bad.avisos[0], /ITBIS no deducible/);
  });
}
