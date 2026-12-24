const supabase = require('../../lib/supabase');
const db = require('../../lib/db');
const { authenticate, loadProfile } = require('../../lib/auth');
const { allow } = require('../../lib/rate-limit');
const { randomUUID, createHmac, timingSafeEqual } = require('crypto');
const L = require('../../lib/licenses');

const VAULT_COLUMNS = ', user_key_salt, vault_key_iv, vault_key_ct, vault_pending, recov_salt, recov_priv_iv, recov_priv_ct, vault_transfer_ct';
const PR = require('../../lib/password-reset');

function profileResponse(profile, defaultPortals, extra = {}) {
  return {
    ...extra,
    ok: true,
    role: profile.role,
    access_direct: profile.access_direct !== false,
    access_cami: profile.access_cami || false,
    access_nala: profile.access_nala || false,
    access_nomina: profile.access_nomina === true,
    access_ir2: profile.access_ir2 === true,
    access_estimacion: profile.access_estimacion === true,
    access_estados: profile.access_estados === true,
    access_mora: profile.access_mora === true,
    access_cobros: profile.access_cobros === true,
    access_condominio: profile.access_condominio === true,
    access_clientes: profile.access_clientes !== false,
    portals: profile.portals_direct || defaultPortals,
    userSalt: profile.user_key_salt,
    vaultKeyIv: profile.vault_key_iv,
    vaultKeyCt: profile.vault_key_ct,
    // Si la clave se restableció por correo, la bóveda queda pendiente hasta que un administrador la active (ver lib/password-reset.js).
    ...(profile.vault_pending ? { vaultPending: true, recovery: { salt: profile.recov_salt, privIv: profile.recov_priv_iv, privCt: profile.recov_priv_ct, transferCt: profile.vault_transfer_ct || null } } : {}),
  };
}

// Verifica el pase firmado por la función direct-sso de Nexo (HMAC-SHA256 con NEXO_SSO_SECRET, vigencia de 2 minutos) y devuelve el usuario vinculado.
async function nexoPass(req, res, pass) {
  const secret = process.env.NEXO_SSO_SECRET;
  if (!secret) return res.status(503).json({ error: 'El acceso desde Nexo no está configurado.' });
  const [payload, sig] = String(pass).split('.');
  if (!payload || !sig || pass.length > 2000) return res.status(400).json({ error: 'Pase inválido' });
  const expected = createHmac('sha256', secret).update(payload).digest();
  let given; try { given = Buffer.from(sig, 'base64url'); } catch { return res.status(400).json({ error: 'Pase inválido' }); }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return res.status(401).json({ error: 'Pase inválido' });
  let data; try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return res.status(400).json({ error: 'Pase inválido' }); }
  if (data.iss !== 'nexo' || !data.email || !(data.exp > Math.floor(Date.now() / 1000))) return res.status(401).json({ error: 'El pase venció. Vuelve a pulsar Direct en Nexo.' });
  try {
    const { data: link } = await supabase.from('direct_nexo_links').select('user_id').eq('nexo_email', String(data.email).toLowerCase()).maybeSingle();
    if (!link) return res.status(403).json({ error: 'Tu usuario de Nexo no está vinculado a Direct.' });
    const { data: au } = await supabase.auth.admin.getUserById(link.user_id);
    const email = au?.user?.email || '';
    if (!email.endsWith('@direct.local')) return res.status(403).json({ error: 'Vínculo inválido' });
    return res.json({ ok: true, username: email.slice(0, -'@direct.local'.length), name: data.name || '' });
  } catch (e) { console.error(e); return res.status(500).json({ error: 'Error interno del servidor' }); }
}

const adminEmails = () => String(process.env.DIRECT_ADMIN_EMAIL || 'info@casalabs.com.do').split(/[,;\s]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function forgot(req, res) {
  if (typeof req.body.email === 'string' && req.body.email.includes('@')) return forgotByEmail(req, res);
  const username = String(req.body.username || '').trim().toLowerCase();
  const note = String(req.body.note || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160);
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username)) return res.status(400).json({ error: 'Escribe tu nombre de usuario.' });
  // Límites: por conexión y por usuario (para no llenar de correos al administrador).
  if (!await allow(req, 'forgot', 5, 60 * 60 * 1000)) return res.status(429).json({ error: 'Demasiadas solicitudes. Intenta más tarde o llama a tu administrador.' });
  if (!await allow(req, 'forgot-user', 2, 60 * 60 * 1000, username)) return res.status(200).json({ ok: true, message: 'Ya avisamos al administrador. Te contactará para darte una clave nueva.' });
  const when = new Date().toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', dateStyle: 'medium', timeStyle: 'short' });
  const text = `Solicitud de restablecer clave en Direct\n\nUsuario: ${username}\nFecha: ${when} (hora de RD)${note ? `\nContacto / nota: ${note}` : ''}\n\nPara atenderla: entra a Direct → Usuarios → botón del candado (Restablecer clave) de ese usuario, escribe una clave temporal y envíasela por un medio seguro. Si el usuario no existe o no fue esa persona quien la pidió, ignora este correo.`;
  const html = `<p><b>Solicitud de restablecer clave en Direct</b></p><p>Usuario: <b>${escHtml(username)}</b><br>Fecha: ${escHtml(when)} (hora de RD)${note ? `<br>Contacto / nota: ${escHtml(note)}` : ''}</p><p>Para atenderla: entra a Direct → <b>Usuarios</b> → botón del candado (<i>Restablecer clave</i>) de ese usuario, escribe una clave temporal y envíasela por un medio seguro. Si el usuario no existe o no fue esa persona quien la pidió, ignora este correo.</p>`;
  try {
    const mail = require('../../lib/mail');
    if (!mail.configured()) return res.status(503).json({ error: 'No se pudo enviar el aviso. Pídele a tu administrador que te restablezca la clave.' });
    const r = await mail.send({ to: adminEmails(), subject: `Direct — ${username} pide restablecer su clave`, text, html });
    if (!r.ok) throw new Error(r.error || 'correo');
    return res.json({ ok: true, message: 'Listo: avisamos al administrador. Te contactará para darte una clave nueva.' });
  } catch (e) {
    console.error('[forgot]', e.message);
    return res.status(502).json({ error: 'No se pudo enviar el aviso. Pídele a tu administrador que te restablezca la clave.' });
  }
}

// ── Recuperar la clave por correo ──────────────────────────────────────────────────────────────────────────────
// 1) forgotByEmail: la persona escribe su correo (el que el administrador guardó en su usuario) → se manda un enlace de un solo uso.
//    Responde siempre lo mismo, exista o no el correo.
// 2) resetCheck: la página del enlace comprueba que no venció.
// 3) resetPassword: guarda la clave nueva (Auth) y deja la bóveda «pendiente» con la llave pública que generó el navegador.
const GENERIC_FORGOT = 'Si el correo está registrado, te enviamos un enlace para recuperar tu clave. Revisa también la carpeta de no deseados.';

async function forgotByEmail(req, res) {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email) || email.length > 120) return res.status(400).json({ error: 'Escribe un correo válido.' });
  if (!await allow(req, 'forgot-email', 5, 60 * 60 * 1000)) return res.status(429).json({ error: 'Demasiadas solicitudes. Intenta más tarde.' });
  if (!await allow(req, 'forgot-email-addr', 3, 60 * 60 * 1000, email)) return res.json({ ok: true, message: GENERIC_FORGOT });
  try {
    const { data: rows } = await supabase.from('direct_profiles').select('id, first_name').eq('contact_email', email).limit(2);
    // Solo si el correo identifica a UNA persona (si dos usuarios comparten correo, no se adivina cuál).
    if (rows && rows.length === 1) {
      const { data: au } = await supabase.auth.admin.getUserById(rows[0].id);
      const authEmail = au?.user?.email || '';
      if (authEmail.endsWith('@direct.local')) {
        const mail = require('../../lib/mail');
        if (!mail.configured()) return res.status(503).json({ error: 'No se pudo enviar el correo. Pídele a tu administrador que te restablezca la clave.' });
        const token = PR.newToken();
        const { error: ie } = await supabase.from('direct_password_resets').insert({ user_id: rows[0].id, token_hash: PR.hashToken(token), expires_at: new Date(Date.now() + PR.TOKEN_MIN * 60000).toISOString() });
        if (ie) throw ie;
        const m = PR.resetEmail({ name: rows[0].first_name || '', username: authEmail.slice(0, -'@direct.local'.length), link: PR.resetLink(token) });
        const r = await mail.send({ to: email, ...m });
        if (!r.ok) throw new Error(r.error || 'correo');
      }
    }
    return res.json({ ok: true, message: GENERIC_FORGOT });
  } catch (e) {
    console.error('[forgot-email]', e.message);
    return res.status(502).json({ error: 'No se pudo enviar el correo. Intenta de nuevo o pídele a tu administrador que te restablezca la clave.' });
  }
}

async function findToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const { data } = await supabase.from('direct_password_resets').select('id, user_id, expires_at, used_at').eq('token_hash', PR.hashToken(token)).maybeSingle();
  if (!data || data.used_at || new Date(data.expires_at) < new Date()) return null;
  return data;
}

async function resetCheck(req, res) {
  if (!await allow(req, 'reset-check', 30, 15 * 60 * 1000)) return res.status(429).json({ error: 'Demasiados intentos.' });
  const row = await findToken(req.body.token);
  if (!row) return res.status(400).json({ error: 'El enlace venció o ya se usó. Pide uno nuevo desde «¿Olvidaste tu clave?».' });
  return res.json({ ok: true });
}

async function resetPassword(req, res) {
  if (!await allow(req, 'reset-pw', 10, 15 * 60 * 1000)) return res.status(429).json({ error: 'Demasiados intentos. Intenta más tarde.' });
  let b; try { b = PR.parseResetBody(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const row = await findToken(req.body.token);
    if (!row) return res.status(400).json({ error: 'El enlace venció o ya se usó. Pide uno nuevo desde «¿Olvidaste tu clave?».' });
    // Se «gasta» primero y de forma atómica: dos peticiones con el mismo enlace no pueden ganar las dos.
    const { data: used, error: ue } = await supabase.from('direct_password_resets').update({ used_at: new Date().toISOString() }).eq('id', row.id).is('used_at', null).select('id');
    if (ue) throw ue;
    if (!used || !used.length) return res.status(400).json({ error: 'El enlace ya se usó. Pide uno nuevo desde «¿Olvidaste tu clave?».' });
    const { error: pe } = await supabase.auth.admin.updateUserById(row.user_id, { password: b.password });
    if (pe) { console.error('[reset]', pe.message); return res.status(400).json({ error: 'No se pudo cambiar la clave. Pide un enlace nuevo.' }); }
    const { error: fe } = await supabase.from('direct_profiles').update({ vault_pending: true, recov_pub: b.pub, recov_salt: b.salt, recov_priv_iv: b.privIv, recov_priv_ct: b.privCt, vault_transfer_ct: null }).eq('id', row.user_id);
    if (fe) throw fe;
    await supabase.from('direct_active_sessions').delete().eq('user_id', row.user_id);   // cierra sesiones abiertas con la clave vieja
    return res.json({ ok: true, message: 'Listo: ya puedes entrar con tu clave nueva.' });
  } catch (e) {
    console.error('[reset]', e.message); return res.status(500).json({ error: 'Error interno del servidor' });
  }
}

module.exports = async (req, res) => {
  // POST: sign in server-side, return JWT + vault data in one call
  if (req.method === 'POST') {
    if (!await allow(req, 'login', 10, 15 * 60 * 1000)) return res.status(429).json({ error: 'Demasiados intentos. Intenta nuevamente en unos minutos.' });
    // Pase de Nexo: solo identifica a la persona para rellenar el usuario; no abre sesión ni la bóveda (eso sigue exigiendo la contraseña de Direct).
    if (typeof req.body?.nexoPass === 'string') return nexoPass(req, res, req.body.nexoPass);
    // «¿Olvidaste tu clave?»: avisa por correo al administrador. No revela si el usuario existe (misma respuesta siempre) y no cambia nada:
    // la clave solo la restablece un administrador desde Usuarios (así se rearma también la bóveda, que se abre con la contraseña).
    if (req.body && req.body.forgot === true) return forgot(req, res);
    if (req.body && req.body.resetCheck === true) return resetCheck(req, res);
    if (req.body && req.body.reset === true) return resetPassword(req, res);
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !/^[a-zA-Z0-9._-]{3,64}$/.test(username.trim())) {
      return res.status(400).json({ error: 'Credenciales inválidas' });
    }

    const email = username.toLowerCase().trim() + '@direct.local';
    try {
      const authRes = await fetch(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': process.env.SUPABASE_ANON_KEY },
        body: JSON.stringify({ email, password }),
      });

      if (!authRes.ok) {
        const errBody = await authRes.json().catch(() => ({}));
        const detail = errBody.error_description || errBody.msg || '';
        return res.status(401).json({ error: /invalid login credentials/i.test(detail) || !detail ? 'Usuario o contraseña incorrectos' : detail });
      }

      // The password grant already returns the signed-in user, so no second
      // round trip to the auth server is needed.
      const grant = await authRes.json();
      const access_token = grant.access_token;
      const refresh_token = grant.refresh_token || null;
      const expires_at = grant.expires_at || null;
      let user = grant.user;
      if (!user?.id) {
        const { data, error: userErr } = await supabase.auth.getUser(access_token);
        if (userErr || !data?.user) return res.status(401).json({ error: 'Token inválido' });
        user = data.user;
      }

      // Profile, the single active browser session and the vault config are
      // independent, so they run together. The config travels with the login
      // response, sparing the browser a separate /api/config request.
      const nextSessionId = randomUUID();
      const now = new Date().toISOString();
      const [{ profile }, { error: sessionError }] = await Promise.all([
        loadProfile(user.id, VAULT_COLUMNS),
        supabase.from('direct_active_sessions').upsert({ user_id: user.id, session_id: nextSessionId, issued_at: now, updated_at: now }, { onConflict: 'user_id' }),
      ]);
      if (!profile) return res.status(404).json({ error: 'Perfil no encontrado' });
      const license = await L.tenantState(profile.tenant_id);
      const platformAdmin = await L.isPlatformAdmin(user.id);
      if (license.blocked && !platformAdmin && !(await L.bypassesLicense(user.id))) return res.status(403).json({ error: license.message });
      // La config (incluido el verificador de bóveda) viaja con el login, pero
      // debe ser la de la firma del usuario, así que se lee ya con su tenant.
      const config = await db.getConfig(profile.tenant_id || null).catch(() => null);

      return res.json({
        ...profileResponse(profile, [], { platformAdmin, license: { code: license.code, daysLeft: license.daysLeft, graceDaysLeft: license.graceDaysLeft } }),
        access_token,
        refresh_token,
        expires_at,
        session_id: sessionError ? null : nextSessionId,
        config,
      });
    } catch (e) {
      console.error(e); return res.status(500).json({ error: 'Error interno del servidor' });
    }
  }

  // GET: return vault data for already-authenticated session (token restore)
  if (req.method === 'GET') {
    const session = await authenticate(req);
    if (!session) return res.status(401).json({ error: 'No autorizado' });
    try {
      const { profile } = await loadProfile(session.userId, VAULT_COLUMNS);
      if (!profile) return res.status(404).json({ error: 'Perfil no encontrado' });
      const license = await L.tenantState(profile.tenant_id);
      return res.json(profileResponse(profile, ['dgii', 'tss', 'trabajo', 'sirla', 'carnet', 'azul'], { platformAdmin: await L.isPlatformAdmin(session.userId), license: { code: license.code, daysLeft: license.daysLeft, graceDaysLeft: license.graceDaysLeft } }));
    } catch (e) {
      console.error(e); return res.status(500).json({ error: 'Error interno del servidor' });
    }
  }

  // PATCH: migra la envoltura del secreto de bóveda a la llave v2 (600.000 iteraciones).
  // Sólo del propio usuario y sólo si la sal anterior sigue siendo la guardada, para
  // no pisar un cambio de contraseña hecho en otra sesión.
  if (req.method === 'PATCH') {
    const session = await authenticate(req);
    if (!session) return res.status(401).json({ error: 'No autorizado' });
    if (!await allow(req, 'kdf-upgrade', 5, 15 * 60 * 1000)) return res.status(429).json({ error: 'Demasiados intentos.' });
    const { prevSalt, userSalt, vaultKeyIv, vaultKeyCt } = req.body || {};
    const b64 = /^[A-Za-z0-9+/]+={0,2}$/;
    // La persona recuperó la bóveda con la llave que le entregó el administrador: se guarda la envoltura normal y se limpia lo pendiente.
    if (req.body && req.body.finishRecovery === true) {
      if (!/^v2\$[A-Za-z0-9+/]{22}={2}$/.test(String(userSalt)) || !b64.test(String(vaultKeyIv)) || !b64.test(String(vaultKeyCt)) || String(vaultKeyIv).length > 32 || String(vaultKeyCt).length > 256) return res.status(400).json({ error: 'Datos inválidos' });
      try {
        const { data, error } = await supabase.from('direct_profiles')
          .update({ user_key_salt: userSalt, vault_key_iv: vaultKeyIv, vault_key_ct: vaultKeyCt, vault_pending: false, recov_pub: null, recov_salt: null, recov_priv_iv: null, recov_priv_ct: null, vault_transfer_ct: null })
          .eq('id', session.userId).eq('vault_pending', true).not('vault_transfer_ct', 'is', null).select('id');
        if (error) throw error;
        return res.json({ ok: true, updated: (data || []).length });
      } catch (e) { console.error(e); return res.status(500).json({ error: 'Error interno del servidor' }); }
    }
    if (typeof prevSalt !== 'string' || typeof userSalt !== 'string' || !/^v2\$[A-Za-z0-9+/]{22}={2}$/.test(userSalt)
      || typeof vaultKeyIv !== 'string' || typeof vaultKeyCt !== 'string' || !b64.test(vaultKeyIv) || !b64.test(vaultKeyCt)
      || vaultKeyIv.length > 32 || vaultKeyCt.length > 256) {
      return res.status(400).json({ error: 'Datos inválidos' });
    }
    try {
      const { data, error } = await supabase.from('direct_profiles')
        .update({ user_key_salt: userSalt, vault_key_iv: vaultKeyIv, vault_key_ct: vaultKeyCt })
        .eq('id', session.userId).eq('user_key_salt', prevSalt).select('id');
      if (error) throw error;
      return res.json({ ok: true, updated: (data || []).length });
    } catch (e) {
      console.error(e); return res.status(500).json({ error: 'Error interno del servidor' });
    }
  }

  res.status(405).end();
};
