const test = require('node:test');
const assert = require('node:assert/strict');
const qr = require('../../lib/nala/qr-ecf');

const url = (o = {}) => 'https://ecf.dgii.gov.do/ecf/consultatimbre?' + new URLSearchParams({
  rncemisor: '131793916', rnccomprador: '101010101', encf: 'E310000000123', fechaemision: '05-12-2026', montototal: '1180.00', fechafirma: '05-12-2026 10:11:12', codigoseguridad: 'AbC123', ...o }).toString();

test('sanitize: acepta QR de la DGII, descarta basura y repetidos', () => {
  const r = qr.sanitize([{ page: 1, text: url() }, { page: 1, text: url() }, { page: 2, text: 'https://otro.com/x' }, { page: 3, text: 'hola' }, { page: 2, text: url({ encf: 'E310000000124' }) }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].fecha, '2026-12-05');
  assert.equal(r[1].params.encf, 'E310000000124');
  assert.deepEqual(qr.sanitize(null), []);
});

test('match: por NCF, por página y único con único', () => {
  const qrs = qr.sanitize([{ page: 1, text: url() }, { page: 2, text: url({ encf: 'E310000000124' }) }]);
  // por NCF (aunque el orden cambie)
  let m = qr.match(qrs, [{ ncf: 'E310000000124', pagina_desde: 1 }, { ncf: 'E310000000123', pagina_desde: 2 }], 1, 2);
  assert.equal(m[0].params.encf, 'E310000000124'); assert.equal(m[1].params.encf, 'E310000000123');
  // por página cuando la IA leyó mal el NCF
  m = qr.match(qrs, [{ ncf: 'E31000000O123', pagina_desde: 1 }, { ncf: null, pagina_desde: 2 }], 1, 2);
  assert.equal(m[0].page, 1); assert.equal(m[1].page, 2);
  // único con único
  m = qr.match([qrs[0]], [{ ncf: null, pagina_desde: 1 }], 1, 1);
  assert.equal(m[0].page, 1);
  // fuera del rango → nada; un QR se usa una sola vez
  assert.equal(qr.match(qrs, [{ ncf: 'E310000000123' }], 5, 6)[0], null);
  m = qr.match([qrs[0]], [{ ncf: 'E310000000123' }, { ncf: 'E310000000123' }], 1, 1);
  assert.ok(m[0] && !m[1]);
});

test('apply (606): NCF, fecha, total y RNC del emisor salen del QR; las diferencias con la IA quedan anotadas', () => {
  const [q] = qr.sanitize([{ page: 1, text: url() }]);
  const f = { ncf: 'E310000000128', fecha_comprobante: '2026-12-06', total: '1150.00', emisor_id: '131793916', receptor_id: '101010101', itbis: '180.00' };
  const r = qr.apply(f, q, '606');
  assert.equal(f.ncf, 'E310000000123'); assert.equal(f.fecha_comprobante, '2026-12-05'); assert.equal(f.total, '1180.00');
  assert.equal(f.itbis, '180.00', 'lo que no trae el QR no se toca');
  assert.deepEqual(r.applied.sort(), ['emisor_id', 'fecha_comprobante', 'ncf', 'total']);
  assert.deepEqual(r.conflicts.map(c => c.field).sort(), ['fecha_comprobante', 'ncf', 'total']);
  assert.match(r.url, /consultatimbre\?.*encf=E310000000123/);
});

test('apply (607): el RNC del comprador va en receptor_id; sin comprador no se inventa; lo corregido a mano no se toca', () => {
  const [q] = qr.sanitize([{ page: 1, text: url({ rnccomprador: '' }) }]);
  const f = { ncf: null, fecha_comprobante: null, total: null, receptor_id: null, emisor_id: '131793916' };
  const r = qr.apply(f, q, '607', new Set(['total']));
  assert.equal(f.receptor_id, null); assert.equal(f.total, null);
  assert.ok(!r.applied.includes('total') && !r.applied.includes('receptor_id'));
  assert.equal(f.ncf, 'E310000000123'); assert.equal(r.conflicts.length, 0);
});
