// Contexto y autorización de Condominios: entra el administrador o quien tenga access_condominio.
const { authenticate } = require('../auth');
const { fail } = require('../nala/http');

async function condoContext(req) {
  const session = await authenticate(req);
  if (!session) fail(401, 'No autorizado');
  if (!(session.role === 'admin' || session.access_condominio === true)) fail(403, 'Sin acceso a Condominios');
  if (!session.tenantId) fail(503, 'La migración multiempresa todavía no está aplicada.');
  return { session, userId: session.userId, username: session.username, tenantId: session.tenantId, isAdmin: session.role === 'admin' };
}
module.exports = { condoContext };
