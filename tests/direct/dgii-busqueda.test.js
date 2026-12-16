const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

const R = require('../../lib/nala/rnc-registry');
const PADRON = ['101010632|CLIENTE UNO SRL|CLIENTE UNO|COMERCIO|||||01/02/2010|ACTIVO|NORMAL',
  '131083552|SAVE CONSULTORES SRL||CONSULTORÍA|||||05/05/2015|ACTIVO|NORMAL',
  '130000001|CONSTRUCTORA PÉREZ & ASOCIADOS SRL|PEREZ CONSTRUCCIONES||||||10/10/2012|ACTIVO|NORMAL',
  '00100000011|JUAN PEREZ|||||||01/01/2000|SUSPENDIDO|NORMAL', ''].join('\n');

test('búsqueda en el padrón de la DGII: por nombre (sin importar tildes ni mayúsculas), por varias palabras y por RNC', async () => {
  R._setTextForTests(PADRON);
  const names = async q => (await R.search(q)).results.map(r => r.rnc);
  assert.deepEqual((await names('perez')).sort(), ['00100000011', '130000001']);
  assert.deepEqual(await names('constructora pérez'), ['130000001']);
  assert.deepEqual(await names('SAVE consultores'), ['131083552']);
  assert.deepEqual(await names('131083552'), ['131083552']);
  assert.deepEqual(await names('1310'), ['131083552']);
  assert.deepEqual(await names('zzzz'), []);
  assert.deepEqual(await names('consultoria'), []);                        // solo busca en nombre y nombre comercial, no en la actividad
  const one = (await R.search('perez', { limit: 1 })); assert.equal(one.results.length, 1); assert.equal(one.truncated, true);
  assert.equal((await R.search('perez')).results.find(r => r.rnc === '00100000011').estado, 'SUSPENDIDO');
});

test('/api/dgii/buscar: exige sesión, valida el texto, limita el ritmo y no guarda la búsqueda', async () => {
  R._setTextForTests(PADRON);
  const authPath = require.resolve('../../lib/auth'), rlPath = require.resolve('../../lib/rate-limit'), sbPath = require.resolve('../../lib/supabase');
  let session = null, calls = 0, allowed = true;
  const keep = [authPath, rlPath, sbPath].map(p => require.cache[p]);
  require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { authenticate: async () => session } };
  require.cache[rlPath] = { id: rlPath, filename: rlPath, loaded: true, exports: { allow: async (req, scope) => { calls++; assert.equal(scope, 'dgii-buscar'); return allowed; } } };
  require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { from() { throw new Error('la búsqueda no debe tocar la base de datos'); } } };
  delete require.cache[require.resolve('../../api/config')];
  try {
    const handler = require('../../api/config');
    const call = async (query, method = 'GET') => { let status = 200, body; const res = { setHeader() {}, status(c) { status = c; return this; }, json(b) { body = b; return this; } }; await handler({ method, query: { dgii: 'buscar', ...query }, headers: {} }, res); return { status, body }; };
    assert.equal((await call({ q: 'perez' })).status, 401);
    session = { userId: 'u1', role: 'user' };
    assert.equal((await call({ q: 'pe' })).status, 400);
    assert.equal((await call({ q: '12' })).status, 400);
    assert.equal((await call({ q: 'perez' }, 'POST')).status, 405);
    const ok = await call({ q: 'constructora perez' });
    assert.equal(ok.status, 200); assert.equal(ok.body.count, 1); assert.equal(ok.body.results[0].rnc, '130000001');
    allowed = false; assert.equal((await call({ q: 'perez' })).status, 429);
  } finally { [authPath, rlPath, sbPath].forEach((p, i) => { if (keep[i]) require.cache[p] = keep[i]; else delete require.cache[p]; }); delete require.cache[require.resolve('../../api/config')]; }
});

test('el buscador de Accesos solo envía la búsqueda a la DGII al pulsar el botón', () => {
  const ui = read('public/index.html');
  assert.match(ui, /id="dgii-go"/); assert.match(ui, /\/api\/dgii\/buscar\?q=/); assert.match(ui, /La búsqueda se envía al servidor solo al pulsar el botón/);
  assert.doesNotMatch(ui.slice(ui.indexOf('function filterHomeAccess'), ui.indexOf('let _dgiiLast')), /apiRequest|fetch\(/);   // al teclear no se llama al servidor
  assert.match(read('vercel.json'), /"\/api\/dgii\/:path\*".*"\/api\/config\?dgii=:path\*"/);
});
