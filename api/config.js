const db = require('../lib/db');
const { authenticate } = require('../lib/auth');
const logos = require('../lib/logos');

// GET /api/logo/:key (rewritten to ?logo=:key): the institution's official
// logo, read from its own website. Public and cacheable — logos are public
// brand images and the login screen has no session yet.
async function serveLogo(req, res) {
  const key = String(req.query.logo || '');
  if (!Object.prototype.hasOwnProperty.call(logos.SITES, key)) return res.status(404).json({ error: 'Logo no disponible' });
  try {
    const logo = await logos.getLogo(key);
    res.setHeader('Content-Type', logo.type);
    res.setHeader('Cache-Control', 'public, max-age=21600, s-maxage=86400, stale-while-revalidate=604800');
    // An SVG opened directly must not run anything on this origin.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Logo-Source', logo.source);
    return res.status(200).end(logo.buf);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=900');
    return res.status(502).json({ error: `No se pudo obtener el logo de ${key}: ${e.message}` });
  }
}

// GET /api/version (rewritten to ?version=1): identificador de la versión publicada. Público y sin caché; las pantallas lo consultan
// para avisar «nueva versión». Usa el commit desplegado (cambia solo cuando cambia el código) o, en su defecto, el id del despliegue.
function serveVersion(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const v = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'local';
  return res.status(200).json({ v: String(v).slice(0, 40) });
}

// GET /api/dgii/buscar?q=… (rewrite a ?dgii=buscar): búsqueda de contribuyentes en el padrón oficial de la DGII (DGII_RNC.zip) por nombre o RNC.
// Requiere sesión. Es una acción explícita del usuario (botón), no se ejecuta al teclear en el buscador de la bóveda, y la consulta NO se guarda ni se registra.
async function serveDgii(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const session = await authenticate(req);
  if (!session) return res.status(401).json({ error: 'No autorizado' });
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });
  if (String(req.query.dgii) !== 'buscar') return res.status(404).json({ error: 'No encontrado' });
  const { allow } = require('../lib/rate-limit');
  if (!(await allow(req, 'dgii-buscar', 40, 60 * 1000, session.userId))) return res.status(429).json({ error: 'Demasiadas búsquedas. Espera un momento.' });
  const q = String(req.query.q || '').trim().slice(0, 80);
  const digits = q.replace(/\D/g, '');
  const onlyNumber = digits && digits.length === q.replace(/[\s-]/g, '').length;
  if ((onlyNumber && digits.length < 4) || (!onlyNumber && q.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/g, '').length < 3)) return res.status(400).json({ error: 'Escribe al menos 3 letras del nombre o 4 dígitos del RNC.' });
  try {
    const registry = require('../lib/nala/rnc-registry');
    const found = await registry.search(q, { limit: 30 });
    return res.json({ ok: true, count: found.results.length, truncated: found.truncated, file_date: found.file_date, results: found.results, source: 'DGII — padrón oficial de contribuyentes (DGII_RNC.zip)' });
  } catch (e) {
    return res.status(502).json({ error: `No se pudo leer el padrón de la DGII: ${String(e.message || e).slice(0, 160)}` });
  }
}

module.exports = async (req, res) => {
  if (req.query.dgii !== undefined) return serveDgii(req, res);
  if (req.method === 'GET' && req.query.version !== undefined) return serveVersion(req, res);
  if (req.method === 'GET' && req.query.logo !== undefined) return serveLogo(req, res);
  const session = await authenticate(req);
  if (!session) return res.status(401).json({ error: 'No autorizado' });
  if (req.method === 'POST' && session.role !== 'admin') {
    return res.status(403).json({ error: 'Solo administradores' });
  }
  try {
    if (req.method === 'GET') {
      const config = await db.getConfig(session.tenantId);
      return res.json({ ok: true, config });
    }
    if (req.method === 'POST') {
      const { key, value } = req.body || {};
      if (!key || value === undefined) return res.status(400).json({ error: 'key and value required' });
      await db.setConfig(session.tenantId, key, value);
      return res.json({ ok: true });
    }
    res.status(405).end();
  } catch (e) {
    console.error(e); res.status(500).json({ error: 'Error interno del servidor' });
  }
};
