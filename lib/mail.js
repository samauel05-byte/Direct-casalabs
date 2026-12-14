// Envío de correo de Direct: SIEMPRE desde el buzón corporativo (obligatorio).
//
// - Se envía por SMTP con la cuenta del buzón empresarial. IMAP no puede enviar:
//   se usa para guardar una copia en la carpeta «Enviados» del mismo buzón, para
//   que cada correo quede visible allí como si se hubiera escrito a mano.
// - No hay proveedor alternativo (Resend, Gmail, etc.): si el buzón corporativo
//   no está configurado, el correo NO se envía.
// - El remitente es siempre la cuenta del buzón (MAIL_FROM solo puede cambiar el
//   nombre mostrado, nunca la dirección).
//
// Variables (con compatibilidad hacia atrás con LICENSE_* y MONITOR_*):
//   MAIL_SMTP_HOST, MAIL_SMTP_PORT (587), MAIL_SMTP_USER, MAIL_SMTP_PASS
//   MAIL_FROM_NAME (opcional, nombre visible)
//   MAIL_IMAP_HOST, MAIL_IMAP_PORT (993), MAIL_IMAP_USER, MAIL_IMAP_PASS,
//   MAIL_IMAP_SENT (carpeta; por omisión se detecta la de «Enviados»)

const env = () => process.env;
// Quita espacios y saltos de línea de los extremos: al pegar una clave en Vercel suelen colarse y el servidor la rechaza.
const first = (...v) => { const x = v.find(x => x !== undefined && x !== null && String(x).trim() !== ''); return x === undefined ? '' : String(x).trim(); };

function config(e = env()) {
  const user = first(e.MAIL_SMTP_USER, e.LICENSE_SMTP_USER, e.MONITOR_SMTP_USER);
  const pass = first(e.MAIL_SMTP_PASS, e.LICENSE_SMTP_PASS, e.MONITOR_SMTP_PASS);
  const host = first(e.MAIL_SMTP_HOST, e.LICENSE_SMTP_HOST, e.MONITOR_SMTP_HOST);
  const port = Number(first(e.MAIL_SMTP_PORT, e.LICENSE_SMTP_PORT, e.MONITOR_SMTP_PORT, 587));
  const name = first(e.MAIL_FROM_NAME);
  const imapHost = first(e.MAIL_IMAP_HOST);
  return {
    smtp: { host, port, user, pass, ok: !!(host && user && pass) },
    // El remitente es siempre la cuenta del buzón; solo se admite un nombre visible.
    from: name ? { name, address: user } : user,
    imap: imapHost ? {
      host: imapHost, port: Number(first(e.MAIL_IMAP_PORT, 993)),
      user: first(e.MAIL_IMAP_USER, user), pass: first(e.MAIL_IMAP_PASS, pass), sent: first(e.MAIL_IMAP_SENT),
    } : null,
  };
}

function configured() { return config().smtp.ok; }

// Cuenta PROPIA de un módulo (p. ej. prefijo «COBROS»): mismo servidor SMTP que el buzón compartido, pero usuario y clave
// propios. ESTRICTO: el usuario y la clave salen solo de <PREFIJO>_SMTP_USER / <PREFIJO>_SMTP_PASS; si faltan, la cuenta no está
// lista (ok:false) y NUNCA se usa el buzón compartido. Servidor y puerto se heredan salvo que se definan <PREFIJO>_SMTP_HOST/PORT.
//   <PREFIJO>_SMTP_USER, <PREFIJO>_SMTP_PASS            (obligatorias)
//   <PREFIJO>_SMTP_HOST, <PREFIJO>_SMTP_PORT            (opcionales; por omisión el servidor del buzón compartido)
//   <PREFIJO>_FROM_NAME                                  (nombre visible; por omisión BUSINESS_NAME)
//   <PREFIJO>_IMAP_HOST/PORT/USER/PASS/SENT              (opcionales; copia en «Enviados»; usuario/clave por omisión los SMTP propios)
function accountConfig(prefix, e = env()) {
  const k = n => e[`${prefix}_${n}`];
  const user = first(k('SMTP_USER')), pass = first(k('SMTP_PASS'));
  const host = first(k('SMTP_HOST'), e.MAIL_SMTP_HOST, e.LICENSE_SMTP_HOST, e.MONITOR_SMTP_HOST);
  const port = Number(first(k('SMTP_PORT'), e.MAIL_SMTP_PORT, e.LICENSE_SMTP_PORT, e.MONITOR_SMTP_PORT, 587));
  const name = first(k('FROM_NAME'), e.BUSINESS_NAME);
  const imapHost = first(k('IMAP_HOST'), e.MAIL_IMAP_HOST);
  return {
    smtp: { host, port, user, pass, ok: !!(host && user && pass) },
    from: name ? { name, address: user } : user,
    // IMAP: con el mismo usuario del SMTP o con uno propio (buzón que solo recibe, como info@, que no necesita SMTP).
    imap: imapHost && first(k('IMAP_USER'), user) ? {
      host: imapHost, port: Number(first(k('IMAP_PORT'), e.MAIL_IMAP_PORT, 993)),
      user: first(k('IMAP_USER'), user), pass: first(k('IMAP_PASS'), pass), sent: first(k('IMAP_SENT'), e.MAIL_IMAP_SENT),
    } : null,
  };
}

// Copia en «Enviados» por IMAP. Nunca tumba el envío: si falla, se informa.
async function saveToSent(imap, raw) {
  const { ImapFlow } = require('imapflow');
  const client = new ImapFlow({ host: imap.host, port: imap.port, secure: imap.port === 993, auth: { user: imap.user, pass: imap.pass }, logger: false });
  await client.connect();
  try {
    let folder = imap.sent;
    if (!folder) {
      const boxes = await client.list();
      folder = (boxes.find(b => b.specialUse === '\\Sent') || boxes.find(b => /^(sent|enviados|sent items|elementos enviados)$/i.test(b.name)) || {}).path || 'Sent';
    }
    await client.append(folder, raw, ['\\Seen']);
    return folder;
  } finally { await client.logout().catch(() => {}); }
}

// Devuelve { ok, error?, copy: 'ok'|'no_configurada'|'falló: …' }. Lanza solo por error de SMTP.
async function send({ to, subject, text, html, replyTo, attachments, headers }, account) {
  const c = account || config();
  if (!c.smtp.ok) return { ok: false, error: 'buzon_corporativo_no_configurado' };
  const nodemailer = require('nodemailer');
  const msg = { from: c.from, to, subject, text, html, ...(replyTo ? { replyTo } : {}), ...(attachments && attachments.length ? { attachments } : {}), ...(headers ? { headers } : {}) };
  const t = nodemailer.createTransport({ host: c.smtp.host, port: c.smtp.port, secure: c.smtp.port === 465, auth: { user: c.smtp.user, pass: c.smtp.pass } });
  try { await t.sendMail(msg); } catch (e) { return { ok: false, error: ('smtp: ' + String(e.message || e)).slice(0, 180) }; }
  let copy = 'no_configurada';
  if (c.imap) {
    try {
      const MailComposer = require('nodemailer/lib/mail-composer');
      const raw = await new MailComposer({ ...msg, date: new Date() }).compile().build();
      await saveToSent(c.imap, raw);
      copy = 'ok';
    } catch (e) { copy = ('falló: ' + String(e.message || e)).slice(0, 120); }
  }
  return { ok: true, copy };
}

module.exports = { config, configured, accountConfig, send };
