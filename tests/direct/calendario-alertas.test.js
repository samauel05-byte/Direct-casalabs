const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../../lib/calendario/alertas');

test('hoyRD usa la hora de República Dominicana (UTC-4)', () => {
  assert.equal(A.hoyRD(new Date('2026-12-19T02:30:00Z')), '2026-12-18');
  assert.equal(A.hoyRD(new Date('2026-12-18T12:30:00Z')), '2026-12-18');
});

test('parseInput valida correo, días, cierre y tipos', () => {
  assert.deepEqual(A.parseInput({ enabled: true, email: ' Ana@Ejemplo.COM ', days: [1, 3, 3, 0, 99], cierre: 6, grupos: ['itbis', 'x'] }).value,
    { enabled: true, email: 'ana@ejemplo.com', days: [3, 1, 0], cierre: 6, grupos: ['itbis'] });
  assert.equal(A.parseInput({ email: 'no-es-correo' }).ok, false);
  assert.equal(A.parseInput({ days: [] }).ok, false);
  assert.equal(A.parseInput({ days: [40] }).ok, false);
  assert.equal(A.parseInput({ cierre: 13 }).ok, false);
  assert.equal(A.parseInput({ grupos: ['otro'] }).ok, false);
  assert.deepEqual(A.parseInput({}).value, {});
  assert.equal(A.parseInput({ enabled: 'si' }).value.enabled, false);
});

test('buildDigest avisa solo en los días elegidos y respeta los tipos', () => {
  const sub = { days: [3, 1, 0], cierre: 12, grupos: A.GRUPOS_OK };
  // 21/12/2026 (lunes) vence el IT-1 de noviembre
  const d3 = A.buildDigest(sub, '2026-12-18');
  assert.ok(d3 && d3.items.some(i => i.tipo === 'IT1' && i.fecha === '2026-12-21' && i.faltan === 3));
  assert.match(d3.subject, /^Direct · Vence en 3 días: IT-1/);
  assert.match(d3.text, /en 3 días \(21\/12\/2026\)/);
  assert.ok(A.buildDigest(sub, '2026-12-21').items.some(i => i.faltan === 0));
  assert.match(A.buildDigest(sub, '2026-12-21').subject, /Vence hoy/);
  assert.equal(A.buildDigest(sub, '2026-12-16'), null); // 5 días antes: no hay aviso
  assert.equal(A.buildDigest({ ...sub, grupos: ['formatos'] }, '2026-12-18'), null);
  const html = A.buildDigest(sub, '2026-12-18').html;
  assert.ok(html.includes('<ul') && !html.includes('<script'));
});

test('buildDigest mira el año siguiente (enero) y el cierre fiscal', () => {
  const sub = { days: [3, 1, 0], cierre: 12, grupos: A.GRUPOS_OK };
  const d = A.buildDigest(sub, '2027-01-12'); // 15/01 (606/607 y anticipo) a 3 días
  assert.ok(d && d.items.some(i => i.tipo === 'F606' && i.fecha === '2027-01-15'));
  const dec = A.buildDigest(sub, '2026-12-30'); // 31/12 no tiene obligaciones; 12/01 está a 13 días
  assert.equal(dec, null);
});

function fakeSupabase({ subs, profiles }) {
  const updates = [];
  return {
    updates,
    from(t) {
      if (t === 'calendar_alert_subs') return {
        select: () => ({ eq: () => ({ limit: async () => ({ data: subs, error: null }) }) }),
        update: v => ({ eq: async (c, id) => { updates.push([id, v]); return { error: null }; } }),
      };
      return { select: () => ({ in: async () => ({ data: profiles, error: null }) }) };
    },
  };
}

test('runDaily manda un correo por suscripción, no repite el mismo día y respeta el acceso', async () => {
  const subs = [
    { user_id: 'u1', email: 'a@x.com', days: [3, 1, 0], cierre: 12, grupos: A.GRUPOS_OK, last_sent: null },
    { user_id: 'u2', email: 'b@x.com', days: [3, 1, 0], cierre: 12, grupos: A.GRUPOS_OK, last_sent: '2026-12-18' }, // ya enviado hoy
    { user_id: 'u3', email: 'c@x.com', days: [3, 1, 0], cierre: 12, grupos: A.GRUPOS_OK, last_sent: null },       // perdió el acceso
    { user_id: 'u4', email: 'd@x.com', days: [3, 1, 0], cierre: 12, grupos: ['formatos'], last_sent: null },       // sin aviso hoy
    { user_id: 'u5', email: 'e@x.com', days: [3, 1, 0], cierre: 12, grupos: A.GRUPOS_OK, last_sent: null },       // el envío falla
  ];
  const profiles = [{ id: 'u1', role: 'user', access_mora: true }, { id: 'u3', role: 'user', access_mora: false }, { id: 'u4', role: 'admin', access_mora: false }, { id: 'u5', role: 'user', access_mora: true }];
  const sb = fakeSupabase({ subs, profiles }); const sent = [];
  const r = await A.runDaily({ supabase: sb, now: new Date('2026-12-18T12:30:00Z'), send: async m => { sent.push(m.to); return m.to === 'e@x.com' ? { ok: false } : { ok: true }; } });
  assert.deepEqual(sent.sort(), ['a@x.com', 'e@x.com']);
  assert.deepEqual(r, { hoy: '2026-12-18', revisadas: 4, enviados: 1, sinAviso: 1, sinAcceso: 1, errores: 1 });
  assert.deepEqual(sb.updates.map(u => [u[0], u[1].last_sent]), [['u1', '2026-12-18']]);
});

test('la API, la migración, el cron y la pantalla existen y se conectan', () => {
  const root = path.join(__dirname, '../..');
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  const vj = JSON.parse(read('vercel.json'));
  assert.ok(vj.rewrites.some(r => r.source === '/api/calendario/:path*'));
  assert.ok(vj.crons.some(c => c.path === '/api/calendario/cron'));
  assert.match(read('supabase/migrations/202612180002_calendario_alertas.sql'), /enable row level security/);
  const api = read('api/calendario.js');
  for (const t of ['cronAuthorized', "route !== 'alerts'", 'access_mora', 'timingSafeEqual']) assert.ok(api.includes(t), t);
  const html = read('public/mora/index.html');
  for (const t of ['id="cal-mail"', '/api/calendario/alerts', 'cal-mail-save', 'calFetch', 'directRefresh', 'r.status===401?SESION']) assert.ok(html.includes(t), t);
  assert.ok(!html.includes("fetch('/api/calendario"), 'todas las llamadas pasan por calFetch (renueva el token vencido)');
});

test('buildTest muestra los próximos vencimientos sin filtrar por días y avisa si los avisos están desactivados', () => {
  const sub = { enabled: false, days: [3, 1, 0], cierre: 12, grupos: ['itbis'] };
  const t = A.buildTest(sub, '2026-12-18');
  assert.equal(t.subject, 'Direct · Correo de prueba del calendario fiscal');
  assert.ok(t.items.length >= 1 && t.items.every(i => i.tipo === 'IT1' && i.fecha >= '2026-12-18'));
  assert.match(t.text, /desactivados/);
  assert.match(t.text, /21\/12\/2026/);
  assert.match(A.buildTest({ ...sub, enabled: true }, '2026-12-18').text, /activados/);
  assert.match(A.buildTest({ ...sub, grupos: ['renta'], cierre: 12 }, '2026-12-18').text, /Próximos vencimientos/);
});

test('la prueba solo se envía al correo guardado del propio usuario, con límite de envíos y botón en la pantalla', () => {
  const root = path.join(__dirname, '../..');
  const api = fs.readFileSync(path.join(root, 'api/calendario.js'), 'utf8');
  for (const t of ["route === 'alerts/test'", 'req.method !== \'POST\'', "allow(req, 'calendario-test'", 'sub.email', 'Guarda primero tus avisos']) assert.ok(api.includes(t), t);
  assert.ok(!/req\.body[^;]*\.to\b/.test(api), 'no usa una dirección de la petición');
  const html = fs.readFileSync(path.join(root, 'public/mora/index.html'), 'utf8');
  for (const t of ['id="cal-mail-test"', '/api/calendario/alerts/test', 'Enviar correo de prueba']) assert.ok(html.includes(t), t);
});
