const test = require('node:test');
const assert = require('node:assert/strict');

// GET /api/users?all=1: solo el administrador de plataforma ve a todas las firmas (con nombre de firma); el resto, solo la suya.
function load({ platform }) {
  const eqs = [];
  const supabase = {
    from(table) {
      const rows = table === 'direct_profiles'
        ? [{ id: 'u1', tenant_id: 't1', role: 'admin' }, { id: 'u2', tenant_id: 't2', role: 'user' }]
        : [{ id: 't1', name: 'Mi firma' }, { id: 't2', name: 'Otra firma' }];
      const api = {
        select() { return api; }, order() { return api; },
        eq(k, v) { eqs.push([table, k, v]); return api; },
        maybeSingle() { return Promise.resolve({ data: { is_platform_admin: platform }, error: null }); },
        then(res, rej) { const f = eqs.filter(e => e[0] === table && e[1] === 'tenant_id'); return Promise.resolve({ data: f.length ? rows.filter(r => r.tenant_id === f[0][2]) : rows, error: null }).then(res, rej); },
      };
      return api;
    },
    auth: { admin: { getUserById: async id => ({ data: { user: { email: id + '@direct.local' } } }), listUsers: async () => ({ data: { users: [{ id: 'u1', email: 'u1@direct.local' }, { id: 'u2', email: 'u2@direct.local' }] } }) } },
  };
  const stub = (m, exports) => { require.cache[require.resolve(m)] = { id: m, filename: m, loaded: true, exports }; };
  stub('../../lib/supabase', supabase);
  stub('../../lib/auth', { authenticate: async () => ({ userId: 'u1', role: 'admin', tenantId: 't1' }) });
  stub('../../lib/tenant', { requireTenant: () => true });
  const file = require.resolve('../../api/users/index.js'); delete require.cache[file];
  const lic = require.resolve('../../lib/licenses'); delete require.cache[lic];
  const handler = require(file);
  return async query => { const out = {}; const res = { status(c) { out.code = c; return res; }, json(b) { out.body = b; return res; } };
    await handler({ method: 'GET', query, headers: {} }, res); return out; };
}

test('admin de plataforma con ?all=1 ve todas las firmas con su nombre', async () => {
  const r = await load({ platform: true })({ all: '1' });
  assert.equal(r.body.users.length, 2);
  assert.equal(r.body.users.find(u => u.id === 'u2').tenant_name, 'Otra firma');
  assert.equal(r.body.users.find(u => u.id === 'u2').own_tenant, false);
});

test('admin de firma con ?all=1 sigue viendo solo su firma', async () => {
  const r = await load({ platform: false })({ all: '1' });
  assert.deepEqual(r.body.users.map(u => u.id), ['u1']);
  assert.equal(r.body.users[0].tenant_name, undefined);
});
