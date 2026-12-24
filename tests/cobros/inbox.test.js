const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.COBROS_UNSUB_SECRET = 'test-secret';
const I = require('../../lib/cobros/inbox');
const unsub = require('../../lib/cobros/unsub');
const L = require('../../lib/cobros/logic');

test('cutQuoted deja solo lo que escribió la persona', () => {
  assert.equal(I.cutQuoted('Me interesa\n\nIng. Werner\n\nEl lun, 7 dic 2026, 3:46 p. m., CaSa Labs\n<info@casalabs.com.do> escribió:\n> Hola'), 'Me interesa\n\nIng. Werner');
  assert.equal(I.cutQuoted('Quiero info\n> citado'), 'Quiero info');
});
test('classify: interés, rechazo, baja y automáticos', () => {
  assert.equal(I.classify('Me interesa', 'Re: x'), 'interest');
  assert.equal(I.classify('No me interesa, gracias', 'Re: x'), 'declined');
  assert.equal(I.classify('Por favor dénme de baja', 'Re: x'), 'optout');
  assert.equal(I.classify('hola', 'Respuesta automática: x'), 'auto');
  assert.equal(I.classify('hola', 'Re', { 'auto-submitted': 'auto-replied' }), 'auto');
  assert.equal(I.classify('hola', 'Re', {}, 'mailer-daemon@x.com'), 'auto');
});
test('promoToken reconoce el enlace de baja citado y rechaza tokens falsos', () => {
  const tok = unsub.sign('tenant-1', 'a@b.com');
  assert.deepEqual(I.promoToken(`> Darse de baja: ${unsub.pageLink(tok)}`), { tenantId: 'tenant-1', email: 'a@b.com' });
  assert.equal(I.promoToken('https://app.x/baja?t=abc.def'), null);
});
test('recognize: por enlace o por remitente conocido', async () => {
  const tok = unsub.sign('t1', 'x@y.com');
  assert.equal((await I.recognize({ text: unsub.pageLink(tok), html: '', fromEmail: 'otro@z.com' }, async () => null)).via, 'enlace');
  assert.equal((await I.recognize({ text: 'hola', html: '', fromEmail: 'k@z.com' }, async e => ({ tenantId: 't2' }))).tenantId, 't2');
  assert.equal(await I.recognize({ text: 'hola', html: '', fromEmail: 'k@z.com' }, async () => null), null);
});
test('trialReply arma el borrador con el enlace y el teléfono', () => {
  const d = L.trialReply({ from_name: 'Werner Mejía', subject: 'Re: ToPo-CaSa' }, { link: 'https://prueba.test/x', phone: '809-555-0000' });
  assert.match(d.body, /https:\/\/prueba\.test\/x/); assert.match(d.body, /809-555-0000/); assert.equal(d.subject, 'Re: ToPo-CaSa');
  assert.match(L.trialReply({ from_email: 'a@b.com' }, {}).body, /Pegue aquí el enlace/);
});
test('trialReply según el producto: Nexo y Direct ofrecen demo (no el enlace de ToPo-CaSa) y un buzón genérico no se saluda por nombre', () => {
  assert.equal(L.replyOffer({ subject: 'Re: ¿Cómo sabe hoy quién tiene cada tarea en su equipo?' }), 'nexo');
  assert.equal(L.replyOffer({ subject: 'Re: Nexo: que nada se quede pendiente en el equipo de X' }), 'nexo');
  assert.equal(L.replyOffer({ subject: 'Re: ¿Cuánto tiempo pierde entrando a los portales de sus clientes?' }), 'direct');
  assert.equal(L.replyOffer({ subject: 'Re: ToPo-CaSa' }), 'topografia');
  const n = L.trialReply({ from_name: 'info', from_email: 'info@x.com', subject: 'Re: ¿Cómo sabe hoy quién tiene cada tarea en su equipo?' }, { link: 'https://topocasa.vercel.app', phone: '809-555-0000' });
  assert.equal(n.offer, 'nexo'); assert.match(n.body, /^Hola, buenas tardes,/); assert.match(n.body, /Nexo/); assert.match(n.body, /demostraci[oó]n breve/); assert.match(n.body, /809-555-0000/);
  assert.doesNotMatch(n.body, /topocasa|ToPo-CaSa/);
  const d = L.trialReply({ from_name: 'Ana Pérez', subject: 'Re: Direct: las credenciales y el flujo fiscal' }, {});
  assert.equal(d.offer, 'direct'); assert.match(d.body, /^Hola Ana Pérez,/); assert.match(d.body, /606 y 607/);
});
test('parse lee un correo real (mailparser)', async () => {
  const raw = Buffer.from('From: "Werner" <w@agrim.com>\r\nTo: info@casalabs.com.do\r\nSubject: Re: promo\r\nMessage-ID: <abc@x>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nMe interesa\r\n');
  const m = await I.parse(raw);
  assert.equal(m.fromEmail, 'w@agrim.com'); assert.equal(m.messageId, '<abc@x>'); assert.match(m.text, /Me interesa/);
});

// ───────── Flujo completo con base en memoria y buzón simulado ─────────
function mem(seed) {
  const T = { cobros_log: [], cobros_replies: [], cobros_optouts: [], cobros_clients: [], cobros_settings: [], cobros_inbox_state: [], ...seed };
  const from = name => {
    const st = { f: [], op: 'select', patch: null, rows: null, ord: null, lim: null, conf: null, ign: false };
    const api = {
      select(c, o) { if (o && o.count) st.count = true; return api; }, insert(r) { st.op = 'insert'; st.rows = [].concat(r); return api; }, update(p) { st.op = 'update'; st.patch = p; return api; },
      upsert(r, o) { st.op = 'upsert'; st.rows = [].concat(r); st.conf = (o && o.onConflict || '').split(','); st.ign = !!(o && o.ignoreDuplicates); return api; },
      eq(k, v) { st.f.push(r => r[k] === v); return api; }, in(k, vs) { st.f.push(r => vs.includes(r[k])); return api; },
      order(k, o) { st.ord = [k, !(o && o.ascending === false)]; return api; }, limit(x) { st.lim = x; return api; },
      maybeSingle() { st.one = true; return exec(); }, then(a, b) { return exec().then(a, b); },
    };
    async function exec() {
      const tbl = T[name]; let rows;
      if (st.op === 'insert') { rows = st.rows.map(r => ({ id: r.id || `id${tbl.length + 1}`, ...r })); tbl.push(...rows); }
      else if (st.op === 'upsert') {
        rows = [];
        for (const r of st.rows) {
          const ex = tbl.find(x => st.conf.every(k => x[k] === r[k]));
          if (ex) { if (!st.ign) Object.assign(ex, r); } else { const row = { id: `00000000-0000-4000-8000-${String(tbl.length + 1).padStart(12, "0")}`, ...r }; tbl.push(row); rows.push(row); }
        }
      } else { rows = tbl.filter(r => st.f.every(f => f(r))); if (st.op === 'update') rows.forEach(r => Object.assign(r, st.patch)); }
      if (st.ord) rows = [...rows].sort((a, b) => (a[st.ord[0]] > b[st.ord[0]] ? 1 : -1) * (st.ord[1] ? 1 : -1));
      if (st.lim != null) rows = rows.slice(0, st.lim);
      if (st.count) return { count: rows.length, data: null, error: null };
      return st.one ? { data: rows[0] ? { ...rows[0] } : null, error: null } : { data: rows.map(r => ({ ...r })), error: null };
    }
    return api;
  };
  return { T, supabase: { from } };
}

test('scanInbox guarda la respuesta «Me interesa», la deduplica y atender con el enlace de prueba la marca como atendida', async () => {
  const db = mem({ cobros_log: [{ kind: 'promo', recipient: 'werner@agrim.com', tenant_id: 't1', campaign_id: null, created_at: '2026-12-07' }] });
  const sent = [];
  const stub = (m, exports) => { require.cache[require.resolve(m)] = { id: m, filename: m, loaded: true, exports }; };
  stub('../../lib/supabase', db.supabase);
  stub('../../lib/cobros/messaging', { providers: () => ({}), dispatch: async () => null, sendEmail: async (to, s, b, a, h, kind) => { sent.push({ to, s, b, kind }); return { ok: true }; }, inboxAccount: () => ({ prefix: 'COBROS', account: require('../../lib/mail').accountConfig('COBROS') }), ownAddresses: () => new Set(['info@casalabs.com.do']) });
  process.env.COBROS_SMTP_USER = 'info@casalabs.com.do'; process.env.COBROS_SMTP_PASS = 'x'; process.env.MAIL_SMTP_HOST = 'smtp.x'; process.env.MAIL_IMAP_HOST = 'imap.x';
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const mk = (id, from, text, extra = '') => ({ uid: id, raw: Buffer.from(`From: "Werner" <${from}>\r\nTo: info@casalabs.com.do\r\nSubject: Re: ToPo-CaSa\r\nMessage-ID: <m${id}@x>\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`) });
  const fetchNew = async () => ({ validity: '1', maxUid: 3, messages: [mk(1, 'werner@agrim.com', 'Me interesa'), mk(2, 'desconocido@z.com', 'hola'), mk(3, 'werner@agrim.com', 'fuera', 'Auto-Submitted: auto-replied\r\n')] });
  const r = await api.scanInbox({ fetchNew });
  assert.equal(r.saved, 1);
  assert.equal(db.T.cobros_replies.length, 1);
  assert.equal(db.T.cobros_replies[0].class, 'interest');
  assert.equal(db.T.cobros_inbox_state[0].uid, 3);
  await api.scanInbox({ fetchNew });                                   // repetir no duplica
  assert.equal(db.T.cobros_replies.length, 1);
  const ctx = { tenantId: 't1' };
  assert.equal((await api.repliesCount(ctx)).count, db.T.cobros_replies.filter(x => x.status === 'new').length);
  const id = db.T.cobros_replies[0].id;
  await api.saveTrial(ctx, { link: 'https://prueba.test/abc', phone: '' });
  const d = await api.replyDraft(ctx, id);
  assert.match(d.body, /prueba\.test\/abc/);
  await api.sendReply(ctx, id, { subject: d.subject, body: d.body });
  assert.equal(sent[0].to, 'werner@agrim.com'); assert.equal(sent[0].kind, 'reply');   // sale por ventas@
  assert.equal(db.T.cobros_replies[0].status, 'answered');
  assert.equal(db.T.cobros_replies[0].trial_link, 'https://prueba.test/abc');
  assert.equal(db.T.cobros_log.at(-1).kind, 'reply');
});

test('una respuesta pidiendo la baja se agrega a la lista de bajas y no se contesta', async () => {
  const db = mem({ cobros_log: [{ kind: 'promo', recipient: 'x@y.com', tenant_id: 't1', created_at: '2026-12-07' }], cobros_clients: [{ tenant_id: 't1', email: 'x@y.com', opt_in_email: true }] });
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: db.supabase };
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const raw = Buffer.from('From: x@y.com\r\nSubject: Re: promo\r\nMessage-ID: <b1@x>\r\nContent-Type: text/plain\r\n\r\nPor favor dénme de baja\r\n');
  await api.scanInbox({ fetchNew: async () => ({ validity: '1', maxUid: 1, messages: [{ uid: 1, raw }] }) });
  assert.equal(db.T.cobros_optouts[0].email, 'x@y.com');
  assert.equal(db.T.cobros_clients[0].opt_in_email, false);
  assert.equal(db.T.cobros_replies[0].status, 'dismissed');
  await assert.rejects(api.sendReply({ tenantId: 't1' }, db.T.cobros_replies[0].id, { subject: 's', body: 'b' }), /no recibir/);
});

test('respuestas reales: un correo suelto no es respuesta y los rebotes/automáticos se ignoran', () => {
  assert.equal(I.isReply({ subject: 'Re: ToPo-CaSa: sistema de topografía' }), true);
  assert.equal(I.isReply({ subject: 'RV: Nexo', inReplyTo: '' }), true);
  assert.equal(I.isReply({ subject: 'Factura de diciembre', inReplyTo: '<abc@x>' }), true);
  assert.equal(I.isReply({ subject: 'Nexo: ya pueden entrar de nuevo', inReplyTo: '' }), false);
  for (const sub of ['Mail delivery failed: returning message', 'Delivery Status Notification (Failure)', 'Ausente hasta el lunes', 'Mensaje rechazado', 'Respuesta automática: vacaciones'])
    assert.equal(I.classify('hola', sub, {}, 'persona@x.com'), 'auto', sub);
  assert.equal(I.classify('Me interesa, ¿cuánto cuesta?', 'Re: Direct', {}, 'persona@x.com'), 'interest');
});

test('pantalla de Respuestas: filtros (por atender, interesados, atendidas, no interesados, bajas)', () => {
  const ui = require('fs').readFileSync(require('path').join(__dirname, '../../public/cobros/index.html'), 'utf8');
  for (const t of ['Por atender', 'Interesados', 'Atendidas', 'No interesados', 'Bajas', 'id="rep-seg"', 'REPF']) assert.ok(ui.includes(t) || ui.includes(t.replace(/"/g, '\\"')), t);
});

test('scanInbox también lee ventas@ y guarda solo las respuestas a promociones (con «Re:»), sin guardar otros correos', async () => {
  const db = mem({ cobros_log: [{ kind: 'promo', recipient: 'cargotec@x.com', tenant_id: 't1', campaign_id: null, created_at: '2026-12-15' }] });
  const stub = (m, exports) => { require.cache[require.resolve(m)] = { id: m, filename: m, loaded: true, exports }; };
  stub('../../lib/supabase', db.supabase);
  stub('../../lib/cobros/messaging', { providers: () => ({}), dispatch: async () => null, sendEmail: async () => ({ ok: true }), inboxAccount: () => ({ prefix: 'COBROS', account: require('../../lib/mail').accountConfig('COBROS') }), ownAddresses: () => new Set(['info@casalabs.com.do', 'ventas@casalabs.com.do']) });
  Object.assign(process.env, { COBROS_SMTP_USER: 'info@casalabs.com.do', COBROS_SMTP_PASS: 'x', MAIL_SMTP_HOST: 'smtp.x', MAIL_IMAP_HOST: 'imap.x', VENTAS_SMTP_USER: 'ventas@casalabs.com.do', VENTAS_SMTP_PASS: 'y' });
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const mk = (id, subject, text) => ({ uid: id, raw: Buffer.from(`From: "Cargotec" <cargotec@x.com>\r\nTo: ventas@casalabs.com.do\r\nSubject: ${subject}\r\nMessage-ID: <v${id}@x>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`) });
  const users = [];
  const fetchNew = async imap => { users.push(imap.user); return imap.user === 'ventas@casalabs.com.do' ? { validity: '9', maxUid: 2, messages: [mk(1, 'Re: Nexo: seguimiento de pendientes', 'Me interesa, agendemos la reunión'), mk(2, 'Cotización pendiente', 'Adjunto la orden de compra')] } : { validity: '1', maxUid: 0, messages: [] }; };
  const r = await api.scanInbox({ fetchNew });
  assert.deepEqual(users, ['info@casalabs.com.do', 'ventas@casalabs.com.do']);
  assert.equal(r.ventas.saved, 1); assert.equal(db.T.cobros_replies.length, 1); assert.equal(db.T.cobros_replies[0].class, 'interest');
  assert.ok(db.T.cobros_inbox_state.some(x => x.id === 'inbox-ventas'));
  for (const k of ['VENTAS_SMTP_USER', 'VENTAS_SMTP_PASS']) delete process.env[k];
});
