const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

globalThis.window = globalThis; // el forge empaquetado se registra en window
const forge = require('../../public/nala/vendor/forge.min.js');
const E = require('../../public/nala/js/ecf-dgii.js');

// El forge de navegador no trae generador de azar en Node: usamos el de Node.
forge.random.getBytesSync = n => crypto.randomBytes(n).toString('binary');
forge.random.getBytes = (n, cb) => (cb ? cb(null, forge.random.getBytesSync(n)) : forge.random.getBytesSync(n));

// Certificado de prueba autofirmado (NO es de nadie; solo para probar la firma).
function makeP12(password) {
  const { privateKey: pemKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const priv = forge.pki.privateKeyFromPem(pemKey);
  const keys = { privateKey: priv, publicKey: forge.pki.setRsaPublicKey(priv.n, priv.e) };
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey; cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 864e5); cert.validity.notAfter = new Date(Date.now() + 864e5 * 365);
  const at = [{ name: 'commonName', value: 'PRUEBA SRL' }, { name: 'countryName', value: 'DO' }];
  cert.setSubject(at); cert.setIssuer(at); cert.sign(keys.privateKey, forge.md.sha256.create());
  const der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' })).getBytes();
  return { bytes: Uint8Array.from(der, c => c.charCodeAt(0)), cert };
}
const SEED = '<?xml version="1.0" encoding="utf-8"?>\n<SemillaModel xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n  <valor>T44DlIHR+AS/ab=&amp;x</valor>\n  <fecha>2026-12-18T13:23:46.2529199-04:00</fecha>\n</SemillaModel>';
const grab = (x, t) => (new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(x) || [])[1];

const fx = makeP12('clave123');

test('readP12 abre el certificado con su contraseña y rechaza la equivocada', () => {
  const p = E.readP12(forge, fx.bytes, 'clave123');
  assert.match(p.subject, /PRUEBA SRL/);
  assert.ok(p.pkcs8.length > 600 && p.certB64.length > 400);
  assert.throws(() => E.readP12(forge, fx.bytes, 'otra'), /contraseña/);
  assert.throws(() => E.readP12(forge, new Uint8Array([1, 2, 3]), 'x'), /\.p12/);
});

test('la semilla firmada trae un resumen y una firma RSA-SHA256 que se verifican con el certificado', async () => {
  const p12 = E.readP12(forge, fx.bytes, 'clave123');
  const signed = await E.signSeed(crypto.webcrypto.subtle, SEED, p12);
  const parts = E.seedParts(SEED);
  assert.equal(parts.valor, 'T44DlIHR+AS/ab=&x');
  // 1) resumen = SHA-256 de la forma canónica (namespaces ordenados, sin espacios entre etiquetas)
  const canon = '<SemillaModel xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><valor>T44DlIHR+AS/ab=&amp;x</valor><fecha>2026-12-18T13:23:46.2529199-04:00</fecha></SemillaModel>';
  assert.equal(E.canonSeed(parts), canon);
  const digest = crypto.createHash('sha256').update(canon).digest('base64');
  assert.equal(grab(signed, 'DigestValue'), digest);
  // 2) firma sobre SignedInfo canónico, verificable con la llave pública del certificado
  const si = E.signedInfo(digest, true);
  const pem = forge.pki.certificateToPem(fx.cert);
  assert.equal(crypto.createVerify('RSA-SHA256').update(si).verify(pem, grab(signed, 'SignatureValue'), 'base64'), true);
  assert.equal(crypto.createVerify('RSA-SHA256').update(si + 'x').verify(pem, grab(signed, 'SignatureValue'), 'base64'), false);
  // 3) el certificado va en KeyInfo y no se filtra la llave privada
  assert.equal(grab(signed, 'X509Certificate'), p12.certB64);
  assert.ok(!/PRIVATE|pkcs8/i.test(signed));
  assert.ok(signed.includes('<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">'));
});

test('getToken pide la semilla, envía solo el XML firmado y devuelve el token', async () => {
  const p12 = E.readP12(forge, fx.bytes, 'clave123'); const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push([url, opts.method || 'GET']);
    if (/\/semilla$/.test(url)) return { ok: true, status: 200, text: async () => SEED };
    const xml = await opts.body.get('xml').text();
    assert.ok(xml.includes('<SignatureValue>') && !xml.includes(forge.util.encode64('clave123')));
    return { ok: true, status: 200, json: async () => ({ token: 'TKN', expira: '2026-12-18T14:00:00Z' }) };
  };
  const t = await E.getToken('pruebas', p12, { fetchImpl, subtle: crypto.webcrypto.subtle });
  assert.equal(t.token, 'TKN');
  assert.deepEqual(calls.map(c => c[1]), ['GET', 'POST']);
  assert.match(calls[0][0], /^https:\/\/ecf\.dgii\.gov\.do\/testecf\/autenticacion\/api\/autenticacion\/semilla$/);
  assert.match(calls[1][0], /\/testecf\/autenticacion\/api\/autenticacion\/validarsemilla$/);
  await assert.rejects(() => E.getToken('pruebas', p12, { fetchImpl: async (u) => /\/semilla$/.test(u) ? { ok: true, text: async () => SEED } : { ok: false, status: 401 }, subtle: crypto.webcrypto.subtle }), /no aceptó el certificado/);
  assert.throws(() => E.seedParts('<html>otra cosa</html>'), /semilla/);
});

test('consultaEstado arma la consulta con el token y explica la falta de delegación', async () => {
  let seen;
  const ok = await E.consultaEstado('produccion', 'TKN', { rncemisor: '130000001', encf: 'E310000000001', rnccomprador: '130000002', codigoseguridad: 'abc123' },
    { fetchImpl: async (u, o) => { seen = [u, o]; return { ok: true, status: 200, json: async () => ({ estado: 'Aceptado', montoTotal: 100 }) }; } });
  assert.equal(ok.estado, 'Aceptado');
  assert.match(seen[0], /^https:\/\/ecf\.dgii\.gov\.do\/ecf\/consultaestado\/api\/consultas\/estado\?rncemisor=130000001&ncfelectronico=E310000000001&rnccomprador=130000002&codigoseguridad=abc123$/);
  assert.equal(seen[1].headers.authorization, 'bearer TKN');
  await assert.rejects(() => E.consultaEstado('produccion', 'T', { rncemisor: '1', encf: 'E31' }, { fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }) }), /delegado/);
  await assert.rejects(() => E.getToken('xx', {}, {}), /Ambiente/);
});

test('la pantalla de NALA usa el certificado sin enviarlo y la CSP permite solo a la DGII', () => {
  const root = path.join(__dirname, '../..');
  const v = fs.readFileSync(path.join(root, 'public/nala/js/views-audit.js'), 'utf8');
  for (const t of ['id="ecf-p12"', 'EcfDgii.getToken', 'nala_ecf_p12_', 'Consultar con mi certificado']) assert.ok(v.includes(t), t);
  assert.ok(!/localStorage\.setItem\([^)]*pass/i.test(v), 'la contraseña no se guarda');
  const idx = fs.readFileSync(path.join(root, 'public/nala/index.html'), 'utf8');
  assert.ok(idx.includes('/nala/vendor/forge.min.js') && idx.includes('/nala/js/ecf-dgii.js'));
  assert.match(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'), /connect-src[^"]*https:\/\/ecf\.dgii\.gov\.do/);
});
