const crypto = require('crypto');
const supabase = require('./supabase');
const mail = require('./mail');

const GRACE_DAYS = 5;
const LINK_DAYS = 14;
const APP_URL = process.env.MONITOR_APP_URL || 'https://app.casalabs.com.do';

const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = token => crypto.createHash('sha256').update(String(token || '')).digest('hex');
const activationLink = token => `${APP_URL}/activar?t=${token}`;

// Estado de la licencia de una firma. license_until null = sin vencimiento (firmas
// anteriores a las licencias). Tras el vencimiento hay GRACE_DAYS de gracia.
// `billed` = la firma tiene un plan activo en Cobros: entonces manda Cobros (suspende por falta de pago y reactiva al pagar) y la fecha de vencimiento no bloquea.
function stateOf(t, now = Date.now(), billed = false) {
  if (!t) return { blocked: false, code: 'none' };
  if (t.license_status === 'suspended') return { blocked: true, code: 'suspended', message: 'La licencia de su firma está suspendida. Comuníquese con soporte.' };
  if (billed) return { blocked: false, code: 'cobros' };
  if (!t.license_until) return { blocked: false, code: 'unlimited' };
  const until = new Date(t.license_until).getTime();
  if (now <= until) return { blocked: false, code: 'active', daysLeft: Math.ceil((until - now) / 864e5) };
  if (now <= until + GRACE_DAYS * 864e5) return { blocked: false, code: 'grace', graceDaysLeft: Math.ceil((until + GRACE_DAYS * 864e5 - now) / 864e5) };
  return { blocked: true, code: 'expired', message: 'La licencia de su firma venció. Renuévela con soporte para seguir usando Direct.' };
}

// Caché corta por firma para no consultar la tabla en cada petición.
const cache = new Map();
async function tenantState(tenantId) {
  if (!tenantId) return { blocked: false, code: 'none' };
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < 60000) return hit.state;
  let state = { blocked: false, code: 'none' };
  try {
    const { data, error } = await supabase.from('direct_tenants').select('license_until, license_status').eq('id', tenantId).maybeSingle();
    if (!error && data) state = stateOf(data, Date.now(), await billedByCobros(tenantId));
  } catch { /* sin migración o sin red: no se bloquea */ }
  cache.set(tenantId, { at: Date.now(), state });
  return state;
}
// ¿La firma tiene un plan activo en Cobros? Si la tabla no existe o falla la consulta, no (se aplica la fecha de la licencia).
async function billedByCobros(tenantId) {
  try {
    const { data, error } = await supabase.from('cobros_plans').select('id').eq('direct_tenant_id', tenantId).eq('active', true).limit(1);
    return !error && !!(data && data.length);
  } catch { return false; }
}
async function billedTenantIds() {
  try {
    const { data, error } = await supabase.from('cobros_plans').select('direct_tenant_id').eq('active', true).not('direct_tenant_id', 'is', null);
    return error ? new Set() : new Set((data || []).map(r => r.direct_tenant_id));
  } catch { return new Set(); }
}
const forget = tenantId => cache.delete(tenantId);

async function isPlatformAdmin(userId) {
  try {
    const { data, error } = await supabase.from('direct_profiles').select('is_platform_admin').eq('id', userId).maybeSingle();
    return !error && data?.is_platform_admin === true;
  } catch { return false; }
}

// Quién puede entrar aunque la licencia de su firma esté vencida o suspendida: el administrador de la plataforma (root) y quien tenga
// keeps_access_when_suspended (p. ej. quien opera Cobros dentro de la firma que se suspende). No da privilegios de administración.
async function bypassesLicense(userId) {
  try {
    const { data, error } = await supabase.from('direct_profiles').select('is_platform_admin, keeps_access_when_suspended').eq('id', userId).maybeSingle();
    if (error) return await isPlatformAdmin(userId);            // columna nueva aún sin migrar
    return data?.is_platform_admin === true || data?.keeps_access_when_suspended === true;
  } catch { return false; }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Devuelve true si se envió; false si no hay correo configurado (el enlace se
// entrega igual en la respuesta para copiarlo y mandarlo por otro medio).
async function sendActivationEmail({ to, customer, link, plan, months }) {
  if (!mail.configured()) return false;
  const text = `Hola ${customer},\n\nGracias por adquirir Direct${plan ? ` (plan ${plan})` : ''}. Para crear su acceso y configurar su firma abra este enlace (es de un solo uso y vence en ${LINK_DAYS} días):\n\n${link}\n\nEn esa página elegirá el nombre de su firma, su usuario y su contraseña. Guárdela bien: no se puede recuperar. Su licencia cubre ${months} mes(es) desde la activación.\n\nSi usted no solicitó esto, ignore este mensaje.`;
  const html = `<p>Hola ${esc(customer)},</p><p>Gracias por adquirir <b>Direct</b>${plan ? ` (plan ${esc(plan)})` : ''}. Para crear su acceso y configurar su firma abra este enlace (es de un solo uso y vence en ${LINK_DAYS} días):</p><p><a href="${esc(link)}">${esc(link)}</a></p><p>En esa página elegirá el nombre de su firma, su usuario y su contraseña. <b>Guárdela bien: no se puede recuperar.</b> Su licencia cubre ${months} mes(es) desde la activación.</p><p style="color:#888">Si usted no solicitó esto, ignore este mensaje.</p>`;
  const r = await mail.send({ to, subject: 'Active su licencia de Direct', text, html });
  if (!r.ok) throw new Error(r.error);
  return true;
}

module.exports = { GRACE_DAYS, LINK_DAYS, newToken, hashToken, activationLink, stateOf, tenantState, billedByCobros, billedTenantIds, forget, isPlatformAdmin, bypassesLicense, sendActivationEmail, mailConfig: () => ({ ok: mail.configured() }) };
