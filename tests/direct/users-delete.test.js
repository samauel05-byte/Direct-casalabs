const test = require('node:test');
const assert = require('node:assert/strict');

// Eliminar un usuario: lo que creó pasa a quien lo elimina (si no, la base lo impide), root y uno mismo están protegidos.
function load({ platform = false, deleteError = null } = {}) {
  const updates = []; let deleted = null;
  const supabase = {
    from(table) {
      const st = { table, eq: [] };
      const api = {
        select() { return api; }, update(p) { st.patch = p; return api; },
        eq(k, v) { st.eq.push([k, v]); return api; },
        maybeSingle() { return Promise.resolve({ data: table === 'direct_profiles' ? { id: 'u2', is_platform_admin: platform } : null, error: null }); },
        then(res, rej) { if (st.patch) updates.push({ table, patch: st.patch, eq: st.eq }); return Promise.resolve({ error: null }).then(res, rej); },
      };
      return api;
    },
    auth: { admin: { deleteUser: async id => { deleted = id; return { error: deleteError }; } } },
  };
  const stub = (m, exports) => { require.cache[require.resolve(m)] = { id: m, filename: m, loaded: true, exports }; };
  stub('../../lib/supabase', supabase);
  stub('../../lib/auth', { authenticate: async () => ({ userId: 'admin1', role: 'admin', tenantId: 't1' }) });
  stub('../../lib/tenant', { requireTenant: () => true });
  const file = require.resolve('../../api/users/[id].js'); delete require.cache[file];
  const handler = require(file);
  const call = async id => { const out = { code: 200, body: null }; const res = { status(c) { out.code = c; return res; }, json(b) { out.body = b; return res; }, end() { return res; } };
    await handler({ method: 'DELETE', query: { id }, headers: {} }, res); return out; };
  return { call, updates, deleted: () => deleted };
}

test('eliminar un usuario reasigna lo que creó a quien lo elimina y luego borra la cuenta', async () => {
  const w = load();
  const r = await w.call('u2');
  assert.equal(r.code, 200);
  assert.equal(w.deleted(), 'u2');
  const tables = w.updates.map(u => u.table).sort();
  assert.deepEqual(tables, ['direct_client_imports', 'direct_clients', 'nala_batches', 'nala_documents', 'nala_exports']);
  assert.ok(w.updates.every(u => Object.values(u.patch)[0] === 'admin1'));
});

test('no se puede eliminar la propia cuenta ni al administrador de la plataforma', async () => {
  assert.equal((await load().call('admin1')).code, 400);
  const w = load({ platform: true });
  const r = await w.call('u2');
  assert.equal(r.code, 400); assert.match(r.body.error, /root/); assert.equal(w.deleted(), null);
});

test('si la base se niega a borrar, el aviso dice por qué', async () => {
  const r = await load({ deleteError: { message: 'violates foreign key constraint' } }).call('u2');
  assert.equal(r.code, 400); assert.match(r.body.error, /foreign key/);
});
