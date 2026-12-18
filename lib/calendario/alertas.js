// Avisos por correo del calendario fiscal. Lógica separada de la base de datos y del correo para poder probarla.
const Cal = require('../../public/mora/js/calendario.js');

const DIAS_OK = [0, 1, 2, 3, 5, 7];
const GRUPOS_OK = Object.keys(Cal.GRUPOS);
const clean = v => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

// Fecha de hoy en República Dominicana (UTC-4, sin horario de verano), como AAAA-MM-DD.
const hoyRD = (now = new Date()) => new Date(now.getTime() - 4 * 3600e3).toISOString().slice(0, 10);

// Valida lo que manda la pantalla. Devuelve {ok, value|error}.
function parseInput(b = {}) {
  const out = {};
  if (b.enabled !== undefined) out.enabled = b.enabled === true;
  if (b.email !== undefined) {
    const e = clean(b.email).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e) || e.length > 120) return { ok: false, error: 'El correo no es válido.' };
    out.email = e;
  }
  if (b.days !== undefined) {
    const d = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number))].filter(n => DIAS_OK.includes(n)).sort((a, c) => c - a);
    if (!d.length) return { ok: false, error: 'Elige al menos un día de aviso.' };
    out.days = d;
  }
  if (b.cierre !== undefined) {
    const c = Number(b.cierre);
    if (!(c >= 1 && c <= 12)) return { ok: false, error: 'El mes de cierre no es válido.' };
    out.cierre = c;
  }
  if (b.grupos !== undefined) {
    const g = [...new Set((Array.isArray(b.grupos) ? b.grupos : []).map(String))].filter(x => GRUPOS_OK.includes(x));
    if (!g.length) return { ok: false, error: 'Elige al menos un tipo de obligación.' };
    out.grupos = g;
  }
  return { ok: true, value: out };
}

const dmy = s => `${s.slice(8)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const cuando = d => (d === 0 ? 'HOY' : d === 1 ? 'MAÑANA' : `en ${d} días`);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Qué vence en alguno de los días de aviso de esta suscripción. null si no hay nada que avisar.
function buildDigest(sub, hoy) {
  const y = Number(hoy.slice(0, 4));
  const all = Cal.obligaciones(y, { cierre: sub.cierre }).concat(Cal.obligaciones(y + 1, { cierre: sub.cierre }));
  const seen = new Set(); const items = [];
  for (const o of all) {
    if (!(sub.grupos || GRUPOS_OK).includes(o.grupo)) continue;
    const d = Cal.dias(hoy, o.fecha);
    if (!(sub.days || [3, 1, 0]).includes(d)) continue;
    const key = o.tipo + o.fecha + o.periodo; if (seen.has(key)) continue; seen.add(key);
    items.push({ ...o, faltan: d });
  }
  if (!items.length) return null;
  items.sort((a, b) => a.faltan - b.faltan || a.tipo.localeCompare(b.tipo));
  const corto = { F606: '606/607', IT1: 'IT-1', ANT: 'Anticipo ISR', IR3: 'IR-3/IR-17', IR1: 'IR-1', IR2: 'IR-2' };
  const first = items[0];
  const subject = `Direct · Vence ${cuando(first.faltan).toLowerCase()}: ${corto[first.tipo]}${items.length > 1 ? ` y ${items.length - 1} más` : ''}`;
  const lines = items.map(i => `• ${cuando(i.faltan)} (${dmy(i.fecha)}): ${i.titulo} — ${i.periodo}`);
  const foot = 'Las fechas pasan al lunes si caen en fin de semana y no incluyen feriados ni casos particulares: verifique en dgii.gov.do.\nPara dejar de recibir estos avisos, desactívalos en Direct → Intereses moratorios → Calendario fiscal.';
  const text = `Vencimientos fiscales próximos:\n\n${lines.join('\n')}\n\n${foot}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e1810"><p><b>Vencimientos fiscales próximos</b></p><ul style="padding-left:18px">${items.map(i => `<li style="margin:6px 0"><b>${esc(cuando(i.faltan))}</b> (${dmy(i.fecha)}): ${esc(i.titulo)} <span style="color:#6a5c4b">— ${esc(i.periodo)}</span></li>`).join('')}</ul><p style="font-size:12px;color:#6a5c4b">${esc(foot).replace(/\n/g, '<br>')}</p></div>`;
  return { subject, text, html, items };
}

// Correo de prueba: muestra los próximos vencimientos según la configuración, sin filtrar por días de aviso.
function buildTest(sub, hoy) {
  const y = Number(hoy.slice(0, 4));
  const all = Cal.obligaciones(y, { cierre: sub.cierre }).concat(Cal.obligaciones(y + 1, { cierre: sub.cierre }));
  const items = all.filter(o => (sub.grupos || GRUPOS_OK).includes(o.grupo) && o.fecha >= hoy).slice(0, 5).map(o => ({ ...o, faltan: Cal.dias(hoy, o.fecha) }));
  const lines = items.map(i => `• ${cuando(i.faltan)} (${dmy(i.fecha)}): ${i.titulo} — ${i.periodo}`);
  const dias = (sub.days || [3, 1, 0]).join(', ');
  const note = `Esto es un correo de prueba de Direct: tus avisos están ${sub.enabled ? 'activados' : 'desactivados (actívalos y guarda para recibirlos)'}. Recibirás un correo cuando falten ${dias} día(s) para un vencimiento de los tipos que elegiste.`;
  const text = `${note}\n\nPróximos vencimientos:\n\n${lines.join('\n') || '(no hay vencimientos próximos con los tipos elegidos)'}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e1810"><p><b>Correo de prueba · Calendario fiscal</b></p><p>${esc(note)}</p><ul style="padding-left:18px">${items.map(i => `<li style="margin:6px 0"><b>${esc(cuando(i.faltan))}</b> (${dmy(i.fecha)}): ${esc(i.titulo)} <span style="color:#6a5c4b">— ${esc(i.periodo)}</span></li>`).join('')}</ul></div>`;
  return { subject: 'Direct · Correo de prueba del calendario fiscal', text, html, items };
}

// Pasada diaria: un correo por suscripción con algo que avisar. Solo si el usuario sigue con acceso a Intereses moratorios.
async function runDaily({ supabase, send, now = new Date(), limit = 200 }) {
  const hoy = hoyRD(now);
  const { data: subs, error } = await supabase.from('calendar_alert_subs').select('*').eq('enabled', true).limit(limit);
  if (error) throw new Error(error.message);
  const due = (subs || []).filter(s => !s.last_sent || String(s.last_sent) < hoy);
  const ids = due.map(s => s.user_id);
  const { data: profs } = ids.length ? await supabase.from('direct_profiles').select('id, role, access_mora').in('id', ids) : { data: [] };
  const allowed = new Map((profs || []).map(p => [p.id, p.role === 'admin' || p.access_mora === true]));
  const out = { hoy, revisadas: due.length, enviados: 0, sinAviso: 0, sinAcceso: 0, errores: 0 };
  for (const s of due) {
    if (!allowed.get(s.user_id)) { out.sinAcceso++; continue; }
    const d = buildDigest(s, hoy);
    if (!d) { out.sinAviso++; continue; }
    const r = await send({ to: s.email, subject: d.subject, text: d.text, html: d.html });
    if (!r || !r.ok) { out.errores++; continue; }
    const { error: ue } = await supabase.from('calendar_alert_subs').update({ last_sent: hoy, updated_at: new Date().toISOString() }).eq('user_id', s.user_id);
    if (ue) out.errores++; else out.enviados++;
  }
  return out;
}

module.exports = { parseInput, buildDigest, buildTest, runDaily, hoyRD, DIAS_OK, GRUPOS_OK };
