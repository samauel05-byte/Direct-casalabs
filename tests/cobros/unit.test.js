const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../../lib/cobros/logic');
process.env.COBROS_UNSUB_SECRET = 'prueba-secreta-de-baja-1234567890';
const ROOT = path.join(__dirname, '../..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('recordatorios: 3 días antes, 1 día antes, el día y cada 3 días en mora; máximo uno por día', () => {
  const today = '2026-11-23';
  const due = (d) => ({ due_date: d, last_reminder_at: null });
  assert.equal(L.shouldRemindToday(due('2026-11-26'), today), true);   // -3
  assert.equal(L.shouldRemindToday(due('2026-11-24'), today), true);   // -1
  assert.equal(L.shouldRemindToday(due('2026-11-23'), today), true);   // hoy
  assert.equal(L.shouldRemindToday(due('2026-11-25'), today), false);  // 2 días antes: no toca
  assert.equal(L.shouldRemindToday(due('2026-11-20'), today), true);   // 3 de mora
  assert.equal(L.shouldRemindToday(due('2026-11-17'), today), true);   // 6 de mora
  assert.equal(L.shouldRemindToday(due('2026-11-21'), today), false);  // 2 de mora
  assert.equal(L.shouldRemindToday({ due_date: '2026-11-23', last_reminder_at: '2026-11-23T15:00:00Z' }, today), false); // ya avisado hoy
});

test('totales: RD$ y US$ separados, vencido incluye pendientes con fecha pasada, cobrado solo del mes', () => {
  const today = '2026-11-23';
  const t = L.totals([
    { amount: 1000, currency: 'DOP', status: 'pending', due_date: '2026-12-01' },
    { amount: 500, currency: 'DOP', status: 'pending', due_date: '2026-11-10' },
    { amount: 250, currency: 'DOP', status: 'overdue', due_date: '2026-11-01' },
    { amount: 100, currency: 'USD', status: 'pending', due_date: '2026-11-30' },
    { amount: 80, currency: 'USD', status: 'paid', due_date: '2026-11-05', paid_at: '2026-11-10T16:00:00Z' },
    { amount: 999, currency: 'USD', status: 'paid', due_date: '2026-10-05', paid_at: '2026-10-10T16:00:00Z' },
  ], today);
  assert.deepEqual(t.DOP, { receivable: 1750, overdue: 750, paid: 0, paidTotal: 0 });
  assert.deepEqual(t.USD, { receivable: 100, overdue: 0, paid: 80, paidTotal: 1079 });
});

test('variables de la promoción y mensaje de recordatorio', () => {
  process.env.BUSINESS_NAME = 'Casa Labs';
  assert.equal(L.fillVars('Hola {{nombre}} de {{ empresa }} — {{negocio}}', { name: 'Ana', company: 'Garbo' }), 'Hola Ana de Garbo — Casa Labs');
  const m = L.reminderMessage({ concept: 'Hosting', amount: 1500, currency: 'DOP', due_date: '2026-11-20', payment_link: 'https://pago.example/x' }, { name: 'Ana' }, -3);
  assert.match(m.subject, /vencido/i);
  assert.match(m.body, /3 día\(s\) de atraso/);
  assert.match(m.body, /https:\/\/pago\.example\/x/);
  assert.match(m.body, /RD\$/);
  assert.match(L.money(10, 'USD'), /US\$/);
  assert.deepEqual(L.parseTags(' Web, web ,Mantenimiento,, '), ['web', 'mantenimiento']);
});

test('envío sin credenciales falla de forma controlada y respeta el consentimiento', async () => {
  const logged = [];
  const stub = { from: () => ({ insert: async row => { logged.push(row); return { error: null }; } }) };
  require.cache[require.resolve('../../lib/supabase')] = { id: 'x', filename: 'x', loaded: true, exports: stub };
  delete require.cache[require.resolve('../../lib/cobros/messaging')];
  for (const k of ['COBROS_SMTP_USER', 'COBROS_SMTP_PASS', 'MAIL_SMTP_HOST', 'MAIL_SMTP_USER', 'MAIL_SMTP_PASS', 'LICENSE_SMTP_HOST', 'LICENSE_SMTP_USER', 'LICENSE_SMTP_PASS', 'MONITOR_SMTP_HOST', 'MONITOR_SMTP_USER', 'MONITOR_SMTP_PASS', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM']) delete process.env[k];
  const { dispatch } = require('../../lib/cobros/messaging');
  const client = { id: 'c1', email: 'a@b.co', phone: '+18095551234', opt_in_email: true, opt_in_whatsapp: false };
  const r = await dispatch({ tenantId: 't', channel: 'email', kind: 'promo', client, subject: 's', body: 'b' });
  assert.equal(r.ok, false); assert.match(r.error, /correo de Cobros/);
  assert.equal(logged.length, 1); assert.equal(logged[0].status, 'failed'); assert.ok(logged[0].error);
  const none = await dispatch({ tenantId: 't', channel: 'whatsapp', kind: 'promo', client, subject: 's', body: 'b' });
  assert.equal(none, null);                 // no aceptó WhatsApp: no se envía
  assert.equal(logged.length, 1);           // y no se registra
});

test('la API de Cobros exige access_cobros (sin atajo para admin) y el cron exige secreto', async () => {
  let session = null;
  require.cache[require.resolve('../../lib/auth')] = { id: 'a', filename: 'a', loaded: true, exports: { authenticate: async () => session } };
  delete require.cache[require.resolve('../../api/cobros')];
  const handler = require('../../api/cobros');
  const call = async (route, method = 'GET', headers = {}) => {
    const out = {}; const res = { setHeader() {}, status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } };
    await handler({ method, query: { route }, headers, body: {} }, res); return out;
  };
  assert.equal((await call('dashboard')).code, 401);
  session = { userId: 'u', role: 'admin', access_cobros: false, tenantId: 't' };
  assert.equal((await call('dashboard')).code, 403);
  assert.equal((await call('nada')).code, 404);
  process.env.CRON_SECRET = 'x'.repeat(24);
  assert.equal((await call('cron')).code, 401);
  assert.equal((await call('cron', 'GET', { authorization: 'Bearer wrong' })).code, 401);
});

test('integración con Direct: tarjeta en «Otros accesos», permiso por usuario, ruta y cron', () => {
  const html = read('public/index.html');
  assert.match(html, /keys:\['digisign','gdmail','nexo','cobros'\]/);
  assert.match(html, /if \(currentUser\?\.access_cobros\) allowed\.push\('cobros'\)/);
  assert.match(html, /id="u-access-cobros"/);
  assert.match(html, /cobros:openCobros/);
  assert.match(html, /cobros-ready/);
  assert.match(html, /key==='cobros'\?'Clientes y avisos':'606\/607 · IT-1'/); // la tarjeta no hereda la etiqueta de CAMI
  assert.match(read('api/users/index.js'), /access_cobros: access_cobros === true/);
  assert.match(read('api/users/[id].js'), /update\.access_cobros/);
  assert.match(read('lib/auth.js'), /access_cobros: profile\.access_cobros === true/);
  assert.match(read('api/auth/login.js'), /access_cobros/);
  const v = JSON.parse(read('vercel.json'));
  assert.ok(v.rewrites.some(r => r.source === '/api/cobros/:path*'));
  for (const n of [1, 2, 3]) assert.ok(v.crons.some(c => c.path === `/api/cobros/cron?slot=${n}`), `corrida ${n} del cron`);   // 8:00, 13:00 y 18:00 de RD
  const sql = read('supabase/migrations/202611230001_cobros.sql');
  for (const t of ['cobros_clients', 'cobros_invoices', 'cobros_campaigns', 'cobros_log']) assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`));
  assert.match(sql, /'camila@direct\.local'/);
  assert.match(sql, /check \(currency in \('DOP','USD'\)\)/);
});

test('PayPal: RD$ se factura en US$ con la tasa; sin tasa o sin correo se rechaza; devuelve el enlace del pagador', async () => {
  const calls = [];
  const stub = {
    hasCredentials: () => true,
    api: async (p, init = {}) => {
      calls.push({ p, body: init.body ? JSON.parse(init.body) : null });
      if (p.endsWith('generate-next-invoice-number')) return { invoice_number: '0001' };
      if (p === '/v2/invoicing/invoices') return { href: 'https://api-m.paypal.com/v2/invoicing/invoices/INV2-AAA' };
      if (p.endsWith('/send')) return { href: 'https://www.paypal.com/invoice/p/#INV2-AAA' };
      return { status: 'PAID' };
    },
  };
  require.cache[require.resolve('../../lib/paypal')] = { id: 'p', filename: 'p', loaded: true, exports: stub };
  delete require.cache[require.resolve('../../lib/cobros/paypal')];
  const pp = require('../../lib/cobros/paypal');
  const inv = { concept: 'Hosting', amount: 6050, currency: 'DOP', due_date: '2026-12-01' };
  const client = { name: 'Ana', email: 'ana@x.co' };
  assert.equal(pp.toUsd(6050, 60.5), 100);
  await assert.rejects(() => pp.createInvoiceLink(inv, client, ''), /tasa/);
  await assert.rejects(() => pp.createInvoiceLink(inv, { name: 'Ana' }, 60.5), /correo/);
  const r = await pp.createInvoiceLink(inv, client, 60.5);
  assert.equal(r.id, 'INV2-AAA'); assert.equal(r.url, 'https://www.paypal.com/invoice/p/#INV2-AAA'); assert.equal(r.usd, 100); assert.equal(r.rate, 60.5);
  const created = calls.find(c => c.p === '/v2/invoicing/invoices').body;
  assert.equal(created.detail.currency_code, 'USD');
  assert.equal(created.items[0].unit_amount.value, '100.00');
  assert.equal(created.primary_recipients[0].billing_info.email_address, 'ana@x.co');
  const send = calls.find(c => c.p.endsWith('/send')).body;
  assert.equal(send.send_to_recipient, false);           // PayPal no escribe al cliente: lo hace Cobros
  const usd = await pp.createInvoiceLink({ ...inv, currency: 'USD', amount: 50 }, client);
  assert.equal(usd.usd, 50); assert.equal(usd.rate, null);
  assert.equal(await pp.invoiceState('INV2-AAA'), 'paid');
  stub.hasCredentials = () => false;
  await assert.rejects(() => pp.createInvoiceLink(inv, client, 60.5), /PayPal no está configurado/);
});

test('comprobante de pago: contenido, número estable y aviso de que no es fiscal; cobrar lo envía una sola vez', async () => {
  process.env.BUSINESS_NAME = 'Casa Labs';
  const inv = { id: '12345678-aaaa-bbbb-cccc-1234567890ab', concept: 'Hosting', amount: 6050, currency: 'DOP', paid_at: '2026-11-23T16:00:00Z', paypal_usd_amount: 100, paypal_rate: 60.5 };
  const m = L.receiptMessage(inv, { name: 'Ana' });
  assert.equal(L.receiptNumber(inv), 'REC-12345678');
  assert.match(m.subject, /Comprobante de pago REC-12345678/);
  assert.match(m.body, /RD\$/); assert.match(m.body, /US\$/); assert.match(m.body, /no sustituye un comprobante fiscal/);

  // Flujo completo con base y mensajería simuladas
  const rows = { inv: { id: 'i1', tenant_id: 't', client_id: 'c1', status: 'pending', concept: 'Hosting', amount: 100, currency: 'USD', due_date: '2026-12-01', receipt_sent_at: null }, updates: [], sends: [] };
  const client = { id: 'c1', name: 'Ana', email: 'a@x.co', phone: null, opt_in_email: true, opt_in_whatsapp: false };
  const chain = (table) => { const q = { _t: table, _u: null };
    q.select = () => q; q.eq = () => q; q.maybeSingle = async () => ({ data: table === 'cobros_invoices' ? { ...rows.inv } : client, error: null });
    q.update = u => { q._u = u; return q; }; q.then = (res) => { if (q._u) { rows.updates.push(q._u); Object.assign(rows.inv, q._u); } res({ data: null, error: null }); };
    return q; };
  require.cache[require.resolve('../../lib/supabase')] = { id: 'x', filename: 'x', loaded: true, exports: { from: chain } };
  require.cache[require.resolve('../../lib/cobros/messaging')] = { id: 'm', filename: 'm', loaded: true, exports: { providers: () => ({}), dispatch: async o => { rows.sends.push(o); return o.channel === 'email' ? { ok: true } : null; } } };
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const r1 = await api.markPaid({ tenantId: 't' }, '11111111-1111-4111-8111-111111111111');
  assert.match(r1.message, /marcado como pagado/); assert.match(r1.message, /Comprobante de pago enviado/);
  assert.equal(rows.sends.length >= 1 && rows.sends[0].kind, 'receipt');
  assert.ok(rows.updates.some(u => u.status === 'paid')); assert.ok(rows.updates.some(u => u.receipt_sent_at));
  const before = rows.sends.length;
  rows.inv.status = 'pending'; // simula un segundo cobro del mismo registro ya con comprobante
  await api.markPaid({ tenantId: 't' }, '11111111-1111-4111-8111-111111111111');
  assert.equal(rows.sends.length, before);               // receipt_sent_at impide el doble envío
});

test('integración: botones de PayPal y comprobante en la pantalla, migraciones y ruta', () => {
  const ui = read('public/cobros/index.html');
  assert.match(ui, /data-pplink/); assert.match(ui, /data-ppcheck/); assert.match(ui, /name="paypal"/); assert.match(ui, /Comprobante/);
  assert.match(read('api/cobros.js'), /paypal-check/);
  assert.match(read('supabase/migrations/202611240001_cobros_paypal.sql'), /paypal_invoice_id/);
  assert.match(read('supabase/migrations/202611240002_cobros_recibos.sql'), /receipt_sent_at/);
  assert.match(read('supabase/migrations/202611240002_cobros_recibos.sql'), /'receipt'/);
});

test('días de aviso por cobro: lista elegida, por defecto 3 y 1, el vencimiento y la mora siguen igual', () => {
  const today = '2026-11-23';
  const inv = (due, days) => ({ due_date: due, last_reminder_at: null, remind_days: days });
  assert.deepEqual(L.parseDays('7, 3,1'), [7, 3, 1]);
  assert.deepEqual(L.parseDays('1;7 7'), [7, 1]);
  assert.equal(L.parseDays(''), null);
  assert.equal(L.parseDays(undefined), null);
  for (const bad of ['0', '61', 'a', '2.5', '1,2,3,4,5,6,7']) assert.throws(() => L.parseDays(bad), /días|Máximo/);
  assert.equal(L.shouldRemindToday(inv('2026-11-30', [7, 2]), today), true);   // 7 días antes
  assert.equal(L.shouldRemindToday(inv('2026-11-25', [7, 2]), today), true);   // 2 días antes
  assert.equal(L.shouldRemindToday(inv('2026-11-26', [7, 2]), today), false);  // 3 ya no avisa si se eligió otra lista
  assert.equal(L.shouldRemindToday(inv('2026-11-26', null), today), true);     // por defecto: 3
  assert.equal(L.shouldRemindToday(inv('2026-11-24', null), today), true);     // por defecto: 1
  assert.equal(L.shouldRemindToday(inv('2026-11-23', [7]), today), true);      // el día del vencimiento siempre
  assert.equal(L.shouldRemindToday(inv('2026-11-20', [7]), today), true);      // mora: cada 3 días
  const ui = read('public/cobros/index.html');
  assert.match(ui, /data-ndays/);
  assert.match(read('api/cobros.js'), /notice-days/);
});

test('avisos por cantidad: «N desde D» reparte los días; tasa automática con margen y redondeo hacia arriba', async () => {
  assert.deepEqual(L.spreadDays(2, 3), [3, 1]);          // valores por defecto = 3 y 1 antes
  assert.deepEqual(L.spreadDays(3, 9), [9, 5, 1]);
  assert.deepEqual(L.spreadDays(1, 7), [7]);
  assert.deepEqual(L.spreadDays(6, 3), [3, 2, 1]);       // no más avisos que días disponibles
  assert.deepEqual(L.parseSchedule('3 desde 9'), [9, 5, 1]);
  assert.deepEqual(L.parseSchedule('7, 3, 1'), [7, 3, 1]);
  assert.equal(L.parseSchedule(''), null);
  assert.throws(() => L.parseSchedule('9 desde 5'), /1 a 6 avisos/);
  const fx = require('../../lib/cobros/fx');
  assert.equal(fx.withMarkup(60.039, 0), 60.04);
  assert.equal(fx.withMarkup(60, 1.5), 60.9);
  delete process.env.COBROS_RATE_MARKUP_PCT;
  const ok = await fx.getRate(async () => ({ ok: true, json: async () => ({ rates: { DOP: 60.03921 }, time_last_update_utc: 'hoy' }) }));
  assert.equal(ok.rate, 60.04); assert.equal(ok.source, 'open.er-api.com');
  process.env.COBROS_RATE_MARKUP_PCT = '2';             // cambia el margen: se recalcula (la caché no lo ignora)
  const mk = await fx.getRate(async () => ({ ok: true, json: async () => ({ rates: { DOP: 60 } }) }));
  assert.equal(mk.rate, 61.2);
  delete process.env.COBROS_RATE_MARKUP_PCT;
  process.env.COBROS_RATE_MARKUP_PCT = '3';
  await assert.rejects(() => fx.getRate(async () => { throw new Error('red'); }), /escríbela a mano/);
  delete process.env.COBROS_RATE_MARKUP_PCT;
  const ui = read('public/cobros/index.html');
  assert.match(read('api/cobros.js'), /\^fx\$/);
});

test('cotizaciones y factura: líneas sin ITBIS, numeración, PDF válido y envío con adjunto', async () => {
  assert.throws(() => L.cleanItems([]), /al menos una línea/);
  assert.throws(() => L.cleanItems([{ desc: '', qty: 1, price: 5 }]), /descripción/);
  assert.throws(() => L.cleanItems([{ desc: 'x', qty: 0, price: 5 }]), /cantidad/);
  assert.throws(() => L.cleanItems([{ desc: 'x', qty: 1, price: -1 }]), /negativo/);
  const items = L.cleanItems([{ desc: 'Diseño web', qty: 1, price: 25000 }, { desc: 'Hosting', qty: '2', price: '3500.505' }, { desc: '', qty: '', price: '' }]);
  assert.equal(items.length, 2);
  assert.equal(L.itemsTotal(items), 32001.02);              // suma de líneas (precio 3500.505 → 3500.51), sin ITBIS
  assert.equal(L.docNumber('COT', 7), 'COT-0007'); assert.equal(L.docNumber('FAC', 123), 'FAC-0123');

  const docs = require('../../lib/cobros/docs');
  const pdf = await docs.buildPdf({ kind: 'FACTURA', number: 'FAC-0001', date: '2026-11-23', extra: 'Vence: 30/11/2026', client: { name: 'Ana Ñandú' }, items, currency: 'USD', total: 32001.02, notes: ['Gracias — «ok» ✓'],
    payment: { paid: true, method: 'PayPal', txId: 'INV2-X', amountLabel: 'US$32,001.02', currency: 'USD', paidDate: '2026-11-23', ref: 'Factura FAC-0001' } });
  assert.equal(pdf.slice(0, 5).toString(), '%PDF-');          // el símbolo ✓ (fuera de WinAnsi) no tumba la generación
  assert.ok((pdf.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length >= 2, 'lleva el logo y la firma de CaSa Labs');
  const cot = await docs.buildPdf({ kind: 'COTIZACIÓN', number: 'COT-0001', date: '2026-11-23', validUntil: '2026-11-30', client: { name: 'Ana' }, items, currency: 'DOP', total: 32001.02 });
  assert.equal(cot.slice(0, 5).toString(), '%PDF-');
  const many = L.cleanItems(Array.from({ length: 40 }, (_, i) => ({ desc: 'Línea ' + i + ' con un texto largo para que ocupe varias líneas dentro de la celda de la tabla de detalle', qty: 1, price: 10 })));
  const multi = await docs.buildPdf({ kind: 'FACTURA', number: 'FAC-0002', date: '2026-11-23', client: { name: 'Ana' }, items: many, currency: 'DOP', total: 400 });
  const { PDFDocument } = require('pdf-lib');
  assert.ok((await PDFDocument.load(multi)).getPageCount() >= 2, 'una factura larga pasa a una segunda página');
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);

  // Envío de la factura: por correo, con el PDF adjunto, número asignado una sola vez y registro del envío
  const state = { inv: { id: 'i1', tenant_id: 't', client_id: 'c1', concept: 'Hosting', amount: 100, currency: 'USD', due_date: '2026-12-01', status: 'pending', created_at: '2026-11-23T10:00:00Z', factura_seq: null, items: null, payment_link: 'https://pago.example/x' }, sends: [], updates: [] };
  const client = { id: 'c1', name: 'Ana', email: 'a@x.co', phone: null, opt_in_email: true, opt_in_whatsapp: false };
  const q = table => { const o = { _u: null }; const self = o;
    o.select = () => o; o.eq = () => o; o.is = () => o; o.not = () => o; o.order = () => o; o.limit = () => o;
    o.single = async () => ({ data: { ...state.inv, ...(o._u || {}) }, error: null });
    o.maybeSingle = async () => ({ data: table === 'cobros_invoices' ? { ...state.inv } : client, error: null });
    o.update = u => { o._u = u; Object.assign(state.inv, u); state.updates.push(u); return o; };
    o.then = res => res({ data: table === 'cobros_invoices' ? [{ factura_seq: state.inv.factura_seq }] : null, error: null });
    return self; };
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: { from: q } };
  require.cache[require.resolve('../../lib/cobros/messaging')] = { id: 'm', filename: 'm', loaded: true, exports: { providers: () => ({}), dispatch: async o => { state.sends.push(o); return { ok: true }; } } };
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const r = await api.facturar({ tenantId: 't' }, '11111111-1111-4111-8111-111111111111');
  assert.equal(r.sent, true); assert.equal(r.number, 'FAC-0001');
  const s = state.sends[0];
  assert.equal(s.kind, 'factura'); assert.equal(s.channel, 'email');
  assert.equal(s.attachments[0].filename, 'FAC-0001.pdf'); assert.equal(s.attachments[0].content.slice(0, 5).toString(), '%PDF-');
  assert.match(s.body, /https:\/\/pago\.example\/x/);
  assert.ok(state.updates.some(u => u.factura_sent_at));
  const pdfOnly = await api.facturaPdf({ tenantId: 't' }, '11111111-1111-4111-8111-111111111111');
  assert.equal(pdfOnly.filename, 'FAC-0001.pdf');            // el número ya asignado no cambia
  assert.equal(Buffer.from(pdfOnly.base64, 'base64').slice(0, 5).toString(), '%PDF-');
});

test('integración: pestaña Cotizaciones, botones de factura, rutas y migración (sin ITBIS)', () => {
  const ui = read('public/cobros/index.html');
  assert.match(ui, /\['cotizaciones','📝 Cotizaciones'\]/); assert.match(ui, /data-fact/); assert.match(ui, /data-qconv/); assert.match(ui, /data-fpdf/);
  assert.doesNotMatch(ui, /name="itbis"|ITBIS \(18/i);           // este sistema no maneja ITBIS
  const a = read('api/cobros.js');
  for (const r of ['quotes\\\\/', 'factura', 'pdf']) assert.ok(a.includes(r.replace(/\\\\/g, '\\')), r);
  const sql = read('supabase/migrations/202611250002_cobros_cotizaciones.sql');
  assert.match(sql, /cobros_quotes/); assert.match(sql, /factura_seq/); assert.match(sql, /'quote','factura'/);
  assert.match(read('lib/mail.js'), /attachments/);
});

test('lista de correos pegada: se limpia, respeta bajas y clientes sin consentimiento, solo correo, y personaliza', async () => {
  const n = L.normalizeRecipients([{ email: ' Ana@Empresa.com ', name: 'Ana' }, { email: 'ana@empresa.com' }, { email: 'malo@' }, { email: 'sin-arroba' }, { email: 'luis@otra.co', name: 'Luis' }, { email: 'baja@x.com' }, { email: '' }]);
  assert.deepEqual(n.valid.map(r => r.email), ['ana@empresa.com', 'luis@otra.co', 'baja@x.com']);
  assert.equal(n.invalid, 2); assert.equal(n.duplicates, 1);
  assert.equal(L.fillVars('Hola {{nombre}}, somos {{negocio}}', { name: '' }), 'Hola, somos ' + L.businessName());   // sin nombre no queda «Hola ,»

  const sent = [], tables = {};
  const data = { cobros_optouts: [{ email: 'baja@x.com' }], cobros_clients: [{ email: 'luis@otra.co', opt_in_email: false }] };
  const q = table => { const o = {}; ['select', 'eq', 'in', 'gte', 'contains', 'order', 'limit'].forEach(k => { o[k] = () => o; });
    o.insert = row => { tables[table] = row; return o; }; o.update = () => o; o.single = async () => ({ data: { id: 'camp1' }, error: null });
    o.then = res => res({ data: data[table] || [], error: null }); return o; };
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: { from: q } };
  require.cache[require.resolve('../../lib/cobros/messaging')] = { id: 'm', filename: 'm', loaded: true, exports: { providers: () => ({}), dispatch: async o => { sent.push(o); return { ok: true }; } } };
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const emails = [{ email: 'ana@empresa.com', name: 'Ana' }, { email: 'ANA@empresa.com' }, { email: 'luis@otra.co', name: 'Luis' }, { email: 'baja@x.com' }, { email: 'roto@' }];
  const base = { name: 'Oferta', subject: 'Hola', body: 'Hola {{nombre}}, te ofrecemos páginas web.', confirm: true, audience: 'list', emails };
  await assert.rejects(() => api.sendCampaign({ tenantId: 't' }, { ...base, channel: 'whatsapp' }), /solo admite el canal Correo/);
  await assert.rejects(() => api.sendCampaign({ tenantId: 't' }, { ...base, channel: 'email', confirm: false }), /Confirma/);
  const r = await api.sendCampaign({ tenantId: 't' }, { ...base, channel: 'email' });
  assert.deepEqual(sent.map(s => s.client.email), ['ana@empresa.com']);          // fuera: repetido, inválido, baja y cliente sin consentimiento
  assert.equal(sent[0].kind, 'promo'); assert.equal(sent[0].channel, 'email');
  assert.match(sent[0].body, /^Hola Ana, te ofrecemos/); assert.match(sent[0].body, /darte de baja aquí: https:\/\/app\.casalabs\.com\.do\/baja\?t=/);
  assert.match(sent[0].headers['List-Unsubscribe'], /api\/cobros\/unsubscribe\?t=/); assert.equal(sent[0].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.deepEqual(r.skipped, { invalid: 1, duplicates: 1, optout: 2, recent: 0 });
  assert.equal(r.sent, 1);
  const ui = read('public/cobros/index.html');
  assert.match(ui, /id="list-text"/); assert.match(ui, /id="list-file"/); assert.match(ui, /__list/); assert.match(ui, /data-obdel/);
  assert.match(read('api/cobros.js'), /optouts/);
  assert.match(read('supabase/migrations/202611250003_cobros_bajas.sql'), /cobros_optouts/);
});

test('baja automática: token firmado a prueba de manipulación, página pública sin sesión, y registro de la baja', async () => {
  const unsub = require('../../lib/cobros/unsub');
  const tok = unsub.sign('tenant-1', ' Ana@Empresa.com ');
  assert.deepEqual(unsub.verify(tok), { tenantId: 'tenant-1', email: 'ana@empresa.com' });
  const [payload, sig] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ t: 'tenant-1', e: 'otro@x.com' })).toString('base64url') + '.' + sig;
  assert.equal(unsub.verify(forged), null);                                 // no se puede dar de baja a otro cambiando el correo
  assert.equal(unsub.verify(payload + '.' + sig.slice(0, -2) + 'xx'), null);
  assert.equal(unsub.verify('basura'), null); assert.equal(unsub.verify(''), null);
  assert.equal(unsub.maskEmail('ana@empresa.com'), 'an*@empresa.com');
  assert.match(unsub.pageLink(tok), /^https:\/\/app\.casalabs\.com\.do\/baja\?t=/);

  const calls = [];
  const q = table => { const o = {}; ['select', 'eq', 'in', 'order', 'limit'].forEach(k => { o[k] = () => o; });
    o.upsert = (rows, opt) => { calls.push({ table, op: 'upsert', rows, opt }); return o; };
    o.update = u => { calls.push({ table, op: 'update', u }); return o; };
    o.then = res => res({ data: [], error: null }); return o; };
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: { from: q } };
  require.cache[require.resolve('../../lib/auth')] = { id: 'a', filename: 'a', loaded: true, exports: { authenticate: async () => null } };   // nadie con sesión
  require.cache[require.resolve('../../lib/rate-limit')] = { id: 'r', filename: 'r', loaded: true, exports: { allow: async () => true } };
  delete require.cache[require.resolve('../../lib/cobros/api')]; delete require.cache[require.resolve('../../api/cobros')];
  const handler = require('../../api/cobros');
  const call = async (method, query, body) => { const out = {}; const res = { setHeader() {}, status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } };
    await handler({ method, query: { route: 'unsubscribe', ...query }, headers: {}, body: body || {} }, res); return out; };

  const info = await call('GET', { t: tok });
  assert.equal(info.code || 200, 200); assert.equal(info.body.email, 'an*@empresa.com');
  assert.equal(calls.length, 0);                                            // mirar el enlace NO da de baja (los filtros de correo lo abren)
  assert.equal((await call('GET', { t: 'x.y' })).code, 400);
  assert.equal((await call('POST', { t: forged })).code, 400);
  const done = await call('POST', { t: tok }, 'List-Unsubscribe=One-Click');
  assert.equal(done.code || 200, 200); assert.match(done.body.message, /no recibirás más/i);
  const up = calls.find(c => c.op === 'upsert');
  assert.equal(up.table, 'cobros_optouts'); assert.deepEqual(up.rows, [{ tenant_id: 'tenant-1', email: 'ana@empresa.com' }]);
  assert.ok(calls.some(c => c.table === 'cobros_clients' && c.u && c.u.opt_in_email === false));   // y si es cliente, se apaga su correo

  assert.match(read('vercel.json'), /"\/baja"/);
  const page = read('public/baja.html');
  assert.match(page, /method:'POST'/); assert.match(page, /noindex/);
});

test('correo propio de Cobros: mismo servidor SMTP, otro usuario; NUNCA cae al buzón compartido', async () => {
  const mail = require('../../lib/mail');
  const shared = { MONITOR_SMTP_HOST: 'smtp.gdlinea.com', MONITOR_SMTP_PORT: '465', MONITOR_SMTP_USER: 'soporte@saveconsult.net', MONITOR_SMTP_PASS: 'clave-compartida', MAIL_IMAP_HOST: 'mail.gdlinea.com' };

  // Solo existe el buzón compartido: Cobros NO está listo (no puede usar soporte@)
  const sinPropio = mail.accountConfig('COBROS', shared);
  assert.equal(sinPropio.smtp.ok, false); assert.equal(sinPropio.smtp.user, ''); assert.equal(sinPropio.imap, null);
  assert.equal(mail.accountConfig('COBROS', { ...shared, COBROS_SMTP_USER: 'cobros@saveconsult.net' }).smtp.ok, false);   // falta la clave

  // Con usuario y clave propios: hereda servidor y puerto, usa su usuario, nombre visible y copia en Enviados
  const e = { ...shared, COBROS_SMTP_USER: 'cobros@casalabs.com.do', COBROS_SMTP_PASS: 'clave-cobros', BUSINESS_NAME: 'CaSa Labs' };
  const c = mail.accountConfig('COBROS', e);
  assert.equal(c.smtp.ok, true);
  assert.deepEqual([c.smtp.host, c.smtp.port, c.smtp.user, c.smtp.pass], ['smtp.gdlinea.com', 465, 'cobros@casalabs.com.do', 'clave-cobros']);
  assert.deepEqual(c.from, { name: 'CaSa Labs', address: 'cobros@casalabs.com.do' });
  assert.deepEqual([c.imap.host, c.imap.user, c.imap.pass], ['mail.gdlinea.com', 'cobros@casalabs.com.do', 'clave-cobros']);
  const o = mail.accountConfig('COBROS', { ...e, COBROS_SMTP_HOST: 'otro.host', COBROS_SMTP_PORT: '587', COBROS_FROM_NAME: 'Cobros CaSa', COBROS_IMAP_USER: 'imap@x.com', COBROS_IMAP_PASS: 'ip' });
  assert.deepEqual([o.smtp.host, o.smtp.port, o.from.name, o.imap.user, o.imap.pass], ['otro.host', 587, 'Cobros CaSa', 'imap@x.com', 'ip']);

  // El buzón compartido (licencias, Monitor) sigue igual y no se ve afectado
  const comp = mail.config(shared);
  assert.equal(comp.smtp.user, 'soporte@saveconsult.net');

  // Envío real de Cobros: autentica con su usuario, no con el compartido
  const nodemailer = require('nodemailer'); const orig = nodemailer.createTransport; const seen = [];
  nodemailer.createTransport = opts => { seen.push(opts); return { sendMail: async m => { seen.push(m); } }; };
  Object.assign(process.env, e);
  try {
    delete require.cache[require.resolve('../../lib/cobros/messaging')];
    const { sendEmail, providers } = require('../../lib/cobros/messaging');
    assert.equal(providers().email, true);
    const r = await sendEmail('cliente@x.co', 'Asunto', 'Texto');
    assert.equal(r.ok, true);
    assert.equal(seen[0].auth.user, 'cobros@casalabs.com.do'); assert.equal(seen[0].auth.pass, 'clave-cobros'); assert.equal(seen[0].host, 'smtp.gdlinea.com');
    assert.deepEqual(seen[1].from, { name: 'CaSa Labs', address: 'cobros@casalabs.com.do' });
    // Sin cuenta propia (aunque exista la compartida): falla de forma controlada y sin conectarse a nada
    delete process.env.COBROS_SMTP_USER; delete process.env.COBROS_SMTP_PASS; seen.length = 0;
    assert.equal(providers().email, false);
    const f = await sendEmail('cliente@x.co', 'Asunto', 'Texto');
    assert.equal(f.ok, false); assert.match(f.error, /COBROS_SMTP_USER/); assert.equal(seen.length, 0);
  } finally {
    nodemailer.createTransport = orig;
    for (const k of Object.keys(e)) delete process.env[k];
  }
});


test('PayPal 403: el mensaje explica que falta activar Invoicing y dónde', async () => {
  const stub = { hasCredentials: () => true, api: async () => { throw new Error('PayPal 403: Authorization failed due to insufficient permissions.'); } };
  require.cache[require.resolve('../../lib/paypal')] = { id: 'p', filename: 'p', loaded: true, exports: stub };
  delete require.cache[require.resolve('../../lib/cobros/paypal')];
  const pp = require('../../lib/cobros/paypal');
  const inv = { concept: 'Hosting', amount: 100, currency: 'USD', due_date: '2026-12-01' };
  await assert.rejects(() => pp.createInvoiceLink(inv, { name: 'Ana', email: 'a@x.co' }), e => /Invoicing/.test(e.message) && /Features/.test(e.message) && /403/.test(e.message));
  await assert.rejects(() => pp.invoiceState('INV2-X'), /Invoicing/);
  assert.match(pp.friendly(new Error('PayPal: no se pudo autenticar')).message, /credenciales/);
  assert.equal(pp.friendly(new Error('otra cosa')).message, 'otra cosa');
});

test('calendario de avisos: días exactos, varios correos por día en las 3 corridas, y la mora opcional', () => {
  const today = '2026-12-05';
  const inv = (o = {}) => ({ due_date: '2026-12-10', last_reminder_at: null, remind_dates: ['2026-12-05', '2026-12-06', '2026-12-07'], remind_per_day: 1, remind_overdue: true, ...o });
  // solo los días marcados (el 5, el 6 y el 7); ni el 8 ni el día del vencimiento avisan si no se marcaron
  assert.equal(L.shouldRemindToday(inv(), '2026-12-05'), true);
  assert.equal(L.shouldRemindToday(inv(), '2026-12-06'), true);
  assert.equal(L.shouldRemindToday(inv(), '2026-12-08'), false);
  assert.equal(L.shouldRemindToday(inv(), '2026-12-10'), false);
  assert.equal(L.shouldRemindToday(inv({ remind_dates: ['2026-12-10'] }), '2026-12-10'), true);          // marcando el vencimiento, avisa
  // mora: cada 3 días si se dejó marcado; nada si se desmarcó
  assert.equal(L.shouldRemindToday(inv(), '2026-12-13'), true);
  assert.equal(L.shouldRemindToday(inv(), '2026-12-12'), false);
  assert.equal(L.shouldRemindToday(inv({ remind_overdue: false }), '2026-12-13'), false);
  // correos por día: N correos usan las N primeras corridas del día (1: 8:00, 2: 13:00, 3: 18:00)
  const per = n => inv({ remind_per_day: n });
  assert.deepEqual([1, 2, 3].map(s => L.shouldRemindToday(per(1), today, s)), [true, false, false]);
  assert.deepEqual([1, 2, 3].map(s => L.shouldRemindToday(per(2), today, s)), [true, true, false]);
  assert.deepEqual([1, 2, 3].map(s => L.shouldRemindToday(per(3), today, s)), [true, true, true]);
  // no repite una corrida ya hecha: tras el 1.º correo del día solo toca el 2.º
  const first = per(3); first.last_reminder_day = today; first.reminders_today = 1;
  assert.deepEqual([1, 2, 3].map(s => L.shouldRemindToday(first, today, s)), [false, true, true]);
  const two = per(3); two.last_reminder_day = today; two.reminders_today = 3;
  assert.deepEqual([1, 2, 3].map(s => L.shouldRemindToday(two, today, s)), [false, false, false]);
  assert.equal(L.shouldRemindToday({ ...per(3), last_reminder_day: '2026-12-04', reminders_today: 3 }, today, 1), true);   // otro día: se reinicia
  // sin calendario sigue la regla anterior (3 y 1 antes, vencimiento y mora)
  assert.equal(L.shouldRemindToday({ due_date: '2026-12-08', remind_dates: null }, today), true);
  assert.equal(L.shouldRemindToday({ due_date: '2026-12-09', remind_dates: null }, today), false);

  // fechas del calendario: únicas, ordenadas, desde hoy; vacío = por defecto; todo en el pasado = error
  assert.deepEqual(L.parseDates(['2026-12-07', '2026-12-06', '2026-12-06', '2026-12-01', 'x'], today), ['2026-12-06', '2026-12-07']);
  assert.equal(L.parseDates([], today), null); assert.equal(L.parseDates(undefined, today), null);
  assert.throws(() => L.parseDates(['2026-12-01'], today), /al menos un día/);
  assert.throws(() => L.parseDates(Array.from({ length: 61 }, (_, i) => { const d = new Date(Date.UTC(2026, 11, 5 + i)); return d.toISOString().slice(0, 10); }), today), /Máximo 60/);
  assert.equal(L.parsePerDay(undefined), 1); assert.equal(L.parsePerDay(9), 3); assert.equal(L.parsePerDay('2'), 2); assert.equal(L.parsePerDay(0), 1);
});

test('los correos suben de tono: «se acerca» → «recordatorio» → «aviso importante», y el vencimiento y la mora tienen el suyo', () => {
  process.env.BUSINESS_NAME = 'CaSa Labs';
  const inv = n => ({ concept: 'Hosting', amount: 100, currency: 'USD', due_date: '2026-12-10', payment_link: 'https://pago.example/x', reminder_count: n });
  const c = { name: 'Ana' };
  const m0 = L.reminderMessage(inv(0), c, 5), m1 = L.reminderMessage(inv(1), c, 4), m2 = L.reminderMessage(inv(2), c, 3), m5 = L.reminderMessage(inv(5), c, 2);
  assert.match(m0.subject, /Se acerca tu fecha de pago/); assert.match(m0.body, /queremos avisarte con tiempo/);
  assert.match(m1.subject, /Recordatorio/); assert.match(m1.body, /te escribimos de nuevo/);
  assert.match(m2.subject, /Aviso importante/); assert.match(m2.body, /todavía no registramos tu pago/);
  assert.equal(m5.subject.startsWith('Aviso importante'), true);
  assert.equal(new Set([m0.subject, m1.subject, m2.subject]).size, 3);                 // los tres asuntos son distintos
  assert.match(L.reminderMessage(inv(3), c, 0).subject, /Hoy vence tu pago/);          // el día del vencimiento manda el suyo
  assert.match(L.reminderMessage(inv(3), c, -3).subject, /Pago vencido/);               // y vencido también
  assert.match(L.reminderMessage(inv(0), c, 7, -1).subject, /Nuevo cobro/);             // aviso al crear el cobro
  for (const m of [m0, m1, m2]) { assert.match(m.body, /https:\/\/pago\.example\/x/); assert.match(m.body, /ignorar este mensaje/); }
});

test('calendario en la pantalla, edición de cobros existentes, y cuentas del cron por corrida', async () => {
  const ui = read('public/cobros/index.html');
  assert.match(ui, /id="sched-root"/); assert.match(ui, /function schedulePicker/); assert.match(ui, /data-day=/); assert.match(ui, /¿Cuántos correos por día\?/);
  assert.match(ui, /Marcar rango/); assert.match(ui, /Todos los días hasta el vencimiento/); assert.match(ui, /openSchedModal/); assert.match(ui, /Calendario de avisos/);
  assert.doesNotMatch(ui, /name="remind_count"|name="remind_from"|id="rem-preview"/);   // ya no hay cuadros sueltos de cantidad
  assert.match(read('supabase/migrations/202611250004_cobros_calendario_avisos.sql'), /remind_dates date\[\]/);

  // El cron recibe la corrida por ?slot= y la pasa a runDaily (limitada de 1 a 3)
  const seen = [];
  require.cache[require.resolve('../../lib/auth')] = { id: 'a', filename: 'a', loaded: true, exports: { authenticate: async () => null } };
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: { from: () => ({}) } };
  require.cache[require.resolve('../../lib/cobros/api')] = { id: 'c', filename: 'c', loaded: true, exports: { runDaily: async o => { seen.push(o.slot); return { slot: o.slot }; } } };
  process.env.CRON_SECRET = 'x'.repeat(24);
  delete require.cache[require.resolve('../../api/cobros')];
  const handler = require('../../api/cobros');
  const run = async slot => { const out = {}; await handler({ method: 'GET', query: { route: 'cron', ...(slot === undefined ? {} : { slot }) }, headers: { authorization: 'Bearer ' + 'x'.repeat(24) }, body: {} }, { setHeader() {}, status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } }); return out; };
  await run('2'); await run('3'); await run(); await run('9'); await run('0');
  assert.deepEqual(seen, [2, 3, 1, 3, 1]);
  delete require.cache[require.resolve('../../lib/cobros/api')];
});

test('editar un cobro: solo pendientes/vencidos; si cambia monto o moneda y hay factura de PayPal, se cancela y se desvincula', async () => {
  const calls = { patch: [], paypal: [] };
  let row;
  const reset = o => { row = { id: '11111111-1111-4111-8111-111111111111', tenant_id: 't', client_id: 'c1', concept: 'Hosting', amount: 100, currency: 'USD', due_date: '2026-11-10', status: 'overdue', payment_link: 'https://www.paypal.com/invoice/p/#X', paypal_invoice_id: 'INV2-X', paypal_usd_amount: 100, paypal_rate: null, items: [{ desc: 'a', qty: 1, price: 100 }], ...o }; calls.patch = []; calls.paypal = []; };
  const q = table => { const o = { _u: null };
    ['select', 'eq', 'in', 'order', 'limit'].forEach(k => { o[k] = () => o; });
    o.maybeSingle = async () => ({ data: table === 'cobros_invoices' ? { ...row } : { id: 'c2' }, error: null });
    o.update = u => { o._u = u; return o; };
    o.single = async () => { calls.patch.push(o._u); Object.assign(row, o._u); return { data: { ...row }, error: null }; };
    o.then = res => res({ data: [], error: null }); return o; };
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: { from: q } };
  const ppState = { fail: false };
  require.cache[require.resolve('../../lib/paypal')] = { id: 'p', filename: 'p', loaded: true, exports: { hasCredentials: () => true, api: async (pth, init) => { calls.paypal.push(pth); if (ppState.fail) throw new Error('PayPal 403: Authorization failed due to insufficient permissions.'); return {}; } } };
  delete require.cache[require.resolve('../../lib/cobros/paypal')]; delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const ID = '11111111-1111-4111-8111-111111111111', ctx = { tenantId: 't' };

  // pagado o cancelado: no se edita
  reset({ status: 'paid' }); await assert.rejects(() => api.updateInvoice(ctx, ID, { concept: 'x' }), /ya está pagado/);
  reset({ status: 'cancelled' }); await assert.rejects(() => api.updateInvoice(ctx, ID, { concept: 'x' }), /ya está pagado o cancelado/);
  // validaciones
  reset(); await assert.rejects(() => api.updateInvoice(ctx, ID, { concept: '  ' }), /concepto/);
  await assert.rejects(() => api.updateInvoice(ctx, ID, { amount: '0' }), /mayor que 0/);
  await assert.rejects(() => api.updateInvoice(ctx, ID, { due_date: 'mañana' }), /fecha/);
  await assert.rejects(() => api.updateInvoice(ctx, ID, { payment_link: 'ftp://x' }), /http/);
  // sin cambios reales (la pantalla manda todos los campos tal cual): no toca nada
  reset(); let r = await api.updateInvoice(ctx, ID, { concept: 'Hosting', amount: '100', currency: 'USD', due_date: '2026-11-10', payment_link: 'https://www.paypal.com/invoice/p/#X', client_id: 'c1' });
  assert.match(r.message, /No hay cambios/); assert.equal(calls.patch.length, 0); assert.equal(calls.paypal.length, 0);
  // cambio que no toca el dinero (concepto y vencimiento): conserva la factura de PayPal; un vencido movido al futuro vuelve a pendiente
  reset(); r = await api.updateInvoice(ctx, ID, { concept: 'Hosting 2027', due_date: '2099-01-01', amount: '100', currency: 'USD' });
  assert.deepEqual(calls.paypal, []); assert.equal(calls.patch[0].concept, 'Hosting 2027'); assert.equal(calls.patch[0].due_date, '2099-01-01'); assert.equal(calls.patch[0].status, 'pending');
  assert.equal(calls.patch[0].paypal_invoice_id, undefined); assert.match(r.message, /Cobro actualizado\.$/);
  // cambia el monto con factura de PayPal: se cancela en PayPal, se desvincula el enlace y se descartan las líneas viejas
  reset(); r = await api.updateInvoice(ctx, ID, { amount: '95', payment_link: 'https://www.paypal.com/invoice/p/#X' });
  assert.deepEqual(calls.paypal, ['/v2/invoicing/invoices/INV2-X/cancel']);
  const u = calls.patch[0]; assert.equal(u.amount, 95); assert.equal(u.paypal_invoice_id, null); assert.equal(u.payment_link, null); assert.equal(u.paypal_usd_amount, null); assert.equal(u.items, null);
  assert.match(r.message, /se canceló/);
  // si PayPal no deja cancelar, igual se desvincula y se avisa que se cancele a mano
  reset(); ppState.fail = true; r = await api.updateInvoice(ctx, ID, { currency: 'DOP' });
  assert.equal(calls.patch[0].paypal_invoice_id, null); assert.match(r.message, /cancélala en PayPal/); ppState.fail = false;
  // cambia el monto y pone a la vez otro enlace propio: se conserva el nuevo
  reset(); await api.updateInvoice(ctx, ID, { amount: '120', payment_link: 'https://pago.example/mio' });
  assert.equal(calls.patch[0].payment_link, 'https://pago.example/mio');
  // cambio de cliente verificado dentro de la firma; y la ruta existe
  reset(); await api.updateInvoice(ctx, ID, { client_id: '22222222-2222-4222-8222-222222222222' }); assert.equal(calls.patch[0].client_id, 'c2');
  assert.match(read('api/cobros.js'), /'PATCH', \/\^invoices/);
  const ui = read('public/cobros/index.html');
  assert.match(ui, /data-edit=/); assert.match(ui, /function openEditInvoice/); assert.match(ui, /function invRow/); assert.match(ui, /Enviados: /);
  assert.doesNotMatch(ui, /día\(s\) antes<\/div>/);                                       // se quitó el texto ambiguo y el «0» suelto
  delete require.cache[require.resolve('../../lib/cobros/api')];
});

test('PayPal cobra lo que está en el sistema: vista previa del monto en US$ con la misma cuenta del servidor', () => {
  const ui = read('public/cobros/index.html');
  assert.match(ui, /id="pp-preview"/); assert.match(ui, /PayPal cobrará <b>exactamente/); assert.match(ui, /PayPal no cobra en pesos/);
  assert.match(ui, /¿Generar el enlace\?/);
  // la cuenta de la pantalla (monto ÷ tasa, al centavo) coincide con la del servidor
  for (const [a, r] of [[6050, 60.5], [9500, 60.13], [1234.56, 61.2], [80, 59.99], [100.005, 60]]) {
    const pantalla = Math.round(a / r * 100) / 100;
    assert.equal(pantalla, require('../../lib/cobros/paypal').toUsd(a, r), `${a} ÷ ${r}`);
  }
});

test('Promociones automáticas: asunto y mensaje se generan solos, estables y sin variables sueltas', async () => {
  const a = L.autoPromo({ name: 'Ferretería Ramírez', email: 'ferreteriaramirezsa@hotmail.com' });
  assert.deepEqual(a, L.autoPromo({ name: 'Ferretería Ramírez', email: 'ferreteriaramirezsa@hotmail.com' }));   // estable
  assert.match(a.subject, /Ferretería Ramírez/); assert.match(a.body, /^Hola Ferretería Ramírez,/);
  assert.match(a.body, /me interesa/); assert.doesNotMatch(a.subject + a.body, /\{\{|undefined|http/);
  const sn = L.autoPromo({ email: 'x@y.com' });
  assert.match(sn.body, /^Hola,\n/); assert.match(sn.subject, /su negocio/);
  const variants = new Set(Array.from({ length: 40 }, (_, i) => L.autoPromo({ email: `p${i}@x.com` }).variant));
  assert.equal(variants.size, 3);
  // envío automático por destinatario
  const sent = [];
  require.cache[require.resolve('../../lib/cobros/messaging')] = { id: 'm', filename: 'm', loaded: true, exports: { providers: () => ({}), dispatch: async o => { sent.push(o); return { ok: true }; } } };
  const data = { cobros_optouts: [], cobros_clients: [] };
  const q = table => { const o = {}; ['select', 'eq', 'in', 'gte', 'contains', 'order', 'limit'].forEach(k => { o[k] = () => o; });
    o.insert = () => o; o.update = () => o; o.single = async () => ({ data: { id: 'camp1' }, error: null });
    o.then = res => res({ data: data[table] || [], error: null }); return o; };
  require.cache[require.resolve('../../lib/supabase')] = { id: 's', filename: 's', loaded: true, exports: { from: q } };
  delete require.cache[require.resolve('../../lib/cobros/api')];
  const api = require('../../lib/cobros/api');
  const emails = [{ email: 'ana@empresa.com', name: 'Ana' }, { email: 'luis@otra.co' }];
  await assert.rejects(() => api.sendCampaign({ tenantId: 't' }, { name: 'X', channel: 'whatsapp', auto: true, confirm: true, audience: 'list', emails }), /solo para correo/);
  await assert.rejects(() => api.sendCampaign({ tenantId: 't' }, { name: '', channel: 'email', auto: true, confirm: true, audience: 'list', emails }), /nombre/);
  await api.sendCampaign({ tenantId: 't' }, { name: 'Auto', channel: 'email', auto: true, confirm: true, audience: 'list', emails });
  assert.equal(sent.length, 2);
  assert.match(sent[0].body, /^Hola Ana,/); assert.match(sent[0].subject, /Ana/); assert.match(sent[0].body, /darte de baja aquí/);
  assert.match(sent[1].body, /^Hola,\n/);
  // la ruta manual sigue exigiendo asunto y mensaje
  await assert.rejects(() => api.sendCampaign({ tenantId: 't' }, { name: 'M', channel: 'email', confirm: true, audience: 'list', emails }), /Completa nombre, canal y mensaje/);
  const ui = read('public/cobros/index.html');
  assert.match(ui, /id="auto-box"/); assert.match(ui, /id="manual-toggle"/); assert.match(ui, /campaigns\/preview/); assert.match(read('api/cobros.js'), /campaigns\\\/preview/);
});

test('PayPal: el error 422 incluye el motivo real (details) para poder corregirlo', async () => {
  process.env.PAYPAL_CLIENT_ID = 'id'; process.env.PAYPAL_CLIENT_SECRET = 'sec';
  const realFetch = global.fetch;
  global.fetch = async url => String(url).includes('oauth2/token')
    ? { ok: true, json: async () => ({ access_token: 't', expires_in: 300 }) }
    : { ok: false, status: 422, json: async () => ({ name: 'UNPROCESSABLE_ENTITY', message: 'The requested action could not be performed.', details: [{ issue: 'DUPLICATE_INVOICE_NUMBER', field: '/detail/invoice_number', description: 'Invoice number already exists.' }] }) };
  delete require.cache[require.resolve('../../lib/paypal')];
  try { await assert.rejects(() => require('../../lib/paypal').api('/v2/invoicing/invoices', { method: 'POST', body: '{}' }), /422.*DUPLICATE_INVOICE_NUMBER.*invoice_number/); }
  finally { global.fetch = realFetch; delete require.cache[require.resolve('../../lib/paypal')]; }
});

test('Promociones: se puede agregar un correo suelto a la campaña', () => {
  const ui = read('public/cobros/index.html');
  assert.match(ui, /id="one-mail"/); assert.match(ui, /id="one-add"/); assert.match(ui, /const addOne=/); assert.match(ui, /aud\.value='__list'/);
});

test('Promociones: oferta «sistema de topografía» con asunto y mensaje propios, sin datos inventados', () => {
  const a = L.autoPromo({ name: 'Ing. Pérez', email: 'p@x.com' }, 'topografia');
  assert.deepEqual(a, L.autoPromo({ name: 'Ing. Pérez', email: 'p@x.com' }, 'topografia'));            // estable
  assert.equal(a.offer, 'topografia'); assert.match(a.subject + a.body, /topografía/); for (let i = 0; i < 12; i++) assert.match(L.autoPromo({ email: `t${i}@x.com` }, 'topografia').subject + L.autoPromo({ email: `t${i}@x.com` }, 'topografia').body, /ToPo-CaSa/); assert.match(a.body, /^Hola Ing\. Pérez,/);
  assert.match(a.body, /ingenieros y constructoras/); assert.match(a.body, /me interesa/);
  assert.doesNotMatch(a.subject + a.body, /\{\{|undefined|http|US\$|RD\$|precio/i);                   // sin enlaces ni precios inventados
  const vs = new Set(Array.from({ length: 40 }, (_, i) => L.autoPromo({ email: `p${i}@x.com` }, 'topografia').variant));
  assert.equal(vs.size, 3);
  assert.equal(L.autoPromo({ email: 'q@x.com' }, 'topografia').body.startsWith('Hola,\n'), true);      // sin nombre
  // lo general no cambia y una oferta desconocida cae en lo general
  assert.deepEqual(L.autoPromo({ name: 'Ana', email: 'a@x.com' }), L.autoPromo({ name: 'Ana', email: 'a@x.com' }, 'general'));
  assert.doesNotMatch(L.autoPromo({ name: 'Ana', email: 'a@x.com' }, 'otra').subject, /topograf/i);
  assert.deepEqual(L.OFFERS, ['general', 'topografia', 'nexo', 'direct']);
  const ui = read('public/cobros/index.html'); assert.match(ui, /id="offer"/); assert.match(ui, /value="topografia"/); assert.match(ui, /offer:\$\('offer'\)\.value/);
  assert.match(read('lib/cobros/api.js'), /L\.OFFERS\.includes\(b\.offer\)/);
});

test('Promociones: el nombre de la lista se limpia («starley ferreira G < >» → «Starley Ferreira») y el correo de topografía queda mejor redactado', () => {
  assert.equal(L.cleanName('starley ferreira G < >'), 'Starley Ferreira');
  assert.equal(L.cleanName('Ferretería Ramírez'), 'Ferretería Ramírez');
  assert.equal(L.cleanName('FERRETERIA RAMIREZ SRL'), 'Ferreteria Ramirez SRL');
  assert.equal(L.cleanName('"Ana María" <ana@x.com>'), 'Ana María');
  assert.equal(L.cleanName('juan de la cruz'), 'Juan de la Cruz');
  assert.equal(L.cleanName('Ing. Pérez'), 'Ing. Pérez');
  assert.equal(L.cleanName('< >'), ''); assert.equal(L.cleanName('ana@x.com'), ''); assert.equal(L.cleanName(null), '');
  const a = L.autoPromo({ name: 'starley ferreira G < >', email: 's@x.com' }, 'topografia');
  assert.match(a.body, /^Hola Starley Ferreira,\n/); assert.doesNotMatch(a.subject + a.body, /[<>]/);
  for (let i = 0; i < 12; i++) { const m = L.autoPromo({ email: `t${i}@x.com` }, 'topografia'); assert.match(m.body, /ToPo-CaSa/); assert.match(m.body, /le contamos cómo funciona, sin compromiso/); assert.doesNotMatch(m.body, /Equipo de|Punta Cana/); }
  assert.deepEqual(L.normalizeRecipients([{ email: 'a@x.com', name: 'starley ferreira G < >' }]).valid, [{ email: 'a@x.com', name: 'Starley Ferreira' }]);
});

test('Promociones: ToPo-CaSa no se presenta como nuevo (ya está en funcionamiento)', () => {
  for (let i = 0; i < 12; i++) { const m = L.autoPromo({ email: `n${i}@x.com`, name: 'Ana' }, 'topografia'); assert.doesNotMatch(m.subject + m.body, /nuevo|lanz|presentamos|acabamos/i); assert.match(m.body, /ToPo-CaSa/); }
  assert.match(read('public/cobros/index.html'), /ToPo-CaSa, nuestro sistema de topografía \(ingenieros y constructoras\)/);
});

test('correo por tipo: cada cosa sale de su buzón con su «Responder a»; sin cuenta propia cae en la de Cobros', async () => {
  const keep = { ...process.env };
  const KEYS = ['MAIL_SMTP_HOST', 'MAIL_IMAP_HOST', 'COBROS_SMTP_USER', 'COBROS_SMTP_PASS', 'ADMINISTRACION_SMTP_USER', 'ADMINISTRACION_SMTP_PASS', 'NOREPLY_SMTP_USER', 'NOREPLY_SMTP_PASS', 'VENTAS_SMTP_USER', 'VENTAS_SMTP_PASS', 'INFO_IMAP_USER', 'INFO_IMAP_PASS'];
  Object.assign(process.env, { MAIL_SMTP_HOST: 'smtp.x', MAIL_IMAP_HOST: 'imap.x', COBROS_SMTP_USER: 'cobros@casalabs.com.do', COBROS_SMTP_PASS: 'c', ADMINISTRACION_SMTP_USER: 'administracion@casalabs.com.do', ADMINISTRACION_SMTP_PASS: 'a', NOREPLY_SMTP_USER: 'no-reply@casalabs.com.do', NOREPLY_SMTP_PASS: 'n', VENTAS_SMTP_USER: 'ventas@casalabs.com.do', VENTAS_SMTP_PASS: 'v', INFO_IMAP_USER: 'info@casalabs.com.do', INFO_IMAP_PASS: 'i' });
  const mail = require('../../lib/mail'); const used = []; const realSend = mail.send;
  mail.send = async (msg, account) => { used.push([account.smtp.user, msg.replyTo || null]); return { ok: true }; };
  delete require.cache[require.resolve('../../lib/cobros/messaging')];
  const M = require('../../lib/cobros/messaging');
  try {
    for (const k of ['factura', 'plan', 'reminder', 'invoice', 'receipt', 'promo', 'quote', 'reply']) await M.sendEmail('a@b.com', 's', 'b', [], {}, k);
    assert.deepEqual(used, [
      ['administracion@casalabs.com.do', null], ['administracion@casalabs.com.do', null],               // factura y avisos administrativos
      ['no-reply@casalabs.com.do', 'administracion@casalabs.com.do'], ['no-reply@casalabs.com.do', 'administracion@casalabs.com.do'], ['no-reply@casalabs.com.do', 'administracion@casalabs.com.do'],   // cobros y recibos
      ['no-reply@casalabs.com.do', 'info@casalabs.com.do'],                                            // promoción: las respuestas llegan a info@
      ['ventas@casalabs.com.do', null], ['ventas@casalabs.com.do', null],                              // lo de Samuel
    ]);
    const s = Object.fromEntries(M.providers().senders.map(x => [x.kind, x]));
    assert.equal(s.factura.expected, 'administracion@casalabs.com.do'); assert.equal(s.reminder.expected, 'no-reply@casalabs.com.do'); assert.equal(s.promo.expected, 'no-reply@casalabs.com.do'); assert.equal(s.quote.expected, 'ventas@casalabs.com.do');
    assert.deepEqual(M.providers().inbox, { from: 'info@casalabs.com.do', expected: 'info@casalabs.com.do', using: 'INFO' });
    assert.ok(M.ownAddresses().has('no-reply@casalabs.com.do') && M.ownAddresses().has('info@casalabs.com.do'));
    // sin cuenta propia de ventas ni de no-reply: salen por Cobros y el aviso lo dice (using = COBROS)
    for (const k of ['VENTAS_SMTP_USER', 'VENTAS_SMTP_PASS', 'NOREPLY_SMTP_USER', 'NOREPLY_SMTP_PASS']) delete process.env[k];
    used.length = 0; await M.sendEmail('a@b.com', 's', 'b', [], {}, 'quote'); await M.sendEmail('a@b.com', 's', 'b', [], {}, 'promo');
    assert.deepEqual(used, [['cobros@casalabs.com.do', null], ['cobros@casalabs.com.do', 'info@casalabs.com.do']]);
    assert.equal(M.providers().senders.find(x => x.kind === 'quote').using, 'COBROS');
  } finally { mail.send = realSend; for (const k of KEYS) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
});

test('probar buzones: envía una prueba por cada buzón y comprueba el IMAP de info@', async () => {
  const api = require('../../lib/cobros/api');
  assert.equal(typeof api.testMailboxes, 'function');
  await assert.rejects(() => api.testMailboxes({}, { to: 'mal' }), /correo/i);
  const src = read('api/cobros.js');
  assert.match(src, /mailboxes\\\/test/);
  assert.match(read('public/cobros/index.html'), /Probar buzones/);
});

test('promos de Nexo y Direct: estables, 3 versiones, con nombre y con la invitación a responder', () => {
  for (const [offer, re] of [['nexo', /Nexo/], ['direct', /Direct/]]) {
    const a = L.autoPromo({ name: 'Ana Pérez', email: 'a@x.com' }, offer);
    assert.deepEqual(a, L.autoPromo({ name: 'Ana Pérez', email: 'a@x.com' }, offer));
    assert.equal(a.offer, offer); assert.match(a.subject + a.body, re); assert.match(a.body, /^Hola Ana Pérez,/); assert.match(a.body, /me interesa/);
    assert.equal(new Set(Array.from({ length: 40 }, (_, i) => L.autoPromo({ email: `p${i}@x.com` }, offer).variant)).size, 3);
    assert.doesNotMatch(a.body, /US\$|RD\$/);                 // sin precios inventados
  }
  assert.match(read('public/cobros/index.html'), /value="nexo"/); assert.match(read('public/cobros/index.html'), /value="direct"/);
});

test('envío de campañas: corta por tiempo y deja lo pendiente en la lista (la función de Vercel se corta a los 60 s)', () => {
  const api = read('lib/cobros/api.js'), ui = read('public/cobros/index.html');
  assert.match(api, /SEND_BUDGET_MS/); assert.match(api, /pending = clients\.slice\(i\)/); assert.match(api, /pending: rest/);
  assert.match(ui, /r\.pending&&r\.pending\.length/);
});

test('envío de campañas: se detiene si el buzón rechaza (no insiste 150 veces) y las campañas se pueden eliminar', () => {
  const api = read('lib/cobros/api.js'), ui = read('public/cobros/index.html');
  assert.match(api, /MAILBOX_BLOCKED_RE = \/outbound mail disabled/); assert.match(api, /blockedHits === tried/); assert.match(api, /campaign_id: camp\.id, blocked/);
  assert.match(api, /async function deleteCampaign/); assert.match(read('api/cobros.js'), /campaigns\\\/\(\[\^\/\]\+\)\\\/delete/);
  assert.match(ui, /data-campdel/); assert.match(ui, /id='send-bar'/); assert.match(ui, /RUN_MAX=150/);
});

test('promos: por omisión se salta a quien ya recibió una promoción en los últimos días (casilla en la pantalla)', () => {
  const api = read('lib/cobros/api.js'), ui = read('public/cobros/index.html');
  assert.match(api, /RECENT_PROMO_DAYS = 7/); assert.match(api, /b\.skipRecent !== false/); assert.match(api, /skipped\.recent/);
  assert.match(ui, /id="skip-recent" checked/); assert.match(ui, /skipRecent:/);
});

test('Twilio: configuración (número o Messaging Service), errores traducidos y comprobación de credenciales', async () => {
  const M = require('../../lib/cobros/messaging');
  const keep = { ...process.env }; const realFetch = global.fetch;
  try {
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM', 'TWILIO_MESSAGING_SERVICE_SID']) delete process.env[k];
    assert.equal(M.twilioConfig().ok, false);
    assert.match((await M.twilioCheck()).error, /TWILIO_ACCOUNT_SID/);
    process.env.TWILIO_ACCOUNT_SID = 'ACxxx'; process.env.TWILIO_AUTH_TOKEN = ' tok \n'; process.env.TWILIO_WHATSAPP_FROM = '+14155238886';
    assert.equal(M.twilioConfig().from, 'whatsapp:+14155238886');          // se añade «whatsapp:» si falta
    assert.equal(M.twilioConfig().token, 'tok');                           // sin espacios ni saltos de línea
    assert.equal(M.twilioConfig().ok, true);
    const calls = [];
    global.fetch = async (url, o) => { calls.push({ url: String(url), body: o && o.body ? String(o.body) : '' }); return String(url).endsWith('.json') && !String(url).includes('Messages')
      ? { ok: true, json: async () => ({ status: 'active', type: 'Full', friendly_name: 'CaSa Labs' }) } : { ok: false, status: 400, text: async () => JSON.stringify({ code: 63016, message: 'x' }) }; };
    const c = await M.twilioCheck(); assert.equal(c.ok, true); assert.equal(c.status, 'active');
    const r = await M.sendWhatsApp('+18095551234', 'hola'); assert.equal(r.ok, false); assert.match(r.error, /24 horas.*plantilla/);
    assert.match(calls[1].body, /From=whatsapp%3A%2B14155238886/);
    process.env.TWILIO_MESSAGING_SERVICE_SID = 'MGabc'; await M.sendWhatsApp('+18095551234', 'hola'); assert.match(calls[2].body, /MessagingServiceSid=MGabc/); assert.doesNotMatch(calls[2].body, /From=/);
    assert.match(M.twilioError(401, JSON.stringify({ code: 20003 })), /credenciales/);
  } finally { global.fetch = realFetch; for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
});

test('promos mejoradas: todas las ofertas llevan firma, invitación a responder y sin precios ni enlaces', () => {
  for (const offer of ['general', 'topografia', 'nexo', 'direct']) for (let i = 0; i < 12; i++) {
    const m = L.autoPromo({ name: 'Ana Pérez', email: `m${i}@x.com` }, offer);
    assert.match(m.body, /me interesa/); assert.match(m.body, /\n\nSaludos,\n/); assert.doesNotMatch(m.subject + m.body, /\{\{|undefined|http|US\$|RD\$/);
  }
  const d = L.autoPromo({ name: 'Ana', email: 'a1@x.com' }, 'direct').body + L.autoPromo({ name: 'Ana', email: 'a2@x.com' }, 'direct').body + L.autoPromo({ name: 'Ana', email: 'a3@x.com' }, 'direct').body;
  assert.match(d, /sin instalar extensiones/);
});
