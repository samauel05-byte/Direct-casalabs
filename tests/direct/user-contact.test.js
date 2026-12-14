const test = require('node:test');
const assert = require('node:assert/strict');
const { parseContact } = require('../../lib/user-contact');

test('datos de contacto: limpia espacios, vacío → null y no toca lo que no viene', () => {
  assert.deepEqual(parseContact({ first_name: '  Juan   Carlos ', last_name: 'Pérez', contact_email: ' JUAN@Empresa.COM ', phone: '809-555-0000' }),
    { first_name: 'Juan Carlos', last_name: 'Pérez', contact_email: 'juan@empresa.com', phone: '809-555-0000' });
  assert.deepEqual(parseContact({ first_name: '', phone: '' }), { first_name: null, phone: null });
  assert.deepEqual(parseContact({}), {});
});
test('datos de contacto: rechaza correo o teléfono inválidos', () => {
  assert.throws(() => parseContact({ contact_email: 'no-es-correo' }), /correo/);
  assert.throws(() => parseContact({ phone: 'abc' }), /teléfono/);
  assert.throws(() => parseContact({ phone: '12' }), /teléfono/);
  assert.equal(parseContact({ phone: '+1 (809) 555-0000' }).phone, '+1 (809) 555-0000');
});
