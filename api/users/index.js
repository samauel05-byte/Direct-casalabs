const supabase = require('../../lib/supabase');
const { parseContact } = require('../../lib/user-contact');
const { authenticate } = require('../../lib/auth');
const { requireTenant } = require('../../lib/tenant');
const { isPlatformAdmin } = require('../../lib/licenses');


// Nombres de usuario (email sin @direct.local) por id. Si la lista masiva falla o
// no trae a alguien, se consulta cuenta por cuenta para no mostrar nombres vacíos.
async function usernameMap(ids) {
  const map = {};
  const clean = e => (e || '').replace('@direct.local', '');
  try {
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) break;
      const list = data?.users || [];
      for (const u of list) map[u.id] = clean(u.email);
      if (list.length < 1000) break;
    }
  } catch (_) { /* se usa el respaldo */ }
  await Promise.all(ids.filter(id => !map[id]).map(async id => {
    try {
      const { data } = await supabase.auth.admin.getUserById(id);
      if (data?.user?.email) map[id] = clean(data.user.email);
    } catch (_) {}
  }));
  return map;
}

module.exports = async (req, res) => {
  const session = await authenticate(req);
  if (!session) return res.status(401).json({ error: 'No autorizado' });
  if (session.role !== 'admin') return res.status(403).json({ error: 'Solo administradores' });

  try {
    // Preserve the legacy user list while a pre-existing installation has not
    // yet run the tenant migration. It is read-only; mutations remain blocked.
    if (req.method === 'GET' && !session.tenantId) {
      const { data: profiles, error } = await supabase
        .from('direct_profiles')
        .select('id, role, access_direct, access_cami, access_nala, portals_direct, created_at')
        .order('created_at');
      if (error) throw error;
      const emailMap = await usernameMap((profiles || []).map(p => p.id));
      return res.json({ ok: true, users: (profiles || []).map(profile => ({
        ...profile,
        username: emailMap[profile.id] || '',
        access_ir2: profile.access_cami === true,
        access_estimacion: profile.access_cami === true,
        access_clientes: true,
      })) });
    }
    if (!requireTenant(res, session.tenantId)) return;
    if (req.method === 'GET') {
      // Administrador de plataforma: ?all=1 lista a TODOS los usuarios de todas las firmas (solo lectura), con el nombre de su firma.
      const wantAll = req.query && req.query.all === '1' && await isPlatformAdmin(session.userId);
      let pq = supabase
        .from('direct_profiles')
        .select('id, tenant_id, role, access_direct, access_cami, access_nala, access_nomina, access_ir2, access_estimacion, access_estados, access_mora, access_cobros, access_condominio, access_clientes, portals_direct, first_name, last_name, contact_email, phone, vault_pending, recov_pub, vault_transfer_ct, companies_direct, created_at')
        .order('created_at');
      if (!wantAll) pq = pq.eq('tenant_id', session.tenantId);
      const { data: profiles } = await pq;
      let tenantNames = {};
      if (wantAll) {
        const { data: tens } = await supabase.from('direct_tenants').select('id, name');
        for (const t of tens || []) tenantNames[t.id] = t.name;
      }

      const emailMap = await usernameMap((profiles || []).map(p => p.id));

      const users = (profiles || []).map(p => ({
        id: p.id,
        ...(wantAll ? { tenant_id: p.tenant_id, tenant_name: tenantNames[p.tenant_id] || 'Sin firma', own_tenant: p.tenant_id === session.tenantId } : {}),
        username: emailMap[p.id] || '',
        role: p.role,
        access_direct: p.access_direct !== false,
        access_cami: p.access_cami,
        access_nala: p.access_nala,
        access_nomina: p.access_nomina === true,
        access_ir2: p.access_ir2,
        access_estimacion: p.access_estimacion,
        access_estados: p.access_estados === true,
        access_mora: p.access_mora === true,
        access_cobros: p.access_cobros === true,
        access_condominio: p.access_condominio === true,
        access_clientes: p.access_clientes !== false,
        portals_direct: p.portals_direct,
        companies_direct: Array.isArray(p.companies_direct) ? p.companies_direct : null,
        first_name: p.first_name || '', last_name: p.last_name || '', contact_email: p.contact_email || '', phone: p.phone || '',
        // Bóveda pendiente tras recuperar la clave por correo: el administrador la activa con «Activar bóveda» (recov_pub es una llave PÚBLICA).
        vault_pending: p.vault_pending === true, recov_pub: p.vault_pending === true && !p.vault_transfer_ct ? p.recov_pub : null, vault_activated: p.vault_pending === true && !!p.vault_transfer_ct,
        created_at: p.created_at,
      }));

      return res.json({ ok: true, users });
    }

    if (req.method === 'POST') {
      const { username, password, role, access_direct, portals_direct, companies_direct, access_cami, access_nala, access_nomina, access_ir2, access_estimacion, access_estados, access_mora, access_cobros, access_condominio, userSalt, vaultKeyIv, vaultKeyCt } = req.body || {};
      if (!username || !password) return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
      const email = username.toLowerCase().trim() + '@direct.local';
      let contact; try { contact = parseContact(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }

      // Tope de usuarios de la licencia (null = sin tope).
      const { data: ten } = await supabase.from('direct_tenants').select('max_users').eq('id', session.tenantId).maybeSingle();
      if (ten?.max_users) {
        const { count } = await supabase.from('direct_profiles').select('*', { count: 'exact', head: true }).eq('tenant_id', session.tenantId);
        if ((count || 0) >= ten.max_users) return res.status(403).json({ error: `Tu licencia permite hasta ${ten.max_users} usuarios. Pide ampliarla a soporte.` });
      }

      const { data: { user }, error } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error) { console.error(error); return res.status(400).json({ error: 'No se pudo crear el usuario' }); }

      const { error: profileError } = await supabase.from('direct_profiles').insert({
        id: user.id,
        tenant_id: session.tenantId,
        ...contact,
        role: role || 'user',
        access_direct: access_direct !== false,
        access_cami: access_cami || false,
        access_nala: access_nala || false,
        access_nomina: access_nomina || false,
        access_ir2: access_ir2 || false,
        access_estimacion: access_estimacion || false,
        access_estados: access_estados === true,
        access_mora: access_mora === true,
        access_cobros: access_cobros === true,
        access_condominio: access_condominio === true,
        // Client records are isolated by the tenant, not by a module checkbox.
        access_clientes: true,
        portals_direct: portals_direct || ['dgii', 'tss', 'trabajo', 'sirla', 'carnet', 'azul'],
        companies_direct: Array.isArray(companies_direct) ? companies_direct.map(String).slice(0, 5000) : null,
        user_key_salt: userSalt || null,
        vault_key_iv: vaultKeyIv || null,
        vault_key_ct: vaultKeyCt || null,
      });
      if (profileError) {
        await supabase.auth.admin.deleteUser(user.id);
        console.error(profileError); return res.status(500).json({ error: 'Error interno del servidor' });
      }

      return res.json({ ok: true, id: user.id });
    }

    res.status(405).end();
  } catch (e) {
    if (e.message?.includes('already registered') || e.message?.includes('duplicate')) {
      return res.status(409).json({ error: 'Usuario ya registrado' });
    }
    console.error(e); res.status(500).json({ error: 'Error interno del servidor' });
  }
};
