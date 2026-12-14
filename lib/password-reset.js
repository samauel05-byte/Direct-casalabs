// Recuperar la clave por correo: token de un solo uso (solo se guarda su hash), validación de los datos de llave que manda el navegador
// y el correo con el enlace.
const crypto = require('crypto');

const TOKEN_MIN = 30;                       // vigencia del enlace
const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = t => crypto.createHash('sha256').update(String(t || '')).digest('hex');
const appUrl = () => String(process.env.PUBLIC_APP_URL || 'https://app.casalabs.com.do').replace(/\/+$/, '');
const resetLink = token => `${appUrl()}/recuperar?t=${encodeURIComponent(token)}`;

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
// Valida lo que el navegador manda al restablecer: contraseña y llaves de recuperación. Devuelve el objeto limpio o lanza Error.
function parseResetBody(b = {}) {
  const password = typeof b.password === 'string' ? b.password : '';
  if (password.length < 8) throw new Error('La clave nueva debe tener al menos 8 caracteres.');
  if (password.length > 200) throw new Error('La clave es demasiado larga.');
  const { pub, privIv, privCt, salt } = b;
  const ok = typeof pub === 'string' && B64.test(pub) && pub.length >= 300 && pub.length <= 600
    && typeof privIv === 'string' && B64.test(privIv) && privIv.length <= 32
    && typeof privCt === 'string' && B64.test(privCt) && privCt.length >= 100 && privCt.length <= 2600
    && typeof salt === 'string' && /^v2\$[A-Za-z0-9+/]{22}={2}$/.test(salt);
  if (!ok) throw new Error('Datos inválidos. Vuelve a abrir el enlace del correo.');
  return { password, pub, privIv, privCt, salt };
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function resetEmail({ name, username, link }) {
  const hi = name ? `Hola ${name},` : 'Hola,';
  const text = `${hi}\n\nPediste recuperar tu clave de Direct (usuario: ${username}). Abre este enlace para escribir una clave nueva (es de un solo uso y vence en ${TOKEN_MIN} minutos):\n\n${link}\n\nAl entrar con la clave nueva verás Direct con normalidad; para ver también las claves guardadas de los portales, un administrador debe activar tu bóveda (avísale cuando entres).\n\nSi no fuiste tú, ignora este correo: tu clave actual no cambia.`;
  const html = `<p>${esc(hi)}</p><p>Pediste recuperar tu clave de <b>Direct</b> (usuario: <b>${esc(username)}</b>). Abre este enlace para escribir una clave nueva (es de un solo uso y vence en ${TOKEN_MIN} minutos):</p><p><a href="${esc(link)}">${esc(link)}</a></p><p>Al entrar con la clave nueva verás Direct con normalidad; para ver también las claves guardadas de los portales, un administrador debe activar tu bóveda (avísale cuando entres).</p><p>Si no fuiste tú, ignora este correo: tu clave actual no cambia.</p>`;
  return { subject: 'Direct — recupera tu clave', text, html };
}

module.exports = { TOKEN_MIN, newToken, hashToken, resetLink, parseResetBody, resetEmail };
