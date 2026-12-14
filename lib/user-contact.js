// Datos de contacto de un usuario: nombre, apellido, correo y teléfono. Devuelve solo lo que vino en el cuerpo (undefined = no tocar),
// con vacío → null. Lanza Error con un mensaje en español si algo no es válido.
const clean = (v, max) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function parseContact(b = {}) {
  const out = {};
  if (b.first_name !== undefined) out.first_name = clean(b.first_name, 60) || null;
  if (b.last_name !== undefined) out.last_name = clean(b.last_name, 60) || null;
  if (b.contact_email !== undefined) {
    const e = clean(b.contact_email, 120).toLowerCase();
    if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e)) throw new Error('El correo no es válido.');
    out.contact_email = e || null;
  }
  if (b.phone !== undefined) {
    const p = clean(b.phone, 30);
    if (p && !/^[+()\-.\s\d]{7,30}$/.test(p)) throw new Error('El teléfono solo puede llevar números, espacios, + - ( ) y punto (mínimo 7 dígitos).');
    out.phone = p || null;
  }
  return out;
}

module.exports = { parseContact };
