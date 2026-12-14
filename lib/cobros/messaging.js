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

async function sendWhatsApp(to, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_WHATSAPP_FROM;
  if (!sid || !token || !from) return { ok: false, error: 'Falta configurar TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN o TWILIO_WHATSAPP_FROM' };
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ From: from, To: `whatsapp:${String(to).replace(/^whatsapp:/, '')}`, Body: body }),
    });
    if (!res.ok) return { ok: false, error: `Twilio ${res.status}: ${(await res.text()).slice(0, 300)}` };
    return { ok: true };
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
  whatsapp: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM),
});

// Devuelve null (sin enviar ni registrar) si el cliente no aceptó el canal o no tiene el dato.
async function dispatch({ tenantId, channel, kind, client, subject, body, invoiceId, campaignId, attachments, headers }) {
  const dest = channel === 'email' ? client.email : client.phone;
  const optedIn = channel === 'email' ? client.opt_in_email : client.opt_in_whatsapp;
  if (!optedIn || !dest) return null;
  const result = channel === 'email' ? await sendEmail(dest, subject, body, attachments, headers, kind) : await sendWhatsApp(dest, body);
  try {
    await supabase.from('cobros_log').insert({
      tenant_id: tenantId, client_id: client.id, invoice_id: invoiceId || null, campaign_id: campaignId || null,
      channel, kind, recipient: dest, body: channel === 'email' ? `${subject}\n\n${body}` : body,
      status: result.ok ? 'sent' : 'failed', error: result.ok ? null : (result.error || 'Error desconocido'),
    });
  } catch (_) { /* el registro nunca debe tumbar el envío */ }
  return result;
}

module.exports = { sendEmail, sendWhatsApp, dispatch, providers, accountFor, inboxAccount, ownAddresses, replyToFor };
