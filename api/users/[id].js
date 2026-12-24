const supabase = require('../../lib/supabase');
const { parseContact } = require('../../lib/user-contact');
const { authenticate } = require('../../lib/auth');
const { requireTenant } = require('../../lib/tenant');

module.exports = async (req, res) => {
  const session = await authenticate(req);
  if (!session) return res.status(401).json({ error: 'No autorizado' });
  if (session.role !== 'admin') return res.status(403).json({ error: 'Solo administradores' });
  if (!requireTenant(res, session.tenantId)) return;

  const { id } = req.query;
  try {
    const { data: target, error: targetError } = await supabase.from('direct_profiles').select('id, vault_pending').eq('id', id).eq('tenant_id', session.tenantId).maybeSingle();
    if (targetError) throw targetError;
    if (!target) return res.status(404).json({ error: 'Usuario no encontrado en tu empresa' });
    if (req.method === 'PUT') {
      const { password, role, access_direct, portals_direct, companies_direct, access_cami, access_nala, access_nomina, access_ir2, access_estimacion, access_estados, access_mora, access_cobros, access_condominio, userSalt, vaultKeyIv, vaultKeyCt } = req.body || {};

      // Se validan los datos de contacto ANTES de tocar la contraseña, para no dejar el cambio a medias.
      // «Activar bóveda»: el secreto de la bóveda, cifrado EN EL NAVEGADOR del administrador con la llave pública de la persona.
      const vaultTransfer = (req.body || {}).vaultTransfer;
      if (vaultTransfer !== undefined) {
        if (!target.vault_pending) return res.status(409).json({ error: 'Ese usuario no tiene la bóveda pendiente.' });
        if (typeof vaultTransfer !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(vaultTransfer) || vaultTransfer.length < 300 || vaultTransfer.length > 420) return res.status(400).json({ error: 'Datos inválidos' });
      }
      let update; try { update = parseContact(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
      if (password) {
        const { error } = await supabase.auth.admin.updateUserById(id, { password });
        if (error) { console.error(error); return res.status(400).json({ error: 'No se pudo actualizar la contraseña' }); }
      }

      if (role !== undefined) update.role = role;
      if (access_direct !== undefined) update.access_direct = access_direct;
      if (portals_direct !== undefined) update.portals_direct = portals_direct;
      // null = every company; an array limits the user to those credential ids.
      if (companies_direct !== undefined) update.companies_direct = Array.isArray(companies_direct) ? companies_direct.map(String).slice(0, 5000) : null;
      if (access_cami !== undefined) update.access_cami = access_cami;
      if (access_nala !== undefined) update.access_nala = access_nala;
      if (access_nomina !== undefined) update.access_nomina = access_nomina;
      if (access_ir2 !== undefined) update.access_ir2 = access_ir2;
      if (access_estimacion !== undefined) update.access_estimacion = access_estimacion;
      if (access_estados !== undefined) update.access_estados = access_estados === true;
      if (access_mora !== undefined) update.access_mora = access_mora === true;
      if (access_cobros !== undefined) update.access_cobros = access_cobros === true;
      if (access_condominio !== undefined) update.access_condominio = access_condominio === true;
      if (userSalt && vaultKeyIv && vaultKeyCt) {
        update.user_key_salt = userSalt;
        update.vault_key_iv = vaultKeyIv;
        update.vault_key_ct = vaultKeyCt;
      }

      if (vaultTransfer !== undefined) update.vault_transfer_ct = vaultTransfer;
      if (Object.keys(update).length > 0) {
        const { error } = await supabase.from('direct_profiles').update(update).eq('id', id).eq('tenant_id', session.tenantId);
        if (error) { console.error(error); return res.status(500).json({ error: 'Error interno del servidor' }); }
      }

      return res.json({ ok: true });
    }

    if (req.method === 'DELETE') {
      if (session.userId === id) return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta' });
      const { data: prof } = await supabase.from('direct_profiles').select('is_platform_admin').eq('id', id).maybeSingle();
      if (prof && prof.is_platform_admin) return res.status(400).json({ error: 'No se puede eliminar al administrador de la plataforma (root).' });
      // Lo que el usuario creó (clientes, lotes, documentos, exportaciones, importaciones) no se pierde: pasa a quien lo elimina.
      // Esas columnas impiden borrar la cuenta (RESTRICT), por eso antes algunos usuarios no se podían eliminar.
      const owned = [['direct_client_imports', 'uploaded_by'], ['direct_clients', 'created_by'], ['nala_batches', 'created_by'], ['nala_documents', 'uploaded_by'], ['nala_exports', 'created_by']];
      for (const [table, col] of owned) {
        const { error: re } = await supabase.from(table).update({ [col]: session.userId }).eq(col, id);
        if (re) { console.error('[users] reasignar', table, re.message); return res.status(400).json({ error: `No se pudo eliminar: no se pudo reasignar lo que creó en ${table}.` }); }
      }
      const { error } = await supabase.auth.admin.deleteUser(id);
      if (error) { console.error(error); return res.status(400).json({ error: 'No se pudo eliminar el usuario' + (error.message ? ' (' + String(error.message).slice(0, 120) + ')' : '') }); }
      return res.json({ ok: true });
    }

    res.status(405).end();
  } catch (e) {
    console.error(e); res.status(500).json({ error: 'Error interno del servidor' });
  }
};
