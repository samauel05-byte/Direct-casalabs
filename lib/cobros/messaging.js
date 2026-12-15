// Envío por correo (SMTP con la cuenta propia de Cobros) y WhatsApp (Twilio por fetch). Nunca lanzan: devuelven {ok, error}.
// Cada envío —también el fallido— se registra en cobros_log. Respeta opt_in_* del cliente.
const supabase = require('../supabase');

// Correo: cada tipo de mensaje sale de su buzón (todos sobre el mismo servidor SMTP de Direct, cada uno con su usuario y clave):
//   · info@casalabs.com.do            → SOLO RECIBE (INFO_IMAP_USER/INFO_IMAP_PASS): aquí llegan las respuestas de futuros clientes.
//   · no-reply@casalabs.com.do        → promociones, avisos de cobro, recordatorios y recibos de pago (NOREPLY_SMTP_USER/PASS).
//                                        No se responde ahí: las promociones llevan «Responder a» info@ y lo demás administracion@.
//   · administracion@casalabs.com.do  → facturas y todo lo administrativo, como los avisos internos de los planes (ADMINISTRACION_SMTP_USER/PASS;
//                                        también vale el nombre FACTURAS_*).
//   · ventas@casalabs.com.do          → lo de Samuel: cotizaciones y las respuestas que él manda a prospectos (VENTAS_SMTP_USER/PASS).
// Si la cuenta de un tipo aún no está configurada se usa la de Cobros (COBROS_SMTP_USER/PASS: así nada deja de enviarse) y el Resumen lo advierte.
// Estricto: nunca se usa el buzón compartido de licencias/Monitor; sin ninguna cuenta el envío falla y queda registrado.
const ADDR = {
  info: () => String(process.env.INFO_ADDRESS || 'info@casalabs.com.do').toLowerCase(),
  noreply: () => String(process.env.NOREPLY_FROM_EXPECTED || 'no-reply@casalabs.com.do').toLowerCase(),
  administracion: () => String(process.env.ADMINISTRACION_FROM_EXPECTED || process.env.FACTURAS_FROM_EXPECTED || 'administracion@casalabs.com.do').toLowerCase(),
  ventas: () => String(process.env.VENTAS_FROM_EXPECTED || 'ventas@casalabs.com.do').toLowerCase(),
};
// kind → { cuentas (en orden de preferencia), correo esperado, «Responder a» }
const ROUTE = {
  factura: { prefixes: ['ADMINISTRACION', 'FACTURAS'], expected: 'administracion' },
  plan: { prefixes: ['ADMINISTRACION', 'FACTURAS'], expected: 'administracion' },
  reminder: { prefixes: ['NOREPLY'], expected: 'noreply', replyTo: 'administracion' },
  invoice: { prefixes: ['NOREPLY'], expected: 'noreply', replyTo: 'administracion' },
  receipt: { prefixes: ['NOREPLY'], expected: 'noreply', replyTo: 'administracion' },
  promo: { prefixes: ['NOREPLY'], expected: 'noreply', replyTo: 'info' },
  quote: { prefixes: ['VENTAS'], expected: 'ventas' },
  reply: { prefixes: ['VENTAS'], expected: 'ventas' },
};
function accountFor(kind) {
  const mail = require('../mail'); const r = ROUTE[kind];
  for (const prefix of (r && r.prefixes) || []) { const a = mail.accountConfig(prefix); if (a.smtp.ok) return { prefix, account: a }; }
  return { prefix: 'COBROS', account: mail.accountConfig('COBROS') };
}
// «Responder a»: solo si apunta a otro buzón distinto del que envía.
function replyToFor(kind, account) {
  const r = ROUTE[kind]; if (!r || !r.replyTo) return null;
  const addr = ADDR[r.replyTo]();
  return addr && addr !== String(account.smtp.user || '').toLowerCase() ? addr : null;
}
async function sendEmail(to, subject, text, attachments, headers, kind) {
  const mail = require('../mail');
  const { prefix, account } = accountFor(kind);
  if (!account.smtp.ok) return { ok: false, error: 'Falta configurar el correo de Cobros (COBROS_SMTP_USER y COBROS_SMTP_PASS; el servidor se hereda del SMTP de Direct)' };
  try {
    const replyTo = replyToFor(kind, account);
    const r = await mail.send({ to, subject, text, attachments, headers, ...(replyTo ? { replyTo } : {}) }, account);
    return r.ok ? { ok: true, from: String(account.smtp.user || ''), account: prefix, replyTo } : { ok: false, error: `Correo: ${r.error || 'no se pudo enviar'}` };
  } catch (e) { return { ok: false, error: `Correo: ${String(e.message || e).slice(0, 180)}` }; }
}

// Buzón donde se reciben las respuestas de futuros clientes: info@ (INFO_IMAP_USER y INFO_IMAP_PASS juntos); si falta alguno, el de Cobros.
function inboxAccount() {
  const mail = require('../mail'); const info = mail.accountConfig('INFO');
  return info.imap && info.imap.pass ? { prefix: 'INFO', account: info } : { prefix: 'COBROS', account: mail.accountConfig('COBROS') };
}
// Todas las direcciones propias (para no tomar un correo nuestro como respuesta de un cliente).
function ownAddresses() {
  const mail = require('../mail');
  return new Set(['INFO', 'NOREPLY', 'ADMINISTRACION', 'FACTURAS', 'VENTAS', 'COBROS'].map(p => { const a = mail.accountConfig(p); return String(a.smtp.user || (a.imap && a.imap.user) || '').toLowerCase(); }).filter(Boolean));
}

// Twilio: cuenta (SID + token) y el remitente de WhatsApp, que puede ser un número («whatsapp:+1…» o «+1…») o un Messaging Service (TWILIO_MESSAGING_SERVICE_SID).
function twilioConfig() {
  const sid = String(process.env.TWILIO_ACCOUNT_SID || '').trim(), token = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  let from = String(process.env.TWILIO_WHATSAPP_FROM || '').trim();
  if (from && !/^whatsapp:/i.test(from)) from = 'whatsapp:' + from;
  const service = String(process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  return { sid, token, from, service, ok: !!(sid && token && (from || service)) };
}
// Traduce los errores más comunes de Twilio a algo que se pueda resolver sin leer la documentación.
function twilioError(status, text) {
  let j = null; try { j = JSON.parse(text); } catch (_) { /* no era JSON */ }
  const code = j && j.code, msg = (j && j.message) || String(text || '').slice(0, 200);
  const tips = {
    63016: 'WhatsApp solo deja escribir texto libre dentro de las 24 horas siguientes a que el cliente te escribió; para escribirle tú primero hace falta una plantilla aprobada por WhatsApp (Twilio → Messaging → Content Template Builder).',
    63015: 'El número no se ha unido al sandbox de Twilio: la persona debe enviar el código «join …» al número del sandbox.',
    63007: 'El remitente (TWILIO_WHATSAPP_FROM) no está habilitado para WhatsApp en tu cuenta de Twilio.',
    63003: 'No se pudo entregar: ese número no tiene WhatsApp.',
    21211: 'El número del cliente no es válido; usa formato internacional, ej. +18095551234.',
    21608: 'La cuenta de prueba de Twilio solo puede escribir a números verificados.',
    20003: 'Twilio rechazó las credenciales: revisa TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN.',
  };
  return `Twilio ${status}${code ? ' (' + code + ')' : ''}: ${tips[code] || msg}`;
}
async function sendWhatsApp(to, body) {
  const t = twilioConfig();
  if (!t.ok) return { ok: false, error: 'Falta configurar Twilio: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_WHATSAPP_FROM (o TWILIO_MESSAGING_SERVICE_SID)' };
  try {
    const params = { To: `whatsapp:${String(to).replace(/^whatsapp:/, '')}`, Body: body };
    if (t.service) params.MessagingServiceSid = t.service; else params.From = t.from;
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${t.sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${t.sid}:${t.token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
    if (!res.ok) return { ok: false, error: twilioError(res.status, await res.text()) };
    return { ok: true };
  } catch (e) { return { ok: false, error: `Twilio: ${e.message || 'error de red'}` }; }
}
// Comprueba las credenciales sin enviar nada: pide a Twilio los datos de la cuenta.
async function twilioCheck() {
  const t = twilioConfig();
  if (!t.sid || !t.token) return { ok: false, error: 'Faltan TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN en Vercel.' };
  if (!t.from && !t.service) return { ok: false, error: 'Falta TWILIO_WHATSAPP_FROM (el número de WhatsApp que envía) o TWILIO_MESSAGING_SERVICE_SID.' };
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${t.sid}.json`, { headers: { Authorization: 'Basic ' + Buffer.from(`${t.sid}:${t.token}`).toString('base64') } });
    if (!res.ok) return { ok: false, error: twilioError(res.status, await res.text()) };
    const j = await res.json().catch(() => ({}));
    return { ok: true, status: j.status || null, type: j.type || null, name: j.friendly_name || null, from: t.service ? 'Messaging Service' : t.from };
  } catch (e) { return { ok: false, error: `Twilio: ${e.message || 'error de red'}` }; }
}

const providers = () => ({
  email: require('../mail').accountConfig('COBROS').smtp.ok,
  // Solo direcciones (nunca claves): de dónde sale cada tipo de correo y de dónde debería salir.
  senders: ['factura', 'reminder', 'promo', 'quote'].map(kind => {
    const { prefix, account } = accountFor(kind);
    return { kind, from: String(account.smtp.user || '').toLowerCase() || null, expected: ADDR[ROUTE[kind].expected](), using: prefix };
  }),
  inbox: (() => { const i = inboxAccount(); return { from: String((i.account.imap && i.account.imap.user) || i.account.smtp.user || '').toLowerCase() || null, expected: ADDR.info(), using: i.prefix }; })(),
  paypal: require('../paypal').hasCredentials(),
  whatsapp: twilioConfig().ok,
});

// Devuelve null (sin enviar ni registrar) si el cliente no aceptó el canal o no tiene el dato.
// `via`: tipo de correo cuyo buzón se usa para ENVIAR (p. ej. 'quote' = ventas@) cuando difiere del tipo con que se registra en el historial.
async function dispatch({ tenantId, channel, kind, via, client, subject, body, invoiceId, campaignId, attachments, headers }) {
  const dest = channel === 'email' ? client.email : client.phone;
  const optedIn = channel === 'email' ? client.opt_in_email : client.opt_in_whatsapp;
  if (!optedIn || !dest) return null;
  const result = channel === 'email' ? await sendEmail(dest, subject, body, attachments, headers, via || kind) : await sendWhatsApp(dest, body);
  try {
    await supabase.from('cobros_log').insert({
      tenant_id: tenantId, client_id: client.id, invoice_id: invoiceId || null, campaign_id: campaignId || null,
      channel, kind, recipient: dest, body: channel === 'email' ? `${subject}\n\n${body}` : body,
      status: result.ok ? 'sent' : 'failed', error: result.ok ? null : (result.error || 'Error desconocido'),
    });
  } catch (_) { /* el registro nunca debe tumbar el envío */ }
  return result;
}

module.exports = { twilioConfig, twilioError, twilioCheck, sendEmail, sendWhatsApp, dispatch, providers, accountFor, inboxAccount, ownAddresses, replyToFor };
