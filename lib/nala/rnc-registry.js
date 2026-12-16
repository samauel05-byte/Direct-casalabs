// DGII's official taxpayer registry file (DGII_RNC.zip, published at
// dgii.gov.do). It adds what the Consulta RNC page does not show: the date of
// constitution (legal entities) or start of operations (individuals). The file
// (~22 MB zipped) is cached per server instance and refreshed when DGII
// publishes a new one.
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');

const URL_ZIP = process.env.NALA_DGII_RNC_ZIP_URL || 'https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip';
const CACHE = path.join(os.tmpdir(), `nala-dgii-rnc-${require('crypto').createHash('sha1').update(URL_ZIP).digest('hex').slice(0, 10)}.txt`);
const META = `${CACHE}.json`;
const MAX_AGE_MS = 12 * 3600 * 1000;
let memory = null; // { text, lastModified, loadedAt }
let loading = null;

async function download() {
  const res = await fetch(URL_ZIP, { headers: { 'User-Agent': 'Mozilla/5.0 NALA' }, signal: AbortSignal.timeout(40000) });
  if (!res.ok) throw new Error(`El archivo de RNC de la DGII respondió ${res.status}.`);
  const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
  const entry = Object.values(zip.files).find(f => /DGII_RNC\.TXT$/i.test(f.name));
  if (!entry) throw new Error('El archivo de RNC de la DGII cambió de estructura.');
  const text = (await entry.async('nodebuffer')).toString('latin1');
  const lastModified = res.headers.get('last-modified') || null;
  try { fs.writeFileSync(CACHE, text, 'latin1'); fs.writeFileSync(META, JSON.stringify({ lastModified, loadedAt: Date.now() })); } catch { /* sin disco: sólo memoria */ }
  return { text, lastModified, loadedAt: Date.now() };
}

async function registry() {
  if (memory && Date.now() - memory.loadedAt < MAX_AGE_MS) return memory;
  if (!memory) {
    try {
      const meta = JSON.parse(fs.readFileSync(META, 'utf8'));
      if (Date.now() - meta.loadedAt < MAX_AGE_MS) memory = { text: fs.readFileSync(CACHE, 'latin1'), ...meta };
      if (memory) return memory;
    } catch { /* sin caché local */ }
  }
  loading ||= download().then(r => { memory = r; return r; }).finally(() => { loading = null; });
  return loading;
}

const toIso = d => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(d || '').trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

function parseLine(line) {
  const c = line.replace(/\r$/, '').split('|').map(x => x.trim());
  return { rnc: c[0], nombre: c[1] || null, nombre_comercial: c[2] || null, actividad: c[3] || null,
    fecha_constitucion: toIso(c[8]), estado: c[9] || null, regimen: c[10] || null };
}

async function find(rnc) {
  const reg = await registry();
  const needle = `\n${rnc}|`;
  let i = reg.text.startsWith(`${rnc}|`) ? 0 : reg.text.indexOf(needle);
  if (i < 0) return { found: false, file_date: reg.lastModified };
  if (i > 0) i += 1;
  const end = reg.text.indexOf('\n', i);
  return { found: true, ...parseLine(reg.text.slice(i, end < 0 ? undefined : end)), file_date: reg.lastModified, source_url: URL_ZIP };
}

// ── Búsqueda por nombre / RNC en el padrón ────────────────────────────────────────────────────────────────────────
const ACC = { A: 'AÁÀÂÄ', E: 'EÉÈÊË', I: 'IÍÌÎÏ', O: 'OÓÒÔÖ', U: 'UÚÙÛÜ', N: 'NÑ' };
const stripAccents = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Palabra → expresión que acepta mayúsculas/minúsculas y con o sin tilde (el archivo viene en latin1 y a veces con tildes).
const wordRe = w => escRe(stripAccents(w).toUpperCase()).split('').map(c => (ACC[c] ? `[${ACC[c]}]` : c)).join('');

// Devuelve hasta `limit` contribuyentes cuyo nombre o nombre comercial contiene TODAS las palabras buscadas, o cuyo RNC empieza con los dígitos dados.
async function search(query, { limit = 30 } = {}) {
  const reg = await registry();
  const text = reg.text;
  const q = String(query || '').trim();
  const digits = q.replace(/\D/g, '');
  const out = []; let truncated = false;
  const push = i => {
    const end = text.indexOf('\n', i);
    const row = parseLine(text.slice(i, end < 0 ? undefined : end));
    if (!row.rnc) return true;
    if (out.length >= limit) { truncated = true; return false; }
    out.push(row); return true;
  };
  if (digits.length >= 4 && digits.length === q.replace(/[\s-]/g, '').length) {
    // RNC (o parte inicial de un RNC): las líneas empiezan por el RNC.
    let i = text.startsWith(`${digits}`) ? 0 : text.indexOf(`\n${digits}`) + 1;
    if (i === 0 && !text.startsWith(digits)) return { results: [], truncated: false, file_date: reg.lastModified };
    while (i >= 0 && i < text.length) {
      if (!push(i)) break;
      const nx = text.indexOf(`\n${digits}`, i + 1); i = nx < 0 ? -1 : nx + 1;
    }
    return { results: out, truncated, file_date: reg.lastModified };
  }
  const words = stripAccents(q).toUpperCase().split(/[^A-Z0-9&]+/).filter(w => w.length >= 2).slice(0, 6);
  if (!words.length) return { results: [], truncated: false, file_date: reg.lastModified };
  // La palabra más larga se busca en todo el texto; las demás se comprueban en la misma línea.
  const sorted = [...words].sort((a, b) => b.length - a.length);
  const first = new RegExp(wordRe(sorted[0]), 'gi');
  const rest = sorted.slice(1).map(w => new RegExp(wordRe(w), 'i'));
  let m, lastLine = -1;
  while ((m = first.exec(text)) !== null) {
    const start = text.lastIndexOf('\n', m.index) + 1;
    if (start === lastLine) continue;
    lastLine = start;
    const end = text.indexOf('\n', start);
    const line = text.slice(start, end < 0 ? undefined : end);
    // Solo el nombre y el nombre comercial (campos 2 y 3), no la actividad ni otros campos.
    const cols = line.split('|'); const hay = `${cols[1] || ''}|${cols[2] || ''}`;
    if (!new RegExp(wordRe(sorted[0]), 'i').test(hay)) { first.lastIndex = (end < 0 ? text.length : end + 1); continue; }
    if (!rest.every(r => r.test(hay))) { first.lastIndex = (end < 0 ? text.length : end + 1); continue; }
    if (!push(start)) break;
    first.lastIndex = (end < 0 ? text.length : end + 1);
  }
  return { results: out, truncated, file_date: reg.lastModified };
}

module.exports = { find, search, parseLine, URL_ZIP, _setTextForTests: t => { memory = { text: t, lastModified: 'test', loadedAt: Date.now() }; } };
