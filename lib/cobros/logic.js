// Lógica pura del módulo Cobros (sin base de datos ni red): se prueba aparte.
const TZ = 'America/Santo_Domingo';

const todayDO = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: TZ });
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const parseTags = raw => [...new Set(String(raw || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean))];

const money = (amount, currency) =>
  new Intl.NumberFormat('es-DO', { style: 'currency', currency: currency === 'USD' ? 'USD' : 'DOP' }).format(Number(amount) || 0);
const dateDO = iso => iso ? new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(String(iso).slice(0, 10) + 'T12:00:00Z')) : '—';

const businessName = () => process.env.BUSINESS_NAME || 'CaSa Labs';

function fillVars(text, client) {
  return String(text || '')
    .replace(/\{\{\s*nombre\s*\}\}/gi, client.name || '')
    .replace(/\{\{\s*empresa\s*\}\}/gi, client.company || '')
    .replace(/\{\{\s*negocio\s*\}\}/gi, businessName())
    .replace(/[ \t]+([,.!:;])/g, '$1').replace(/[ \t]{2,}/g, ' ');
}

const unsubscribeFooter = link => `\n\n—\nSi no deseas recibir más correos de ${businessName()}, puedes darte de baja aquí: ${link}`;
const UNSUBSCRIBE_FOOTER = '\n\nSi no deseas recibir más promociones, responde BAJA y te quitaremos de la lista.';

// Los correos suben de tono según cuántos recordatorios ya se enviaron de ese cobro (stage = reminder_count):
//   0 → «Se acerca tu fecha de pago»   1 → «Recordatorio»   2 o más → «Aviso importante»
// y siempre mandan «Hoy vence» el día del vencimiento y «Pago vencido» si ya pasó. stage -1 = aviso de cobro nuevo.
// Datos para pagar por transferencia o depósito (de cobros_settings, clave «bank»); solo la cuenta de la moneda del cobro.
// bank = { enabled, banco, beneficiario, cedula, cuentas: { DOP: { tipo, numero }, USD: { tipo, numero } } }
function bankBlock(bank, currency) {
  if (!bank || bank.enabled === false || !bank.cuentas) return '';
  const NOM = { DOP: 'pesos dominicanos (DOP)', USD: 'dólares (USD)' };
  const order = [currency, ...['DOP', 'USD'].filter(c => c !== currency)];
  const cta = order.map(c => ({ c, a: bank.cuentas[c] })).filter(x => x.a && x.a.numero);
  if (!cta.length) return '';
  const first = cta.find(x => x.c === currency) || cta[0];
  const lines = [];
  if (bank.banco) lines.push(`Banco: ${bank.banco}`);
  if (bank.beneficiario) lines.push(`Beneficiario: ${bank.beneficiario}`);
  lines.push(`${first.a.tipo || 'Cuenta'} en ${NOM[first.c]}: ${first.a.numero}`);
  if (bank.cedula) lines.push(`Cédula: ${bank.cedula}`);
  return `\n\nTambién puedes pagar por transferencia o depósito:\n${lines.join('\n')}\nAl hacerlo, envíanos el comprobante de pago para confirmarlo.`;
}

function reminderMessage(inv, client, daysToDue, stage, bank) {
  if (stage === undefined) stage = Number(inv.reminder_count) || 0;
  const due = dateDO(inv.due_date), amount = money(inv.amount, inv.currency), c = inv.concept;
  const when = daysToDue > 1 ? `vence en ${daysToDue} días (${due})`
    : daysToDue === 1 ? `vence mañana (${due})`
    : daysToDue === 0 ? `vence hoy (${due})`
    : `venció el ${due} y tiene ${Math.abs(daysToDue)} día(s) de atraso`;
  let subject, intro;
  if (daysToDue < 0) { subject = `Pago vencido: ${c}`; intro = `te recordamos que el cobro «${c}» por ${amount} ${when}`; }
  else if (daysToDue === 0) { subject = `Hoy vence tu pago: ${c}`; intro = `hoy vence el cobro «${c}» por ${amount}`; }
  else if (stage < 0) { subject = `Nuevo cobro: ${c}`; intro = `te informamos que tienes el cobro «${c}» por ${amount}, que ${when}`; }
  else if (stage === 0) { subject = `Se acerca tu fecha de pago: ${c}`; intro = `queremos avisarte con tiempo: se acerca la fecha de pago de «${c}» por ${amount}, que ${when}`; }
  else if (stage === 1) { subject = `Recordatorio: tu pago vence pronto — ${c}`; intro = `te escribimos de nuevo para recordarte que el cobro «${c}» por ${amount} ${when}`; }
  else { subject = `Aviso importante: pago pendiente — ${c}`; intro = `este es un aviso importante: el cobro «${c}» por ${amount} ${when} y todavía no registramos tu pago`; }
  const link = inv.payment_link ? `\n\nPuedes pagar aquí: ${inv.payment_link}` : '';
  const body = `Hola ${client.name}, ${intro}.${link}${bankBlock(bank, inv.currency)}\n\nSi ya realizaste el pago, puedes ignorar este mensaje.\n\nGracias,\n${businessName()}`;
  return { subject, body };
}

// ── Promoción automática: el asunto y el mensaje se generan solos para cada destinatario ─────────────────────────
// Hay 3 versiones (asignadas de forma estable según el correo) para que los envíos no sean idénticos; todas se presentan, dicen qué se ofrece,
// piden una respuesta simple y no llevan enlaces (solo el de baja, que se añade al enviar). El nombre sale de la lista pegada.
const hashStr = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const tagline = () => process.env.COBROS_TAGLINE || 'Desarrollo Web & Tecnología';
const place = () => process.env.COBROS_PLACE || 'Punta Cana, República Dominicana';
// Nombre de una lista pegada → nombre presentable para el saludo: quita «< >», paréntesis, comillas y correos sueltos, arregla mayúsculas
// («starley ferreira G <>» → «Starley Ferreira») y descarta iniciales sueltas al final. Vacío si no queda nada útil.
const ACRONYMS = new Set(['SRL', 'EIRL', 'SA', 'SAS', 'SRL.', 'CXA', 'RD', 'II', 'III']);
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'el']);
function cleanName(raw) {
  let t = String(raw == null ? '' : raw).replace(/mailto:/gi, ' ').replace(/[<>()\[\]{}"“”`]/g, ' ').replace(/\S+@\S+/g, ' ').replace(/[|;,_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2}/.test(t)) return '';
  let words = t.split(' ');
  while (words.length > 1 && /^[A-Za-zÁÉÍÓÚÑ]\.?$/.test(words[words.length - 1])) words.pop();      // iniciales sueltas al final
  const allUpper = !/[a-záéíóúüñ]/.test(words.join(' '));
  words = words.map((w, i) => {
    if (ACRONYMS.has(w.toUpperCase())) return w.toUpperCase();
    if (allUpper && w.length > 1) return w.charAt(0) + w.slice(1).toLowerCase();
    if (/^[a-záéíóúüñ]{2,}$/.test(w)) return i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1);
    return w;
  });
  return words.join(' ').slice(0, 80);
}

const OFFERS = ['general', 'topografia', 'nexo', 'direct'];
function autoPromo(client, offer) {
  const name = cleanName(client && client.name);
  const key = String((client && client.email) || name).toLowerCase();
  const biz = businessName(), city = place().split(',')[0].trim();
  const para = name || 'su negocio';
  const hola = name ? `Hola ${name},` : 'Hola,';
  const firma = `\n\nSaludos,\n${biz}`;
  const cta = `Si le interesa, responda a este correo con «me interesa» y le enviamos una propuesta sin compromiso.${firma}`;
  const lista = '• Páginas web profesionales que se ven bien en el celular\n• Sistemas a la medida para controlar ventas, inventario y clientes\n• Soporte y mantenimiento mensual';
  // Oferta: ToPo-CaSa, sistema de topografía para ingenieros y constructoras, ya en funcionamiento (no es nuevo). Solo dice lo que sabemos (qué es, a quién va y que ya funciona); sin funciones ni precios inventados.
  const topoCta = `Para conocerlo, responda a este correo con «me interesa» y le contamos cómo funciona, sin compromiso.${firma}`;
  const topo = [
    { s: `ToPo-CaSa: sistema de topografía para ${name || 'ingenieros y constructoras'}`, b: `${hola}\n\nLe escribo de ${biz}. Contamos con ToPo-CaSa, un sistema de topografía ya en funcionamiento, hecho para ingenieros y constructoras.\n\nSi usted trabaja con levantamientos o proyectos de construcción, creemos que puede ahorrarle tiempo y trabajo en su día a día.\n\n${topoCta}` },
    { s: 'ToPo-CaSa, nuestro sistema de topografía para ingenieros y constructoras', b: `${hola}\n\nDesde ${biz} le escribimos para hablarle de ToPo-CaSa, nuestro sistema de topografía para ingenieros y constructoras, que ya está en funcionamiento.\n\nEn topografía y en obra el tiempo cuenta, y queremos que usted conozca una herramienta pensada para ese trabajo.\n\n${topoCta}` },
    { s: '¿Trabaja en topografía o construcción? Conozca ToPo-CaSa', b: `${hola}\n\n¿Hace levantamientos o dirige proyectos de construcción? En ${biz} tenemos ToPo-CaSa, un sistema de topografía para ingenieros y constructoras que ya está en funcionamiento, y nos gustaría que lo conozca.\n\n${topoCta}` },
  ];
  if (offer === 'topografia') { const v = hashStr(key) % topo.length; return { subject: topo[v].s, body: topo[v].b, variant: v, offer: 'topografia' }; }
  // Ofertas Nexo y Direct (nuestros propios sistemas). Solo dicen lo que ya sabemos de cada uno; sin precios ni funciones inventadas.
  const demoCta = `Si le interesa, responda a este correo con «me interesa» y le mostramos cómo funciona en una demo breve, sin compromiso.${firma}`;
  const nexo = [
    { s: `Nexo: que nada se quede pendiente en el equipo de ${para}`, b: `${hola}\n\nEn ${biz} creamos Nexo para equipos que necesitan tener claro qué está pendiente, quién lo tiene y cuándo vence.\n\nCon Nexo usted puede:\n• Asignar un responsable a cada tarea\n• Poner fechas de entrega\n• Ver el estado de todo en un solo lugar\n\nSin buscar actualizaciones en distintos chats ni preguntar «¿cómo va eso?» a cada rato.\n\n${demoCta}` },
    { s: 'Una forma sencilla de dar seguimiento a los pendientes de su equipo', b: `${hola}\n\nCuando las tareas se reparten por mensajes sueltos, es fácil que algo se pierda. En ${biz} desarrollamos Nexo para evitarlo: cada tarea tiene su responsable, su fecha y su estado, y todo el equipo lo ve en el mismo lugar.\n\nAsí puede revisar el avance de un vistazo y actuar a tiempo.\n\n${demoCta}` },
    { s: '¿Cómo sabe hoy quién tiene cada tarea en su equipo?', b: `${hola}\n\nLe escribo de ${biz}. Nexo es nuestro sistema para organizar el trabajo de un equipo: responsables, fechas de entrega y estado de cada tarea, siempre visibles en un solo lugar.\n\nSi hoy el seguimiento depende de chats o de la memoria de alguien, vale la pena que lo vea funcionando.\n\n${demoCta}` },
  ];
  const direct = [
    { s: `Direct: las credenciales y el flujo fiscal de sus clientes en un solo lugar${name ? ', ' + name : ''}`, b: `${hola}\n\nEn ${biz} desarrollamos Direct, pensado para firmas contables y empresas que atienden a muchos clientes:\n\n• Bóveda de credenciales cifradas por empresa cliente: cada acceso queda protegido con su contraseña\n• Acceso directo con un clic a los portales del gobierno y de los bancos, sin instalar extensiones\n• Ayuda con el 606 y 607 y con el cálculo de ITBIS y renta (IR-2)\n\nMenos tiempo buscando claves y más tiempo atendiendo a sus clientes.\n\n${demoCta}` },
    { s: 'Acceso ordenado a los portales de todos sus clientes', b: `${hola}\n\nLe escribimos de ${biz}. Con Direct, las credenciales de cada cliente quedan cifradas en un solo lugar y los portales del gobierno y de los bancos se abren directamente, sin instalar extensiones en el navegador.\n\nAdemás le ayuda con el 606 y 607 y con el cálculo de ITBIS y renta, para que todo su flujo fiscal esté más ordenado.\n\n${demoCta}` },
    { s: '¿Cuánto tiempo pierde entrando a los portales de sus clientes?', b: `${hola}\n\nEntrar uno por uno a los portales de la DGII, la TSS o los bancos, con las claves de cada cliente, consume horas. En ${biz} creamos Direct para resolverlo: las credenciales viven cifradas en un solo lugar y los portales se abren con un clic.\n\nIncluye también el flujo fiscal del 606 y 607 y herramientas contables como ITBIS e IR-2.\n\n${demoCta}` },
  ];
  if (offer === 'nexo') { const v = hashStr(key) % nexo.length; return { subject: nexo[v].s, body: nexo[v].b, variant: v, offer: 'nexo' }; }
  if (offer === 'direct') { const v = hashStr(key) % direct.length; return { subject: direct[v].s, body: direct[v].b, variant: v, offer: 'direct' }; }
  const V = [
    { s: `Una página web para ${para}`, b: `${hola}\n\nSomos ${biz}, un equipo de desarrollo web y tecnología en ${city}. Ayudamos a negocios como el suyo a que los encuentren en internet y a trabajar de forma más ordenada:\n\n${lista}\n\n${cta}` },
    { s: `¿Ya tiene ${para} presencia en internet?`, b: `${hola}\n\nHoy muchos clientes buscan un negocio en internet antes de visitarlo, y una buena página web marca la diferencia. En ${biz} podemos ayudarle con:\n\n${lista}\n\n${cta}` },
    { s: `Tecnología a la medida para ${para}`, b: `${hola}\n\nEn ${biz} desarrollamos páginas web y sistemas a la medida para negocios en República Dominicana. Si busca vender más, ordenar su inventario o tener su información en un solo lugar, esto le puede servir:\n\n${lista}\n\n${cta}` },
  ];
  const variant = hashStr(key) % V.length;
  return { subject: V[variant].s, body: V[variant].b, variant };
}

// Comprobante de pago que se envía al cobrar (no es un comprobante fiscal con NCF).
function receiptNumber(inv) { return 'REC-' + String(inv.id || '').replace(/-/g, '').slice(0, 8).toUpperCase(); }
function receiptMessage(inv, client) {
  const paid = inv.paid_at ? new Intl.DateTimeFormat('es-DO', { dateStyle: 'long', timeZone: TZ }).format(new Date(inv.paid_at)) : dateDO(todayDO());
  const usd = inv.paypal_usd_amount ? `\nCobrado por PayPal: ${money(inv.paypal_usd_amount, 'USD')}${inv.paypal_rate ? ` (tasa ${Number(inv.paypal_rate).toFixed(2)} RD$ por US$)` : ''}` : '';
  const subject = `Comprobante de pago ${receiptNumber(inv)}: ${inv.concept}`;
  const body = `Hola ${client.name}, hemos recibido tu pago. ¡Gracias!\n\nComprobante: ${receiptNumber(inv)}\nConcepto: ${inv.concept}\nMonto: ${money(inv.amount, inv.currency)}\nFecha de pago: ${paid}${usd}` +
    `\n\nEste comprobante confirma tu pago y no sustituye un comprobante fiscal (NCF).\n\n${businessName()}`;
  return { subject, body };
}

// Líneas de cotización/factura (sin ITBIS: este sistema no lo maneja). Devuelve líneas limpias o lanza Error.
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
function cleanItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const items = list.map(i => ({ desc: String(i && i.desc || '').trim().slice(0, 200), detail: String(i && i.detail || '').trim().slice(0, 300), qty: Number(i && i.qty), price: Number(i && i.price) }))
    .filter(i => i.desc || i.qty || i.price);
  if (!items.length) throw new Error('Agrega al menos una línea con descripción, cantidad y precio.');
  if (items.length > 40) throw new Error('Máximo 40 líneas.');
  for (const i of items) {
    if (!i.desc) throw new Error('Cada línea necesita una descripción.');
    if (!(i.qty > 0) || i.qty > 100000) throw new Error('La cantidad de cada línea debe ser mayor que 0.');
    if (!(i.price >= 0) || i.price > 1e9) throw new Error('El precio de cada línea no puede ser negativo.');
    i.qty = Math.round(i.qty * 10000) / 10000; i.price = round2(i.price);
  }
  return items;
}
const lineTotal = i => round2(i.qty * i.price);
const itemsTotal = items => round2(items.reduce((a, i) => a + lineTotal(i), 0));
const docNumber = (prefix, seq) => `${prefix}-${String(seq).padStart(4, '0')}`;

// Lista de correos pegada o subida: [{email, name}] → únicos, válidos y en minúsculas. Cuenta lo descartado.
const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]{2,}$/;
function normalizeRecipients(list) {
  const seen = new Set(); const valid = []; let invalid = 0, duplicates = 0;
  for (const r of Array.isArray(list) ? list : []) {
    const email = String(r && r.email || '').trim().toLowerCase().replace(/^mailto:/, '');
    if (!email) continue;
    if (!EMAIL_RE.test(email) || email.length > 160) { invalid++; continue; }
    if (seen.has(email)) { duplicates++; continue; }
    seen.add(email); valid.push({ email, name: cleanName(r.name) });
  }
  return { valid, invalid, duplicates };
}

const DEFAULT_REMIND_DAYS = [3, 1];

// «7, 3, 1» → [7,3,1] (únicos, de mayor a menor). Vacío → null (usa los días por defecto). Inválido → lanza Error.
function parseDays(raw) {
  const text = Array.isArray(raw) ? raw.join(',') : String(raw == null ? '' : raw);
  if (!text.trim()) return null;
  const parts = text.split(/[,\s;]+/).filter(Boolean);
  const nums = parts.map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 1 || n > 60)) throw new Error('Los días de aviso deben ser números enteros entre 1 y 60, separados por coma (ej. 7, 3, 1).');
  const days = [...new Set(nums)].sort((a, b) => b - a);
  if (days.length > 6) throw new Error('Máximo 6 días de aviso por cobro.');
  return days;
}

// «3 avisos desde 9 días antes» → [9,5,1]: reparte N avisos entre «desde» y 1 día antes.
function spreadDays(count, from) {
  const f = Math.min(60, Math.max(1, Math.round(Number(from)) || 3));
  const n = Math.min(6, f, Math.max(1, Math.round(Number(count)) || 2));
  if (n === 1) return [f];
  return Array.from({ length: n }, (_, i) => Math.round(f - i * (f - 1) / (n - 1)));
}

// Acepta una lista («9, 5, 1») o «N desde D» («3 desde 9»). Vacío → null.
function parseSchedule(raw) {
  const t = String(raw == null ? '' : raw).trim();
  const m = /^(\d+)\s*(?:veces|avisos|x)?\s*desde\s*(\d+)(?:\s*d[ií]as?)?$/i.exec(t);
  if (m) {
    const n = Number(m[1]), d = Number(m[2]);
    if (n < 1 || n > 6 || d < 1 || d > 60) throw new Error('Usa de 1 a 6 avisos y de 1 a 60 días (ej. «3 desde 9»).');
    return spreadDays(n, d);
  }
  return parseDays(t);
}

// Fechas elegidas en el calendario: ['2026-12-05', …] → únicas, ordenadas y desde hoy en adelante (máx. 60).
// Vacío → null (se usan los días por defecto). Si se eligió algo pero no queda ningún día válido → lanza Error.
function parseDates(raw, today) {
  const list = Array.isArray(raw) ? raw : (raw == null || raw === '' ? [] : String(raw).split(/[,\s;]+/));
  if (!list.length) return null;
  const ok = [...new Set(list.map(x => String(x).trim()).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x + 'T00:00:00Z')) && x >= today))].sort();
  if (!ok.length) throw new Error('Elige al menos un día desde hoy en adelante.');
  if (ok.length > 60) throw new Error('Máximo 60 días de aviso por cobro.');
  return ok;
}
const parsePerDay = v => Math.min(3, Math.max(1, Math.round(Number(v)) || 1));

// Avisos ya enviados hoy (por día de RD): usa last_reminder_day/reminders_today; sin ellos, last_reminder_at.
function sentToday(inv, today) {
  if (inv.last_reminder_day) return String(inv.last_reminder_day).slice(0, 10) === today ? Number(inv.reminders_today) || 0 : 0;
  return inv.last_reminder_at && todayDO(new Date(inv.last_reminder_at)) === today ? 1 : 0;
}

// ¿Hoy es día de aviso?  Con calendario: solo los días elegidos (y, si se dejó marcado, cada 3 días tras vencer).
// Sin calendario: los días «antes» del cobro (por defecto 3 y 1), el día del vencimiento y cada 3 días en mora.
function isScheduledToday(inv, today) {
  const d = daysBetween(today, inv.due_date);
  if (Array.isArray(inv.remind_dates) && inv.remind_dates.length) {
    if (inv.remind_dates.some(x => String(x).slice(0, 10) === today)) return true;
    return inv.remind_overdue !== false && d < 0 && Math.abs(d) % 3 === 0;
  }
  if (d === 0) return true;
  if (d < 0) return Math.abs(d) % 3 === 0;
  const days = Array.isArray(inv.remind_days) && inv.remind_days.length ? inv.remind_days : DEFAULT_REMIND_DAYS;
  return days.includes(d);
}

// slot = corrida del día (1: 8:00, 2: 13:00, 3: 18:00 hora de RD). Un cobro con N correos por día usa las N primeras corridas.
function shouldRemindToday(inv, today, slot = 1) {
  const per = parsePerDay(inv.remind_per_day);
  if (slot > per) return false;
  if (sentToday(inv, today) >= slot) return false;
  return isScheduledToday(inv, today);
}

// Totales por moneda: nunca se suman RD$ con US$.
function totals(invoices, today) {
  const t = { DOP: { receivable: 0, overdue: 0, paid: 0, paidTotal: 0 }, USD: { receivable: 0, overdue: 0, paid: 0, paidTotal: 0 } };
  const monthStart = today.slice(0, 8) + '01';
  for (const i of invoices) {
    const c = t[i.currency] || t.DOP; const a = Number(i.amount) || 0;
    if (i.status === 'pending' || i.status === 'overdue') {
      c.receivable += a;
      if (i.status === 'overdue' || i.due_date < today) c.overdue += a;
    } else if (i.status === 'paid') {
      c.paidTotal += a;   // todo lo cobrado, de cualquier mes
      if (i.paid_at && todayDO(new Date(i.paid_at)) >= monthStart) c.paid += a;
    }
  }
  for (const k of Object.keys(t)) for (const f of Object.keys(t[k])) t[k][f] = Math.round(t[k][f] * 100) / 100;
  return t;
}


// De qué producto era el correo que respondió (por el asunto «Re: …»): nexo, direct o topografia (por defecto).
function replyOffer(reply) {
  const sub = String((reply && reply.subject) || '').toLowerCase();
  if (/nexo|qui[eé]n tiene cada tarea|pendientes de su equipo/.test(sub)) return 'nexo';
  if (/direct|portales de (todos )?sus clientes|entrando a los portales|credenciales/.test(sub)) return 'direct';
  return 'topografia';
}

// Borrador para contestar a quien respondió una promoción (el usuario lo revisa y puede editarlo antes de enviar).
// Nexo y Direct ofrecen la demo breve que prometía el correo; ToPo-CaSa envía el enlace de prueba guardado.
// Solo dice lo que sabemos de cada sistema (sin precios ni funciones inventadas).
function trialReply(reply, trial = {}) {
  // Buzones genéricos («info», «ventas»…) no son un nombre de persona: se saluda sin nombre.
  const raw = cleanName(reply.from_name) || '';
  const name = /^(info|informaci[oó]n|ventas|contacto|admin|administraci[oó]n|soporte|contabilidad|oficina|recepci[oó]n|gerencia|facturaci[oó]n|compras|rrhh|hola)$/i.test(raw) ? '' : raw;
  const link = String((trial && trial.link) || '').trim();
  const phone = String((trial && trial.phone) || '').trim();
  const offer = replyOffer(reply), biz = businessName();
  const hola = name ? `Hola ${name},` : 'Hola, buenas tardes,';
  const contacto = phone ? ` o al ${phone}` : '';
  const sub = String(reply.subject || '').trim();
  const reSub = fallback => (sub ? (/^re:/i.test(sub) ? sub : `Re: ${sub}`) : fallback);
  if (offer === 'nexo') {
    return { offer, subject: reSub('Demo de Nexo'), body: [
      hola, '',
      'Muchas gracias por su interés en Nexo. Es nuestro sistema para organizar el trabajo de un equipo: cada tarea tiene su responsable, su fecha de entrega y su estado, y todo el equipo lo ve en un solo lugar.', '',
      'Con gusto le hacemos una demostración breve, sin compromiso, para que lo vea funcionando y pensemos juntos cómo se adapta a su equipo. ¿Qué día y a qué hora de esta semana le queda mejor? Puede responder a este mismo correo' + contacto + '.', '',
      'Si desea conocer más antes de la demo, puede visitar https://nexo.casalabs.com.do/', '',
      `Quedamos atentos.\n\nSaludos,\n${biz}`,
    ].join('\n') };
  }
  if (offer === 'direct') {
    return { offer, subject: reSub('Demo de Direct'), body: [
      hola, '',
      'Muchas gracias por su interés en Direct. Es nuestro sistema para firmas contables y empresas que atienden a varios clientes: las credenciales de cada cliente quedan cifradas en un solo lugar, los portales del gobierno y de los bancos se abren con un clic sin instalar extensiones, y le ayuda con el 606 y 607 y con el cálculo de ITBIS y renta.', '',
      'Con gusto le hacemos una demostración breve, sin compromiso. ¿Qué día y a qué hora de esta semana le queda mejor? Puede responder a este mismo correo' + contacto + '.', '',
      `Quedamos atentos.\n\nSaludos,\n${biz}`,
    ].join('\n') };
  }
  const body = [
    hola, '',
    'Gracias por su interés en ToPo-CaSa, nuestro sistema de topografía para ingenieros y constructoras.', '',
    link ? `Aquí tiene un enlace para probar el servicio:\n${link}` : '[Pegue aquí el enlace de prueba]', '',
    `Cuando lo haya visto, comuníquese con nosotros por este mismo correo${phone ? ` o al ${phone}` : ''} y lo conversamos con calma.`,
  ].join('\n');
  return { offer, subject: reSub('Prueba de ToPo-CaSa'), body };
}

module.exports = { trialReply, replyOffer, todayDO, daysBetween, parseTags, money, dateDO, fillVars, UNSUBSCRIBE_FOOTER, unsubscribeFooter, autoPromo, cleanName, bankBlock, OFFERS, reminderMessage, receiptMessage, receiptNumber, shouldRemindToday, parseDays, parseDates, parsePerDay, sentToday, isScheduledToday, normalizeRecipients, cleanItems, lineTotal, itemsTotal, docNumber, round2, spreadDays, parseSchedule, DEFAULT_REMIND_DAYS, totals, businessName };
