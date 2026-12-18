// Único punto de entrada de Cobros (una sola función Vercel, como Nómina y NALA).
// vercel.json reescribe /api/cobros/<ruta> → /api/cobros?route=<ruta>.
// Módulo restringido: solo entra quien tenga access_cobros (sin atajo para administradores).
const crypto = require('crypto');
const { authenticate } = require('../lib/auth');
const { HttpError, fail } = require('../lib/nala/http');
const api = require('../lib/cobros/api');
const { allow } = require('../lib/rate-limit');

// El cron diario de Vercel envía Authorization: Bearer CRON_SECRET; no lleva sesión de usuario.
function cronAuthorized(req) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return [process.env.COBROS_CRON_SECRET, process.env.CRON_SECRET].filter(x => x && x.length >= 16)
    .some(secret => token.length === secret.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret)));
}

async function cobrosContext(req) {
  const session = await authenticate(req);
  if (!session) fail(401, 'No autorizado');
  if (!session.access_cobros) fail(403, 'Sin acceso a Cobros');
  if (!session.tenantId) fail(503, 'La migración multiempresa todavía no está aplicada.');
  return { session, userId: session.userId, tenantId: session.tenantId };
}

const ROUTES = [
  ['GET', /^me$/, ctx => api.me(ctx)],
  ['GET', /^dashboard$/, ctx => api.dashboard(ctx)],
  ['GET', /^clients$/, ctx => api.listClients(ctx)],
  ['POST', /^clients$/, (ctx, q, b) => api.createClient(ctx, b)],
  ['DELETE', /^clients\/([^/]+)$/, (ctx, q, b, m) => api.deleteClient(ctx, m[1])],
  ['POST', /^clients\/([^/]+)\/optout$/, (ctx, q, b, m) => api.optOut(ctx, m[1], b)],
  ['GET', /^quotes$/, ctx => api.listQuotes(ctx)],
  ['POST', /^quotes$/, (ctx, q, b) => api.createQuote(ctx, b)],
  ['DELETE', /^quotes\/([^/]+)$/, (ctx, q, b, m) => api.deleteQuote(ctx, m[1])],
  ['GET', /^quotes\/([^/]+)\/pdf$/, (ctx, q, b, m) => api.quotePdf(ctx, m[1])],
  ['POST', /^quotes\/([^/]+)\/send$/, (ctx, q, b, m) => api.sendQuote(ctx, m[1])],
  ['POST', /^quotes\/([^/]+)\/status$/, (ctx, q, b, m) => api.setQuoteStatus(ctx, m[1], b)],
  ['POST', /^quotes\/([^/]+)\/convert$/, (ctx, q, b, m) => api.convertQuote(ctx, m[1], b)],
  ['POST', /^invoices\/([^/]+)\/factura$/, (ctx, q, b, m) => api.facturar(ctx, m[1])],
  ['GET', /^invoices\/([^/]+)\/pdf$/, (ctx, q, b, m) => api.facturaPdf(ctx, m[1])],
  ['GET', /^plans$/, ctx => api.listPlans(ctx)],
  ['POST', /^plans$/, (ctx, q, b) => api.createPlan(ctx, b)],
  ['PATCH', /^plans\/([^/]+)$/, (ctx, q, b, m) => api.updatePlan(ctx, m[1], b)],
  ['DELETE', /^plans\/([^/]+)$/, (ctx, q, b, m) => api.deletePlan(ctx, m[1])],
  ['POST', /^plans\/([^/]+)\/active$/, (ctx, q, b, m) => api.setPlanActive(ctx, m[1], b)],
  ['POST', /^plans\/([^/]+)\/mode$/, (ctx, q, b, m) => api.setPlanMode(ctx, m[1], b)],
  ['POST', /^plans\/([^/]+)\/run$/, (ctx, q, b, m) => api.runPlanNow(ctx, m[1])],
  ['POST', /^plans\/([^/]+)\/generate$/, (ctx, q, b, m) => api.generatePlanNow(ctx, m[1])],
  ['POST', /^plans\/([^/]+)\/reactivate$/, (ctx, q, b, m) => api.reactivatePlanNow(ctx, m[1])],
  ['GET', /^fx$/, ctx => api.fxRate(ctx)],
  ['GET', /^invoices$/, ctx => api.listInvoices(ctx)],
  ['POST', /^invoices$/, (ctx, q, b) => api.createInvoice(ctx, b)],
  ['PATCH', /^invoices\/([^/]+)$/, (ctx, q, b, m) => api.updateInvoice(ctx, m[1], b)],
  ['POST', /^invoices\/([^/]+)\/remind$/, (ctx, q, b, m) => api.remindInvoice(ctx, m[1])],
  ['POST', /^invoices\/([^/]+)\/notice-days$/, (ctx, q, b, m) => api.setRemindDays(ctx, m[1], b)],
  ['POST', /^invoices\/([^/]+)\/paypal$/, (ctx, q, b, m) => api.paypalLink(ctx, m[1], b)],
  ['POST', /^invoices\/([^/]+)\/paypal-check$/, (ctx, q, b, m) => api.checkPaypal(ctx, m[1])],
  ['POST', /^invoices\/([^/]+)\/paid$/, (ctx, q, b, m) => api.markPaid(ctx, m[1])],
  ['GET', /^campaigns$/, ctx => api.listCampaigns(ctx)],
  ['POST', /^campaigns\/send$/, (ctx, q, b) => api.sendCampaign(ctx, b)],
  ['POST', /^campaigns\/preview$/, (ctx, q, b) => api.previewCampaign(ctx, b)],
  ['POST', /^campaigns\/([^/]+)\/delete$/, (ctx, q, b, m) => api.deleteCampaign(ctx, m[1])],
  ['GET', /^repeats$/, ctx => api.listRepeats(ctx)],
  ['POST', /^repeats$/, (ctx, q, b) => api.createRepeat(ctx, b)],
  ['POST', /^repeats\/([^/]+)\/stop$/, (ctx, q, b, m) => api.stopRepeat(ctx, m[1])],
  ['POST', /^repeats\/([^/]+)\/delete$/, (ctx, q, b, m) => api.deleteRepeat(ctx, m[1])],
  ['GET', /^groups$/, ctx => api.listGroups(ctx)],
  ['POST', /^groups$/, (ctx, q, b) => api.saveGroup(ctx, b)],
  ['POST', /^groups\/from-campaign$/, (ctx, q, b) => api.groupFromCampaign(ctx, b)],
  ['POST', /^groups\/([^/]+)\/delete$/, (ctx, q, b, m) => api.deleteGroup(ctx, m[1])],
  ['GET', /^optouts$/, ctx => api.listOptouts(ctx)],
  ['POST', /^optouts$/, (ctx, q, b) => api.addOptouts(ctx, b)],
  ['POST', /^optouts\/remove$/, (ctx, q, b) => api.removeOptout(ctx, b)],
  ['GET', /^log$/, ctx => api.listLog(ctx)],
  ['GET', /^replies$/, (ctx, q) => api.listReplies(ctx, q)],
  ['GET', /^replies\/count$/, ctx => api.repliesCount(ctx)],
  ['POST', /^replies\/trial$/, (ctx, q, b) => api.saveTrial(ctx, b)],
  ['GET', /^replies\/([^/]+)\/draft$/, (ctx, q, b, m) => api.replyDraft(ctx, m[1])],
  ['POST', /^replies\/([^/]+)\/send$/, (ctx, q, b, m) => api.sendReply(ctx, m[1], b)],
  ['POST', /^replies\/([^/]+)\/status$/, (ctx, q, b, m) => api.setReplyStatus(ctx, m[1], b)],
  ['POST', /^mailboxes\/test$/, (ctx, q, b) => api.testMailboxes(ctx, b)],
  ['POST', /^replies\/scan$/, async ctx => api.scanInbox()],
];

module.exports = async (req, res) => {
  const route = String(req.query?.route || '').replace(/^\/+|\/+$/g, '');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (route === 'cron' && ['GET', 'POST'].includes(req.method)) {
      if (!cronAuthorized(req)) return res.status(401).json({ error: 'No autorizado' });
      // «watch» (cada 15 min) y «cutoff» (a la hora de corte) solo revisan los planes de cobro recurrente.
      const rawSlot = String((req.query && req.query.slot) || '');
      if (rawSlot === 'inbox') {
        // La misma pasada (cada ~10 min) manda los correos sueltos en cola y lee las respuestas; una cosa no frena a la otra.
        const repeats = await api.runRepeats().catch(e => ({ error: String(e.message || e).slice(0, 160) }));
        const outbox = await api.runOutbox().catch(e => ({ error: String(e.message || e).slice(0, 160) }));
        return res.json({ ...(await api.scanInbox()), outbox, repeats });
      }
      if (rawSlot === 'watch' || rawSlot === 'cutoff') return res.json({ ok: true, ...(await api.runPlansOnly()) });
      return res.json({ ok: true, ...(await api.runDaily({ slot: Math.min(3, Math.max(1, Number(req.query && req.query.slot) || 1)) })) });
    }
    // Baja pública desde el enlace del correo: sin sesión; el token firmado es la autorización.
    if (route === 'unsubscribe' && ['GET', 'POST'].includes(req.method)) {
      if (!(await allow(req, 'cobros-baja', 40, 15 * 60 * 1000))) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      const token = String(req.query?.t || (req.body && req.body.t) || '');
      return res.json({ ok: true, ...(req.method === 'GET' ? await api.unsubscribeInfo(token) : await api.unsubscribeDo(token)) });
    }
    const match = ROUTES.map(([method, re, fn]) => ({ method, m: re.exec(route), fn })).filter(r => r.m);
    if (!match.length) return res.status(404).json({ error: 'Ruta no encontrada' });
    const handler = match.find(r => r.method === req.method);
    if (!handler) return res.status(405).json({ error: 'Método no permitido' });
    const ctx = await cobrosContext(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await handler.fn(ctx, req.query || {}, body, handler.m);
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
    console.error('[cobros]', route, error);
    return res.status(500).json({ error: 'Error interno de Cobros. Intente nuevamente.' });
  }
};
