const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../../public/cami/itbis-web.html'), 'utf8');

test('CAMI IR-2: estimación fiscal del año (606/607 agrupados, comparación con la DGII y anticipos)', () => {
  for (const id of ['ef-card', 'fi-ef606', 'fi-ef607', 'fi-efgastos', 'fi-efterceros', 'btn-ef-nala', 'ef-anticipos', 'ef-resumen']) assert.ok(html.includes(`id="${id}"`), id);
  for (const id of ['fi-eftss', 'ef-meses', 'ef-tss', 'ef-capital', 'ef-inv-ini', 'ef-inv-fin', 'ef-ir2est', 'btn-ef-xls']) assert.ok(html.includes(`id="${id}"`), id);
  for (const fn of ['efMes', 'efMeses_', 'efParseTss', 'efTss', 'efIr2Estimado', 'efExport', 'efFrom606', 'efFrom607', 'efParseReport', 'efCompare', 'efAnticipos', 'efFromNala', 'efResumen']) assert.match(html, new RegExp(`function ${fn}\\(`), fn);
  assert.match(html, /ir2-anticipos/);
  assert.match(html, /periodo=\$\{anio\}/);
});

test('CAMI IR-2: el script de la página sigue siendo JavaScript válido', () => {
  for (const m of html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)) new Function(m[1]);
});
