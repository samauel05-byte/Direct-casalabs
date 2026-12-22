const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '../..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('/api/version responde la versión publicada, sin caché y sin sesión', () => {
  const sbp = require.resolve('../../lib/supabase'); const had = require.cache[sbp];
  require.cache[sbp] = { id: sbp, filename: sbp, loaded: true, exports: { from() { throw new Error('no db'); } } };
  const handler = require('../../api/config');
  if (had) require.cache[sbp] = had; else delete require.cache[sbp];
  const call = env => { const keep = { ...process.env }; Object.assign(process.env, env); let body, headers = {}; let status;
    const res = { setHeader: (k, v) => { headers[k] = v; }, status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    try { handler({ method: 'GET', query: { version: '1' } }, res); } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
    return { status, body, headers }; };
  const a = call({ VERCEL_GIT_COMMIT_SHA: 'abc123def456', VERCEL_DEPLOYMENT_ID: 'dpl_x' });
  assert.equal(a.status, 200); assert.equal(a.body.v, 'abc123def456'); assert.equal(a.headers['Cache-Control'], 'no-store');
  delete process.env.VERCEL_GIT_COMMIT_SHA;
  assert.equal(call({ VERCEL_DEPLOYMENT_ID: 'dpl_x' }).body.v, 'dpl_x');
  assert.match(read('vercel.json'), /"\/api\/version".*"\/api\/config\?version=1"/);
});

test('el aviso de nueva versión está en todos los módulos propios y no actúa dentro de un iframe', () => {
  const pages = ['index.html', 'cami/index.html', 'cobros/index.html', 'conciliacion/index.html', 'dgii/index.html', 'estados/index.html', 'ir2/index.html', 'monitor/index.html', 'mora/index.html', 'nala/index.html', 'nomina/index.html'];
  for (const p of pages) assert.match(read('public/' + p), /<script src="\/js\/update-notice\.js" defer><\/script>/, p);
  const js = read('public/js/update-notice.js');
  assert.match(js, /Aviso de nueva versión/); assert.match(js, /window\.top !== window\.self/); assert.match(js, /window\.location\.reload\(\)/); assert.match(js, /\/api\/version/);
  assert.match(js, /cambios sin guardar/);
});

// «Actualizar ahora»: las pantallas con guardado propio (Estimación Fiscal) guardan lo pendiente antes de recargar.
function runApply({ saveResult, confirmAnswer = true, listener = true }) {
  const vm = require('vm'); const calls = { reload: 0, confirm: 0 };
  const listeners = {};
  const win = { top: null, addEventListener: (t, f) => { listeners[t] = f; }, dispatchEvent: ev => { if (listeners[ev.type]) listeners[ev.type](ev); return true; },
    confirm: () => { calls.confirm++; return confirmAnswer; }, location: { reload: () => { calls.reload++; } }, setInterval() {} };
  win.top = win; win.self = win; win.window = win;
  const ctx = vm.createContext({ window: win, document: { readyState: 'complete', addEventListener() {}, getElementById: () => null, hidden: false }, fetch: () => Promise.resolve({ ok: false }), CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } }, Promise, setTimeout, setInterval() {}, console });
  vm.runInContext(read('public/js/update-notice.js'), ctx);
  if (listener) win.addEventListener('direct:before-update', e => e.detail.wait(Promise.resolve(saveResult)));
  win.__directUpdateNotice.apply();
  return new Promise(r => setTimeout(() => r(calls), 30));
}
test('Actualizar ahora: guarda lo pendiente y recarga sin preguntar si se guardó', async () => {
  const c = await runApply({ saveResult: true }); assert.equal(c.reload, 1); assert.equal(c.confirm, 0);
});
test('Actualizar ahora: si NO se pudo guardar, pregunta antes de recargar (y respeta el «no»)', async () => {
  const si = await runApply({ saveResult: false, confirmAnswer: true }); assert.equal(si.confirm, 1); assert.equal(si.reload, 1);
  const no = await runApply({ saveResult: false, confirmAnswer: false }); assert.equal(no.confirm, 1); assert.equal(no.reload, 0);
});
test('Actualizar ahora: sin pantallas que guarden, recarga directo (como antes)', async () => {
  const c = await runApply({ listener: false }); assert.equal(c.reload, 1);
});
