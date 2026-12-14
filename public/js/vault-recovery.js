/* Recuperar la clave sin perder la bóveda (todo ocurre en el navegador; el servidor nunca ve la contraseña ni el secreto de la bóveda).
   1) Al restablecer la clave por el enlace del correo, el navegador de la persona crea un par de llaves RSA: la pública se guarda en el
      servidor y la privada se guarda cifrada con la contraseña NUEVA (PBKDF2 600.000 + AES-GCM).
   2) Un administrador con la bóveda abierta cifra el secreto de la bóveda con esa llave pública («Activar bóveda»).
   3) Al iniciar sesión con la clave nueva, la persona abre su llave privada con su contraseña y recupera el secreto. */
(function (root) {
  const subtle = () => (root.crypto || globalThis.crypto).subtle;
  const rand = n => (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(n));
  const b64 = u8 => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s); };
  const u8 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function aesKey(password, saltField) {
    const salt = u8(String(saltField).replace(/^v2\$/, ''));
    const km = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // → { salt, pub, privIv, privCt }: lo que se manda al servidor al restablecer la clave.
  async function makeRecovery(password) {
    const pair = await subtle().generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
    const pub = b64(new Uint8Array(await subtle().exportKey('spki', pair.publicKey)));
    const priv = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
    const salt = 'v2$' + b64(rand(16));
    const iv = rand(12);
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await aesKey(password, salt), priv));
    return { salt, pub, privIv: b64(iv), privCt: b64(ct) };
  }

  // Administrador: cifra el secreto de la bóveda (bytes) para la llave pública de la persona. → base64
  async function wrapForUser(vaultSecret, pubB64) {
    const key = await subtle().importKey('spki', u8(pubB64), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    return b64(new Uint8Array(await subtle().encrypt({ name: 'RSA-OAEP' }, key, vaultSecret)));
  }

  // Persona: recupera el secreto de la bóveda con su contraseña. → Uint8Array
  async function unwrapTransfer(password, { salt, privIv, privCt, transferCt }) {
    const priv = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: u8(privIv) }, await aesKey(password, salt), u8(privCt)));
    const key = await subtle().importKey('pkcs8', priv, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    return new Uint8Array(await subtle().decrypt({ name: 'RSA-OAEP' }, key, u8(transferCt)));
  }

  const api = { makeRecovery, wrapForUser, unwrapTransfer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VaultRecovery = api;
})(typeof window !== 'undefined' ? window : globalThis);
