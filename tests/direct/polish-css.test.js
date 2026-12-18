const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '../..', 'public');
const PAGES = ['cami/index.html', 'cami/itbis-web.html', 'conciliacion/index.html', 'dgii/index.html', 'estados/index.html', 'ir2/anexos.html', 'ir2/index.html', 'ir2/resumen.html', 'monitor/index.html', 'mora/index.html', 'nala/asistente.html', 'nala/index.html', 'nomina/index.html'];

test('pulido visual compartido: existe y todos los módulos lo cargan', () => {
  const css = fs.readFileSync(path.join(root, 'css/direct-polish.css'), 'utf8');
  for (const t of ['prefers-reduced-motion', 'focus-visible', 'tbody tr:hover', '@keyframes dpIn']) assert.ok(css.includes(t), t);
  for (const pg of PAGES) assert.match(fs.readFileSync(path.join(root, pg), 'utf8'), /\/css\/direct-polish\.css\?v=1/, pg);
});

test('pulido visual: no fija colores de marca (solo refina) para respetar el modo oscuro de cada módulo', () => {
  const css = fs.readFileSync(path.join(root, 'css/direct-polish.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /(^|[;{\s])(background|color)\s*:\s*#[0-9a-f]{3,8}/i);
});
