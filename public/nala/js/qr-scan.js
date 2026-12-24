// NALA · lee el código QR (timbre) de los e-CF en el navegador, al subir el archivo.
// Imágenes (foto o escaneo) y PDF (cada página se dibuja y se busca el QR) con jsQR. Devuelve [{page, text}] con los QR cuyo
// enlace es de la DGII; el servidor los valida y rellena NCF, fecha, total y RNC con ellos. Si no hay QR o no se lee, no pasa nada:
// la factura se lee solo con IA como siempre.
(function (root) {
  const MAX_PAGES = 40, MAX_SIDE = 2400, TIMEOUT_MS = 30000;

  // Qué parte de la imagen ocupa el QR (0–1): si es grande, la foto es «solo del QR» y no hay factura que leer con IA.
  function areaRatio(l, w, h) {
    try { const pts = [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner]; let a = 0;
      for (let i = 0; i < 4; i++) { const p = pts[i], q = pts[(i + 1) % 4]; a += p.x * q.y - q.x * p.y; }
      return Math.max(0, Math.min(1, Math.abs(a) / 2 / (w * h))); } catch (e) { return 0; }
  }
  // Intento rápido: imagen tal cual y a la mitad. Intento profundo (solo si el rápido no halló nada): con más contraste (sombras, ruido
  // de escáner) y ampliada, que rescata escaneos flojos. Un QR con módulos de menos de ~3 px (escaneo a menos de 200 dpi) no se puede leer.
  function decodeCanvas(canvas, deep) {
    const tries = deep ? [{ k: 1, f: 'grayscale(1) contrast(1.6)' }, { k: 1, f: '' }, { k: 1.5, f: 'grayscale(1) contrast(1.6)' }, { k: 0.5, f: '' }]
      : [{ k: 1, f: '' }, { k: 0.5, f: '' }];
    for (const t of tries) {
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(canvas.width * t.k)); c.height = Math.max(1, Math.round(canvas.height * t.k));
      const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; if (t.f) x.filter = t.f;
      x.drawImage(canvas, 0, 0, c.width, c.height);
      const d = x.getImageData(0, 0, c.width, c.height);
      const r = root.jsQR(d.data, c.width, c.height, { inversionAttempts: 'attemptBoth' });
      if (r && r.data) return { text: r.data, ratio: areaRatio(r.location, c.width, c.height) };
    }
    return null;
  }

  const isDgii = t => /^https?:\/\/[^/]*dgii\.gov\.do\//i.test(String(t || '').trim());

  async function fromImage(file, deep) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('imagen')); i.src = url; });
      const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const q = decodeCanvas(c, deep);
      return q && isDgii(q.text) ? [{ page: 1, text: q.text, ratio: q.ratio }] : [];
    } finally { URL.revokeObjectURL(url); }
  }

  async function fromPdf(file, deep) {
    if (!root.pdfjsLib) return [];
    if (root.pdfjsLib.GlobalWorkerOptions && !root.pdfjsLib.GlobalWorkerOptions.workerSrc) root.pdfjsLib.GlobalWorkerOptions.workerSrc = '/cami/vendor/pdf.worker.min.js';
    const pdf = await root.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const out = [];
    if (deep && pdf.numPages > 10) return out;   // el intento profundo es lento: solo en documentos cortos
    for (let p = 1; p <= Math.min(pdf.numPages, MAX_PAGES); p++) {
      const page = await pdf.getPage(p); const v0 = page.getViewport({ scale: 1 });
      const k = Math.min(deep ? 4 : 3, (deep ? 3200 : MAX_SIDE) / Math.max(v0.width, v0.height));
      const vp = page.getViewport({ scale: k });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const q = decodeCanvas(c, deep);
      if (q && isDgii(q.text)) out.push({ page: p, text: q.text, ratio: q.ratio });
    }
    return out;
  }

  // Nunca lanza: ante cualquier problema devuelve [].
  async function scan(file) {
    try {
      if (!root.jsQR || !file) return [];
      const name = String(file.name || '').toLowerCase();
      const isPdf = /\.pdf$/.test(name) || file.type === 'application/pdf';
      const isImg = /\.(jpe?g|png)$/.test(name) || /^image\//.test(file.type || '');
      if (!isPdf && !isImg) return [];
      const run = deep => Promise.race([isPdf ? fromPdf(file, deep) : fromImage(file, deep), new Promise(ok => setTimeout(() => ok([]), TIMEOUT_MS))]);
      const fast = await run(false);
      return fast.length ? fast : await run(true);
    } catch (e) { return []; }
  }

  root.QrScan = { scan, decodeCanvas };
})(typeof window !== 'undefined' ? window : globalThis);
