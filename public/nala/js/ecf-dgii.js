/* Consulta de e-CF en la DGII con el certificado digital del contribuyente (.p12), todo en el navegador.
   - El .p12 y su contraseña NUNCA se envían a Direct: la semilla se firma aquí y solo la firma va a la DGII.
   - Servicios: https://ecf.dgii.gov.do/{testecf|certecf|ecf}/autenticacion y /consultaestado (Descripción Técnica Servicios DGII).
   Sirve en el navegador (window.EcfDgii, requiere forge) y en Node (module.exports, para pruebas). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EcfDgii = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const HOST = 'https://ecf.dgii.gov.do';
  const ENVS = { pruebas: 'testecf', certificacion: 'certecf', produccion: 'ecf' };
  const NS_XSD = 'http://www.w3.org/2001/XMLSchema', NS_XSI = 'http://www.w3.org/2001/XMLSchema-instance', NS_DS = 'http://www.w3.org/2000/09/xmldsig#';
  const ALG_C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315', ALG_SIG = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  const ALG_DIG = 'http://www.w3.org/2001/04/xmlenc#sha256', ALG_ENV = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';

  const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return (typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64')); };
  const unb64 = str => { const s = typeof atob === 'function' ? atob(str) : Buffer.from(str, 'base64').toString('binary'); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
  const unesc = t => String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const sha256b64 = async (subtle, text) => b64(new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text))));

  // Lee el .p12: devuelve la llave privada (PKCS#8, para WebCrypto), el certificado y datos para mostrar.
  function readP12(forge, bytes, password) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = ''; for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    let p12;
    try { p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bin), false, String(password || '')); }
    catch (e) { throw new Error(/mac|password|decrypt/i.test(String(e && e.message)) ? 'La contraseña del certificado no es correcta.' : 'El archivo no es un certificado .p12 válido.'); }
    const keyBags = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []).concat(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []);
    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
    const key = keyBags.length && keyBags[0].key;
    if (!key) throw new Error('El .p12 no trae la llave privada.');
    // El certificado que corresponde a la llave (el .p12 puede traer también los de la cadena).
    const mod = key.n && key.n.toString(16);
    const cert = (certBags.map(b => b.cert).filter(Boolean).find(c => c.publicKey && c.publicKey.n && c.publicKey.n.toString(16) === mod)) || (certBags[0] && certBags[0].cert);
    if (!cert) throw new Error('El .p12 no trae el certificado.');
    const pkcs8 = forge.asn1.toDer(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(key))).getBytes();
    const pk = new Uint8Array(pkcs8.length); for (let i = 0; i < pkcs8.length; i++) pk[i] = pkcs8.charCodeAt(i);
    const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
    const dn = a => (a.attributes || []).map(x => `${x.shortName || x.name}=${x.value}`).join(', ');
    return { pkcs8: pk, certB64: forge.util.encode64(der), subject: dn(cert.subject), issuer: dn(cert.issuer), notBefore: cert.validity.notBefore, notAfter: cert.validity.notAfter };
  }

  // Forma canónica (C14N 1.0) de la semilla: namespaces ordenados por prefijo, tags sin vacíos.
  function seedParts(xml) {
    const s = String(xml || '');
    if (!/<SemillaModel[\s>]/.test(s)) throw new Error('La DGII no devolvió una semilla válida.');
    const v = /<valor>([\s\S]*?)<\/valor>/.exec(s), f = /<fecha>([\s\S]*?)<\/fecha>/.exec(s);
    if (!v || !f) throw new Error('La semilla de la DGII viene incompleta.');
    return { valor: unesc(v[1].trim()), fecha: unesc(f[1].trim()) };
  }
  const canonSeed = ({ valor, fecha }) => `<SemillaModel xmlns:xsd="${NS_XSD}" xmlns:xsi="${NS_XSI}"><valor>${esc(valor)}</valor><fecha>${esc(fecha)}</fecha></SemillaModel>`;
  const signedInfo = (digest, inherit) => `<SignedInfo xmlns="${NS_DS}"${inherit ? ` xmlns:xsd="${NS_XSD}" xmlns:xsi="${NS_XSI}"` : ''}><CanonicalizationMethod Algorithm="${ALG_C14N}"></CanonicalizationMethod><SignatureMethod Algorithm="${ALG_SIG}"></SignatureMethod><Reference URI=""><Transforms><Transform Algorithm="${ALG_ENV}"></Transform></Transforms><DigestMethod Algorithm="${ALG_DIG}"></DigestMethod><DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;

  // Firma la semilla (XMLDSig enveloped, RSA-SHA256). Devuelve el XML firmado para validarsemilla.
  async function signSeed(subtle, seedXml, p12) {
    const parts = seedParts(seedXml);
    const digest = await sha256b64(subtle, canonSeed(parts));
    const key = await subtle.importKey('pkcs8', p12.pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const sig = b64(new Uint8Array(await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signedInfo(digest, true)))));
    return `<?xml version="1.0" encoding="utf-8"?><SemillaModel xmlns:xsi="${NS_XSI}" xmlns:xsd="${NS_XSD}"><valor>${esc(parts.valor)}</valor><fecha>${esc(parts.fecha)}</fecha><Signature xmlns="${NS_DS}">${signedInfo(digest, false)}<SignatureValue>${sig}</SignatureValue><KeyInfo><X509Data><X509Certificate>${p12.certB64}</X509Certificate></X509Data></KeyInfo></Signature></SemillaModel>`;
  }

  const base = env => { const e = ENVS[env]; if (!e) throw new Error('Ambiente no válido.'); return `${HOST}/${e}`; };

  async function getToken(env, p12, { fetchImpl = fetch, subtle = (typeof crypto !== 'undefined' ? crypto.subtle : null) } = {}) {
    const root = base(env);
    const r1 = await fetchImpl(`${root}/autenticacion/api/autenticacion/semilla`, { headers: { accept: 'application/xml' } });
    if (!r1.ok) throw new Error(`La DGII no entregó la semilla (${r1.status}).`);
    const signed = await signSeed(subtle, await r1.text(), p12);
    const form = new FormData(); form.append('xml', new Blob([signed], { type: 'text/xml' }), 'semilla.xml');
    const r2 = await fetchImpl(`${root}/autenticacion/api/autenticacion/validarsemilla`, { method: 'POST', body: form, headers: { accept: 'application/json' } });
    if (!r2.ok) throw new Error(r2.status === 401 || r2.status === 400 ? 'La DGII no aceptó el certificado (¿está inscrito en el ambiente elegido?).' : `La DGII respondió ${r2.status} al validar el certificado.`);
    const j = await r2.json();
    if (!j || !j.token) throw new Error('La DGII no devolvió el token.');
    return { token: j.token, expira: j.expira || null };
  }

  async function consultaEstado(env, token, p, { fetchImpl = fetch } = {}) {
    const q = new URLSearchParams({ rncemisor: p.rncemisor, ncfelectronico: p.encf });
    if (p.rnccomprador) q.set('rnccomprador', p.rnccomprador);
    if (p.codigoseguridad) q.set('codigoseguridad', p.codigoseguridad);
    const r = await fetchImpl(`${base(env)}/consultaestado/api/consultas/estado?${q}`, { headers: { accept: 'application/json', authorization: `bearer ${token}` } });
    let body = null; try { body = await r.json(); } catch (e) { /* sin cuerpo */ }
    if (r.status === 401 || r.status === 403) throw new Error('La DGII rechazó la consulta: el usuario del certificado no está delegado por el emisor ni por el comprador de este e-CF.');
    if (!r.ok && !body) throw new Error(`La DGII respondió ${r.status}.`);
    return body || {};
  }

  return { ENVS, readP12, seedParts, canonSeed, signedInfo, signSeed, getToken, consultaEstado, b64, unb64 };
});
