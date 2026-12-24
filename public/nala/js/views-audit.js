/* Auditoría fiscal: vista por lote y vista unificada; espacio de trabajo con
   el original a la izquierda (zoom, rotación, páginas) y los datos editables
   a la derecha (formulario u hoja). Guardar y aprobar son acciones distintas;
   la aprobación se valida de nuevo en el servidor. */
(function () {
  const { esc, money, int, period } = NALA;

  // Cent-exact helpers for the live reconciliation (server remains authoritative).
  const cents = v => { const t = String(v ?? '').trim().replace(/,/g, ''); if (!/^-?\d+(\.\d+)?$/.test(t)) return null; const [i, f = ''] = t.replace('-', '').split('.'); let c = BigInt(i) * 100n + BigInt((f + '00').slice(0, 2)); if (f.length > 2 && Number(f[2]) >= 5) c += 1n; return t.startsWith('-') ? -c : c; };
  const fmtC = c => (c === null ? '—' : money(Number(c) / 100));
  const sumC = arr => { let any = false; let t = 0n; for (const v of arr) { const c = cents(v); if (c !== null) { t += c; any = true; } } return any ? t : null; };

  // Mini-calculadora para los campos de monto (como en Excel). Si el valor
  // empieza con "=" o "+", se evalúa como fórmula: números y + - * / ( ). Útil
  // para facturas de súper que sólo traen el total: en Subtotal escribes
  // "=5815-888" (total − ITBIS) y guarda 4927.00. Sin "+"/"=" es un monto normal.
  function evalExpr(src) {
    const s = String(src); let i = 0;
    const ws = () => { while (i < s.length && s[i] === ' ') i++; };
    function numTok() { ws(); let j = i, dot = false; while (i < s.length && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) { if (s[i] === '.') { if (dot) return NaN; dot = true; } i++; } return i === j ? NaN : Number(s.slice(j, i)); }
    function factor() { ws(); if (s[i] === '+') { i++; return factor(); } if (s[i] === '-') { i++; const v = factor(); return isNaN(v) ? NaN : -v; } if (s[i] === '(') { i++; const v = expr(); ws(); if (s[i] !== ')') return NaN; i++; return v; } return numTok(); }
    function term() { let v = factor(); ws(); while (s[i] === '*' || s[i] === '/') { const op = s[i++]; const r = factor(); if (isNaN(v) || isNaN(r)) return NaN; v = op === '*' ? v * r : (r === 0 ? NaN : v / r); ws(); } return v; }
    function expr() { ws(); let v = term(); ws(); while (s[i] === '+' || s[i] === '-') { const op = s[i++]; const r = term(); if (isNaN(v) || isNaN(r)) return NaN; v = op === '+' ? v + r : v - r; ws(); } return v; }
    if (/[^0-9.+\-*/() ]/.test(s)) return NaN;
    const v = expr(); ws();
    return (i === s.length && isFinite(v)) ? v : NaN;
  }
  // Devuelve el monto calculado (string con 2 decimales), null si no es fórmula,
  // o 'ERR' si empieza con =/+ pero no se puede evaluar.
  function formulaValue(raw) {
    const t = String(raw).trim();
    if (!(t.startsWith('=') || t.startsWith('+'))) return null;
    const body = t.slice(1).trim();
    if (body === '') return null;
    const v = evalExpr(body);
    if (!isFinite(v)) return 'ERR';
    return (Math.round((Math.abs(v) + Number.EPSILON) * 100) / 100 * Math.sign(v || 1)).toFixed(2);
  }

  const GROUPS = {
    '606': [
      ['Proveedor (emisor)', ['emisor_nombre', 'emisor_id', 'tipo_id']], ['Comprador (receptor)', ['receptor_nombre', 'receptor_id']],
      ['Comprobante', ['ncf', 'ncf_modificado', 'fecha_comprobante', 'fecha_pago', 'tipo_bienes_servicios', 'forma_pago']],
      ['Moneda', ['moneda']],
      ['Montos', ['monto_servicios', 'monto_bienes', 'itbis', 'isc', 'otros_impuestos', 'propina', 'total']],
      ['ITBIS y retenciones', ['itbis_retenido', 'itbis_proporcionalidad', 'itbis_costo', 'itbis_percibido', 'isr_tipo_retencion', 'isr_retenido', 'isr_percibido']],
    ],
    '607': [
      ['Cliente (receptor)', ['receptor_nombre', 'receptor_id', 'tipo_id']], ['Emisor', ['emisor_nombre', 'emisor_id']],
      ['Comprobante', ['ncf', 'ncf_modificado', 'fecha_comprobante', 'tipo_ingreso', 'fecha_retencion']],
      ['Moneda', ['moneda']],
      ['Montos', ['monto_facturado', 'itbis', 'isc', 'otros_impuestos', 'propina', 'total']],
      ['Retenciones de terceros', ['itbis_retenido', 'itbis_percibido', 'isr_retenido', 'isr_percibido']],
      ['Formas de pago (incluyen impuestos)', ['pago_efectivo', 'pago_cheque', 'pago_tarjeta', 'pago_credito', 'pago_bonos', 'pago_permuta', 'pago_otros']],
    ],
  };
  const READONLY = new Set(['moneda_simbolo']);
  // "Incompleta": aún tiene algo que atender (error crítico o advertencia),
  // es decir, datos por llenar o revisar. Una factura limpia (✓) se salta.
  const isIncomplete = inv => (inv.critical_count || 0) > 0 || (inv.warning_count || 0) > 0;

  // Constructor de un control de edición de un campo, compartido por el espacio
  // de trabajo (detalle) y por la edición en línea de la lista.
  function fieldInput(key, defs, values, cat, editable) {
    const def = defs[key] || { label: key, type: 'text' }; const v = values[key] ?? '';
    const dis = !editable || READONLY.has(key) ? 'disabled' : '';
    const catalog = { tipo_bienes_servicios: cat.tipoBienesServicios, forma_pago: cat.formaPago, isr_tipo_retencion: cat.tipoRetencionIsr, tipo_ingreso: cat.tipoIngreso, tipo_id: cat.tipoId }[key];
    if (key === 'tipo_id') return `<select data-k="${key}" ${dis}><option value="">Automático (según RNC/cédula)</option>${NALA.catalogOptions(catalog, v, { blank: false })}</select>`;
    if (catalog) return `<select data-k="${key}" ${dis}>${NALA.catalogOptions(catalog, v)}</select>`;
    // La moneda es siempre pesos (DOP), obligatoria: no se elige ni se puede cambiar.
    if (key === 'moneda') return `<input data-k="${key}" value="DOP" disabled autocomplete="off">`;
    if (def.type === 'date') return `<input type="date" data-k="${key}" value="${esc(v)}" ${dis}>`;
    const amountHint = def.type === 'amount' ? ' title="Puedes escribir una fórmula: empieza con = o + (ej.: =5815-888 resta el ITBIS del total) y hace el cálculo solo."' : '';
    return `<input data-k="${key}" value="${esc(v)}" ${def.type === 'amount' || def.type === 'rate' ? 'inputmode="decimal" class="num"' : ''}${amountHint} ${dis} autocomplete="off">`;
  }

  function listQuery(params) {
    const s = NALA.state;
    const p = { batch_id: params.batch || '', client_id: params.batch ? '' : (params.client ?? s.client), period: params.batch ? '' : (params.period ?? s.period), format: params.batch ? '' : (params.format ?? s.format),
      status: params.status || (params.batch ? 'pending_review,reviewed,approved,excluded' : ''), has: params.has || '', q: params.q || '' };
    return new URLSearchParams(Object.entries(p).filter(([, v]) => v)).toString();
  }

  // ── Lista (por lote o unificada) ────────────────────────────────────────
  async function listView(root, params) {
    const s = NALA.state;
    const mode = params.batch ? 'batch' : 'unified';
    const qs = listQuery(params);
    const [{ invoices, total }, batchInfo, batchList] = await Promise.all([
      NALA.api('GET', `invoices?${qs}`),
      params.batch ? NALA.api('GET', `batches/${params.batch}`) : Promise.resolve(null),
      NALA.api('GET', `batches?${new URLSearchParams(Object.entries({ client_id: s.client, period: s.period, format: s.format }).filter(([, v]) => v))}`),
    ]);
    NALA.cache.auditList = { qs, ids: invoices.map(i => i.id), pages: invoices.map(i => ({ id: i.id, doc: i.document_id, from: i.page_from, to: i.page_to || i.page_from })), incomplete: invoices.filter(isIncomplete).map(i => i.id) };
    const set = (k, v) => { const p = { ...params, [k]: v }; if (!v) delete p[k]; NALA.go(`#/auditoria?${new URLSearchParams(p)}`); };
    // Aprobación masiva: sólo las de "cotejo verde" (sin errores ni avisos) que
    // aún estén pendientes de aprobar. El resto no se puede marcar.
    const isGreen = i => !i.critical_count && !i.warning_count && ['pending_review', 'reviewed'].includes(i.status);
    const canBulk = NALA.can('approve');
    const canRevertBulk = NALA.can('revert');
    const hasChk = canBulk || canRevertBulk;   // casillas de selección: aprobar (cotejo verde) y/o revertir (aprobadas)
    // Casilla de una fila: las de cotejo verde se pueden aprobar en lote; las ya aprobadas, revertir en lote.
    const chkHtml = i => isGreen(i) && canBulk ? `<input type="checkbox" class="row-chk" data-st="green" data-cid="${i.id}">` : (i.status === 'approved' && canRevertBulk ? `<input type="checkbox" class="row-chk" data-st="approved" data-cid="${i.id}" title="Aprobada: se puede revertir en lote">` : '');
    const canEdit = NALA.can('edit');
    const canApprove = NALA.can('approve');
    const canExclude = NALA.can('exclude');
    const cat = s.me.catalogs || {};
    const defs = s.me.field_defs || {};
    const orderFor = fmt => (s.me.format_fields && s.me.format_fields[fmt]) || [];
    const approvable = invoices.filter(i => isGreen(i) && canBulk);
    const revertable = invoices.filter(i => i.status === 'approved' && canRevertBulk);
    const byId = Object.fromEntries(invoices.map(i => [i.id, i]));
    const editableInv = i => canEdit && ['pending_review', 'reviewed'].includes(i.status);
    const hasFixables = i => isIncomplete(i) || i.issues.some(x => x.code === 'DUPLICADO');
    const showFix = i => editableInv(i);
    const unifiedCol = mode === 'unified' && !s.client;
    const cols = (hasChk ? 1 : 0) + 12 + (unifiedCol ? 1 : 0);
    let bulkRefresh = null;
    // Celdas que la edición en línea refresca sin recargar toda la tabla.
    const fixBtn = i => showFix(i) ? ` <button class="btn sm fix-btn" data-fix="${i.id}" title="Editar aquí tipo de gasto, monto e ITBIS, sin abrir el detalle">${hasFixables(i) ? '✎ Corregir' : '✎ Editar'}</button>` : '';
    const delBtn = i => i.status === 'excluded' ? (canExclude ? ` <button class="btn sm" data-restore-row="${i.id}" title="Volver a incluir esta factura en el lote">Restaurar</button>` : '')
      : (canExclude && (i.status !== 'approved' || NALA.can('revert')) ? ` <button class="btn sm danger" data-del="${i.id}" title="Eliminar esta factura del lote">🗑 Eliminar</button>` : '');
    // Forma de pago «por afuera»: en el 606 la del comprobante; en el 607 las formas en que se cobró (las casillas con monto).
    const PAGO607 = { pago_efectivo: 'Efectivo', pago_cheque: 'Cheque/Transf.', pago_tarjeta: 'Tarjeta', pago_credito: 'Crédito', pago_bonos: 'Bonos', pago_permuta: 'Permuta', pago_otros: 'Otros' };
    const fpText = i => {
      const f = i.fields || {};
      if (i.format === '606') { const c = f.forma_pago; if (c === null || c === undefined || c === '') return ''; const k = String(c).padStart(2, '0'); return (cat.formaPago || {})[k] || k; }
      const used = Object.keys(PAGO607).filter(k => f[k] !== null && f[k] !== undefined && f[k] !== '' && Number(String(f[k]).replace(/,/g, '')) !== 0);
      return used.length === 0 ? '' : (used.length === 1 ? PAGO607[used[0]] : `Mixto (${used.map(k => PAGO607[k]).join(' + ')})`);
    };
    const fpCell = i => { const t = fpText(i); return t ? esc(t) : '<span class="muted" title="Sin forma de pago">—</span>'; };
    const reviewCell = i => `${NALA.issueBadges(i)}${fixBtn(i)}${delBtn(i)}`;
    const cpCell = i => `${esc(i.counterpart_name || '—')}<div class="muted mono">${esc(i.counterpart_id || '')}</div>`;
    // En un lote de UN archivo (PDF), la primera columna muestra la PÁGINA del archivo, no un contador: así «1» abre la página 1 y
    // se ve qué páginas no están en la lista (excluidas o filtradas). Antes el contador no coincidía con la página y parecía un salto.
    const docIds = new Set(invoices.map(x => x.document_id).filter(Boolean));
    const byPage = mode === 'batch' && docIds.size === 1 && invoices.length > 0 && invoices.every(x => x.page_from);
    const missingPages = [];
    const rowHtml = (i, n) => `<tr class="clickable" data-id="${i.id}">${hasChk ? `<td class="chk" data-c="chk">${chkHtml(i)}</td>` : ''}<td class="muted"${byPage ? ` title="Fila ${n + 1} de esta lista · página ${i.page_from}${i.page_to > i.page_from ? '–' + i.page_to : ''} del archivo"` : ` title="Factura n.º ${n + 1} de esta lista"`}>${n + 1}${mode === 'batch' && canEdit ? `<span class="mv" style="display:inline-flex;flex-direction:column;margin-left:4px;vertical-align:middle"><button type="button" class="btn sm" data-mv="up" data-id="${i.id}" title="Subir una posición (sin cambiar el NCF)" style="padding:0 5px;line-height:14px;min-height:0;height:16px">▲</button><button type="button" class="btn sm" data-mv="down" data-id="${i.id}" title="Bajar una posición (sin cambiar el NCF)" style="padding:0 5px;line-height:14px;min-height:0;height:16px;margin-top:1px">▼</button></span>` : ''}</td><td class="mono" data-c="ncf"><a class="ncf-link" href="#/auditoria/${i.id}?${new URLSearchParams(params)}" title="Abrir la factura para validarla">${esc(i.ncf || '—')}</a></td><td data-c="cp">${cpCell(i)}</td>
      <td data-c="date">${esc(i.invoice_date || '—')}</td>${unifiedCol ? `<td>${esc(NALA.clientName(i.client_id))}</td>` : ''}<td>${i.format}</td><td>DOP</td><td class="num" data-c="subtotal">${money(i.subtotal_dop)}</td><td class="num" data-c="itbis">${money(i.itbis_dop)}</td><td class="num" data-c="total">${money(i.total_dop)}</td><td data-c="fp" style="white-space:nowrap">${fpCell(i)}</td><td data-c="status">${NALA.badge(i.status)}</td><td data-c="review">${reviewCell(i)}</td></tr>
      <tr class="inline-edit" data-edit="${i.id}" hidden><td colspan="${cols}"></td></tr>`;
    root.innerHTML = `<div class="stack">
      <div class="tabs"><button class="${mode === 'batch' ? 'active' : ''}" id="t-batch">Vista por lotes</button><button class="${mode === 'unified' ? 'active' : ''}" id="t-uni">Vista unificada (empresa y período)</button></div>
      ${mode === 'batch' ? `<div class="row"><label class="f" style="min-width:320px"><span>Lote</span><select id="pick-batch">${batchList.batches.map(b => `<option value="${b.id}" ${b.id === params.batch ? 'selected' : ''}>${esc(b.name)} · ${esc(NALA.clientName(b.client_id))} · ${b.format} ${period(b.period)}</option>`).join('')}
        ${batchInfo && !batchList.batches.some(b => b.id === params.batch) ? `<option selected value="${params.batch}">${esc(batchInfo.batch.name)}</option>` : ''}</select></label>
        ${batchInfo ? `<span class="muted">${esc(batchInfo.batch.client_name)} · ${batchInfo.batch.format} · ${period(batchInfo.batch.period)} · ${NALA.badge(batchInfo.batch.status)}</span>` : ''}</div>`
        : `<div class="muted">${s.client ? esc(NALA.clientName(s.client)) : 'Todas las empresas (consolidado)'} · ${period(params.period ?? s.period)} · ${(params.format ?? s.format) || '606 y 607'} — cambie la empresa activa, el período o el formato arriba.</div>`}
      ${(() => { const cur = mode === 'batch' ? (batchInfo?.batch?.format || '') : ((params.format ?? s.format) || ''); const btn = (f, label) => `<button class="${cur === f ? 'active' : ''}" data-fmt="${f}">${label}</button>`;
        return `<div class="tabs" id="fmt-tabs" title="Ver 606 y 607 de la misma empresa y período">${btn('606', '606 · Compras')}${btn('607', '607 · Ventas')}${btn('', '606 y 607')}</div>`; })()}
      <div class="row">
        <label class="f"><span>Estado</span><select id="f-status"><option value="">${params.batch ? 'Todos (con excluidos)' : 'Todos (sin excluidos)'}</option><option value="pending_review,reviewed" ${params.status === 'pending_review,reviewed' ? 'selected' : ''}>Pendientes</option><option value="approved" ${params.status === 'approved' ? 'selected' : ''}>Aprobados</option><option value="excluded" ${params.status === 'excluded' ? 'selected' : ''}>Excluidos</option></select></label>
        <label class="f"><span>Observaciones</span><select id="f-has"><option value="">Todas</option><option value="errors" ${params.has === 'errors' ? 'selected' : ''}>Con errores críticos</option><option value="warnings" ${params.has === 'warnings' ? 'selected' : ''}>Con advertencias</option><option value="ncf" ${params.has === 'ncf' ? 'selected' : ''}>NCF con formato raro</option><option value="duplicates" ${params.has === 'duplicates' ? 'selected' : ''}>Duplicados</option><option value="foreign" ${params.has === 'foreign' ? 'selected' : ''}>Moneda extranjera</option></select></label>
        <label class="f" style="flex:1;min-width:200px"><span>Buscar</span><input id="f-q" value="${esc(params.q || '')}" placeholder="NCF, RNC o nombre"></label>
        ${invoices.some(i => EcfCuadre.isEcf(i.ncf)) ? '<button class="btn" id="ecf-cuadre" type="button" title="Compara con la DGII los e-CF de esta lista usando el certificado digital de la empresa">🔎 Cuadrar e-CF con la DGII</button>' : ''}
        ${NALA.can('rnc') && invoices.some(i => i.counterpart_id) ? '<button class="btn" id="rnc-validar" type="button" title="Consulta en la DGII el RNC o la cédula de cada proveedor o cliente de esta lista">🧾 Validar RNC en la DGII</button>' : ''}
        <span class="muted">${int(total)} comprobante(s)</span></div>
      ${invoices.some(showFix) ? '<div class="muted" style="font-size:12px">💡 Pulse <b>✎ Corregir</b> / <b>✎ Editar</b> para arreglar sin salir de la lista. Haga clic en una fila para <b>sombrearla</b> (Shift para varias) y ver su suma; abra la factura con su <b>NCF</b>.</div>' : '<div class="muted" style="font-size:12px">💡 Haga clic en una fila para sombrearla (Shift para varias) y ver su suma; abra la factura con su NCF.</div>'}
      <div id="shade-bar" class="shade-bar" hidden></div>
      ${(approvable.length || revertable.length) ? `<div class="row" id="bulkbar" style="align-items:center;gap:12px;flex-wrap:wrap">
        ${approvable.length ? `<label style="display:flex;align-items:center;gap:6px;cursor:pointer" title="Marca todas las que tienen cotejo verde (sin errores ni avisos)"><input type="checkbox" id="sel-all"> Todas las de cotejo verde (${approvable.length})</label>` : ''}
        ${revertable.length ? `<label style="display:flex;align-items:center;gap:6px;cursor:pointer" title="Marca todas las que ya están aprobadas, para reabrirlas a la vez"><input type="checkbox" id="sel-approved"> Todas las aprobadas (${revertable.length})</label>` : ''}
        <span class="spacer" style="flex:1"></span>
        ${revertable.length ? `<button class="btn danger" id="bulk-revert" disabled>↶ Revertir seleccionadas (<span id="rev-count">0</span>)</button>` : ''}
        ${approvable.length ? `<button class="btn ok" id="bulk-approve" disabled>✓ Aprobar seleccionadas (<span id="sel-count">0</span>)</button>` : ''}</div>` : ''}
      ${missingPages.length ? `<div class="muted" style="font-size:12px">📄 «Pág.» es la página del archivo. No aparecen en esta lista las páginas <b>${missingPages.length > 25 ? missingPages.slice(0, 25).join(', ') + '…' : missingPages.join(', ')}</b> (excluidas o filtradas con los criterios de arriba).</div>` : ''}
      ${invoices.length ? `<div class="table-wrap"><table><tr>${hasChk ? '<th></th>' : ''}<th title="Número de fila en la lista (siempre consecutivo, aunque varias filas vengan de la misma página)">#</th><th>NCF</th><th>Contraparte</th><th>Fecha</th>${unifiedCol ? '<th>Empresa</th>' : ''}<th>Fmt</th><th>Mon.</th><th class="num">Subtotal</th><th class="num">ITBIS</th><th class="num">Total</th><th>Forma de pago</th><th>Estado</th><th>Revisión</th></tr>
        ${invoices.map((i, n) => rowHtml(i, n)).join('')}</table></div>`
        : '<div class="card empty">No hay comprobantes con estos filtros.</div>'}</div>`;
    // Eliminar (excluir, con motivo y reversible) o restaurar una factura directamente desde la lista.
    if (root._rowAct) root.removeEventListener('click', root._rowAct);
    root._rowAct = async e => {
      const mv = e.target.closest('[data-mv]');
      if (mv) {
        e.stopPropagation(); mv.disabled = true;
        try { await NALA.api('POST', `invoices/${mv.dataset.id}/move`, { dir: mv.dataset.mv }); NALA.route(); } catch (err) { mv.disabled = false; NALA.fail(err); }
        return;
      }
      const del = e.target.closest('[data-del]'); const res = e.target.closest('[data-restore-row]');
      if (!del && !res) return;
      e.stopPropagation();
      const id = (del || res).dataset.del || (del || res).dataset.restoreRow; const i = byId[id]; if (!i) return;
      try {
        if (del) {
          const reason = await NALA.askReason(i.status === 'approved' ? 'Eliminar comprobante aprobado' : 'Eliminar comprobante del lote', { extra: `<p class="muted" style="margin-bottom:8px">${esc(i.ncf || 'Sin NCF')} · ${esc(i.counterpart_name || '—')}. ${i.status === 'approved' ? 'Se quita la aprobación y deja de reportarse. ' : ''}No se reporta ni se cuenta en los indicadores; queda en el historial y puede restaurarse.</p>` });
          if (!reason) return;
          await NALA.api('POST', `invoices/${id}/exclude`, { reason }); NALA.toast('Factura eliminada del lote', 'ok');
        } else { await NALA.api('POST', `invoices/${id}/restore`, {}); NALA.toast('Factura restaurada', 'ok'); }
        NALA.route();
      } catch (err) { NALA.fail(err); }
    };
    root.addEventListener('click', root._rowAct);
    // Validación masiva de RNC/cédulas de la lista (Consulta RNC de la DGII, con caché de 24 h en el servidor).
    root.querySelector('#rnc-validar')?.addEventListener('click', async () => {
      const total = RncValidar.uniques(invoices).length; let rowsOut = [];
      NALA.modal({ title: 'Validar RNC y cédulas en la DGII', wide: true, okText: '', cancelText: 'Cerrar', body: `
        <p class="muted" style="margin:0 0 8px">Se consultan ${int(Math.min(total, RncValidar.MAX))} RNC/cédulas distintos de esta lista${total > RncValidar.MAX ? ` (de ${int(total)}; solo los primeros ${RncValidar.MAX})` : ''}. Marca los que no existen, no están activos o tienen otro nombre en la DGII.</p>
        <div class="row"><button class="btn primary" id="rv-go" type="button">Validar ahora</button><button class="btn" id="rv-csv" type="button" hidden>Descargar CSV</button></div>
        <div id="rv-prog" class="muted" style="margin:8px 0"></div><div id="rv-out"></div>` });
      await new Promise(r => setTimeout(r, 40));
      const m = document.querySelector('.modal-bg .modal'); if (!m) return; const $ = sel => m.querySelector(sel);
      $('#rv-csv').addEventListener('click', () => NALA.downloadBlob(new Blob([RncValidar.toCsv(rowsOut)], { type: 'text/csv;charset=utf-8' }), 'validacion-rnc.csv'));
      $('#rv-go').addEventListener('click', async () => {
        const go = $('#rv-go'), prog = $('#rv-prog'), out = $('#rv-out'); go.disabled = true; out.innerHTML = '';
        try {
          const res = await RncValidar.run({ invoices, consulta: id => NALA.api('GET', `rnc/${encodeURIComponent(id)}`), onProgress: (d, t) => { prog.textContent = `Consultando a la DGII… ${d} de ${t}`; } });
          rowsOut = res.rows; const sum = RncValidar.summarize(rowsOut), tone = { ok: 'ok', sinnombre: 'ok', nombre: 'warn', inactivo: 'crit', noexiste: 'crit', invalido: 'crit', sinconsulta: 'info' };
          prog.innerHTML = `${int(res.total)} consultados. ` + Object.keys(RncValidar.LABEL).filter(k => sum[k]).map(k => `<span class="badge ${tone[k]}">${esc(RncValidar.LABEL[k])}: ${int(sum[k])}</span>`).join(' ');
          out.innerHTML = `<div class="table-wrap" style="max-height:50vh"><table><tr><th>RNC/Cédula</th><th>Nombre en la factura</th><th>Nombre en la DGII</th><th class="num">Facturas</th><th>Resultado</th></tr>${[...rowsOut].sort((a, b) => RncValidar.ORDEN[a.status] - RncValidar.ORDEN[b.status]).map(r => `<tr><td class="mono nw">${esc(r.rnc)}</td><td>${esc(r.names[0] || '—')}${r.names.length > 1 ? ` <span class="muted">+${r.names.length - 1}</span>` : ''}</td><td>${esc(r.nombreDgii || '—')}</td><td class="num">${int(r.count)}</td><td><span class="badge ${tone[r.status]}">${esc(RncValidar.LABEL[r.status])}</span>${r.note && r.status !== 'nombre' ? `<div class="muted">${esc(r.note)}</div>` : ''}</td></tr>`).join('')}</table></div>`;
          $('#rv-csv').hidden = false;
        } catch (err) { prog.innerHTML = `<span style="color:var(--crit)">${esc(err.message || 'No se pudo validar.')}</span>`; }
        go.disabled = false;
      });
    });
    // Cuadre de los e-CF de la lista contra la DGII (certificado .p12 de la empresa; todo en este navegador).
    root.querySelector('#ecf-cuadre')?.addEventListener('click', async () => {
      const ecfs = invoices.filter(i => EcfCuadre.isEcf(i.ncf));
      const clients = [...new Set(ecfs.map(i => i.client_id))];
      if (clients.length !== 1) return NALA.toast('Elija una sola empresa activa (arriba) para cuadrar sus e-CF.', 'err');
      const cl = (NALA.state.clients || []).find(c => c.id === clients[0]);
      if (!cl || !cl.rnc) return NALA.toast('La empresa no tiene RNC registrado.', 'err');
      const storeKey = 'nala_ecf_p12_' + clients[0]; const saved = localStorage.getItem(storeKey);
      let rowsOut = [];
      NALA.modal({ title: `Cuadrar e-CF con la DGII · ${cl.legal_name}`, wide: true, okText: '', cancelText: 'Cerrar', body: `
        <p class="muted" style="margin:0 0 8px">Se consultan hasta ${EcfCuadre.MAX} e-CF de esta lista (${int(ecfs.length)} en total). Usa el certificado digital de <b>${esc(cl.legal_name)}</b> o de la otra parte, con delegación en la DGII. El archivo y la contraseña se quedan en este navegador.</p>
        <div class="row" style="align-items:flex-end;gap:8px">
          <label class="f"><span>Ambiente</span><select id="cq-env"><option value="produccion">Producción</option><option value="certificacion">Certificación</option><option value="pruebas">Pruebas</option></select></label>
          ${saved ? '<span class="badge ok">Certificado guardado en este navegador</span>' : '<label class="f"><span>Certificado (.p12)</span><input type="file" id="cq-p12" accept=".p12,.pfx"></label>'}
          <label class="f"><span>Contraseña</span><input type="password" id="cq-pass" autocomplete="off" placeholder="No se guarda"></label>
          ${saved ? '' : '<label class="row note" style="gap:6px;margin:0"><input type="checkbox" id="cq-save"> Recordar en este navegador</label>'}
          <button class="btn primary" id="cq-go" type="button">Cuadrar</button><button class="btn" id="cq-csv" type="button" hidden>Descargar CSV</button></div>
        <div id="cq-prog" class="muted" style="margin:8px 0"></div><div id="cq-out"></div>` });
      await new Promise(r => setTimeout(r, 40));
      const m = document.querySelector('.modal-bg .modal'); if (!m) return;
      const $ = sel => m.querySelector(sel);
      $('#cq-csv').addEventListener('click', () => NALA.downloadBlob(new Blob([EcfCuadre.toCsv(rowsOut)], { type: 'text/csv;charset=utf-8' }), `cuadre-ecf-${cl.rnc}.csv`));
      $('#cq-go').addEventListener('click', async () => {
        const go = $('#cq-go'), prog = $('#cq-prog'), out = $('#cq-out'), pass = $('#cq-pass');
        go.disabled = true; out.innerHTML = '';
        try {
          const file = $('#cq-p12')?.files?.[0]; let bytes;
          if (saved) bytes = EcfDgii.unb64(saved); else if (file) bytes = new Uint8Array(await file.arrayBuffer()); else throw new Error('Elija el archivo del certificado (.p12).');
          const env = $('#cq-env').value;
          const p12 = EcfDgii.readP12(window.forge, bytes, pass.value);
          prog.textContent = 'Firmando con el certificado…';
          const { token } = await EcfDgii.getToken(env, p12);
          if (!saved && $('#cq-save')?.checked) { try { localStorage.setItem(storeKey, EcfDgii.b64(bytes)); } catch (e) { /* sin espacio */ } }
          pass.value = '';
          const res = await EcfCuadre.run({ invoices, clientRnc: cl.rnc, consulta: p => EcfDgii.consultaEstado(env, token, p), onProgress: (d, t) => { prog.textContent = `Consultando a la DGII… ${d} de ${t}`; } });
          rowsOut = res.rows;
          const sum = EcfCuadre.summarize(rowsOut), tone = { ok: 'ok', diff: 'warn', condicional: 'warn', noexiste: 'crit', rechazado: 'crit', revisar: 'info', error: 'info' };
          prog.innerHTML = `${int(res.total)} e-CF consultados${res.capped ? ` (de más; solo los primeros ${EcfCuadre.MAX})` : ''}. ` + Object.keys(EcfCuadre.LABEL).filter(k => sum[k]).map(k => `<span class="badge ${tone[k]}">${esc(EcfCuadre.LABEL[k])}: ${int(sum[k])}</span>`).join(' ');
          const order = { noexiste: 0, rechazado: 1, diff: 2, condicional: 3, revisar: 4, error: 5, ok: 6 };
          out.innerHTML = `<div class="table-wrap" style="max-height:50vh"><table><tr><th>NCF</th><th>Contraparte</th><th class="num">Factura</th><th class="num">DGII</th><th>Resultado</th><th>Notas</th></tr>${[...rowsOut].sort((a, b) => order[a.status] - order[b.status]).map(r => `<tr><td class="mono nw">${esc(r.inv.ncf)}</td><td>${esc(r.inv.counterpart_name || '—')}<div class="muted mono">${esc(r.inv.counterpart_id || '')}</div></td><td class="num">${money(r.inv.total_dop)}</td><td class="num">${r.dgiiTotal == null ? '—' : money(r.dgiiTotal)}</td><td><span class="badge ${tone[r.status]}">${esc(EcfCuadre.LABEL[r.status])}</span></td><td class="muted">${esc((r.notes || []).join(' · '))}</td></tr>`).join('')}</table></div>`;
          $('#cq-csv').hidden = false;
        } catch (err) { prog.innerHTML = `<span style="color:var(--crit)">${esc(err.message || 'No se pudo cuadrar.')}</span>`; pass.value = ''; }
        go.disabled = false;
      });
    });
    root.querySelector('#t-batch').addEventListener('click', () => NALA.go(`#/auditoria?batch=${batchList.batches[0]?.id || ''}`));
    root.querySelector('#t-uni').addEventListener('click', () => NALA.go('#/auditoria'));
    root.querySelector('#pick-batch')?.addEventListener('change', e => set('batch', e.target.value));
    root.querySelector('#f-status').addEventListener('change', e => set('status', e.target.value));
    root.querySelector('#f-has').addEventListener('change', e => set('has', e.target.value));
    root.querySelector('#f-q').addEventListener('change', e => set('q', e.target.value.trim()));
    // ── Sombrear facturas y ver la suma de las sombreadas ─────────────────────
    // Clic en una fila = sombrearla / quitar el sombreado (Shift: rango). Los montos NO se suman
    // solos: solo se suman las sombreadas. La factura se abre con su NCF.
    if (!NALA.cache.shade || NALA.cache.shade.qs !== qs) NALA.cache.shade = { qs, ids: new Set() };
    const shade = NALA.cache.shade.ids;
    let lastShaded = null;
    const rowsEls = () => Array.from(root.querySelectorAll('tr.clickable[data-id]'));
    const paintShade = () => {
      rowsEls().forEach(tr => tr.classList.toggle('shaded', shade.has(tr.dataset.id)));
      const bar = root.querySelector('#shade-bar');
      const picked = invoices.filter(i => shade.has(i.id));
      if (!picked.length) { bar.hidden = true; bar.innerHTML = ''; return; }
      const fmts = [...new Set(picked.map(i => i.format))].sort();
      // Propina legal aparte; el «Total» de lo sombreado es SOLO subtotal + ITBIS (la propina no se suma).
      const part = f => {
        const L = picked.filter(i => i.format === f);
        const sub = sumC(L.map(i => i.subtotal_dop)), itb = sumC(L.map(i => i.itbis_dop)), tip = sumC(L.map(i => (i.fields || {}).propina));
        const tot = sumC([...L.map(i => i.subtotal_dop), ...L.map(i => i.itbis_dop)]);
        return `${fmts.length > 1 ? `<b>${f}</b> (${L.length}): ` : ''}Subtotal <b>${fmtC(sub)}</b> · ITBIS <b>${fmtC(itb)}</b>${tip !== null && tip !== 0n ? ` · Propina legal <b>${fmtC(tip)}</b>` : ''} · Total (subtotal + ITBIS) <b>${fmtC(tot)}</b>`;
      };
      bar.innerHTML = `<span><b>${picked.length}</b> sombrada(s)</span><span>${fmts.map(part).join(' &nbsp;|&nbsp; ')}</span><span class="spacer" style="flex:1"></span><button class="btn sm" id="shade-clear">Quitar sombreado</button>`;
      bar.hidden = false;
      bar.querySelector('#shade-clear').addEventListener('click', () => { shade.clear(); paintShade(); });
    };
    root.querySelectorAll('tr.clickable[data-id]').forEach(tr => tr.addEventListener('click', e => {
      if (e.target.closest('.chk') || e.target.closest('.fix-btn') || e.target.closest('[data-act]') || e.target.closest('a') || e.target.closest('button') || e.target.closest('input') || e.target.closest('select')) return;
      const id = tr.dataset.id; const list = rowsEls().map(x => x.dataset.id);
      if (e.shiftKey && lastShaded && list.includes(lastShaded)) {
        const [a, b] = [list.indexOf(lastShaded), list.indexOf(id)].sort((x, y) => x - y);
        list.slice(a, b + 1).forEach(x => shade.add(x));
      } else if (shade.has(id)) shade.delete(id); else shade.add(id);
      lastShaded = id; window.getSelection()?.removeAllRanges(); paintShade();
    }));
    paintShade();
    // 606 / 607 de la misma empresa y período, sin salir de Auditoría.
    root.querySelectorAll('#fmt-tabs [data-fmt]').forEach(b => b.addEventListener('click', () => {
      const bi = batchInfo?.batch; const q = { client: (bi ? bi.client_id : (params.client ?? s.client)) || '', period: (bi ? bi.period : (params.period ?? s.period)) || '', format: b.dataset.fmt };
      for (const k of ['status', 'has', 'q']) if (params[k]) q[k] = params[k];
      NALA.go(`#/auditoria?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`);
    }));

    // ── Edición en línea: corregir lo señalado sin abrir el detalle ─────────
    const editorRow = id => root.querySelector(`tr.inline-edit[data-edit="${id}"]`);
    const collapse = id => { const er = editorRow(id); if (er) { er.hidden = true; er.querySelector('td').innerHTML = ''; } root.querySelector(`[data-fix="${id}"]`)?.classList.remove('active'); };
    const readFields = td => { const out = {}; td.querySelectorAll('[data-k]').forEach(el => { out[el.dataset.k] = el.value.trim() === '' ? null : el.value.trim(); }); return out; };

    function buildEditor(td, inv) {
      const order = orderFor(inv.format);
      const sevOf = k => { const is = inv.issues.filter(x => x.field === k); return is.some(x => x.severity === 'critical') ? 'has-crit' : (is.some(x => x.severity === 'warning') ? 'has-warn' : ''); };
      // Campos importantes siempre a la vista (tipo de gasto, montos e ITBIS) + los señalados; lo demás, en el detalle.
      const KEY = inv.format === '606' ? ['emisor_nombre', 'tipo_bienes_servicios', 'monto_servicios', 'monto_bienes', 'itbis'] : ['receptor_nombre', 'tipo_ingreso', 'monto_facturado', 'itbis'];
      const flagged = [...new Set([...inv.issues.filter(x => x.field && x.severity !== 'info').map(x => x.field), ...KEY.filter(k => order.includes(k))])].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      const notes = inv.issues.filter(x => x.severity !== 'info');
      const dup = inv.issues.find(x => x.code === 'DUPLICADO');
      const green = !inv.critical_count && !inv.warning_count;
      const values = { ...inv.fields };
      const notesHtml = notes.length ? notes.map(x => `<div class="issue ${x.severity}"><span class="ico">${x.severity === 'critical' ? '✕' : '!'}</span><span>${esc(x.message)}</span></div>`).join('') : '<div class="issue info"><span class="ico">✓</span>Sin observaciones. Puede aprobar.</div>';
      const hasFields = flagged.length > 0;
      const fieldsHtml = hasFields ? `<div class="fields" style="margin-top:8px">${flagged.map(k => `<label class="f ${sevOf(k)} ${['emisor_nombre', 'receptor_nombre'].includes(k) ? 'full' : ''}" data-field="${k}"><span>${esc((defs[k] || {}).label || k)}</span>${fieldInput(k, defs, values, cat, true)}</label>`).join('')}</div>`
        : (green ? '' : '<p class="muted" style="margin-top:8px">Esta observación no se corrige con un solo campo: abra el detalle para revisarla.</p>');
      const detailLink = `#/auditoria/${inv.id}?${new URLSearchParams(params)}`;
      td.innerHTML = `<div class="inline-editor">
        <div class="stack" style="gap:4px">${dup ? `<div class="issue critical"><span class="ico">⛔</span><span><b>Factura repetida (dos copias).</b> ${esc(dup.message)} <b>Deja una y elimina la otra.</b></span>${dup.ref ? `<a class="btn sm" href="#/auditoria/${dup.ref}">Ver la otra</a>` : ''}</div>` : notesHtml}</div>
        ${dup ? '' : fieldsHtml}
        <div class="row" style="margin-top:10px;gap:8px;align-items:center">
          ${dup && canExclude ? '<button class="btn sm danger" data-act="discard">🗑 Descartar esta</button>' : ''}
          ${dup && dup.ref && canExclude ? `<button class="btn sm danger" data-act="discard-other" data-other="${esc(dup.ref)}">🗑 Descartar la otra</button>` : ''}
          ${!dup && hasFields ? '<button class="btn sm primary" data-act="save">Guardar</button>' : ''}
          ${!dup && canApprove ? `<button class="btn sm ok" data-act="approve" ${inv.critical_count ? 'disabled' : ''} title="${inv.critical_count ? 'Primero corrija los errores' : (green ? 'Aprobar este comprobante' : 'Aprobar (las advertencias quedan registradas)')}">✓ Aprobar</button>` : ''}
          <a class="btn sm" href="${detailLink}">Abrir detalle ▸</a>
          <span class="spacer" style="flex:1"></span>
          <button class="btn sm" data-act="close">Cerrar</button></div></div>`;
      td.querySelector('[data-act="close"]')?.addEventListener('click', () => collapse(inv.id));
      td.querySelector('[data-act="save"]')?.addEventListener('click', e => doSave(e.target, td, inv));
      td.querySelector('[data-act="approve"]')?.addEventListener('click', e => doApprove(e.target, inv));
      td.querySelector('[data-act="discard"]')?.addEventListener('click', e => doDiscard(e.target, inv));
      td.querySelector('[data-act="discard-other"]')?.addEventListener('click', e => doDiscardOther(e.target, inv));
      td.querySelectorAll('[data-k]').forEach(el => el.addEventListener('keydown', ev => { if (ev.key === 'Enter' && el.tagName !== 'SELECT') { ev.preventDefault(); td.querySelector('[data-act="save"]')?.click(); } }));
    }
    const expand = id => { const er = editorRow(id); if (!er) return; buildEditor(er.querySelector('td'), byId[id]); er.hidden = false; root.querySelector(`[data-fix="${id}"]`)?.classList.add('active'); er.querySelector('[data-k]')?.focus(); };
    const toggle = id => { const er = editorRow(id); if (er && !er.hidden) collapse(id); else expand(id); };
    const wireFix = scope => scope.querySelectorAll('[data-fix]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggle(b.dataset.fix); }));

    function handleInlineError(e) {
      if (e.status === 422 && e.data?.issues) { NALA.toast(`No se puede aprobar: ${e.data.issues.map(i => i.message).join(' · ')}`, 'err'); NALA.route(); return; }
      if ([409, 423].includes(e.status)) { NALA.toast(e.message, 'err'); NALA.route(); return; }
      NALA.fail(e);
    }
    function applyUpdate(upd) {
      byId[upd.id] = upd;
      const tr = root.querySelector(`tr.clickable[data-id="${upd.id}"]`);
      if (tr) {
        const set2 = (c, html) => { const el = tr.querySelector(`[data-c="${c}"]`); if (el) el.innerHTML = html; };
        set2('ncf', `<a class="ncf-link" href="#/auditoria/${upd.id}?${new URLSearchParams(params)}" title="Abrir la factura para validarla">${esc(upd.ncf || '—')}</a>`); set2('cp', cpCell(upd)); set2('date', esc(upd.invoice_date || '—'));
        set2('total', money(upd.total_dop)); set2('fp', fpCell(upd)); set2('status', NALA.badge(upd.status)); set2('review', reviewCell(upd));
        const chk = tr.querySelector('[data-c="chk"]');
        if (chk) { chk.innerHTML = bulkRefresh ? chkHtml(upd) : '';
          const nc = chk.querySelector('.row-chk'); if (nc && bulkRefresh) { nc.addEventListener('change', bulkRefresh); chk.addEventListener('click', e => e.stopPropagation()); } }
        wireFix(tr);
      }
      const er = editorRow(upd.id);
      // Si el editor está abierto se reconstruye con la versión nueva; se mantiene
      // abierto aunque ya quede verde, para poder «Aprobar» ahí mismo. Sólo se
      // cierra cuando el comprobante sale de edición (aprobado o excluido).
      if (er && !er.hidden) { if (editableInv(upd)) buildEditor(er.querySelector('td'), upd); else collapse(upd.id); }
      if (bulkRefresh) bulkRefresh();
    }
    async function doSave(btn, td, inv) {
      const current = readFields(td);
      const changed = {}; for (const [k, v] of Object.entries(current)) if ((inv.fields[k] ?? null) !== v) changed[k] = v;
      const confirmations = Object.fromEntries((inv.issues || []).filter(x => x.code === 'CLASIFICACION_SUGERIDA' && x.field).map(x => [x.field, x.field in current ? current[x.field] : (inv.fields[x.field] ?? null)]));
      const fields = { ...confirmations, ...changed };
      if (!Object.keys(fields).length) { NALA.toast('No hay cambios que guardar.', 'err'); return; }
      btn.disabled = true; btn.textContent = 'Guardando…';
      try { const r = await NALA.api('PATCH', `invoices/${inv.id}`, { version: inv.version, fields }); applyUpdate(r.invoice);
        NALA.toast(isIncomplete(r.invoice) ? 'Guardado. Aún quedan observaciones.' : 'Guardado. Cotejo verde ✓', 'ok'); } catch (e) { handleInlineError(e); }
    }
    async function doApprove(btn, inv) {
      btn.disabled = true; btn.textContent = 'Aprobando…';
      try { const r = await NALA.api('POST', `invoices/${inv.id}/approve`, { version: inv.version }); applyUpdate(r.invoice); NALA.toast('Comprobante aprobado ✓', 'ok'); collapse(inv.id); } catch (e) { handleInlineError(e); }
    }
    async function doDiscard(btn, inv) {
      const dup = inv.issues.find(x => x.code === 'DUPLICADO');
      btn.disabled = true;
      try { const r = await NALA.api('POST', `invoices/${inv.id}/exclude`, { reason: `Factura repetida. ${dup?.message || ''}`.slice(0, 500) }); applyUpdate(r.invoice); NALA.toast('Copia descartada', 'ok'); collapse(inv.id); } catch (e) { handleInlineError(e); }
    }
    // Descarta la OTRA copia (la del otro lote) y conserva ésta.
    async function doDiscardOther(btn, inv) {
      const dup = inv.issues.find(x => x.code === 'DUPLICADO');
      if (!dup?.ref) return;
      if (!confirm('¿Descartar la OTRA copia (la del otro lote) y conservar ésta? Se excluye la otra factura, no la que ves aquí.')) return;
      btn.disabled = true;
      try { await NALA.api('POST', `invoices/${dup.ref}/exclude`, { reason: 'Factura repetida; se conserva la otra copia.' }); NALA.toast('La otra copia fue descartada', 'ok'); NALA.route(); } catch (e) { btn.disabled = false; handleInlineError(e); }
    }

    // Selección en lote: aprobar (cotejo verde) y revertir (aprobadas).
    if (approvable.length || revertable.length) {
      const rowChks = () => Array.from(root.querySelectorAll('.row-chk'));
      const picked = st => rowChks().filter(c => c.checked && c.dataset.st === st);
      const selAll = root.querySelector('#sel-all'), selApproved = root.querySelector('#sel-approved');
      const btn = root.querySelector('#bulk-approve'), btnRev = root.querySelector('#bulk-revert');
      const refreshSel = () => {
        const nA = picked('green').length, nR = picked('approved').length;
        const cnt = root.querySelector('#sel-count'); if (cnt) cnt.textContent = nA; if (btn) btn.disabled = !nA;
        const rc = root.querySelector('#rev-count'); if (rc) rc.textContent = nR; if (btnRev) btnRev.disabled = !nR;
        const all = st => rowChks().filter(c => c.dataset.st === st);
        if (selAll) selAll.checked = nA > 0 && nA === all('green').length;
        if (selApproved) selApproved.checked = nR > 0 && nR === all('approved').length;
      };
      bulkRefresh = refreshSel;
      root.querySelectorAll('.chk').forEach(td => td.addEventListener('click', e => e.stopPropagation()));
      rowChks().forEach(c => c.addEventListener('change', refreshSel));
      selAll?.addEventListener('change', () => { rowChks().filter(c => c.dataset.st === 'green').forEach(c => { c.checked = selAll.checked; }); refreshSel(); });
      selApproved?.addEventListener('change', () => { rowChks().filter(c => c.dataset.st === 'approved').forEach(c => { c.checked = selApproved.checked; }); refreshSel(); });
      btn?.addEventListener('click', async () => {
        const ids = picked('green').map(c => c.dataset.cid);
        if (!ids.length) return;
        const ok = await NALA.modal({ title: 'Aprobar en lote', okText: 'Aprobar', okClass: 'ok',
          body: `<p>Se aprobarán <b>${ids.length}</b> comprobante(s) de cotejo verde (sin errores ni avisos). Los que tengan errores o advertencias se omiten y se aprueban uno por uno.</p>` });
        if (!ok) return;
        btn.disabled = true; btn.textContent = 'Aprobando…';
        try {
          const r = await NALA.api('POST', 'invoices/approve-bulk', { ids });
          const extra = r.skipped_count ? `, ${r.skipped_count} omitida(s)` : '';
          NALA.toast(`${r.approved_count} aprobada(s)${extra}.`, r.approved_count ? 'ok' : 'err');
          NALA.route();
        } catch (e) { NALA.fail(e); btn.disabled = false; btn.textContent = '✓ Aprobar seleccionadas'; }
      });
      btnRev?.addEventListener('click', async () => {
        const ids = picked('approved').map(c => c.dataset.cid);
        if (!ids.length) return;
        const ok = await NALA.modal({ title: 'Revertir aprobación en lote', okText: 'Revertir', okClass: 'danger',
          body: `<p>Se reabrirán <b>${ids.length}</b> comprobante(s) aprobados: vuelven a revisión para que los puedas editar y volver a aprobar.</p><p class="muted">Si alguno estaba en una exportación generada (no enviada), esa exportación queda reemplazada. Los que están en una exportación enviada o aceptada por la DGII no se revierten: para esos registra una rectificación.</p>` });
        if (!ok) return;
        btnRev.disabled = true;
        let done = 0, skipped = [];
        try {
          for (let i = 0; i < ids.length; i += 25) {   // por tandas para no pasar el tiempo máximo de la función
            btnRev.textContent = `Revirtiendo… ${Math.min(i + 25, ids.length)} de ${ids.length}`;
            const r = await NALA.api('POST', 'invoices/revert-bulk', { ids: ids.slice(i, i + 25) });
            done += r.reverted_count; skipped = skipped.concat(r.skipped || []);
          }
          const extra = skipped.length ? `, ${skipped.length} no se pudieron revertir (${[...new Set(skipped.map(x => x.reason))].slice(0, 2).join(' · ')})` : '';
          NALA.toast(`${done} revertida(s)${extra}.`, done ? 'ok' : 'err');
          NALA.route();
        } catch (e) { NALA.fail(e); btnRev.disabled = false; btnRev.textContent = '↶ Revertir seleccionadas'; if (done) NALA.route(); }
      });
    }
    wireFix(root);
  }

  // ── Lector de texto (OCR) ───────────────────────────────────────────────
  // Tesseract.js fijado a una versión y con huella SRI; el idioma (español) se
  // descarga de la misma CDN. Se carga solo al pulsar «Copiar texto».
  const OCR_SCRIPT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const OCR_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
  const OCR_LANG_PATH = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/spa@1.0.0/4.0.0_best_int';
  function loadOcrEngine() {
    if (window.Tesseract) return Promise.resolve();
    if (NALA.cache.ocrLoading) return NALA.cache.ocrLoading;
    NALA.cache.ocrLoading = new Promise((resolve, reject) => {
      const sc = document.createElement('script'); sc.src = OCR_SCRIPT; sc.integrity = OCR_SRI; sc.crossOrigin = 'anonymous';
      sc.onload = resolve; sc.onerror = () => { NALA.cache.ocrLoading = null; reject(new Error('no se pudo cargar el lector de texto; revisa tu conexión')); };
      document.head.appendChild(sc);
    });
    return NALA.cache.ocrLoading;
  }

  // ── Visor del original ──────────────────────────────────────────────────
  async function mountViewer(el, documentId, startPage, onPage) {
    if (!documentId) { el.innerHTML = '<div class="empty">Sin documento original.</div>'; return; }
    let info;
    try { info = await NALA.api('GET', `documents/${documentId}/url`); } catch (e) { el.innerHTML = `<div class="empty">⚠️ ${esc(e.message)}</div>`; return; }
    const doc = info.document;
    const st = { zoom: 1, rot: 0, page: startPage || 1, pages: doc.page_count || 1, pdf: null, fit: true };
    el.innerHTML = `<div class="viewer-tools"><button class="btn sm" data-a="prev" title="Página anterior">◀</button><span class="muted" data-pg></span><button class="btn sm" data-a="next" title="Página siguiente">▶</button>
      <button class="btn sm" data-a="out" title="Alejar">−</button><span class="muted" data-zm></span><button class="btn sm" data-a="in" title="Acercar">+</button><button class="btn sm" data-a="fit">Ajustar</button>
      <button class="btn sm" data-a="rot" title="Rotar">⟳ 90°</button><button class="btn sm" data-a="ocr" title="Leer el texto de esta página para copiarlo y pegarlo en los campos de la derecha">Aa Copiar texto</button><a class="btn sm" href="${esc(info.url)}" target="_blank" rel="noopener">Abrir original</a><span class="muted mono" title="Huella SHA-256 del original">${esc((doc.sha256 || '').slice(0, 12))}…</span></div>
      <div class="viewer-canvas" data-canvas></div>
      <div class="viewer-text" data-text hidden></div>`;
    const canvasBox = el.querySelector('[data-canvas]');
    const draw = async () => {
      el.querySelector('[data-pg]').textContent = `Pág. ${st.page}/${st.pages}`;
      el.querySelector('[data-zm]').textContent = `${Math.round(st.zoom * 100)}%`;
      const avail = Math.max(200, canvasBox.clientWidth - 24);
      if (doc.kind === 'image') {
        let wrap = canvasBox.querySelector('.viewer-page');
        let img = wrap?.querySelector('img');
        if (!img) {
          // Primero la previsualización (ligera); si falla, el original. Un
          // aviso de carga evita que el visor se vea congelado mientras llega.
          if (!canvasBox.querySelector('img')) canvasBox.innerHTML = '<div class="muted" style="padding:16px">Cargando imagen…</div>';
          img = document.createElement('img'); img.alt = doc.name; img.decoding = 'async';
          const full = info.url;
          // Si la previsualización ya falló antes en esta sesión (transformación
          // no disponible), se va directo al original y no se pierde una petición.
          const preview = (NALA.cache.imgPreviewBroken || !info.preview_url) ? full : info.preview_url;
          await new Promise(resolve => {
            let usedPreview = preview !== full;
            img.onload = resolve;
            img.onerror = () => { if (usedPreview) { usedPreview = false; NALA.cache.imgPreviewBroken = true; img.src = full; } else resolve(); };
            img.src = preview;
          });
          wrap = document.createElement('div'); wrap.className = 'viewer-page'; wrap.appendChild(img);
          canvasBox.innerHTML = ''; canvasBox.appendChild(wrap);
          st.base = img.naturalWidth || 800; st.baseH = img.naturalHeight || 800;
        }
        const sideways = st.rot % 180 !== 0;
        if (st.fit) st.zoom = Math.min(4, avail / (sideways ? st.baseH : st.base));
        // La caja .viewer-page mide lo que se VE (ya rotada); la imagen va centrada y girada
        // dentro de ella, así la capa de texto se alinea sin importar la rotación.
        wrap.style.width = `${(sideways ? st.baseH : st.base) * st.zoom}px`;
        wrap.style.height = `${(sideways ? st.base : st.baseH) * st.zoom}px`;
        img.style.width = `${st.base * st.zoom}px`;
        img.style.transform = `translate(-50%, -50%) rotate(${st.rot}deg)`;
      } else {
        if (!st.pdf) {
          // Cargar el documento una vez y reusarlo al navegar entre comprobantes
          // del mismo archivo, pero dejando que pdf.js lo pida por rangos: así la
          // página que se mira aparece enseguida sin esperar a descargar todo el
          // PDF (que puede pesar decenas de MB en escaneos de muchas páginas).
          const key = `${documentId}:${doc.sha256 || ''}`;
          if (NALA.cache.viewerPdf?.key !== key) {
            if (!canvasBox.querySelector('canvas')) canvasBox.innerHTML = '<div class="muted" style="padding:16px">Cargando documento…</div>';
            // Por rangos (rápido); si el servidor no los atiende o tarda demasiado, se reintenta descargando el archivo completo.
            const open = opts => { const task = pdfjsLib.getDocument({ url: info.url, ...opts }); return Promise.race([task.promise, new Promise((_, rej) => setTimeout(() => rej(new Error('tiempo de espera agotado')), opts.timeout || 20000))]); };
            let pdfDoc;
            try { pdfDoc = await open({ disableAutoFetch: true, rangeChunkSize: 262144, timeout: 15000 }); }
            catch (e1) {
              canvasBox.innerHTML = '<div class="muted" style="padding:16px">Cargando documento completo… (puede tardar con archivos grandes)</div>';
              NALA.cache.viewerPdf = null;
              try { pdfDoc = await open({ disableRange: true, disableStream: true, timeout: 90000 }); }
              catch (e2) { throw new Error('No se pudo abrir el PDF (' + (e2.message || e1.message) + '). Usa «Abrir original» o reintenta.'); }
            }
            NALA.cache.viewerPdf = { key, pdf: pdfDoc };
          }
          st.pdf = NALA.cache.viewerPdf.pdf; st.pages = st.pdf.numPages;
        }
        const page = await st.pdf.getPage(st.page);
        const natural = page.getViewport({ scale: 1, rotation: st.rot });
        if (st.fit) st.zoom = Math.min(4, avail / natural.width / 1.5);
        const viewport = page.getViewport({ scale: 1.5 * st.zoom, rotation: st.rot });
        const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        const pageBox = document.createElement('div'); pageBox.className = 'viewer-page'; pageBox.style.width = `${canvas.width}px`; pageBox.style.height = `${canvas.height}px`;
        canvas.style.display = 'block'; pageBox.appendChild(canvas);
        canvasBox.innerHTML = ''; canvasBox.appendChild(pageBox);
        el.querySelector('[data-pg]').textContent = `Pág. ${st.page}/${st.pages}`;
      }
      syncOverlay();
    };
    // ── Copiar texto de la imagen (OCR en el navegador) ───────────────────
    // La imagen no sale del equipo: Tesseract corre en el navegador sobre la
    // página que se está viendo (imagen o página de PDF) y el texto queda
    // seleccionable, con un botón para copiar cada línea.
    const textPanel = el.querySelector('[data-text]');
    const textKey = () => `${documentId}:${st.page}:${st.rot}`;
    const pageCanvas = async () => {
      if (doc.kind === 'image') {
        if (!st.imgBlob) st.imgBlob = await (await fetch(info.url)).blob();
        const bmp = await createImageBitmap(st.imgBlob);
        const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height)); const w = Math.round(bmp.width * k); const h = Math.round(bmp.height * k);
        const sideways = st.rot % 180 !== 0; const c = document.createElement('canvas'); c.width = sideways ? h : w; c.height = sideways ? w : h;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.translate(c.width / 2, c.height / 2); g.rotate(st.rot * Math.PI / 180); g.drawImage(bmp, -w / 2, -h / 2, w, h);
        return c;
      }
      const page = await st.pdf.getPage(st.page); const viewport = page.getViewport({ scale: 2, rotation: st.rot });
      const c = document.createElement('canvas'); c.width = viewport.width; c.height = viewport.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport }).promise;
      return c;
    };
    const copyText = async text => {
      try { await navigator.clipboard.writeText(text); } catch (_) {
        const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); } finally { ta.remove(); }
      }
      NALA.toast('Copiado ✓', 'ok');
    };
    // Capa de texto sobre la imagen: cada línea leída es un div transparente en su lugar
    // (posición en % de la página y tamaño con unidades cqh), ajustado a lo ancho de la línea.
    const removeOverlay = () => el.querySelectorAll('.ocr-layer').forEach(n => n.remove());
    const syncOverlay = () => {
      removeOverlay();
      const wrap = canvasBox.querySelector('.viewer-page'); const entry = NALA.cache.ocrText?.get(textKey());
      if (!wrap || !entry || textPanel.hidden) return;
      const layer = document.createElement('div'); layer.className = 'ocr-layer';
      for (const l of entry.lines) {
        if (l.x1 == null) continue;
        const h = (l.y1 - l.y0) / entry.H * 100; const d = document.createElement('div'); d.className = 'ocr-line'; d.textContent = l.t;
        d.style.cssText = `left:${l.x0 / entry.W * 100}%;top:${l.y0 / entry.H * 100}%;height:${h}%;font-size:${h * 0.82}cqh;line-height:${h}cqh`;
        layer.appendChild(d);
      }
      wrap.appendChild(layer);
      // Ajuste fino: se estira cada línea al ancho que tiene en la imagen (la razón no cambia con el zoom).
      const wpx = wrap.clientWidth;
      layer.querySelectorAll('.ocr-line').forEach((d, i) => {
        const l = entry.lines.filter(x => x.x1 != null)[i]; const tw = d.scrollWidth; if (!tw) return;
        const r = ((l.x1 - l.x0) / entry.W * wpx) / tw; d.style.transform = `scaleX(${Math.min(5, Math.max(0.2, r))})`;
      });
    };
    const renderText = entry => {
      const lines = entry.lines.map(l => l.t);
      syncOverlay();
      textPanel.innerHTML = `<div class="viewer-text-head"><b>Texto de la página ${st.page}</b><span class="muted">Selecciona el texto directamente sobre la imagen (Ctrl+C) o pulsa ⧉ para copiar la línea</span><span class="spacer" style="flex:1"></span>
        <button class="btn sm" data-t="all">Copiar todo</button><button class="btn sm" data-t="close">Cerrar</button></div>
        ${lines.length ? lines.map((l, i) => `<div class="ocr-row"><button class="btn sm ocr-cp" data-t="line" data-i="${i}" title="Copiar esta línea">⧉</button><span class="ocr-tx">${esc(l)}</span></div>`).join('') : '<div class="muted">No se pudo leer texto en esta página.</div>'}`;
      textPanel.onclick = ev => {
        const t = ev.target.closest('[data-t]')?.dataset.t; if (!t) return;
        if (t === 'close') { textPanel.hidden = true; removeOverlay(); }
        if (t === 'all') copyText(lines.join('\n'));
        if (t === 'line') copyText(lines[Number(ev.target.closest('[data-i]').dataset.i)]);
      };
    };
    const readText = async () => {
      const key = textKey(); textPanel.hidden = false;
      NALA.cache.ocrText = NALA.cache.ocrText || new Map();
      if (NALA.cache.ocrText.has(key)) { renderText(NALA.cache.ocrText.get(key)); return; }
      textPanel.innerHTML = '<div class="muted">Leyendo el texto de la página… <span data-pct></span><br><small>La primera vez descarga el lector (unos segundos); la imagen no sale de tu equipo.</small></div>';
      try {
        await loadOcrEngine();
        const c = NALA.cache; clearTimeout(c.ocrIdle);
        c.ocrProgress = m => { const pct = textPanel.querySelector('[data-pct]'); if (pct && m.status === 'recognizing text') pct.textContent = `${Math.round(m.progress * 100)}%`; };
        if (!c.ocrWorker) c.ocrWorker = window.Tesseract.createWorker('spa', 1, { langPath: OCR_LANG_PATH, logger: m => c.ocrProgress && c.ocrProgress(m) });
        const worker = await c.ocrWorker;
        const canvas = await pageCanvas();
        const { data } = await worker.recognize(canvas);
        c.ocrIdle = setTimeout(async () => { const w = await c.ocrWorker.catch(() => null); c.ocrWorker = null; try { await w?.terminate(); } catch (_) { /* ya cerrado */ } }, 120000);
        const raw = data.lines || (data.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []));
        let lines = raw.filter(l => l.bbox && String(l.text || '').trim()).map(l => ({ t: String(l.text).replace(/\s+$/, ''), x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 }));
        if (!lines.length) lines = String(data.text || '').split('\n').map(x => x.trim()).filter(Boolean).map(t => ({ t }));
        const entry = { lines, W: canvas.width, H: canvas.height };
        NALA.cache.ocrText.set(key, entry);
        if (key === textKey()) renderText(entry);
      } catch (e) {
        NALA.cache.ocrWorker = null;
        textPanel.innerHTML = `<div class="issue warning"><span class="ico">!</span><span>No se pudo leer el texto: ${esc(String(e?.message || e || 'error'))}.</span> <button class="btn sm" data-t="retry">Reintentar</button> <button class="btn sm" data-t="close">Cerrar</button></div>`;
        textPanel.onclick = ev => { const t = ev.target.closest('[data-t]')?.dataset.t; if (t === 'close') { textPanel.hidden = true; removeOverlay(); } if (t === 'retry') readText(); };
      }
    };
    el.querySelector('.viewer-tools').addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'prev' && st.page > 1) st.page--; if (a === 'next' && st.page < st.pages) st.page++;
      if (a === 'in') { st.fit = false; st.zoom = Math.min(4, st.zoom + 0.25); }
      if (a === 'out') { st.fit = false; st.zoom = Math.max(0.25, st.zoom - 0.25); }
      if (a === 'fit') st.fit = true;
      if (a === 'rot') st.rot = (st.rot + 90) % 360;
      if (a === 'ocr') { if (!textPanel.hidden) { textPanel.hidden = true; removeOverlay(); return; } readText(); return; }
      draw().then(() => { if (['prev', 'next'].includes(a) && onPage) onPage(st.page); if (!textPanel.hidden && ['prev', 'next', 'rot'].includes(a)) readText(); }).catch(err => NALA.fail(err));
    });
    if (typeof pdfjsLib !== 'undefined') pdfjsLib.GlobalWorkerOptions.workerSrc = '/cami/vendor/pdf.worker.min.js';
    await draw().catch(err => { canvasBox.innerHTML = `<div class="empty">No se pudo mostrar el documento: ${esc(err.message)}</div>`; });
  }

  // ── Espacio de trabajo de una factura ───────────────────────────────────
  async function workspace(root, id, params, isCurrent, onCleanup) {
    const d = await NALA.api('GET', `invoices/${id}`);
    if (!isCurrent()) return;
    const inv = d.invoice; const defs = d.field_defs; const cat = NALA.state.me.catalogs;
    const editable = NALA.can('edit') && ['pending_review', 'reviewed'].includes(inv.status) && !d.lock.locked_by_other;
    const values = { ...inv.fields };
    const undo = [];
    let mode = 'form';
    NALA.dirty = false;
    // Neighbors from the list the user came from.
    let cached = NALA.cache.auditList?.qs === listQuery(params) ? NALA.cache.auditList : null;
    if (!cached) { const r = await NALA.api('GET', `invoices?${listQuery(params)}`); cached = { qs: listQuery(params), ids: r.invoices.map(i => i.id), pages: r.invoices.map(i => ({ id: i.id, doc: i.document_id, from: i.page_from, to: i.page_to || i.page_from })), incomplete: r.invoices.filter(isIncomplete).map(i => i.id) }; NALA.cache.auditList = cached; }
    const ids = cached.ids;
    const incompleteSet = new Set(cached.incomplete || []);
    const pos = ids.indexOf(inv.id);
    const back = `#/auditoria?${new URLSearchParams(params)}`;
    // Con "Solo incompletas" activo, Anterior/Siguiente saltan las ya limpias.
    const skipComplete = () => root.querySelector('#skip-complete')?.checked ?? false;
    const seekIndex = dir => { for (let k = pos + dir; k >= 0 && k < ids.length; k += dir) { if (!skipComplete() || incompleteSet.has(ids[k])) return k; } return -1; };
    const navTo = dir => { const k = seekIndex(dir); if (k >= 0) NALA.go(`#/auditoria/${ids[k]}?${new URLSearchParams(params)}`); };
    const refreshNav = () => {
      const p = root.querySelector('#prev'); const n = root.querySelector('#next'); const c = root.querySelector('#nav-count');
      if (p) p.disabled = seekIndex(-1) < 0;
      if (n) n.disabled = seekIndex(1) < 0;
      if (c) c.textContent = skipComplete() ? `${incompleteSet.size} por revisar` : (pos >= 0 ? `${pos + 1} de ${ids.length}${inv.page_from ? ` · página ${inv.page_from}${inv.page_to > inv.page_from ? '–' + inv.page_to : ''} del archivo` : ''}` : '');
    };

    const issuesByField = {};
    for (const i of inv.issues) if (i.field) (issuesByField[i.field] ||= []).push(i);

    // El nombre de la contraparte se puede corregir siempre (aunque la factura esté aprobada o excluida) con su propio botón.
    const cpKey = inv.format === '606' ? 'emisor_nombre' : 'receptor_nombre';
    const cpAlone = !editable && NALA.can('edit') && !d.lock.locked_by_other;
    const input = key => (key === cpKey && cpAlone)
      ? `<span class="row" style="gap:6px;flex-wrap:nowrap">${fieldInput(key, defs, values, cat, true)}<button type="button" class="btn sm primary" id="rename-cp" title="Guardar solo el nombre; no cambia el estado de la factura">Guardar nombre</button></span>`
      : fieldInput(key, defs, values, cat, editable);
    const fieldLabel = key => {
      const sev = (issuesByField[key] || []).some(i => i.severity === 'critical') ? 'has-crit' : ((issuesByField[key] || []).some(i => i.severity === 'warning') ? 'has-warn' : '');
      const changed = (values[key] ?? null) !== (inv.fields[key] ?? null) ? 'changed' : '';
      return `<label class="f ${sev} ${changed} ${['emisor_nombre', 'receptor_nombre', 'tasa_fuente'].includes(key) ? 'full' : ''}" data-field="${key}"><span>${esc(defs[key]?.label || key)}${inv.corrected_fields.includes(key) ? ' <span class="badge accent" title="Revisado por una persona">✎</span>' : ''}</span>${input(key)}</label>`;
    };

    function recon() {
      const f = values;
      const sub = inv.format === '606' ? sumC([f.monto_servicios, f.monto_bienes]) : cents(f.monto_facturado);
      const taxes = sumC([f.itbis, f.isc, f.otros_impuestos, f.propina]);
      const calc = sub === null ? null : sub + (taxes || 0n);
      const ext = cents(f.total);
      const diff = calc !== null && ext !== null ? ext - calc : null;
      const pays = inv.format === '607' ? sumC([f.pago_efectivo, f.pago_cheque, f.pago_tarjeta, f.pago_credito, f.pago_bonos, f.pago_permuta, f.pago_otros]) : null;
      return `<div><small>Subtotal</small><b>${fmtC(sub)}</b></div><div><small>Impuestos</small><b>${fmtC(taxes)}</b></div><div><small>Total calculado</small><b>${fmtC(calc)}</b></div><div><small>Total</small><b>${fmtC(ext)}</b></div>
        <div class="${diff !== null && diff !== 0n ? 'bad' : ''}"><small>Diferencia</small><b>${fmtC(diff)}</b></div>${inv.format === '607' ? `<div class="${pays !== null && calc !== null && pays !== calc ? 'bad' : ''}"><small>Formas de pago</small><b>${fmtC(pays)}</b></div>` : ''}
        <div><small>Moneda</small><b>DOP</b></div>`;
    }

    // "Total" se calcula solo: suma de las casillas de Montos (base + impuestos).
    const TOTAL_PARTS = inv.format === '606'
      ? ['monto_servicios', 'monto_bienes', 'itbis', 'isc', 'otros_impuestos', 'propina']
      : ['monto_facturado', 'itbis', 'isc', 'otros_impuestos', 'propina'];
    const centsToStr = c => { if (c === null) return null; const neg = c < 0n; const a = neg ? -c : c; return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };
    function syncTotal() {
      values.total = centsToStr(sumC(TOTAL_PARTS.map(k => values[k])));
      const el = root.querySelector('#fieldsbox [data-k="total"]');
      if (el) { el.value = values.total ?? ''; el.closest('[data-field]')?.classList.toggle('changed', (inv.fields.total ?? null) !== (values.total ?? null)); }
      const rec = root.querySelector('#recon'); if (rec) rec.innerHTML = recon();
    }

    const groups = GROUPS[inv.format];
    const sheet = () => `<div class="table-wrap sheet"><table><tr><th>Campo</th><th>Valor</th><th></th></tr>${groups.flatMap(([, keys]) => keys).map(k => `<tr data-field="${k}"><td>${esc(defs[k]?.label || k)}</td><td>${input(k)}</td><td>${(issuesByField[k] || []).map(i => `<span class="badge ${i.severity === 'critical' ? 'crit' : i.severity === 'warning' ? 'warn' : 'info'}" title="${esc(i.message)}">${i.severity === 'critical' ? '✕' : '!'}</span>`).join('')}</td></tr>`).join('')}</table></div>`;
    const form = () => groups.map(([title, keys]) => `<div style="margin:10px 0 4px;font-weight:700;font-size:12px">${esc(title)}</div><div class="fields">${keys.map(fieldLabel).join('')}</div>`).join('');

    const issueHtml = inv.issues.length ? inv.issues.map(i => `<div class="issue ${i.severity}"><span class="ico">${i.severity === 'critical' ? '✕' : i.severity === 'warning' ? '!' : 'i'}</span><span>${esc(i.message)}</span>
      ${i.ref ? `<button class="btn sm" data-open="${i.ref}">Ver otro</button>` : ''}${i.field ? `<button class="btn sm" data-focus="${i.field}">Ir al campo</button>` : ''}</div>`).join('') : '<div class="issue info"><span class="ico">✓</span>Sin observaciones.</div>';

    root.innerHTML = `<div class="stack">
      <div class="row"><button class="btn" data-href="${back}">← Volver a la lista</button><button class="btn" id="prev">◀ Anterior</button><span class="muted" id="nav-count"></span><button class="btn" id="next">Siguiente ▶</button>
        <label class="muted" style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer" title="Salta las facturas que ya están completas (sin errores ni avisos)"><input type="checkbox" id="skip-complete" checked> Solo incompletas</label>
        <span class="spacer" style="flex:1"></span>${NALA.badge(inv.status)} <span class="badge">${inv.format}</span> <span class="muted">${esc(d.client.legal_name)} · ${period(inv.period)}${d.batch ? ` · lote <a href="#/lotes/${d.batch.id}">${esc(d.batch.name)}</a>` : ''}${d.reallocated ? ' · <span class="badge info">Reubicada</span>' : ''}</span></div>
      ${(() => { const dup = inv.issues.find(i => i.code === 'DUPLICADO'); if (!dup || inv.status === 'excluded') return ''; return `<div class="issue critical" style="font-size:14px;padding:12px;flex-wrap:wrap"><span class="ico">⛔</span><span><b>Factura repetida: hay dos copias del mismo NCF.</b> ${esc(dup.message)} <b>Deja una y elimina la otra:</b></span>
        ${dup.ref ? `<a class="btn sm" href="#/auditoria/${dup.ref}">Ver la otra</a>` : ''}${NALA.can('exclude') && inv.status !== 'approved' ? '<button class="btn sm danger" id="discard-copy">🗑 Descartar esta</button>' : ''}${dup.ref && NALA.can('exclude') ? `<button class="btn sm danger" id="discard-other" data-other="${esc(dup.ref)}">🗑 Descartar la otra</button>` : ''}</div>`; })()}
      ${d.lock.locked_by_other ? '<div class="issue warning"><span class="ico">🔒</span>Otro usuario está editando este comprobante. Se muestra en sólo lectura hasta que lo libere.</div>' : ''}
      ${inv.status === 'approved' ? `<div class="issue info"><span class="ico">✓</span>Aprobado ${NALA.dateTime(inv.approved_at)}${inv.approval_reason ? ` · motivo: ${esc(inv.approval_reason)}` : ''}.${(NALA.can('edit') && NALA.can('revert')) ? ' Pulsa «✎ Editar» para reabrirla y modificarla.' : ' Para editar, revierte la aprobación.'}</div>` : ''}
      <div class="audit">
        <div class="card viewer" id="viewer"></div>
        <div class="card editor">
          <div class="editor-tools" id="etools"><span class="muted">Tamaño</span><button class="btn sm" data-ez="out" title="Reducir">−</button><span class="zm" data-ezv>100%</span><button class="btn sm" data-ez="in" title="Ampliar">+</button><button class="btn sm" data-ez="reset" title="Tamaño normal">100%</button></div>
          <div class="tabs"><button class="active" data-tab="data">Datos</button><button data-tab="history">Historial (${d.events.length})</button>${d.exports.length ? `<button data-tab="exports">Exportaciones (${d.exports.length})</button>` : ''}</div>
          <div class="editor-body" id="ebody">
            <div data-pane="data"><div class="stack" style="gap:6px">${issueHtml}</div>
              <div class="recon" id="recon">${recon()}</div>
              ${(() => { const q = inv.extraction_meta && inv.extraction_meta.qr; if (!q) return ''; const lab = { ncf: 'NCF', fecha_comprobante: 'fecha', total: 'total', emisor_id: 'RNC del emisor', receptor_id: 'RNC del comprador' };
                const ap = (q.applied || []).map(k => lab[k] || k).join(', '); const cf = (q.conflicts || []).map(c => `${lab[c.field] || c.field}: la IA leyó «${esc(c.ia)}» y el QR dice «${esc(c.qr)}»`).join('; ');
                return `<div class="note ok" style="margin:0 0 8px;padding:8px 10px;border:1px solid var(--ok,#15924a);border-radius:8px">✓ <b>Leído del código QR de la DGII</b> (página ${Number(q.page) || 1}): ${esc(ap)}.${inv.extraction_meta.qr_only ? '<div style="margin-top:4px"><b>Creada solo con la foto del QR:</b> el QR trae el total pero no el ITBIS ni la base. Se sugirieron al 18 % (marcados para confirmar) y falta el tipo de gasto: revísalos antes de aprobar.</div>' : ''}${cf ? `<div class="muted" style="margin-top:4px">⚠ Se usó el valor del QR. Diferencias con la lectura de la IA — ${cf}.</div>` : ''}</div>`; })()}
              ${/^E\d{2}/i.test(String(inv.ncf || '')) ? `<details class="ecfv" id="ecf-box" style="margin:0 0 8px"${inv.extraction_meta && inv.extraction_meta.qr ? ' open' : ''}><summary style="cursor:pointer;font-weight:700">🔎 Validar este e-CF en la DGII</summary>
                <p class="muted" style="margin:6px 0">Pega el enlace del código QR de la factura (empieza con ecf.dgii.gov.do/ecf/consultatimbre…). La consulta es pública y no usa claves.</p>
                <div class="row"><input id="ecf-qr" value="${esc((inv.extraction_meta && inv.extraction_meta.qr && inv.extraction_meta.qr.url) || '')}" placeholder="https://ecf.dgii.gov.do/ecf/consultatimbre?rncemisor=…" style="flex:1;min-width:200px"><button class="btn sm primary" id="ecf-go" type="button">Validar</button></div>
                <div id="ecf-res" style="margin-top:6px"></div>
                <div id="ecf-cert" style="margin-top:12px;border-top:1px dashed var(--border);padding-top:10px"><b>Con mi certificado digital (más detalle)</b>
                  <p class="muted" style="margin:6px 0">Usa el certificado .p12 del emisor o del comprador de este e-CF (con delegación en la DGII). El archivo y la contraseña se quedan en este navegador: Direct no los recibe.</p>
                  <div class="row" style="align-items:flex-end;gap:8px">
                    <label class="f"><span>Ambiente</span><select id="ecf-env"><option value="produccion">Producción</option><option value="certificacion">Certificación</option><option value="pruebas">Pruebas</option></select></label>
                    <span id="ecf-file-box">${localStorage.getItem('nala_ecf_p12_' + inv.client_id) ? '<span class="badge ok">Certificado guardado en este navegador</span> <button type="button" class="btn sm" id="ecf-forget">Olvidar</button>' : '<label class="f"><span>Certificado (.p12)</span><input type="file" id="ecf-p12" accept=".p12,.pfx"></label>'}</span>
                    <label class="f"><span>Contraseña del certificado</span><input type="password" id="ecf-pass" autocomplete="off" placeholder="No se guarda"></label>
                    ${localStorage.getItem('nala_ecf_p12_' + inv.client_id) ? '' : '<label class="row note" style="gap:6px;margin:0"><input type="checkbox" id="ecf-save"> Recordar el certificado en este navegador</label>'}
                    <button class="btn sm primary" id="ecf-cgo" type="button">Consultar con mi certificado</button></div>
                  <div id="ecf-cres" style="margin-top:6px"></div></div></details>` : ''}

              <div class="row" style="justify-content:space-between"><div class="tabs" style="border:0;margin:0"><button class="active" data-mode="form">Formulario</button><button data-mode="sheet">Hoja</button></div><span class="muted">Página(s) ${inv.page_from ?? '—'}${inv.page_to && inv.page_to !== inv.page_from ? `–${inv.page_to}` : ''} · v${inv.version}</span></div>
              ${inv.format === '606' && editable ? `<div class="row" style="margin:2px 0 0"><button class="btn sm" id="minus-itbis" title="Si el monto que escribiste ya trae el ITBIS incluido, lo resta para dejar la base sin impuestos. El Total queda igual al monto bruto (base + ITBIS).">− Restar ITBIS del monto (si ya lo incluye)</button></div>` : ''}
              <div id="fieldsbox">${form()}</div></div>
            <div data-pane="history" hidden><div class="timeline">${d.events.map(e => `<div><b>${esc(NALA.actionLabel(e.action))}</b> · ${NALA.dateTime(e.created_at)}${e.reason ? `<br>Motivo: ${esc(e.reason)}` : ''}${e.details?.changes ? `<br>${Object.entries(e.details.changes).map(([k, [a, b]]) => `${esc(defs[k]?.label || k)}: <s>${esc(a ?? '∅')}</s> → ${esc(b ?? '∅')}`).join('<br>')}` : ''}${e.details?.from ? `<br>De ${esc(NALA.clientName(e.details.from.client_id))} ${period(e.details.from.period)} a ${esc(NALA.clientName(e.details.to.client_id))} ${period(e.details.to.period)}` : ''}</div>`).join('')}</div></div>
            <div data-pane="exports" hidden>${d.exports.map(x => `<div><a href="#/exportar/${x.export_id}">${esc(x.file_name)}</a> · línea ${x.line_no} · ${NALA.badge(x.status)}</div>`).join('')}</div>
          </div>
          <div class="row" style="border-top:1px solid var(--border);padding-top:10px;margin-top:8px">
            ${editable ? '<button class="btn" id="undo" disabled>↶ Deshacer</button><button class="btn primary" id="save" disabled>Guardar</button>' : ''}
            ${['pending_review', 'reviewed'].includes(inv.status) && NALA.can('approve') ? '<button class="btn ok" id="approve">Aprobar</button>' : ''}
            ${inv.status === 'approved' && NALA.can('edit') && NALA.can('revert') ? '<button class="btn primary" id="edit-approved">✎ Editar</button>' : ''}
            ${inv.status === 'approved' && NALA.can('revert') ? '<button class="btn danger" id="revert">Revertir aprobación</button>' : ''}
            ${editable && NALA.can('relocate') ? '<button class="btn" id="relocate">Reubicar</button>' : ''}
            ${(editable || inv.status === 'approved' && NALA.can('revert')) && NALA.can('exclude') ? `<button class="btn danger" id="exclude">${inv.status === 'approved' ? 'Eliminar (excluir)' : 'Excluir'}</button>` : ''}
            ${inv.status === 'excluded' && NALA.can('exclude') ? '<button class="btn" id="restore">Restaurar</button>' : ''}
          </div></div></div></div>`;

    // Consulta con el certificado .p12: la semilla se firma aquí; ni el archivo ni la contraseña salen de este navegador.
    const ecfCgo = root.querySelector('#ecf-cgo');
    if (ecfCgo) {
      const storeKey = 'nala_ecf_p12_' + inv.client_id;
      root.querySelector('#ecf-forget')?.addEventListener('click', () => { localStorage.removeItem(storeKey); NALA.route(); });
      ecfCgo.addEventListener('click', async () => {
        const out = root.querySelector('#ecf-cres'), pass = root.querySelector('#ecf-pass');
        const showErr = m => { out.innerHTML = `<div class="issue critical"><span class="ico">!</span>${esc(m)}</div>`; };
        let q; try { const u = new URL(root.querySelector('#ecf-qr').value.trim()); q = Object.fromEntries([...u.searchParams].map(([k, v]) => [k.toLowerCase(), v])); } catch (e) { return showErr('Pega primero el enlace del código QR arriba.'); }
        if (!q.rncemisor || !q.encf) return showErr('El enlace del QR no trae el RNC del emisor y el e-NCF.');
        const params = { rncemisor: q.rncemisor, encf: String(q.encf).toUpperCase(), rnccomprador: q.rnccomprador || '', codigoseguridad: q.codigoseguridad || '' };
        ecfCgo.disabled = true; out.innerHTML = '<span class="muted">Firmando y consultando a la DGII…</span>';
        try {
          let bytes; const saved = localStorage.getItem(storeKey), file = root.querySelector('#ecf-p12')?.files?.[0];
          if (saved) bytes = EcfDgii.unb64(saved); else if (file) bytes = new Uint8Array(await file.arrayBuffer()); else throw new Error('Elige el archivo del certificado (.p12).');
          const p12 = EcfDgii.readP12(window.forge, bytes, pass.value);
          const env = root.querySelector('#ecf-env').value;
          const { token } = await EcfDgii.getToken(env, p12);
          const r = await EcfDgii.consultaEstado(env, token, params);
          if (!saved && root.querySelector('#ecf-save')?.checked) { try { localStorage.setItem(storeKey, EcfDgii.b64(bytes)); } catch (e) { /* sin espacio: no se guarda */ } }
          const estado = String(r.estado || r.mensaje || '').trim();
          const tone = /condicional/i.test(estado) ? 'warning' : /acept/i.test(estado) ? 'info' : /rechaz|anul/i.test(estado) ? 'critical' : 'info';
          const money2 = n => (n == null || n === '' ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
          const diffs = [];
          if (r.montoTotal != null && inv.total_dop != null && Math.abs(Number(r.montoTotal) - Number(inv.total_dop)) > 0.01) diffs.push(`El total de la DGII (${money2(r.montoTotal)}) no coincide con el de la factura (${money2(inv.total_dop)}).`);
          if (r.totalITBIS != null && inv.itbis_dop != null && Math.abs(Number(r.totalITBIS) - Number(inv.itbis_dop)) > 0.01) diffs.push(`El ITBIS de la DGII (${money2(r.totalITBIS)}) no coincide con el de la factura (${money2(inv.itbis_dop)}).`);
          out.innerHTML = `<div class="issue ${tone}"><span class="ico">${/acept/i.test(estado) && !/condicional/i.test(estado) ? '✓' : 'ℹ'}</span><div><b>${esc(estado || 'La DGII respondió sin estado')}</b>
            <div class="muted">Total ${money2(r.montoTotal)} · ITBIS ${money2(r.totalITBIS)} · Emisión ${esc(r.fechaEmision || '—')} · Firma ${esc(r.fechaFirma || '—')}</div>
            <div class="muted">Certificado: ${esc(p12.subject)}</div>${diffs.map(d => `<div style="color:var(--crit)">${esc(d)}</div>`).join('')}</div></div>`;
        } catch (err) { showErr(err.message || 'No se pudo consultar con el certificado.'); }
        pass.value = ''; ecfCgo.disabled = false;
      });
    }
    const ecfGo = root.querySelector('#ecf-go');
    if (ecfGo) ecfGo.addEventListener('click', async () => {
      const inp = root.querySelector('#ecf-qr'), out = root.querySelector('#ecf-res');
      ecfGo.disabled = true; out.innerHTML = '<span class="muted">Consultando a la DGII…</span>';
      try {
        const r = await NALA.api('POST', 'ecf/validate', { qr_url: inp.value });
        const st = r.result.state, tone = st === 'accepted' ? 'ok' : st === 'conditional' ? 'warn' : st === 'unknown' || st === 'unavailable' ? 'info' : 'crit';
        const same = String(inv.ncf || '').toUpperCase() === r.ncf;
        out.innerHTML = `<div class="issue ${tone === 'crit' ? 'critical' : tone === 'warn' ? 'warning' : 'info'}"><span class="ico">${st === 'accepted' ? '✓' : st === 'unknown' || st === 'unavailable' ? 'ℹ' : '!'}</span><div><b>${esc(r.result.label)}</b>${same ? '' : `<div>El e-NCF del enlace (${esc(r.ncf)}) no es el de este comprobante (${esc(inv.ncf)}).</div>`}${r.result.detail ? `<div class="muted" style="white-space:pre-line">${esc(r.result.detail)}</div>` : ''}</div></div>`;
      } catch (err) { out.innerHTML = `<div class="issue critical"><span class="ico">!</span>${esc(err.message || 'No se pudo validar.')}</div>`; }
      ecfGo.disabled = false;
    });

    // Al cambiar de página en el visor, el formulario de la derecha pasa a la factura de esa página.
    const onViewerPage = pg => {
      if (inv.page_from && pg >= inv.page_from && pg <= (inv.page_to || inv.page_from)) return;
      const hit = (cached.pages || []).find(x => x.doc === inv.document_id && x.id !== inv.id && x.from && pg >= x.from && pg <= x.to);
      if (hit) NALA.go(`#/auditoria/${hit.id}?${new URLSearchParams(params)}`);
      else NALA.toast && NALA.toast(`La página ${pg} no tiene una factura en esta lista (puede estar excluida o filtrada).`);
    };
    mountViewer(root.querySelector('#viewer'), inv.document_id, inv.page_from, onViewerPage);
    root.querySelectorAll('[data-href]').forEach(el => el.addEventListener('click', () => NALA.go(el.dataset.href)));
    root.querySelector('#prev').addEventListener('click', () => navTo(-1));
    root.querySelector('#next').addEventListener('click', () => navTo(1));
    root.querySelector('#skip-complete')?.addEventListener('change', refreshNav);
    refreshNav();
    root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
      root.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b));
      root.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== b.dataset.tab; });
    }));
    root.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => NALA.go(`#/auditoria/${b.dataset.open}`)));
    { // zoom del panel de datos (igual que el de la factura)
      const eb = root.querySelector('#ebody'); let ez = 1;
      try { const v = parseFloat(localStorage.getItem('nala_editor_zoom')); if (v >= 0.7 && v <= 2) ez = v; } catch {}
      const applyEz = () => {
        eb.style.zoom = ez;
        root.querySelector('[data-ezv]').textContent = `${Math.round(ez * 100)}%`;
        try { localStorage.setItem('nala_editor_zoom', String(ez)); } catch {}
      };
      root.querySelectorAll('[data-ez]').forEach(b => b.addEventListener('click', () => {
        const a = b.dataset.ez;
        if (a === 'in') ez = Math.min(2, Math.round((ez + 0.1) * 100) / 100);
        else if (a === 'out') ez = Math.max(0.7, Math.round((ez - 0.1) * 100) / 100);
        else ez = 1;
        applyEz();
      }));
      applyEz();
    }
    const bindFields = () => {
      root.querySelectorAll('#fieldsbox [data-k]').forEach(el => el.addEventListener('change', () => {
        const k = el.dataset.k;
        if (cpAlone) return; // solo el nombre es editable aquí: se guarda con su propio botón
        if (defs[k]?.type === 'amount') {
          const fv = formulaValue(el.value);
          if (fv === 'ERR') { NALA.toast('Fórmula inválida: use sólo números y + - * / ( ).', 'err'); el.value = values[k] ?? ''; return; }
          if (fv !== null) el.value = fv; // "=5815-888" → "4927.00"
        }
        const v = el.value.trim() === '' ? null : el.value.trim();
        if ((values[k] ?? null) === v) return;
        undo.push([k, values[k] ?? null]); values[k] = v; NALA.dirty = true;
        el.closest('[data-field]')?.classList.toggle('changed', (inv.fields[k] ?? null) !== v);
        if (TOTAL_PARTS.includes(k)) syncTotal(); else root.querySelector('#recon').innerHTML = recon();
        refreshButtons();
      }));
      // El Total no se teclea: se calcula solo con la suma de las casillas.
      const tot = root.querySelector('#fieldsbox [data-k="total"]');
      if (tot && editable) { tot.readOnly = true; tot.classList.add('auto'); tot.title = 'Se calcula solo: suma de las casillas de Montos'; }
      syncTotal();
      // Spreadsheet-like keyboard navigation in the sheet view.
      root.querySelectorAll('.sheet [data-k]').forEach((el, i, all) => el.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); el.dispatchEvent(new Event('change')); all[i + 1]?.focus(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); el.dispatchEvent(new Event('change')); all[i - 1]?.focus(); }
      }));
    };
    root.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      mode = b.dataset.mode; root.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('active', x === b));
      root.querySelector('#fieldsbox').innerHTML = mode === 'form' ? form() : sheet(); bindFields();
    }));
    bindFields();
    // "− Restar ITBIS del monto": cuando el monto escrito ya trae el ITBIS (y
    // demás impuestos) incluido, lo resta de la casilla de monto para dejar la
    // base sin impuestos. El Total (base + ITBIS) queda igual al monto bruto.
    root.querySelector('#minus-itbis')?.addEventListener('click', () => {
      const read = key => { const el = root.querySelector(`#fieldsbox [data-k="${key}"]`); return el ? el.value : (values[key] ?? ''); };
      const taxes = sumC(['itbis', 'isc', 'otros_impuestos', 'propina'].map(read));
      if (taxes === null || taxes <= 0n) { NALA.toast('Escribe primero el ITBIS (y otros impuestos) que trae la factura.', 'err'); return; }
      const filled = ['monto_bienes', 'monto_servicios'].filter(k => { const c = cents(read(k)); return c !== null && c !== 0n; });
      if (!filled.length) { NALA.toast('Escribe primero el monto en Bienes o Servicios.', 'err'); return; }
      if (filled.length > 1) { NALA.toast('Deja el monto en una sola casilla (Bienes o Servicios) para separar el ITBIS.', 'err'); return; }
      const k = filled[0];
      const base = cents(read(k)) - taxes;
      if (base <= 0n) { NALA.toast('El ITBIS no puede ser mayor o igual que el monto.', 'err'); return; }
      const el = root.querySelector(`#fieldsbox [data-k="${k}"]`);
      if (el) { el.value = centsToStr(base); el.dispatchEvent(new Event('change')); NALA.toast('ITBIS separado del monto. Revisa el Total.', 'ok'); }
    });
    root.querySelectorAll('[data-focus]').forEach(b => b.addEventListener('click', () => { const el = root.querySelector(`#fieldsbox [data-k="${b.dataset.focus}"]`); el?.scrollIntoView({ block: 'center' }); el?.focus(); }));

    const changedFields = () => Object.fromEntries(Object.keys(values).concat(Object.keys(inv.fields)).filter((k, i, a) => a.indexOf(k) === i && (values[k] ?? null) !== (inv.fields[k] ?? null)).map(k => [k, values[k] ?? null]));
    // Suggested classifications count as reviewed when the auditor saves.
    const confirmations = () => Object.fromEntries((inv.issues || []).filter(i => i.code === 'CLASIFICACION_SUGERIDA' && i.field).map(i => [i.field, values[i.field] ?? null]));
    function refreshButtons() {
      const dirty = Object.keys(changedFields()).length > 0;
      NALA.dirty = dirty;
      if (root.querySelector('#save')) root.querySelector('#save').disabled = !dirty && !(inv.status === 'pending_review');
      if (root.querySelector('#undo')) root.querySelector('#undo').disabled = !undo.length;
    }
    refreshButtons();
    root.querySelector('#undo')?.addEventListener('click', () => {
      const last = undo.pop(); if (!last) return;
      values[last[0]] = last[1];
      root.querySelector('#fieldsbox').innerHTML = mode === 'form' ? form() : sheet(); bindFields();
      root.querySelector('#recon').innerHTML = recon(); refreshButtons();
    });
    const save = async () => {
      const r = await NALA.api('PATCH', `invoices/${inv.id}`, { version: inv.version, fields: { ...confirmations(), ...changedFields() } });
      NALA.dirty = false; NALA.toast('Guardado', 'ok');
      return r.invoice;
    };
    const handleConflict = e => { if (e.status === 409 || e.status === 423) { NALA.dirty = false; NALA.toast(e.message, 'err'); NALA.route(); } else NALA.fail(e); };
    root.querySelector('#save')?.addEventListener('click', async () => { try { await save(); NALA.route(); } catch (e) { handleConflict(e); } });
    root.querySelector('#approve')?.addEventListener('click', async () => {
      try {
        let current = inv;
        // Quien solo puede aprobar (sin permiso de editar) aprueba directo, sin guardar cambios.
        if (NALA.can('edit') && (Object.keys(changedFields()).length || inv.status === 'pending_review')) current = await save();
        if (current.critical_count > 0) { NALA.toast('No se puede aprobar: hay errores críticos.', 'err'); NALA.route(); return; }
        // Las advertencias ya no piden comentario: el servidor las deja registradas al aprobar.
        const body = { version: current.version };
        await NALA.api('POST', `invoices/${inv.id}/approve`, body);
        NALA.toast('Comprobante aprobado', 'ok');
        if (ids[pos + 1]) navTo(1); else NALA.route();
      } catch (e) { if (e.status === 422 && e.data?.issues) NALA.toast(`No se puede aprobar: ${e.data.issues.map(i => i.message).join(' · ')}`, 'err'); handleConflict(e); }
    });
    // "✎ Editar" en una factura aprobada: la reabre (revierte la aprobación) de un
    // clic y la deja editable, sin pedir motivo a mano. Si ya está en una
    // exportación enviada/aceptada, el servidor lo impide y se avisa.
    root.querySelector('#rename-cp')?.addEventListener('click', async () => {
      const el = root.querySelector(`[data-k="${cpKey}"]`); const name = (el?.value || '').trim();
      if (name.length < 2) { NALA.toast('Escribe el nombre del proveedor', 'err'); return; }
      try { await NALA.api('POST', `invoices/${inv.id}/counterpart-name`, { name, version: inv.version }); NALA.toast('Nombre guardado', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#edit-approved')?.addEventListener('click', async () => {
      try { await NALA.api('POST', `invoices/${inv.id}/revert`, { reason: 'Reabierta para editar' }); NALA.toast('Factura reabierta para editar', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#revert')?.addEventListener('click', async () => {
      // Sin pedir motivo: basta confirmar (queda registrado como «Reabierta para editar»).
      const okRevert = await NALA.modal({ title: 'Revertir aprobación', okText: 'Revertir', okClass: 'danger',
        body: '<p class="muted">El comprobante vuelve a revisión para que lo puedas editar. Si estaba en una exportación generada (no enviada), esa exportación queda reemplazada.</p>' });
      if (!okRevert) return;
      try { await NALA.api('POST', `invoices/${inv.id}/revert`, { reason: 'Reabierta para editar' }); NALA.toast('Aprobación revertida', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#relocate')?.addEventListener('click', async () => {
      if (NALA.dirty) { NALA.toast('Guarde o deshaga los cambios antes de reubicar.', 'err'); return; }
      const r = await NALA.modal({ title: 'Reubicar comprobante', okText: 'Reubicar',
        body: `<p class="muted" style="margin-bottom:8px">El mismo comprobante (sin copiarlo) pasa a otra empresa o período autorizado. Queda registrado en el historial.</p>
          <div class="fields"><label class="f full"><span>Empresa destino</span><select id="rc">${NALA.clientOptions(inv.client_id)}</select></label>
          <label class="f"><span>Período destino</span><input type="month" id="rp" value="${inv.period.slice(0, 4)}-${inv.period.slice(4)}"></label>
          <label class="f full"><span>Motivo</span><textarea id="rr" rows="2"></textarea></label></div>`,
        onOk: m => ({ client_id: m.querySelector('#rc').value, period: m.querySelector('#rp').value.replace('-', ''), reason: m.querySelector('#rr').value.trim() }) });
      if (!r) return;
      try { await NALA.api('POST', `invoices/${inv.id}/relocate`, r); NALA.toast('Comprobante reubicado', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#exclude')?.addEventListener('click', async () => {
      const reason = await NALA.askReason(inv.status === 'approved' ? 'Eliminar comprobante aprobado' : 'Excluir comprobante', { extra: `<p class="muted" style="margin-bottom:8px">${inv.status === 'approved' ? 'Se quita la aprobación y el comprobante deja de reportarse (y sale de los archivos aún no enviados a la DGII). ' : ''}No se reporta ni se cuenta en los indicadores. Puede restaurarse.</p>` });
      if (!reason) return;
      try { await NALA.api('POST', `invoices/${inv.id}/exclude`, { reason }); NALA.toast('Excluido', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#discard-copy')?.addEventListener('click', async () => {
      try { await NALA.api('POST', `invoices/${inv.id}/exclude`, { reason: `Factura repetida. ${inv.issues.find(i => i.code === 'DUPLICADO').message}`.slice(0, 500) }); NALA.dirty = false; NALA.toast('Copia descartada', 'ok'); if (ids[pos + 1]) navTo(1); else NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#discard-other')?.addEventListener('click', async (ev) => {
      const other = ev.currentTarget.dataset.other;
      if (!confirm('¿Descartar la OTRA copia (la del otro lote) y conservar ésta? Se excluye la otra factura, no la que ves aquí.')) return;
      try { await NALA.api('POST', `invoices/${other}/exclude`, { reason: 'Factura repetida; se conserva la otra copia.' }); NALA.dirty = false; NALA.toast('La otra copia fue descartada', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });
    root.querySelector('#restore')?.addEventListener('click', async () => {
      try { await NALA.api('POST', `invoices/${inv.id}/restore`, { reason: '' }); NALA.toast('Restaurado', 'ok'); NALA.route(); } catch (e) { handleConflict(e); }
    });

  }

  NALA.views.auditoria = {
    title: 'Auditoría fiscal',
    render(root, { id, params, isCurrent, onCleanup }) { return id ? workspace(root, id, params, isCurrent, onCleanup) : listView(root, params); },
  };
})();
