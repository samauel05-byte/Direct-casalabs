/* Carga masiva y lotes. Los archivos van directo al almacenamiento privado
   con enlaces firmados; el procesamiento es un conjunto de trabajos
   persistentes en el servidor que avanzan aunque se cierre esta pantalla
   (worker programado) y que esta pestaña también impulsa mientras está abierta. */
(function () {
  const { esc, int, period, ms } = NALA;
  const ACCEPT = '.jpg,.jpeg,.png,.pdf,.zip,.rar,.xlsx,.xlsm,.xls,.csv';

  // Abre CAMI (606/607/IT-1) con la empresa y el período ya puestos: CAMI trae solo lo aprobado en NALA.
  NALA.camiUrl = (clientId, per) => {
    const c = (NALA.state.clients || []).find(x => x.id === clientId) || {};
    const q = new URLSearchParams({ rnc: String(c.rnc || c.cedula || '').replace(/\D/g, ''), periodo: String(per || ''), razon: c.legal_name || '' });
    return `/cami/itbis-web.html?${q}`;
  };
  NALA.openCami = (clientId, per) => window.open(NALA.camiUrl(clientId, per), 'serp-cami');

  // Ventana para subir/pegar el Excel del IR-17 / B11 (compras a informales). La usan el detalle
  // del lote y la pantalla «Exportar»: `endpoint` y `extra` dicen dónde se crean los comprobantes.
  NALA.openB11 = async (endpoint, extra = {}, presetFile = null) => {
    const pr = NALA.modal({ title: 'Agregar comprobantes B11 / IR-17 desde Excel', okText: 'Agregar', wide: true,
      body: `<p class="muted" style="margin-bottom:8px">Suba el Excel (si trae una hoja por mes, se usa la del período del lote: columnas <b>Cédula · NCF · Base · Retención · ITBIS</b>) o copie las filas con <b>Fecha · NCF · No.ck · Cédula · Nombre · Monto · Retención · Valor de pago</b> y péguelas aquí. Cada fila se crea como comprobante B11 (compra a informal) del 606 de este período, <b>ya APROBADO</b> y con tipo de bien/servicio <b>09</b> (el Excel ya se revisó allá; NALA solo lo prepara para la DGII): ITBIS 18 % retenido al 100 % y retención de renta.</p>
        <div class="row" style="margin-bottom:8px"><label class="btn sm">📎 Subir el Excel (.xlsx / .csv)<input id="b11-file" type="file" accept=".xlsx,.csv,.txt" hidden></label><span class="muted" id="b11-fname">o pegue las filas aquí abajo</span></div>
        <textarea id="b11-text" rows="9" style="width:100%;font-family:monospace" placeholder="Pegue aquí las filas copiadas del Excel"></textarea>
        <div class="row" style="margin-top:8px"><label>Tipo de retención de ISR (para todas las filas) <select id="b11-tipo">${NALA.catalogOptions((NALA.state.me.catalogs || {}).tipoRetencionIsr, '03', { blank: false }).replace('value="03"', 'value="03" selected')}</select></label></div>
        <div class="row" style="margin-top:8px"><label>Retención si la fila no la trae (%) <input id="b11-rate" type="number" step="0.01" value="3" style="width:80px"></label>
        <label><input type="checkbox" id="b11-itbis" checked> Calcular ITBIS 18 % y retenerlo al 100 %</label></div>`,
      onOk: async m => {
        const text = m.querySelector('#b11-text').value;
        const file = m.querySelector('#b11-file').files[0];
        if (!text.trim() && !file) throw new Error('Suba el Excel o pegue las filas.');
        let upload = {};
        if (file && !text.trim()) {
          if (file.size > 3 * 1024 * 1024) throw new Error('El archivo es muy grande (máx. 3 MB).');
          const bytes = new Uint8Array(await file.arrayBuffer()); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          upload = { file_base64: btoa(bin), file_name: file.name };
        }
        const r = await NALA.api('POST', endpoint, { ...extra, text, ...upload, isr_tipo: m.querySelector('#b11-tipo').value, retention_rate: Number(m.querySelector('#b11-rate').value), itbis: m.querySelector('#b11-itbis').checked });
        NALA.lastImport = r;
        NALA.toast(`${r.created} comprobante(s) B11 agregados y aprobados${r.sheet ? ` (hoja «${r.sheet}»)` : ''}${r.already ? ` · ${r.already} ya existían (se omitieron)` : ''}${r.with_errors ? ` · ${r.with_errors} traen errores (revísalos en Auditoría: impiden exportar)` : ''}${r.skipped?.length ? ` · ${r.skipped.length} omitidos (anulados)` : ''}${r.errors?.length ? ` · ${r.errors.length} con error (líneas ${r.errors.map(e => e.line).join(', ')})` : ''}${r.warnings?.length ? ` · ⚠ ${r.warnings.length} con cédula incompleta (líneas ${r.warnings.slice(0, 8).map(e => e.line).join(', ')})` : ''}.`, r.errors?.length || r.warnings?.length ? 'err' : 'ok');
        return true;
      } });
    // El archivo ya elegido (por ejemplo, un Excel soltado en «+ Archivos») y el nombre del archivo a la vista.
    const fin = document.querySelector('#b11-file'); const fname = document.querySelector('#b11-fname');
    if (fin) {
      if (presetFile) { const dt = new DataTransfer(); dt.items.add(presetFile); fin.files = dt.files; }
      const show = () => { if (fname) fname.textContent = fin.files[0] ? `📎 ${fin.files[0].name}` : 'o pegue las filas aquí abajo'; };
      fin.addEventListener('change', show); show();
    }
    const ok = await pr;
    return !!ok;
  };


  // Ventana para subir el Excel de ventas del 607 (reporte del POS / sistema de facturación del cliente).
  NALA.openVentas607 = async (endpoint, presetFile = null, extra = {}) => {
    const pr = NALA.modal({ title: 'Agregar ventas al 607 desde Excel', okText: 'Agregar', wide: true,
      body: `<p class="muted" style="margin-bottom:8px">Suba el Excel (.xls, .xlsx o .csv) de ventas con columnas <b>NCF · RNC/Cédula · Nombre · Fecha · Importe (sin ITBIS) · ITBIS · Total</b> (y, si la trae, <b>Tipo de cobro</b>). Cada fila se crea como venta del 607, <b>pendiente de revisión</b>. Los NCF que ya están en el 607 de esta empresa no se duplican.</p>
        <div class="row" style="margin-bottom:8px"><label class="btn sm">📎 Subir el Excel<input id="v-file" type="file" accept=".xls,.xlsx,.xlsm,.csv,.txt" hidden></label><span class="muted" id="v-fname">o pegue las filas aquí abajo</span></div>
        <textarea id="v-text" rows="7" style="width:100%;font-family:monospace" placeholder="Pegue aquí las filas copiadas del Excel (con el encabezado)"></textarea>
        <div class="row" style="margin-top:8px"><label>Tipo de ingreso <select id="v-tipo">${NALA.catalogOptions((NALA.state.me.catalogs || {}).tipoIngreso, '01', { blank: false })}</select></label>
        <label>Forma de pago si el Excel no la trae <select id="v-pago"><option value="01">Efectivo</option><option value="02">Cheque / transferencia / depósito</option><option value="03">Tarjeta</option><option value="04">Venta a crédito</option></select></label></div>`,
      onOk: async m => {
        const text = m.querySelector('#v-text').value; const file = m.querySelector('#v-file').files[0];
        if (!text.trim() && !file) throw new Error('Suba el Excel o pegue las filas.');
        let upload = {};
        if (file && !text.trim()) {
          if (file.size > 3 * 1024 * 1024) throw new Error('El archivo es muy grande (máx. 3 MB).');
          const bytes = new Uint8Array(await file.arrayBuffer()); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          upload = { file_base64: btoa(bin), file_name: file.name };
        }
        const r = await NALA.api('POST', endpoint, { ...extra, text, ...upload, tipo_ingreso: m.querySelector('#v-tipo').value, forma_pago: m.querySelector('#v-pago').value });
        NALA.lastImport = r;
        NALA.toast(`${r.created} venta(s) agregadas al 607${r.already ? ` · ${r.already} ya existían (se omitieron)` : ''}${r.with_errors ? ` · ${r.with_errors} traen errores (revísalas en Auditoría)` : ''}${r.errors?.length ? ` · ${r.errors.length} filas con error (líneas ${r.errors.map(e => e.line).join(', ')})` : ''}.`, r.errors?.length ? 'err' : 'ok');
        return true;
      } });
    const fin = document.querySelector('#v-file'); const fname = document.querySelector('#v-fname');
    if (fin) {
      if (presetFile) { const dt = new DataTransfer(); dt.items.add(presetFile); fin.files = dt.files; }
      const show = () => { if (fname) fname.textContent = fin.files[0] ? `📎 ${fin.files[0].name}` : 'o pegue las filas aquí abajo'; };
      fin.addEventListener('change', show); show();
    }
    return !!(await pr);
  };

  // Mensaje de error de un trabajo. El aviso de «sin saldo de OpenAI» es solo para
  // administradores; los demás ven un texto genérico sin detalles de la cuenta.
  const NO_CREDITS_TAG = '[SIN_SALDO_IA]';
  const fixErr = msg => {
  const m = String(msg || '');
  if (!m.includes(NO_CREDITS_TAG)) return m;
  return NALA.state.me?.is_admin
    ? '💳 Se acabó el saldo de OpenAI. Recarga en platform.openai.com/settings/organization/billing y pulsa «Reprocesar fallidos».'
    : 'El servicio de lectura no está disponible por ahora. Avisa al administrador.';
  };

  // Piso de progreso por lote: aunque el servidor ya calcula un porcentaje que
  // sólo sube para archivos sueltos, un ZIP puede revelar más archivos a mitad
  // de camino. Guardamos el máximo visto para que la barra nunca retroceda
  // mientras el lote procesa; se olvida cuando termina.
  const progressFloor = {};

  // ── Bomba de trabajos: mientras NALA esté abierto y haya trabajos ───────
  let pumping = false;
  NALA.pump = async function pump() {
    if (pumping) return; pumping = true;
    try {
      for (let i = 0; i < 200; i++) {
        const r = await NALA.api('POST', 'jobs/tick').catch(() => null);
        NALA.onTick?.(r);
        const s = await NALA.api('GET', 'stats').catch(() => null);
        if (!s || !s.stats.jobs_pending) break;
        await new Promise(res => setTimeout(res, r?.processed ? 300 : 2500));
      }
    } finally { pumping = false; NALA.onTick?.(null); }
  };

  async function sha256(file) {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function put(url, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`Carga rechazada (${xhr.status})`)));
      xhr.onerror = () => reject(new Error('Error de red al subir el archivo'));
      xhr.send(file);
    });
  }

  // Uploads files into a batch: hash → register → signed PUT → complete.
  async function uploadFiles(batchId, files, report) {
    const prepared = [];
    for (const file of files) {
      report(file.name, 'Calculando huella…');
      const sha = await sha256(file);
      // QR de los e-CF (NCF, fecha, total y RNC salen de la DGII); si no hay QR o no se lee, se sigue solo con IA.
      let qr = [];
      if (window.QrScan) { report(file.name, 'Buscando código QR…'); qr = await window.QrScan.scan(file); }
      prepared.push({ file, sha256: sha, qr });
    }
    const reg = await NALA.api('POST', `batches/${batchId}/files`, { files: prepared.map(p => ({ name: p.file.name, size: p.file.size, sha256: p.sha256, ...(p.qr && p.qr.length ? { qr: p.qr } : {}) })) });
    let okCount = 0; let repeated = 0;
    for (const r of reg.files) {
      const p = prepared.find(x => x.file.name === r.name);
      if (r.error) { report(r.name, r.already_processed ? r.error : `✕ ${r.error}`, 'crit', r.already_processed?.batch_id); if (r.already_processed) repeated++; continue; }
      if (r.already && !r.upload_url) { report(r.name, 'Ya estaba en el lote (misma huella)', 'warn'); continue; }
      try {
        await put(r.upload_url, p.file, f => report(r.name, `Subiendo ${Math.round(f * 100)}%`));
        await NALA.api('POST', `batches/${batchId}/files/${r.document_id}/complete`);
        report(r.name, '✓ Recibido', 'ok'); okCount++;
      } catch (e) { report(r.name, `✕ ${e.message}`, 'crit'); }
    }
    if (repeated) NALA.toast(`${repeated} factura(s) ya habían sido cargadas antes y no se vuelven a leer.`, 'err');
    return okCount;
  }

  function uploadForm(root, { batch = null } = {}) {
    const s = NALA.state;
    const year = Number((s.period || NALA.prevMonth()).slice(0, 4)); const month = (s.period || NALA.prevMonth()).slice(4);
    root.innerHTML = `<div class="card stack" style="max-width:900px"><h2>${batch ? `Agregar archivos a "${esc(batch.name)}"` : 'Nuevo lote'}</h2>
      ${batch ? '' : `<div class="row">
        <label class="f" style="flex:2;min-width:240px"><span>Empresa</span><select id="b-client">${NALA.clientOptions(s.client, { includeAll: !s.client, allLabel: '— Elegir empresa —' })}</select></label>
        <label class="f"><span>Mes</span><select id="b-month">${Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map(m => `<option ${m === month ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        <label class="f"><span>Año</span><input id="b-year" type="number" min="2018" max="2099" value="${year}" style="width:90px"></label>
        <label class="f"><span>Formato</span><select id="b-format"><option value="606" ${s.format !== '607' ? 'selected' : ''}>606 · Compras</option><option value="607" ${s.format === '607' ? 'selected' : ''}>607 · Ventas</option></select></label>
        <label class="f" style="flex:2;min-width:200px"><span>Nombre del lote</span><input id="b-name" maxlength="120" placeholder="Ej. Compras agosto — caja chica"></label></div>`}
      <div class="drop" id="drop" tabindex="0">📎 Arrastre aquí facturas <b>JPG, PNG, PDF o ZIP</b>, o haga clic para elegirlas.<br><small>PDF de varias páginas y varias facturas por página se separan automáticamente. RAR no es compatible: use ZIP.</small></div>
      <input type="file" id="files" multiple accept="${ACCEPT}" hidden>
      <div class="row" style="gap:10px"><button class="btn" id="qrcam" type="button">📷 Tomar foto del código QR</button><span class="muted">Fotografía solo el QR de la factura electrónica (e-CF): NALA crea el comprobante con el NCF, la fecha, el total y el RNC que dice la DGII. En el celular abre la cámara.</span></div>
      <input type="file" id="qrcam-file" accept="image/*" capture="environment" hidden>
      ${batch ? '' : `<div class="row" style="gap:10px"><button class="btn" id="xl" type="button">📊 <span id="xl-txt">Subir Excel de ventas (607)</span></button><span class="muted" id="xl-hint">El Excel se carga directo como ventas del 607 de la empresa y el mes de arriba (sin tener que abrir un lote 606).</span></div><input type="file" id="xl-file" accept=".xlsx,.xlsm,.xls,.csv" hidden>`}
      <div id="flist"></div>
      <div class="row"><button class="btn primary" id="go" disabled>${batch ? 'Subir y procesar' : 'Crear lote, subir y procesar'}</button><button class="btn" id="cancel">Cancelar</button></div></div>`;
    let selected = [];
    const idem = crypto.randomUUID();
    const listEl = root.querySelector('#flist');
    const status = {};
    const draw = () => {
      listEl.innerHTML = selected.length ? `<div class="table-wrap"><table><tr><th>Archivo</th><th class="num">Tamaño</th><th>Estado</th></tr>${selected.map(f => `<tr><td>${esc(f.name)}</td><td class="num">${(f.size / 1024).toFixed(0)} KB</td><td>${status[f.name] ? (status[f.name][0].length > 40 ? `<div class="issue ${status[f.name][1] === 'crit' ? 'critical' : 'warning'}"><span class="ico">✕</span><span>${esc(status[f.name][0])}${status[f.name][2] ? ` <a class="btn sm" href="#/lotes/${encodeURIComponent(status[f.name][2])}">Abrir lote →</a>` : ''}</span></div>` : `<span class="badge ${status[f.name][1] || ''}">${esc(status[f.name][0])}</span>`) : ''}</td></tr>`).join('')}</table></div>` : '';
      root.querySelector('#go').disabled = !selected.length;
    };
    const add = list => {
      list = Array.from(list);
      // Un Excel/CSV no es una factura: es el IR-17 / compras B11 y se importa aparte.
      const sheets = list.filter(f => /\.(xlsx|xlsm|xls|csv)$/i.test(f.name));
      if (sheets.length) {
        list = list.filter(f => !sheets.includes(f));
        if (batch && batch.format === '606') {
          NALA.toast('Ese archivo es un Excel (IR-17 / compras B11): se importa como comprobantes B11, no como factura.', 'ok');
          NALA.openB11(`batches/${batch.id}/b11`, {}, sheets[0]).then(done => { if (done) NALA.go(`#/lotes/${batch.id}`); });
        } else if (batch && batch.format === '607') {
          NALA.toast('Ese archivo es un Excel de ventas: se importa como ventas del 607, no como factura.', 'ok');
          NALA.openVentas607(`batches/${batch.id}/ventas607`, sheets[0]).then(done => { if (done) NALA.go(`#/lotes/${batch.id}`); });
        } else if (!batch) {
          // «Nuevo lote» sin lote creado: el Excel va directo al 607 (ventas) o al 606 (IR-17 / B11) de la empresa y el mes elegidos arriba.
          const clientId = root.querySelector('#b-client')?.value; const period = `${root.querySelector('#b-year')?.value}${root.querySelector('#b-month')?.value}`;
          const fmt = root.querySelector('#b-format')?.value;
          if (!clientId) NALA.toast('Elija primero la empresa (arriba) y vuelva a subir el Excel.', 'err');
          else {
            NALA.lastImport = null;
            const run = fmt === '607' ? NALA.openVentas607('invoices/import-ventas607', sheets[0], { client_id: clientId, period }) : NALA.openB11('invoices/import-b11', { client_id: clientId, period }, sheets[0]);
            run.then(done => { if (done && NALA.lastImport?.batch_id) NALA.go(`#/lotes/${NALA.lastImport.batch_id}`); });
          }
        }
      }
      for (const f of list) if (!selected.some(x => x.name === f.name && x.size === f.size)) selected.push(f);
      for (const f of selected) if (/\.rar$/i.test(f.name)) status[f.name] = ['RAR no es compatible: comprima en ZIP', 'crit'];
      draw();
    };
    const drop = root.querySelector('#drop'); const input = root.querySelector('#files');
    // Botón del Excel (solo en «Nuevo lote»): el texto sigue al formato elegido (607 ventas / 606 IR-17-B11).
    const xl = root.querySelector('#xl');
    if (xl) {
      const label = () => { const f = root.querySelector('#b-format').value; root.querySelector('#xl-txt').textContent = f === '607' ? 'Subir Excel de ventas (607)' : 'Subir Excel del IR-17 / compras B11 (606)'; root.querySelector('#xl-hint').textContent = f === '607' ? 'El Excel se carga directo como ventas del 607 de la empresa y el mes de arriba (sin tener que abrir un lote 606).' : 'El Excel del IR-17 / compras a informales se carga directo al 606 de la empresa y el mes de arriba.'; };
      root.querySelector('#b-format').addEventListener('change', label); label();
      xl.addEventListener('click', () => root.querySelector('#xl-file').click());
      root.querySelector('#xl-file').addEventListener('change', e => { if (e.target.files.length) add(e.target.files); e.target.value = ''; });
    }
    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') input.click(); });
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); });
    input.addEventListener('change', () => add(input.files));
    root.querySelector('#qrcam').addEventListener('click', () => root.querySelector('#qrcam-file').click());
    root.querySelector('#qrcam-file').addEventListener('change', e => { if (e.target.files.length) add(e.target.files); e.target.value = ''; });
    root.querySelector('#cancel').addEventListener('click', () => NALA.go(batch ? `#/lotes/${batch.id}` : '#/lotes'));
    // Se conserva el lote creado entre reintentos (no se crea uno nuevo cada vez).
    let currentBatch = batch;
    const RECEIVED = '✓ Recibido';
    root.querySelector('#go').addEventListener('click', async () => {
      const btn = root.querySelector('#go'); btn.disabled = true;
      try {
        if (!currentBatch) {
          const clientId = root.querySelector('#b-client').value;
          if (!clientId) throw new Error('Elija la empresa del lote.');
          const p = `${root.querySelector('#b-year').value}${root.querySelector('#b-month').value}`;
          const name = root.querySelector('#b-name').value.trim() || `${root.querySelector('#b-format').value} ${period(p)}`;
          currentBatch = (await NALA.api('POST', 'batches', { client_id: clientId, period: p, format: root.querySelector('#b-format').value, name, idempotency_key: idem })).batch;
        }
        const target = currentBatch;
        const files = selected.filter(f => !/\.rar$/i.test(f.name));
        // Reintenta solo los que aún no se recibieron; los ya subidos se saltan.
        const pending = files.filter(f => (status[f.name] || [])[0] !== RECEIVED);
        await uploadFiles(target.id, pending, (name, msg, cls, batchId) => { status[name] = [msg, cls, batchId]; draw(); });
        const anyFailed = files.some(f => (status[f.name] || [])[1] === 'crit');
        if (anyFailed) {
          btn.disabled = false;
          btn.textContent = 'Reintentar subida';
          NALA.toast('Algún archivo no subió. Pulsa «Reintentar subida» para intentarlo de nuevo sin volver a elegirlo.', 'err');
          return;
        }
        const totalOk = files.filter(f => (status[f.name] || [])[0] === RECEIVED).length;
        if (!totalOk) { btn.disabled = false; return; }
        await NALA.api('POST', `batches/${target.id}/start`);
        NALA.toast(`${totalOk} archivo(s) recibidos; procesamiento en segundo plano.`, 'ok');
        NALA.pump();
        setTimeout(() => NALA.go(`#/lotes/${target.id}`), 600);
      } catch (e) { NALA.fail(e); btn.disabled = false; }
    });
  }

  async function listView(root, params, onCleanup) {
    const s = NALA.state;
    if (params.nuevo) {
      if (!s.client) { NALA.toast('Elija primero la empresa activa (arriba) para crear un lote.', 'err'); return NALA.go('#/lotes'); }
      return uploadForm(root);
    }
    const qs = new URLSearchParams(Object.entries({ client_id: s.client, period: params.all ? '' : s.period, format: s.format }).filter(([, v]) => v));
    const { batches } = await NALA.api('GET', `batches?${qs}`);
    // Admin: a quién le toca cada empresa (oficiales con la empresa asignada).
    let owners = null;
    if (NALA.can('team_manage')) {
      try {
        const t = await NALA.api('GET', 'team'); owners = {};
        for (const m of t.members) if (!m.all_clients) for (const cid of m.client_ids) (owners[cid] = owners[cid] || []).push(m.username);
      } catch (_) { /* columna opcional */ }
    }
    const ownerCell = cid => owners ? `<td>${owners[cid] ? owners[cid].map(u => `<span class="badge accent">${esc(u)}</span>`).join(' ') : '<span class="muted">Sin asignar</span>'}</td>` : '';
    root.innerHTML = `<div class="stack"><div class="row">${NALA.can('upload') ? '<button class="btn primary" id="new">+ Nuevo lote</button>' : ''}
      <button class="btn" id="all">${params.all ? `Sólo ${period(s.period)}` : 'Todos los períodos'}</button><span class="muted" id="pumpinfo"></span></div>
      ${owners ? '<div class="muted" style="font-size:12px">«Le toca a» = oficiales con esa empresa asignada (Equipo). Los administradores y quienes tienen «todas las empresas» no se listan.</div>' : ''}
      ${NALA.can('upload') && !s.client ? '<div class="issue warning"><span class="ico">ℹ️</span><span><b>Vista consolidada (todas las empresas).</b> Para subir facturas, elija una <b>empresa activa</b> en el selector de arriba.</span></div>' : ''}
      ${batches.length ? `<div class="table-wrap"><table><tr><th>Lote</th><th>Empresa</th>${owners ? '<th>Le toca a</th>' : ''}<th>Período</th><th>Formato</th><th>Estado</th><th class="num">Docs</th><th class="num">Comprob.</th><th class="num">Pend.</th><th class="num">Errores</th><th class="num">Aprob.</th><th>Creado</th>${(NALA.can('reprocess') || NALA.can('upload')) ? '<th></th>' : ''}</tr>
        ${batches.map(b => `<tr class="clickable" data-id="${b.id}"><td><b>${esc(b.name)}</b></td><td>${esc(NALA.clientName(b.client_id))}</td>${ownerCell(b.client_id)}<td>${period(b.period)}</td><td>${b.format}</td><td>${NALA.badge(b.status)}${b.summary?.jobs_pending ? ` <span class="muted">${int(b.summary.jobs_pending)} trabajos</span>` : ''}</td>
          <td class="num">${int(b.summary?.documents)}</td><td class="num">${int(b.summary?.invoices)}</td><td class="num">${int(b.summary?.pending)}</td><td class="num">${b.summary?.with_errors ? `<span class="badge crit">${int(b.summary.with_errors)}</span>` : '0'}</td><td class="num">${int(b.summary?.approved)}</td><td class="nw">${NALA.dateTime(b.created_at)}</td>${(NALA.can('reprocess') || NALA.can('upload') || b.status === 'completed') ? `<td class="chk">${b.status === 'completed' ? `<button class="btn sm" data-cami="${b.id}" title="Abrir en CAMI (606/607 e IT-1 con lo aprobado)">↗ CAMI</button> ` : ''}${NALA.can('upload') ? `<button class="btn sm" data-edit="${b.id}" data-name="${esc(b.name)}" title="Editar nombre">✏️</button> ` : ''}${NALA.can('reprocess') ? `<button class="btn sm danger" data-del="${b.id}" data-name="${esc(b.name)}" title="Eliminar lote">🗑</button>` : ''}</td>` : ''}</tr>`).join('')}</table></div>`
        : '<div class="card empty">No hay lotes con estos filtros.</div>'}</div>`;
    root.querySelector('#new')?.addEventListener('click', () => {
      if (!s.client) { NALA.toast('Elija primero la empresa activa (arriba) para crear un lote.', 'err'); document.getElementById('scope-client')?.focus(); return; }
      NALA.go('#/lotes?nuevo=1');
    });
    root.querySelector('#all').addEventListener('click', () => NALA.go(params.all ? '#/lotes' : '#/lotes?all=1'));
    root.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', e => { if (e.target.closest('[data-del]') || e.target.closest('[data-edit]') || e.target.closest('[data-cami]')) return; NALA.go(`#/lotes/${tr.dataset.id}`); }));
    root.querySelectorAll('[data-cami]').forEach(btn => btn.addEventListener('click', e => { e.stopPropagation(); const b = batches.find(x => x.id === btn.dataset.cami); if (b) NALA.openCami(b.client_id, b.period); }));
    root.querySelectorAll('[data-edit]').forEach(btn => btn.addEventListener('click', async e => {
      e.stopPropagation();
      const name = await NALA.modal({ title: 'Editar nombre del lote', okText: 'Guardar',
        body: `<label class="f"><span>Nombre del lote</span><input id="b-rename" maxlength="120" value="${esc(btn.dataset.name)}"></label>`,
        onOk: m => { const v = m.querySelector('#b-rename').value.trim(); if (!v) throw new Error('Escriba un nombre.'); return v; } });
      if (!name) return;
      try { await NALA.api('PATCH', `batches/${btn.dataset.edit}`, { name }); NALA.toast('Nombre actualizado', 'ok'); NALA.route(); } catch (err) { NALA.fail(err); }
    }));
    root.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async e => {
      e.stopPropagation();
      const ok = await NALA.modal({ title: 'Eliminar lote', okText: 'Eliminar definitivamente', okClass: 'danger',
        body: `<p>Se eliminará el lote <b>${esc(btn.dataset.name)}</b> con sus comprobantes, documentos y archivos originales. Esta acción no se puede deshacer.</p>
          <p class="muted" style="margin-top:6px">Si algún comprobante ya está en una exportación generada, primero debe anularla.</p>
          <label style="display:flex;align-items:center;gap:6px;margin-top:8px"><input type="checkbox" id="confirm-del"> Entiendo que se borra todo el lote</label>`,
        onOk: m => { if (!m.querySelector('#confirm-del').checked) throw new Error('Marque la casilla para confirmar.'); return true; } });
      if (!ok) return;
      try { await NALA.api('DELETE', `batches/${btn.dataset.del}`); NALA.toast('Lote eliminado', 'ok'); NALA.route(); } catch (err) { NALA.fail(err); }
    }));
    if (batches.some(b => ['queued', 'processing'].includes(b.status))) {
      NALA.onTick = () => {}; NALA.pump();
      const timer = setInterval(() => NALA.route(), 5000);
      onCleanup(() => { clearInterval(timer); NALA.onTick = null; });
    }
  }

  async function detailView(root, id, params, isCurrent, onCleanup) {
    if (params.agregar) {
      const { batch } = await NALA.api('GET', `batches/${id}`);
      return uploadForm(root, { batch });
    }
    const d = await NALA.api('GET', `batches/${id}`);
    if (!isCurrent()) return;
    const b = d.batch; const st = d.stats; const p = d.progress;
    const active = ['queued', 'processing'].includes(b.status);
    // La barra nunca retrocede mientras procesa (ver progressFloor arriba).
    const pct = active ? Math.max(p.percent, progressFloor[b.id] || 0) : p.percent;
    if (active) progressFloor[b.id] = pct; else delete progressFloor[b.id];
    const top = d.documents.filter(x => !x.parent_id);
    const children = parent => d.documents.filter(x => x.parent_id === parent);
    const jobsFor = docId => d.jobs.filter(j => j.document_id === docId);
    const docRow = (doc, nested = false) => {
      const jobs = jobsFor(doc.id);
      const attempts = jobs.length ? Math.max(...jobs.map(j => j.attempts)) : 0;
      const dur = jobs.filter(j => j.duration_ms).reduce((s2, j) => s2 + j.duration_ms, 0);
      return `<tr><td>${nested ? '<span class="muted">↳</span> ' : ''}${esc(doc.original_name)}<div class="muted mono" title="SHA-256">${doc.sha256 ? doc.sha256.slice(0, 16) + '…' : ''}</div></td>
        <td>${doc.kind.toUpperCase()}</td><td class="num">${doc.page_count ?? '—'}</td><td>${NALA.badge(doc.status)}${doc.error ? `<div class="muted" style="max-width:360px">${esc(fixErr(doc.error))}</div>` : ''}</td>
        <td class="num">${jobs.length ? `${jobs.filter(j => j.status === 'succeeded').length}/${jobs.length}` : '—'}${attempts > 1 ? ` <span class="badge warn" title="Intentos">${attempts} int.</span>` : ''}</td><td class="num">${dur ? ms(dur) : '—'}</td>
        <td>${doc.status === 'pending_upload'
            ? (NALA.can('upload') ? `<button class="btn sm" data-href="#/lotes/${b.id}?agregar=1">Reintentar subida</button>` : '<span class="muted">Sin subir</span>')
            : (doc.kind !== 'zip' && !['unsupported', 'purged'].includes(doc.status) ? `<button class="btn sm" data-doc="${doc.id}">Ver original</button>` : '')}
          ${NALA.can('reprocess') && doc.kind !== 'zip' && !['processing', 'queued'].includes(doc.status) ? ` <button class="btn sm danger" data-rmdoc="${doc.id}" data-name="${esc(doc.original_name)}" title="Quitar este archivo del lote">Quitar</button>` : ''}</td></tr>`;
    };
    root.innerHTML = `<div class="stack">
      <div class="card"><h2>${esc(b.name)} ${NALA.badge(b.status)}<span class="spacer"></span>
        <button class="btn primary" data-href="#/auditoria?batch=${b.id}">🧾 Auditar lote</button>
        <button class="btn sm" id="refresh" title="Actualizar">↻ Actualizar</button>
        ${b.status === 'completed' ? '<button class="btn sm" id="open-cami" title="Abrir en CAMI (606/607 e IT-1 con lo aprobado)">↗ Abrir en CAMI</button>' : ''}
        ${NALA.can('upload') ? `<button class="btn sm" data-href="#/lotes/${b.id}?agregar=1">+ Archivos</button>` : ''}
        ${NALA.can('edit') && b.format === '606' ? '<button class="btn sm" id="ret-bulk" title="Cambia de una vez el tipo de retención de ISR de los comprobantes de este lote">Tipo de retención (masivo)</button>' : ''}
        ${NALA.can('upload') && b.format === '607' ? '<button class="btn sm" id="v607" title="Ventas desde el Excel del POS o sistema de facturación del cliente">+ Ventas (Excel)</button>' : ''}
        ${NALA.can('upload') && b.format === '606' ? '<button class="btn sm" id="b11" title="Compras a personas informales (B11): copie del Excel y pegue aquí">+ B11 (pegar Excel)</button>' : ''}
        ${NALA.can('reprocess') && (st.documents_failed || st.jobs_failed) ? '<button class="btn sm" id="reproc">Reprocesar fallidos</button>' : ''}
        ${NALA.can('reprocess') ? '<button class="btn sm" id="reproc-all" title="Vuelve a LEER todas las facturas con la IA. Conserva las correcciones hechas a mano y no toca las aprobadas ni las excluidas.">Reprocesar</button>' : ''}
        ${NALA.can('reprocess') ? '<button class="btn sm" id="reval" title="Vuelve a validar los comprobantes con las reglas y la configuración actuales (sin re-escanear)">Revalidar</button>' : ''}
        ${NALA.can('reprocess') && window.QrScan ? '<button class="btn sm" id="qr-fill" title="Lee el código QR de las facturas electrónicas ya subidas y rellena NCF, fecha, total y RNC con los datos de la DGII (sin volver a usar la IA)">🔳 Rellenar con el QR</button>' : ''}
        ${NALA.can('reprocess') ? '<button class="btn sm danger" id="del-batch">Eliminar</button>' : ''}</h2>
        <div class="muted">${esc(b.client_name)} · ${b.format} · ${period(b.period)} · creado ${NALA.dateTime(b.created_at)}</div>
        <div style="margin-top:10px" class="progress"><div style="width:${pct}%"></div></div>
        <div class="row muted" style="margin-top:6px;gap:16px"><span>${pct}%${p.docs_total ? ` · ${p.docs_done}/${p.docs_total} archivos leídos` : ''}</span><span>${p.jobs_done}/${p.jobs_total} trabajos · ${p.jobs_running} en ejecución · ${p.jobs_queued} en cola · ${p.jobs_failed} fallidos</span>
          <span>Duración ${ms(p.elapsed_ms)}${p.avg_job_ms ? ` · promedio ${ms(p.avg_job_ms)}/trabajo` : ''}</span>${active ? '<span>⏳ procesando en segundo plano…</span>' : ''}</div></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="label">Comprobantes</div><div class="value">${int(st.invoices)}</div></div>
        <div class="card kpi clickable" data-href="#/auditoria?batch=${b.id}&status=pending_review,reviewed"><div class="label">Pendientes</div><div class="value">${int(st.pending)}</div></div>
        <div class="card kpi clickable" data-href="#/auditoria?batch=${b.id}&has=errors"><div class="label">Con errores</div><div class="value" style="color:var(--crit)">${int(st.with_errors)}</div></div>
        <div class="card kpi clickable" data-href="#/auditoria?batch=${b.id}&has=duplicates"><div class="label">Duplicados</div><div class="value">${int(st.duplicates)}</div></div>
        <div class="card kpi clickable" data-href="#/auditoria?batch=${b.id}&status=approved"><div class="label">Aprobados</div><div class="value" style="color:var(--ok)">${int(st.approved)}</div></div>
      </div>
      <div id="dups"></div>
      <div class="card"><h2>Documentos y trabajos</h2><div class="table-wrap"><table><tr><th>Archivo</th><th>Tipo</th><th class="num">Págs.</th><th>Estado</th><th class="num">Trabajos</th><th class="num">Duración</th><th></th></tr>
        ${top.map(doc => docRow(doc) + children(doc.id).map(ch => docRow(ch, true)).join('')).join('') || '<tr><td colspan="7" class="empty">Sin documentos.</td></tr>'}</table></div>
        ${d.jobs.some(j => j.status === 'failed') ? `<div class="stack" style="margin-top:10px">${(() => { const failed = d.jobs.filter(j => j.status === 'failed'); const nc = failed.filter(j => String(j.last_error || '').includes(NO_CREDITS_TAG)); const rest = failed.filter(j => !nc.includes(j)); return (nc.length ? `<div class="issue critical"><span class="ico">💳</span><span>${esc(fixErr(NO_CREDITS_TAG))}${NALA.state.me?.is_admin ? ` <b>${nc.length}</b> trabajo(s) sin leer.` : ''}</span></div>` : '') + rest.map(j => `<div class="issue critical"><span class="ico">✕</span>${esc(j.kind === 'prepare' ? 'Preparación' : `Extracción págs. ${j.payload.page_from}-${j.payload.page_to}`)} falló tras ${j.attempts} intento(s): ${esc(fixErr(j.last_error))}</div>`).join(''); })()}</div>` : ''}</div>
      <div class="card"><h2>Historial del lote</h2><div class="timeline" id="tl">Cargando…</div></div></div>`;
    root.querySelectorAll('[data-href]').forEach(el => el.addEventListener('click', () => NALA.go(el.dataset.href)));
    root.querySelectorAll('[data-doc]').forEach(btn => btn.addEventListener('click', async () => {
      try { const r = await NALA.api('GET', `documents/${btn.dataset.doc}/url`); window.open(r.url, '_blank', 'noopener'); } catch (e) { NALA.fail(e); }
    }));
    root.querySelectorAll('[data-rmdoc]').forEach(btn => btn.addEventListener('click', async () => {
      const ok = await NALA.modal({ title: 'Quitar archivo del lote', okText: 'Quitar archivo', okClass: 'danger',
        body: `<p>Se quitará <b>${esc(btn.dataset.name)}</b> de este lote, junto con los comprobantes que se leyeron de él y el archivo original. Los demás archivos no cambian. Queda una nota en el historial del lote.</p>
          <p class="muted" style="margin-top:6px">Úselo, por ejemplo, para un archivo subido al formato equivocado (una compra en ventas). Después súbalo en el lote que le corresponde.</p>
          <label style="display:flex;align-items:center;gap:6px;margin-top:8px"><input type="checkbox" id="confirm-rmdoc"> Entiendo que se quita este archivo</label>`,
        onOk: m => { if (!m.querySelector('#confirm-rmdoc').checked) throw new Error('Marque la casilla para confirmar.'); return true; } });
      if (!ok) return;
      try { const r = await NALA.api('DELETE', `documents/${btn.dataset.rmdoc}`); NALA.toast(`Archivo quitado (${r.invoices} comprobante(s))`, 'ok'); NALA.route(); } catch (e) { NALA.fail(e); }
    }));
    root.querySelector('#refresh')?.addEventListener('click', () => NALA.route());
    root.querySelector('#reproc')?.addEventListener('click', async () => {
      try { const r = await NALA.api('POST', `batches/${b.id}/reprocess`, { failed_only: true }); NALA.toast(`${r.requeued} documento(s) en cola de nuevo`, 'ok'); NALA.pump(); NALA.route(); } catch (e) { NALA.fail(e); }
    });
    root.querySelector('#reproc-all')?.addEventListener('click', async () => {
      const ok = await NALA.modal({ title: 'Reprocesar (re-leer con IA)', okText: 'Reprocesar', okClass: 'primary',
        body: `<p>Se <b>vuelven a leer</b> todas las facturas del lote con la IA (y el OCR si está activo).</p>
          <ul style="margin:6px 0 0 16px"><li>Conserva las <b>correcciones hechas a mano</b>.</li><li><b>No toca</b> las aprobadas ni las excluidas.</li><li>Tiene costo de IA y puede tardar.</li></ul>` });
      if (!ok) return;
      try { const r = await NALA.api('POST', `batches/${b.id}/reprocess`, { failed_only: false }); NALA.toast(`Re-leyendo ${r.requeued} documento(s)…`, 'ok'); NALA.pump(); NALA.route(); } catch (e) { NALA.fail(e); }
    });
    root.querySelector('#open-cami')?.addEventListener('click', () => NALA.openCami(b.client_id, b.period));
    root.querySelector('#ret-bulk')?.addEventListener('click', async () => {
      const ok = await NALA.modal({ title: 'Tipo de retención de ISR (masivo)', okText: 'Aplicar',
        body: `<p class="muted" style="margin-bottom:8px">Elija el tipo de retención que va en la columna «Tipo de Retención en ISR» del 606 y a cuáles comprobantes de este lote se aplica. Los importados del IR-17 se cambian aunque estén aprobados; las demás facturas aprobadas no se tocan (revierta su aprobación para cambiarlas).</p>
          <label class="f"><span>Tipo de retención</span><select id="rb-tipo">${NALA.catalogOptions((NALA.state.me.catalogs || {}).tipoRetencionIsr, '03', { blank: false })}</select></label>
          <label class="f" style="margin-top:8px"><span>Aplicar a</span><select id="rb-scope"><option value="b11">Los comprobantes B11 (compras a informales)</option><option value="with_isr">Los que tienen retención de renta</option><option value="all">Todos los comprobantes del lote</option></select></label>`,
        onOk: async m => {
          const r = await NALA.api('POST', `batches/${b.id}/retention`, { tipo: m.querySelector('#rb-tipo').value, scope: m.querySelector('#rb-scope').value });
          NALA.toast(`${r.changed} cambiados${r.same ? ` · ${r.same} ya lo tenían` : ''}${r.approved_skipped ? ` · ${r.approved_skipped} aprobados sin tocar` : ''}${r.failed ? ` · ${r.failed} fallaron` : ''}.`, r.failed ? 'err' : 'ok');
          return true;
        } });
      if (ok) NALA.route();
    });
    root.querySelector('#v607')?.addEventListener('click', async () => { if (await NALA.openVentas607(`batches/${b.id}/ventas607`)) NALA.route(); });
    root.querySelector('#b11')?.addEventListener('click', async () => { if (await NALA.openB11(`batches/${b.id}/b11`)) NALA.route(); });
    root.querySelector('#reval')?.addEventListener('click', async () => {
      try { await NALA.api('POST', `batches/${b.id}/revalidate`); NALA.toast('Revalidando el lote…', 'ok'); NALA.pump(); NALA.route(); } catch (e) { NALA.fail(e); }
    });
    root.querySelector('#qr-fill')?.addEventListener('click', async ev => {
      const btn = ev.currentTarget; const old = btn.textContent; btn.disabled = true;
      const docs = d.documents.filter(x => !x.parent_id && x.kind !== 'zip' && ['processed', 'queued', 'processing'].includes(x.status));
      let withQr = 0, none = 0, i = 0;
      try {
        for (const doc of docs) {
          btn.textContent = `Leyendo QR… ${++i}/${docs.length}`;
          try {
            const info = await NALA.api('GET', `documents/${doc.id}/url`);
            const blob = await (await fetch(info.url)).blob();
            const file = new File([blob], doc.original_name, { type: doc.mime_type || blob.type });
            const qr = await window.QrScan.scan(file);
            if (!qr.length) { none++; continue; }
            await NALA.api('POST', `documents/${doc.id}/qr`, { qr }); withQr++;
          } catch (e) { none++; }
        }
        if (withQr) { NALA.toast(`QR leído en ${withQr} documento(s)${none ? ` · ${none} sin QR` : ''}. Rellenando las facturas…`, 'ok'); NALA.pump(); NALA.route(); }
        else NALA.toast('No encontré códigos QR de la DGII en los documentos de este lote (solo los e-CF lo traen).', 'warn');
      } finally { btn.disabled = false; btn.textContent = old; }
    });
    root.querySelector('#del-batch')?.addEventListener('click', async () => {
      const ok = await NALA.modal({ title: 'Eliminar lote', okText: 'Eliminar definitivamente', okClass: 'danger',
        body: `<p>Se eliminará el lote <b>${esc(b.name)}</b> con sus <b>${int(st.invoices)}</b> comprobante(s), sus documentos y los archivos originales. Esta acción no se puede deshacer.</p>
          <p class="muted" style="margin-top:6px">Si algún comprobante ya está en una exportación generada, primero debe anularla.</p>
          <label style="display:flex;align-items:center;gap:6px;margin-top:8px"><input type="checkbox" id="confirm-del"> Entiendo que se borra todo el lote</label>`,
        onOk: m => { if (!m.querySelector('#confirm-del').checked) throw new Error('Marque la casilla para confirmar.'); return true; } });
      if (!ok) return;
      try { await NALA.api('DELETE', `batches/${b.id}`); NALA.toast('Lote eliminado', 'ok'); NALA.go('#/lotes'); } catch (e) { NALA.fail(e); }
    });
    if (st.duplicates) NALA.api('GET', `invoices?batch_id=${b.id}&has=duplicates`).then(r => {
      const el = root.querySelector('#dups'); if (!el) return;
      const repeated = r.invoices.filter(i => i.issues.some(x => x.code === 'DUPLICADO'));
      if (!repeated.length) return;
      el.innerHTML = `<div class="card" style="border-color:var(--crit)"><h2 style="color:var(--crit)">⛔ ${repeated.length} factura(s) de este lote ya habían sido procesadas<span class="spacer"></span>
        ${NALA.can('exclude') ? '<button class="btn danger" id="discard">Descartar repetidas</button>' : ''}</h2>
        <div class="stack" style="gap:6px">${repeated.map(i => `<div class="issue critical"><span class="ico">✕</span><span><b class="mono">${esc(i.ncf)}</b> — ${esc(i.issues.find(x => x.code === 'DUPLICADO').message)}</span><a class="btn sm" href="#/auditoria/${i.id}?batch=${b.id}">Ver</a></div>`).join('')}</div></div>`;
      el.querySelector('#discard')?.addEventListener('click', async () => {
        if (!(await NALA.modal({ title: 'Descartar facturas repetidas', body: `<p>Se excluirán ${repeated.length} copia(s) que repiten facturas ya procesadas. Las originales no cambian y queda registrado en el historial.</p>`, okText: 'Descartar', okClass: 'danger' }))) return;
        try { const res = await NALA.api('POST', `batches/${b.id}/discard-duplicates`); NALA.toast(`${res.discarded} copia(s) descartadas`, 'ok'); NALA.route(); } catch (e) { NALA.fail(e); }
      });
    }).catch(() => {});
    NALA.api('GET', `events?batch_id=${b.id}&limit=200`).then(r => {
      const el = root.querySelector('#tl'); if (!el) return;
      // Agrupa tandas consecutivas de la misma acción en una sola línea con su
      // conteo y el rango de hora, para que el historial no repita la misma
      // acción decenas de veces (p. ej. "Aprobado · 82" en vez de 82 líneas).
      // Los eventos vienen del más nuevo al más viejo.
      const groups = [];
      for (const e of r.events) {
        const last = groups[groups.length - 1];
        if (last && last.action === e.action) { last.count++; last.from = e.created_at; if (e.reason) last.reasons.push(e.reason); }
        else groups.push({ action: e.action, count: 1, to: e.created_at, from: e.created_at, reasons: e.reason ? [e.reason] : [] });
      }
      const noteOf = reasons => {
        if (!reasons.length) return '';
        const head = reasons[0].length > 70 ? `${reasons[0].slice(0, 70)}…` : reasons[0];
        return ` · ${esc(head)}${reasons.length > 1 ? ` (y ${reasons.length - 1} más)` : ''}`;
      };
      el.innerHTML = groups.map(g => {
        const label = esc(NALA.actionLabel(g.action));
        if (g.count === 1) return `<div><b>${label}</b> · ${NALA.dateTime(g.to)}${g.reasons[0] ? ` · ${esc(g.reasons[0])}` : ''}</div>`;
        const when = g.from === g.to ? NALA.dateTime(g.to) : `${NALA.dateTime(g.from)} – ${NALA.dateTime(g.to)}`;
        return `<div title="${g.count} eventos agrupados"><b>${label}</b> <span class="badge">${g.count}</span> · ${when}${noteOf(g.reasons)}</div>`;
      }).join('') || '<span class="muted">Sin eventos.</span>';
    }).catch(() => {});
    if (active) {
      NALA.pump();
      const timer = setInterval(() => { if (isCurrent()) NALA.route(); }, 3000);
      onCleanup(() => clearInterval(timer));
    }
  }

  NALA.views.lotes = {
    title: 'Carga masiva y lotes',
    render(root, { id, params, isCurrent, onCleanup }) { return id ? detailView(root, id, params, isCurrent, onCleanup) : listView(root, params, onCleanup); },
  };
})();
