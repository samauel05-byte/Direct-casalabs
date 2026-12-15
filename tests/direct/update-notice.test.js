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
