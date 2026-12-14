const test = require('node:test');
const assert = require('node:assert/strict');
const VR = require('../../public/js/vault-recovery');

test('recuperar la clave: el administrador entrega el secreto de la bóveda y la persona lo recupera solo con su contraseña nueva', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const rec = await VR.makeRecovery('ClaveNueva#2026');                       // navegador de la persona (al restablecer)
  assert.match(rec.salt, /^v2\$/); assert.ok(rec.pub.length > 300);
  const transferCt = await VR.wrapForUser(secret, rec.pub);                   // navegador del administrador (con la bóveda abierta)
  const back = await VR.unwrapTransfer('ClaveNueva#2026', { ...rec, transferCt });   // navegador de la persona, al iniciar sesión
  assert.deepEqual([...back], [...secret]);
  await assert.rejects(VR.unwrapTransfer('otra-clave', { ...rec, transferCt }));    // con otra contraseña no se abre
});
