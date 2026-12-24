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

test('diseño moderno por módulo: IR-2, Monitor DGII, Intereses moratorios y Nómina; Clientes con buscador', () => {
  const css = fs.readFileSync(path.join(root, 'css/direct-modern.css'), 'utf8');
  for (const m of ['ir2', 'monitor', 'mora', 'nomina']) {
    assert.ok(css.includes(`html[data-mx="${m}"]`), m);
    const pg = fs.readFileSync(path.join(root, m === 'ir2' ? 'ir2/index.html' : `${m}/index.html`), 'utf8');
    assert.match(pg, new RegExp(`<html[^>]*data-mx="${m}"`)); assert.match(pg, /\/css\/direct-modern\.css\?v=2/);
  }
  const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const t of ['id="clients-q"', 'function drawClients', 'client-avatar', 'client-chip']) assert.ok(idx.includes(t), t);
});

test('Monitor DGII: la etiqueta de estado de la cabecera lleva letra oscura sobre fondo claro (se lee)', () => {
  const css = fs.readFileSync(path.join(root, 'css/direct-modern.css'), 'utf8');
  assert.match(css, /\.hdr \.pill\{background:rgba\(255,255,255,\.96\)!important;color:#1e1810!important/);
  assert.doesNotMatch(css, /\.hdr \.pill,html\[data-mx\] header\.top \.brand/);
});

test('Nómina: rediseño interno (empleados con avatar, cifras con icono, planilla con primera columna fija)', () => {
  const nom = fs.readFileSync(path.join(root, 'nomina/index.html'), 'utf8');
  for (const t of ['🏢 Empresas activas', '💵 Neto de la quincena', 'Rediseño interno de Nómina', '#grid th:first-child', 'class="emp"><span class="av"']) assert.ok(nom.includes(t), t);
});

test('IR-2: rediseño interno (pasos numerados, franja viva de ISR/saldo, tarjetas y tablas)', () => {
  const h = fs.readFileSync(path.join(root, 'ir2/index.html'), 'utf8');
  for (const t of ['Rediseño interno de IR-2', 'id="ir-ribbon"', "getElementById('ir-ribbon')", 'counter-increment:irs', '.res-line.total{']) assert.ok(h.includes(t), t);
});

test('Intereses moratorios: rediseño interno (banner con el total, desglose y cifras con barra)', () => {
  const h = fs.readFileSync(path.join(root, 'mora/index.html'), 'utf8');
  for (const t of ['Rediseño interno de Intereses moratorios', 'class="mo-hero"', 'Total a pagar', '.mo-parts', '@media print{.mo-hero']) assert.ok(h.includes(t), t);
});

test('Monitor DGII: rediseño interno (pestañas en píldora, cifras con barra, tarjeta de servicio con color de estado)', () => {
  const h = fs.readFileSync(path.join(root, 'monitor/index.html'), 'utf8');
  for (const t of ['Rediseño interno de Monitor DGII', 'class="card svc st-${st}', '.card.svc.st-down', '.sumcard:first-child{background:linear-gradient']) assert.ok(h.includes(t), t);
});

test('Estados Financieros: rediseño interno (acento verde azulado, menú lateral, tarjetas de modalidad y tablas)', () => {
  const css = fs.readFileSync(path.join(root, 'estados/estados.css'), 'utf8');
  for (const t of ['Rediseño interno de Estados Financieros', '.mod-card::before', '.nav button.active', '--accent: #0f766e', '@media print { .pkg-page']) assert.ok(css.includes(t), t);
});

test('Conciliación: rediseño interno; los botones primarios con degradado ganan a direct-polish (html .btn.primary / .pri)', () => {
  const c = fs.readFileSync(path.join(root, 'conciliacion/index.html'), 'utf8');
  for (const t of ['Rediseño interno de Conciliación bancaria', 'html .btn.primary{background:linear-gradient', '.drop:hover,.drop.on', '.k::before']) assert.ok(c.includes(t), t);
  assert.ok(fs.readFileSync(path.join(root, 'mora/index.html'), 'utf8').includes('html .btn.pri{background:linear-gradient'));
  assert.ok(fs.readFileSync(path.join(root, 'estados/estados.css'), 'utf8').includes('html .btn.primary { background: linear-gradient'));
});

test('NALA: rediseño interno en nala-modern.css (solo NALA; Estados no lo carga) y botón principal con html .btn.primary', () => {
  const css = fs.readFileSync(path.join(root, 'nala/css/nala-modern.css'), 'utf8');
  for (const t of ['--nx1', '.nav button.active', 'html .btn.primary', '.hero-sum .hs-pct .hs-num', 'tr:not(.shaded)']) assert.ok(css.includes(t), t);
  assert.match(fs.readFileSync(path.join(root, 'nala/index.html'), 'utf8'), /direct-polish\.css\?v=1">\s*<link rel="stylesheet" href="\/nala\/css\/nala-modern\.css\?v=4"/);
  assert.ok(!fs.readFileSync(path.join(root, 'estados/index.html'), 'utf8').includes('nala-modern.css'));
});

test('CAMI: rediseño interno en cami-modern.css enlazado en las dos pantallas, después de direct-polish', () => {
  const css = fs.readFileSync(path.join(root, 'cami/css/cami-modern.css'), 'utf8');
  for (const t of ['html .kpi::before', 'html .topbar::before', 'html .btn-primary', 'html thead th', 'html .dropzone']) assert.ok(css.includes(t), t);
  for (const f of ['cami/index.html', 'cami/itbis-web.html']) assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /direct-polish\.css\?v=1">\s*<link rel="stylesheet" href="\/cami\/css\/cami-modern\.css\?v=1"/, f);
});

test('NALA: la lista de lotes mantiene la fecha en una línea y los botones de acción alineados', () => {
  assert.ok(fs.readFileSync(path.join(root, 'nala/js/views-batches.js'), 'utf8').includes('<td class="nw">${NALA.dateTime(b.created_at)}</td>'));
  const css = fs.readFileSync(path.join(root, 'nala/css/nala-modern.css'), 'utf8');
  for (const t of ['td.nw { white-space: nowrap; }', 'td.chk { white-space: nowrap;']) assert.ok(css.includes(t), t);
});

test('NALA: auditoría sin textos partidos y Equipo con permisos como etiquetas y empresas plegables', () => {
  const css = fs.readFileSync(path.join(root, 'nala/css/nala-modern.css'), 'utf8');
  for (const t of ['td[data-c="date"], td[data-c="ncf"]', '.perm-chip {', 'details.emp-more summary']) assert.ok(css.includes(t), t);
  const adm = fs.readFileSync(path.join(root, 'nala/js/views-admin.js'), 'utf8');
  for (const t of ['class="perm-chips"', 'Todos los permisos', 'class="emp-more"']) assert.ok(adm.includes(t), t);
});

test('Clientes: tiene un botón claro «← Volver a portales» (antes solo había «Portales» en la cabecera)', () => {
  const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const i = idx.indexOf('<div id="view-clients"'), j = idx.indexOf('<div id="view-setup"');
  const seg = idx.slice(i, j);
  assert.ok(seg.includes('id="clients-back"') && seg.includes('← Volver a portales') && /onclick="showPortals\(\)">← Volver/.test(seg));
});

test('Accesos: hoja direct-home.css enlazada, grupos con color (data-g) y columnas parejas sin tarjeta huérfana', () => {
  const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(idx.includes('<link rel="stylesheet" href="/css/direct-home.css?v=3">'));
  for (const t of ["sec.dataset.g=", "grid.style.setProperty('--cols'", 'Math.ceil(groupKeys.length/2)']) assert.ok(idx.includes(t), t);
  const css = fs.readFileSync(path.join(root, 'css/direct-home.css'), 'utf8');
  for (const t of ['.home-group[data-g="gob"]', '.home-group[data-g="tools"]', 'repeat(var(--cols, 8)', '#portals-main .p-card:hover', '.dx-alert']) assert.ok(css.includes(t), t);
});
