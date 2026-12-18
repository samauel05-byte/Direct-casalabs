// Respuestas a las promociones: lee el buzón de Cobros por IMAP y reconoce los correos que contestan una promoción.
// Funciones puras (se prueban sin red) + `fetchNew` (IMAP) + `scan` (reconoce y clasifica). Guardar y avisar lo hace api.js.
const unsub = require('./unsub');

// ── Texto ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Solo lo que escribió la persona: se corta donde empieza el mensaje citado («El lun, 7 dic, … escribió:», «> …», «De: …»).
function cutQuoted(text) {
  const t = '\n' + String(text || '').replace(/\r/g, '');
  const marks = [/\n\s*(El|On)\s[\s\S]{5,260}?(escribi[oó]|wrote)\s*:?/i, /\n\s*-{2,}\s*(Mensaje original|Original Message|Forwarded|Mensaje reenviado)/i, /\n\s*>/, /\n\s*(De|From):\s.+\n\s*(Enviado|Sent|Date|Fecha)/i, /\n\s*_{5,}/];
  let cut = t.length;
  for (const re of marks) { const m = re.exec(t); if (m && m.index < cut) cut = m.index; }
  return t.slice(1, cut).trim().slice(0, 2000);
}

// 'auto' (respuesta automática o rebote: se ignora) | 'optout' (pide que no le escriban) | 'declined' (no le interesa) | 'interest' | 'other'
function classify(text, subject, headers = {}, fromEmail = '') {
  const h = k => String(headers[k] || '').toLowerCase();
  const sub = String(subject || '');
  if ((h('auto-submitted') && h('auto-submitted') !== 'no') || /bulk|auto_reply|junk/.test(h('precedence')) || headers['x-autoreply'] || headers['x-autorespond']
    || /(respuesta autom|fuera de(?: la)? oficina|out of office|automatic reply|auto-?reply|undeliverable|delivery status|delivery (?:failure|has failed)|mail delivery|returned mail|failure notice|no se pudo entregar|no entregado|mensaje rechazado|rebot|vacaciones|ausente|acuse de recibo|read receipt)/i.test(sub)
    || /^(mailer-daemon|postmaster|no-?reply|noreply|do-?not-?reply)@/i.test(fromEmail)) return 'auto';
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ');
  if (/\b(darme de baja|darnos de baja|d[eé]jenme de escribir|no (me )?(escriban|env[ií]en|contacten|molesten|llamen)|unsubscribe|remover (mi|este) correo|b[oó]rrenme)\b/.test(t) || /^\s*baja\b/.test(t) || /\bbaja\.?$/.test(t.trim())) return 'optout';
  if (/\bno\s+(me\s+|nos\s+)?(interesa|interesan)\b|\bno,? gracias\b|\bno estoy interesad[oa]\b/.test(t)) return 'declined';
  if (/me interesa|nos interesa|interesad[oa]|quiero|quisiera|quisi[eé]ramos|env[ií](e|en|ar)(me|nos)?\b|informaci[oó]n|cu[aá]nto|precio|costo|cotiz|demo\b|demostraci[oó]n|prueba|llam(e|en|ar|arme)|c[oó]mo funciona/.test(t)) return 'interest';
  return 'other';
}

// ¿Es una respuesta y no un correo suelto? (lleva «In-Reply-To» o el asunto empieza con Re:/RV:). Un correo nuevo de alguien a quien
// le enviamos una promoción (factura, aviso, conversación aparte) no es una respuesta a la promoción.
const isReply = msg => !!(msg && (msg.inReplyTo || /^\s*(re|rv|resp|fwd?)\s*:/i.test(String(msg.subject || ''))));

// El enlace de baja citado en la respuesta lleva un token firmado con la firma y el correo del destinatario original.
function promoToken(...texts) {
  for (const t of texts) {
    for (const m of String(t || '').matchAll(/baja\?t=([A-Za-z0-9_\-.%]+)/g)) {
      let tok; try { tok = decodeURIComponent(m[1]); } catch { tok = m[1]; }
      tok = tok.replace(/[.,;)>\]]+$/, '');
      const v = unsub.verify(tok); if (v) return v;
    }
  }
  return null;
}

const addr = a => String((a && a.address) || '').trim().toLowerCase();

// raw (Buffer) → mensaje normalizado, o null si no se puede leer.
async function parse(raw) {
  const { simpleParser } = require('mailparser');
  const m = await simpleParser(raw);
  const from = (m.from && m.from.value && m.from.value[0]) || {};
  const hd = {}; for (const k of ['auto-submitted', 'precedence', 'x-autoreply', 'x-autorespond']) { const v = m.headers && m.headers.get(k); if (v) hd[k] = String(v); }
  return { messageId: String(m.messageId || '').trim(), inReplyTo: String(m.inReplyTo || ''), fromEmail: addr(from), fromName: String(from.name || '').trim(), subject: String(m.subject || ''), text: String(m.text || ''), html: String(m.html || ''), date: m.date || new Date(), headers: hd };
}

// ¿Es respuesta a una promoción? → { tenantId, email (destinatario original), via } o null. `knownRecipient(email)` consulta el historial de promociones.
async function recognize(msg, knownRecipient) {
  const t = promoToken(msg.text, msg.html);
  if (t) return { tenantId: t.tenantId, email: t.email, via: 'enlace' };
  const k = msg.fromEmail && await knownRecipient(msg.fromEmail);
  return k ? { tenantId: k.tenantId, email: msg.fromEmail, via: 'remitente', campaignId: k.campaignId || null } : null;
}

// Lee los mensajes nuevos del INBOX (por UID, sin marcarlos como leídos). `cursor` = { validity, uid } o null (primera vez: últimos `days` días).
async function fetchNew(imap, cursor, { days = 7, limit = 60 } = {}) {
  const { ImapFlow } = require('imapflow');
  const client = new ImapFlow({ host: imap.host, port: imap.port, secure: imap.port === 993, auth: { user: imap.user, pass: imap.pass }, logger: false });
  await client.connect();
  const out = { validity: null, maxUid: cursor ? cursor.uid : 0, messages: [] };
  const lock = await client.getMailboxLock('INBOX');
  try {
    out.validity = String(client.mailbox.uidValidity);
    const same = cursor && String(cursor.validity) === out.validity;
    const uids = same ? await client.search({ uid: `${Number(cursor.uid) + 1}:*` }, { uid: true }) : await client.search({ since: new Date(Date.now() - days * 864e5) }, { uid: true });
    const fresh = (uids || []).filter(u => !same || u > Number(cursor.uid)).sort((a, b) => a - b).slice(0, limit);
    for (const uid of fresh) {
      const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (m && m.source) out.messages.push({ uid, raw: m.source });
      out.maxUid = Math.max(out.maxUid, uid);
    }
    if (!fresh.length && !same) out.maxUid = Math.max(out.maxUid, ...(uids || [0]));
  } finally { lock.release(); try { await client.logout(); } catch (_) { /* cerrar el buzón nunca falla el proceso */ } }
  return out;
}

async function probe(imap) {
  const { ImapFlow } = require('imapflow');
  const client = new ImapFlow({ host: imap.host, port: imap.port, secure: imap.port === 993, auth: { user: imap.user, pass: imap.pass }, logger: false });
  await client.connect();
  try { await client.logout(); } catch (_) { /* nada */ }
}

module.exports = { isReply, probe, cutQuoted, classify, promoToken, parse, recognize, fetchNew };
