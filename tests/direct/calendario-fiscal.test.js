const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../public/mora/js/calendario.js');
const Mora = require('../../public/mora/js/engine.js');

test('obligaciones: 12 meses de 606/607, IT-1, anticipo e IR-3, más IR-1 e IR-2', () => {
  const o = C.obligaciones(2026);
  for (const t of ['F606', 'IT1', 'ANT', 'IR3']) assert.equal(o.filter(x => x.tipo === t).length, 12, t);
  assert.equal(o.filter(x => x.tipo === 'IR1').length, 1);
  assert.equal(o.filter(x => x.tipo === 'IR2').length, 1);
  assert.ok(o.every((x, i) => i === 0 || o[i - 1].fecha <= x.fecha), 'ordenado por fecha');
  assert.ok(o.every(x => x.fecha.startsWith('2026-')));
});

test('las fechas coinciden con la calculadora de la DGII de Intereses moratorios (IT-1, IR-1 e IR-2)', () => {
  const o = C.obligaciones(2026);
  for (let m = 1; m <= 12; m++) {
    const venc = Mora.vencimiento('ITB', m, 2026); // período m → vence en el mes siguiente
    if (venc.startsWith('2026-')) assert.equal(o.find(x => x.tipo === 'IT1' && x.fecha === venc) ? venc : null, venc, `IT-1 período ${m}`);
  }
  assert.equal(o.find(x => x.tipo === 'IR1').fecha, Mora.vencimiento('IR1', 1, 2025));
  assert.equal(o.find(x => x.tipo === 'IR2').fecha, Mora.vencimiento('IR2', 12, 2025));
});

test('sábado y domingo pasan al lunes y el cierre fiscal mueve el IR-2', () => {
  const o = C.obligaciones(2026);
  assert.equal(o.find(x => x.tipo === 'IT1' && x.periodo === 'noviembre 2026').fecha, '2026-12-21'); // 20/12/2026 es domingo
  for (const x of o) { const w = new Date(x.fecha + 'T12:00:00Z').getUTCDay(); assert.ok(w !== 0 && w !== 6, x.fecha); }
  const sep = C.obligaciones(2026, { cierre: 9 }).filter(x => x.tipo === 'IR2');
  assert.ok(sep.length >= 1 && sep.every(x => x.fecha.startsWith('2026-')));
  assert.notEqual(sep[0].fecha, o.find(x => x.tipo === 'IR2').fecha);
  assert.deepEqual(C.obligaciones(1800), []);
});

test('urgencia y días respecto de hoy', () => {
  assert.equal(C.urgencia('2026-12-18', '2026-12-17'), 'vencido');
  assert.equal(C.urgencia('2026-12-18', '2026-12-18'), 'hoy');
  assert.equal(C.urgencia('2026-12-18', '2026-12-21'), 'pronto');
  assert.equal(C.urgencia('2026-12-18', '2026-12-25'), 'semana');
  assert.equal(C.urgencia('2026-12-18', '2027-01-15'), 'futuro');
  assert.equal(C.dias('2026-12-18', '2026-12-21'), 3);
});

test('toIcs genera un calendario válido con alarmas de 3 días y 1 día', () => {
  const ics = C.toIcs(C.obligaciones(2026).slice(0, 3));
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3);
  assert.equal((ics.match(/TRIGGER:-P3D/g) || []).length, 3);
  assert.equal((ics.match(/TRIGGER:-P1D/g) || []).length, 3);
  assert.match(ics, /DTSTART;VALUE=DATE:20260112/);
  assert.match(ics, /DTEND;VALUE=DATE:20260113/);
  assert.equal(new Set(ics.match(/UID:[^\r]+/g)).size, 3);
});

test('la pantalla de Intereses moratorios tiene la pestaña Calendario y el aviso de feriados', () => {
  const h = fs.readFileSync(path.join(__dirname, '../../public/mora/index.html'), 'utf8');
  for (const t of ['id="tab-cal"', 'id="pane-cal"', '/mora/js/calendario.js', 'No incluye feriados', 'CF.toIcs', 'cf-past']) assert.ok(h.includes(t), t);
  // el código del calendario va en el script en línea (no dentro de un <script src>)
  const i = h.indexOf('// ── Calendario fiscal'), before = h.slice(0, i), lastOpen = before.lastIndexOf('<script');
  assert.ok(!/^<script[^>]*src=/.test(before.slice(lastOpen)), 'está dentro de un script con src');
});
