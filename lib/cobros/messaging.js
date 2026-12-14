// Envío por correo (SMTP con la cuenta propia de Cobros) y WhatsApp (Twilio por fetch). Nunca lanzan: devuelven {ok, error}.
// Cada envío —también el fallido— se registra en cobros_log. Respeta opt_in_* del cliente.
const supabase = require('../supabase');

// Correo: por SMTP, según el tipo de mensaje se usa una cuenta distinta (todas sobre el mismo servidor SMTP de Direct, cada una con su usuario y clave):
//   · facturas (kind «factura»)                        → FACTURAS_SMTP_USER / FACTURAS_SMTP_PASS   (administracion@casalabs.com.do)
//   · cobros: avisos de cobro, recordatorios, planes y comprobantes de pago → NOREPLY_SMTP_USER / NOREPLY_SMTP_PASS (no-reply@casalabs.com.do)
//   · lo conversacional (promociones, respuestas a prospectos, cotizaciones) → COBROS_SMTP_USER / COBROS_SMTP_PASS (la cuenta de siempre;
//     es la que se lee para recibir las respuestas a las promociones)
// Si la cuenta de un tipo todavía no está configurada se usa la de Cobros (así nada deja de enviarse) y el Resumen lo advierte.
// Estricto: nunca se usa el buzón compartido de licencias/Monitor; sin ninguna cuenta el envío falla y queda registrado.
const ACCOUNT_BY_KIND = { factura: 'FACTURAS', reminder: 'NOREPLY', invoice: 'NOREPLY', plan: 'NOREPLY', receipt: 'NOREPLY' };
const EXPECTED_FROM = { FACTURAS: () => String(process.env.FACTURAS_FROM_EXPECTED || 'administracion@casalabs.com.do').toLowerCase(), NOREPLY: () => String(process.env.NOREPLY_FROM_EXPECTED || 'no-reply@casalabs.com.do').toLowerCase() };
function accountFor(kind) {
  const mail = require('../mail');
  const prefix = ACCOUNT_BY_KIND[kind];
  if (prefix) { const a = mail.accountConfig(prefix); if (a.smtp.ok) return { prefix, account: a }; }
  return { prefix: 'COBROS', account: mail.accountConfig('COBROS') };
}
async function sendEmail(to, subject, text, attachments, headers, kind) {
  const mail = require('../mail');
  const { prefix, account } = accountFor(kind);
  if (!account.smtp.ok) return { ok: false, error: 'Falta configurar el correo de Cobros (COBROS_SMTP_USER y COBROS_SMTP_PASS; el servidor se hereda del SMTP de Direct)' };
  try {
    const r = await mail.send({ to, subject, text, attachments, headers }, account);
    return r.ok ? { ok: true, from: String(account.smtp.user || ''), account: prefix } : { ok: false, error: `Correo: ${r.error || 'no se pudo enviar'}` };
  } catch (e) { return { ok: false, error: `Correo: ${String(e.message || e).slice(0, 180)}` }; }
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
  senders: ['factura', 'reminder', 'promo'].map(kind => {
    const { prefix, account } = accountFor(kind);
    const exp = ACCOUNT_BY_KIND[kind] ? EXPECTED_FROM[ACCOUNT_BY_KIND[kind]]() : null;
    return { kind, from: String(account.smtp.user || '').toLowerCase() || null, expected: exp, using: prefix };
  }),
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

module.exports = { sendEmail, sendWhatsApp, dispatch, providers };
