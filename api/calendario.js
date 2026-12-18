// Avisos por correo del calendario fiscal (Intereses moratorios). Cada usuario activa o desactiva los suyos.
const crypto = require('crypto');
const supabase = require('../lib/supabase');
const { authenticate } = require('../lib/auth');
const mail = require('../lib/mail');
const alertas = require('../lib/calendario/alertas');
const { allow } = require('../lib/rate-limit');

function cronAuthorized(req) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return [process.env.CALENDARIO_CRON_SECRET, process.env.CRON_SECRET].filter(x => x && x.length >= 16)
    .some(secret => token.length === secret.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret)));
}

const DEFAULTS = { enabled: false, days: [3, 1, 0], cierre: 12, grupos: alertas.GRUPOS_OK };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const route = String(req.query?.route || '').replace(/^\/+|\/+$/g, '');
  try {
    if (route === 'cron' && ['GET', 'POST'].includes(req.method)) {
      if (!cronAuthorized(req)) return res.status(401).json({ error: 'No autorizado' });
      if (!mail.configured()) return res.json({ ok: true, omitido: 'buzon_no_configurado' });
      return res.json({ ok: true, ...(await alertas.runDaily({ supabase, send: m => mail.send(m) })) });
    }
    if (route !== 'alerts' && route !== 'alerts/test') return res.status(404).json({ error: 'Ruta no encontrada' });
    const session = await authenticate(req);
    if (!session) return res.status(401).json({ error: 'No autorizado' });
    if (!(session.role === 'admin' || session.access_mora)) return res.status(403).json({ error: 'No tienes acceso a Intereses moratorios.' });
    if (!session.tenantId) return res.status(409).json({ error: 'Tu cuenta no tiene empresa asignada.' });

    if (route === 'alerts/test') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
      if (!(await allow(req, 'calendario-test', 5, 15 * 60 * 1000, session.userId))) return res.status(429).json({ error: 'Ya enviaste varias pruebas. Espera unos minutos.' });
      if (!mail.configured()) return res.status(409).json({ error: 'El correo de Direct aún no está configurado, por eso no se puede enviar la prueba.' });
      // Solo al correo guardado del propio usuario: nunca a una dirección que llegue en la petición.
      const { data: sub, error: se } = await supabase.from('calendar_alert_subs').select('*').eq('user_id', session.userId).maybeSingle();
      if (se) throw se;
      if (!sub || !sub.email) return res.status(400).json({ error: 'Guarda primero tus avisos con tu correo.' });
      const d = alertas.buildTest(sub, alertas.hoyRD());
      const r = await mail.send({ to: sub.email, subject: d.subject, text: d.text, html: d.html });
      if (!r || !r.ok) return res.status(502).json({ error: 'No se pudo enviar el correo de prueba. Revisa el buzón de envío de Direct.' });
      return res.json({ ok: true });
    }
    if (req.method === 'GET') {
      const { data, error } = await supabase.from('calendar_alert_subs').select('enabled, email, days, cierre, grupos, last_sent').eq('user_id', session.userId).maybeSingle();
      if (error) throw error;
      let contact = '';
      if (!data) { const { data: p } = await supabase.from('direct_profiles').select('contact_email').eq('id', session.userId).maybeSingle(); contact = (p && p.contact_email) || ''; }
      return res.json({ ok: true, mailReady: mail.configured(), sub: data ? { ...data } : { ...DEFAULTS, email: contact, last_sent: null } });
    }
    if (req.method === 'PUT') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const parsed = alertas.parseInput(body);
      if (!parsed.ok) return res.status(400).json({ error: parsed.error });
      const v = parsed.value;
      const { data: cur } = await supabase.from('calendar_alert_subs').select('email').eq('user_id', session.userId).maybeSingle();
      if (v.enabled && !(v.email || (cur && cur.email))) return res.status(400).json({ error: 'Escribe el correo donde quieres recibir los avisos.' });
      if (!cur && !v.email) return res.json({ ok: true }); // nada que desactivar: aún no hay suscripción
      const row = { user_id: session.userId, tenant_id: session.tenantId, ...(cur ? {} : { email: v.email }), ...v, updated_at: new Date().toISOString() };
      const { error } = await supabase.from('calendar_alert_subs').upsert(row, { onConflict: 'user_id' });
      if (error) throw error;
      return res.json({ ok: true });
    }
    return res.status(405).json({ error: 'Método no permitido' });
  } catch (error) {
    console.error('[calendario]', route, error);
    return res.status(500).json({ error: 'Error interno del calendario. Intente nuevamente.' });
  }
};
