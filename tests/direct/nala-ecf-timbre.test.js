const test = require('node:test');
const assert = require('node:assert/strict');
const ecf = require('../../lib/nala/ecf-timbre');

const QR = 'https://ecf.dgii.gov.do/ecf/consultatimbre?rncemisor=130000001&rnccomprador=130000002&encf=E310000000001&fechaemision=10-10-2020&montototal=02.11&fechafirma=10-10-2020%2009:00:00&codigoseguridad=dcp79q';

test('parseQr lee el enlace del QR y arma de nuevo la consulta', () => {
  const r = ecf.parseQr(QR);
  assert.equal(r.ok, true);
  assert.equal(r.params.encf, 'E310000000001');
  assert.equal(r.params.codigoseguridad, 'dcp79q');
  assert.equal(r.params.fechafirma, '10-10-2020 09:00:00');
  const url = new URL(ecf.buildUrl(r.params));
  assert.equal(url.origin + url.pathname, 'https://ecf.dgii.gov.do/ecf/consultatimbre');
  assert.equal(url.searchParams.get('fechafirma'), '10-10-2020 09:00:00');
});

test('parseQr rechaza enlaces que no son de la DGII y datos incompletos', () => {
  assert.equal(ecf.parseQr('https://ejemplo.com/consultatimbre?rncemisor=130000001').ok, false);
  assert.equal(ecf.parseQr('no es un enlace').ok, false);
  assert.match(ecf.parseQr(QR.replace('encf=E310000000001', 'encf=B0100000001')).error, /e-NCF/);
  assert.match(ecf.parseQr(QR.replace('codigoseguridad=dcp79q', '')).error, /seguridad/);
  assert.match(ecf.parseQr(QR.replace('rncemisor=130000001', 'rncemisor=12')).error, /RNC/);
});

test('parseQr no deja pasar otro dominio parecido a la DGII', () => {
  assert.equal(ecf.parseQr(QR.replace('ecf.dgii.gov.do', 'dgii.gov.do.malo.com')).ok, false);
});

test('classify interpreta la respuesta de la DGII', () => {
  const page = t => `<html><head><title>Consultas Factura Electrónica</title><script>var x=1</script></head><body><h1>Verificaci&#xF3;n e-NCF</h1><div>${t}</div></body></html>`;
  assert.equal(ecf.classify(page('No fue encontrada la factura (e-CF).')).state, 'not_found');
  assert.equal(ecf.classify(page('Estado: Aceptado')).state, 'accepted');
  assert.equal(ecf.classify(page('Estado: Aceptado Condicional')).state, 'conditional');
  assert.equal(ecf.classify(page('Estado: Rechazado')).state, 'rejected');
  assert.equal(ecf.classify(page('otra cosa')).state, 'unknown');
});

test('consult usa la URL de la DGII y distingue la falta de conexión', async () => {
  const p = ecf.parseQr(QR).params; let called = '';
  const ok = await ecf.consult(p, async u => { called = u; return { ok: true, text: async () => '<div>No fue encontrada la factura (e-CF).</div>' }; });
  assert.match(called, /^https:\/\/ecf\.dgii\.gov\.do\/ecf\/consultatimbre\?/);
  assert.equal(ok.state, 'not_found');
  const down = await ecf.consult(p, async () => { throw new Error('red'); });
  assert.equal(down.state, 'unavailable');
  const bad = await ecf.consult(p, async () => ({ ok: false, status: 503, text: async () => '' }));
  assert.equal(bad.state, 'unavailable');
});

test('la pantalla de auditoría de NALA ofrece validar el e-CF y la ruta existe', () => {
  const fs = require('fs'), path = require('path');
  const v = fs.readFileSync(path.join(__dirname, '../../public/nala/js/views-audit.js'), 'utf8');
  for (const t of ['id="ecf-box"', "'ecf/validate'", 'Validar este e-CF en la DGII']) assert.ok(v.includes(t), t);
  assert.ok(fs.readFileSync(path.join(__dirname, '../../api/nala.js'), 'utf8').includes('ecf\\/validate'));
});
