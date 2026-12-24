// Único punto de entrada de Condominios (una sola función Vercel, como Estados y Nómina).
// vercel.json reescribe /api/condominio/<ruta> → /api/condominio?route=<ruta>.
const { condoContext } = require('../lib/condominio/context');
const { HttpError } = require('../lib/nala/http');
const api = require('../lib/condominio/api');

const ROUTES = [
  ['GET', /^me$/, ctx => ({ username: ctx.username, isAdmin: ctx.isAdmin })],
  ['GET', /^condos$/, ctx => api.listCondos(ctx)],
  ['POST', /^condos$/, (ctx, q, b) => api.createCondo(ctx, b)],
  ['PATCH', /^condos\/([^/]+)$/, (ctx, q, b, m) => api.updateCondo(ctx, m[1], b)],
  ['GET', /^condos\/([^/]+)\/dashboard$/, (ctx, q, b, m) => api.dashboard(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/units$/, (ctx, q, b, m) => api.listUnits(ctx, m[1])],
  ['POST', /^condos\/([^/]+)\/units$/, (ctx, q, b, m) => api.createUnit(ctx, m[1], b)],
  ['POST', /^condos\/([^/]+)\/units\/import$/, (ctx, q, b, m) => api.importUnits(ctx, m[1], b)],
  ['PATCH', /^units\/([^/]+)$/, (ctx, q, b, m) => api.updateUnit(ctx, m[1], b)],
  ['GET', /^units\/([^/]+)\/statement$/, (ctx, q, b, m) => api.statement(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/accounts$/, (ctx, q, b, m) => api.accounts(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/charges$/, (ctx, q, b, m) => api.listCharges(ctx, m[1], q)],
  ['POST', /^condos\/([^/]+)\/charges$/, (ctx, q, b, m) => api.createCharge(ctx, m[1], b)],
  ['POST', /^condos\/([^/]+)\/charges\/generate$/, (ctx, q, b, m) => api.generateCharges(ctx, m[1], b)],
  ['DELETE', /^charges\/([^/]+)$/, (ctx, q, b, m) => api.voidCharge(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/payments$/, (ctx, q, b, m) => api.listPayments(ctx, m[1], q)],
  ['POST', /^condos\/([^/]+)\/payments$/, (ctx, q, b, m) => api.createPayment(ctx, m[1], b)],
  ['DELETE', /^payments\/([^/]+)$/, (ctx, q, b, m) => api.voidPayment(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/expenses$/, (ctx, q, b, m) => api.listExpenses(ctx, m[1], q)],
  ['POST', /^condos\/([^/]+)\/expenses$/, (ctx, q, b, m) => api.createExpense(ctx, m[1], b)],
  ['DELETE', /^expenses\/([^/]+)$/, (ctx, q, b, m) => api.voidExpense(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/budget$/, (ctx, q, b, m) => api.getBudget(ctx, m[1], q)],
  ['PUT', /^condos\/([^/]+)\/budget$/, (ctx, q, b, m) => api.putBudget(ctx, m[1], b)],
  ['GET', /^condos\/([^/]+)\/notices$/, (ctx, q, b, m) => api.listNotices(ctx, m[1])],
  ['POST', /^condos\/([^/]+)\/notices$/, (ctx, q, b, m) => api.createNotice(ctx, m[1], b)],
  ['DELETE', /^notices\/([^/]+)$/, (ctx, q, b, m) => api.voidNotice(ctx, m[1])],
  ['GET', /^condos\/([^/]+)\/requests$/, (ctx, q, b, m) => api.listRequests(ctx, m[1])],
  ['POST', /^condos\/([^/]+)\/requests$/, (ctx, q, b, m) => api.createRequest(ctx, m[1], b)],
  ['PATCH', /^requests\/([^/]+)$/, (ctx, q, b, m) => api.updateRequest(ctx, m[1], b)],
  ['GET', /^condos\/([^/]+)\/bookings$/, (ctx, q, b, m) => api.listBookings(ctx, m[1], q)],
  ['POST', /^condos\/([^/]+)\/bookings$/, (ctx, q, b, m) => api.createBooking(ctx, m[1], b)],
  ['DELETE', /^bookings\/([^/]+)$/, (ctx, q, b, m) => api.voidBooking(ctx, m[1])],
];

const CREATED = /^condos$|\/(?:units|charges|payments|expenses|notices|requests|bookings)$/;

module.exports = async (req, res) => {
  const route = String(req.query?.route || '').replace(/^\/+|\/+$/g, '');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const match = ROUTES.map(([method, re, fn]) => ({ method, m: re.exec(route), fn })).filter(r => r.m);
    if (!match.length) return res.status(404).json({ error: 'Ruta no encontrada' });
    const handler = match.find(r => r.method === req.method);
    if (!handler) return res.status(405).json({ error: 'Método no permitido' });
    const ctx = await condoContext(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await handler.fn(ctx, req.query || {}, body, handler.m);
    return res.status(req.method === 'POST' && CREATED.test(route) && !/\/import$|\/generate$/.test(route) ? 201 : 200).json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
    console.error('[condominio]', route, error);
    return res.status(500).json({ error: 'Error interno de Condominios. Intente nuevamente.' });
  }
};
