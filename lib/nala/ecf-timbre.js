// Validación de e-CF contra la DGII usando los datos del timbre (código QR) del comprobante.
// Servicio público «Consulta timbre» (https://ecf.dgii.gov.do/ecf/consultatimbre): no usa claves ni certificados.
const BASE = 'https://ecf.dgii.gov.do/ecf/consultatimbre';
const KEYS = ['rncemisor', 'rnccomprador', 'encf', 'fechaemision', 'montototal', 'fechafirma', 'codigoseguridad'];

// Acepta el enlace completo del QR o un objeto con los parámetros. Devuelve {ok, params|error}.
function parseQr(input) {
  let src = {};
  if (input && typeof input === 'object') {
    for (const k of KEYS) if (input[k] != null) src[k] = String(input[k]);
  } else {
    let url;
    try { url = new URL(String(input || '').trim()); } catch (e) { return { ok: false, error: 'Pega el enlace completo que trae el código QR de la factura.' }; }
    if (!/(^|\.)dgii\.gov\.do$/i.test(url.hostname)) return { ok: false, error: 'El enlace debe ser de la DGII (ecf.dgii.gov.do).' };
    for (const [k, v] of url.searchParams) if (KEYS.includes(k.toLowerCase())) src[k.toLowerCase()] = v;
  }
  const p = {};
  for (const k of KEYS) p[k] = String(src[k] ?? '').trim();
  if (!/^\d{9}(\d{2})?$/.test(p.rncemisor)) return { ok: false, error: 'Falta el RNC del emisor (9 u 11 dígitos).' };
  if (!/^E\d{2}\d{10}$/i.test(p.encf)) return { ok: false, error: 'El e-NCF no tiene el formato esperado (E + 2 dígitos del tipo + 10 de secuencia).' };
  if (!/^[A-Za-z0-9]{6}$/.test(p.codigoseguridad)) return { ok: false, error: 'Falta el código de seguridad (6 caracteres) del QR.' };
  if (p.rnccomprador && !/^\d{9}(\d{2})?$/.test(p.rnccomprador)) return { ok: false, error: 'El RNC del comprador no es válido.' };
  if (p.montototal && !/^\d+(\.\d{1,2})?$/.test(p.montototal.replace(/,/g, ''))) return { ok: false, error: 'El monto total no es válido.' };
  p.montototal = p.montototal.replace(/,/g, '');
  p.encf = p.encf.toUpperCase();
  return { ok: true, params: p };
}

function buildUrl(p) {
  const q = new URLSearchParams();
  for (const k of KEYS) if (p[k]) q.set(k, p[k]);
  return `${BASE}?${q.toString().replace(/\+/g, '%20')}`;
}

const text = html => String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n')
  .replace(/&nbsp;/g, ' ').replace(/&#xF3;/gi, 'ó').replace(/&#xE9;/gi, 'é').replace(/&#xED;/gi, 'í').replace(/&#xE1;/gi, 'á').replace(/&#xFA;/gi, 'ú').replace(/&amp;/g, '&')
  .split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

// Clasifica el texto de la página de resultado de la DGII.
function classify(html) {
  const t = text(html);
  const flat = t.toLowerCase();
  let state = 'unknown';
  if (/no fue encontrada/.test(flat)) state = 'not_found';
  else if (/aceptado condicional/.test(flat)) state = 'conditional';
  else if (/rechazad/.test(flat)) state = 'rejected';
  else if (/anulad/.test(flat)) state = 'voided';
  else if (/aceptado/.test(flat)) state = 'accepted';
  const body = t.split('\n').filter(l => !/^Consultas Factura Electr/i.test(l) && !/^Verificaci.n e-NCF$/i.test(l));
  return { state, detail: body.join('\n').slice(0, 800) };
}

const LABEL = {
  accepted: 'Aceptado por la DGII', conditional: 'Aceptado condicional', rejected: 'Rechazado por la DGII', voided: 'Anulado',
  not_found: 'No encontrado en la DGII', unknown: 'La DGII respondió algo que no se pudo interpretar',
};

async function consult(params, fetchImpl = fetch) {
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetchImpl(buildUrl(params), { signal: ctrl.signal, headers: { accept: 'text/html' } });
    if (!res.ok) return { state: 'unavailable', label: `La DGII no respondió (${res.status}). Intenta más tarde.`, detail: '' };
    const out = classify(await res.text());
    return { ...out, label: LABEL[out.state] };
  } catch (e) {
    return { state: 'unavailable', label: 'No se pudo conectar con la DGII. Intenta más tarde.', detail: '' };
  } finally { clearTimeout(timer); }
}

module.exports = { parseQr, buildUrl, classify, consult, LABEL, BASE };
