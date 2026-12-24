/* Condominios — pantalla de administración. Todo pasa por /api/condominio (el servidor filtra por firma). */
(function () {
  'use strict';
  const CD = window.CD = {};
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const st = { condos: [], condo: null, tab: 'resumen', units: [], year: new Date().getFullYear() };
  const TABS = [['resumen', 'Resumen'], ['unidades', 'Propietarios y unidades'], ['cobros', 'Cuotas y cobros'], ['gastos', 'Gastos'], ['presupuesto', 'Presupuesto'], ['avisos', 'Avisos y actas'], ['solicitudes', 'Solicitudes'], ['reservas', 'Reservas']];
  const money = n => { const c = st.condo?.currency === 'USD' ? 'US$' : 'RD$'; return `${c} ${Number(n || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; };
  const today = () => new Date().toISOString().slice(0, 10);
  const per = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const perLabel = p => { p = String(p); return `${p.slice(4, 6)}/${p.slice(0, 4)}`; };

  // ── Host / sesión ───────────────────────────────────────────────────────
  function host() { try { if (window.parent !== window) return window.parent; if (window.opener && !window.opener.closed) { void window.opener.location.origin; return window.opener; } } catch (_) { /* aislado */ } return null; }
  CD.goBack = () => {
    const h = host();
    if (window.parent !== window) { try { h.postMessage({ action: 'showPortals' }, location.origin); } catch (_) { /* sin shell */ } return; }
    try { if (h) h.focus(); } catch (_) { /* sin foco */ }
    window.close(); setTimeout(() => { if (!window.closed) location.href = '/'; }, 300);
  };
  function headers() {
    const o = {}; let t = ''; let s = '';
    try { t = (host() || window).sessionStorage.getItem('dtoken') || sessionStorage.getItem('dtoken') || ''; } catch (_) { /* aislado */ }
    try { s = localStorage.getItem('direct_session_id') || ''; } catch (_) { /* sin storage */ }
    if (t) o.Authorization = `Bearer ${t}`; if (s) o['X-Direct-Session'] = s; return o;
  }
  async function api(method, path, body, retried) {
    const res = await fetch(`/api/condominio/${path}`, { method, headers: { ...headers(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && !retried) { let r = null; try { const h = host(); r = h && h.directRefresh ? await h.directRefresh() : null; } catch (_) { /* aislado */ } if (r) return api(method, path, body, true); }
      const e = new Error(res.status === 401 ? 'Su sesión terminó o se abrió en otro equipo. Vuelva a iniciar sesión en Direct.' : (data.error || `Error ${res.status}`)); e.status = res.status; throw e;
    }
    return data;
  }
  function toast(msg, kind) { const t = document.createElement('div'); t.className = `toast ${kind || ''}`; t.textContent = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), kind === 'err' ? 8000 : 3200); }
  const fail = e => toast(e.message || String(e), 'err');

  // ── Formulario modal genérico ───────────────────────────────────────────
  // fields: [{k,label,type,value,options,full,required,step}] → Promise<valores|null>
  function form(title, fields, { okText = 'Guardar', note = '' } = {}) {
    return new Promise(resolve => {
      const bg = document.createElement('div'); bg.className = 'modal-bg';
      const inp = f => {
        const v = f.value ?? '';
        if (f.type === 'select') return `<select data-k="${f.k}">${f.options.map(o => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
        if (f.type === 'textarea') return `<textarea data-k="${f.k}" rows="${f.rows || 4}">${esc(v)}</textarea>`;
        return `<input data-k="${f.k}" type="${f.type || 'text'}" value="${esc(v)}"${f.step ? ` step="${f.step}"` : ''}${f.type === 'number' ? ' inputmode="decimal"' : ''}>`;
      };
      bg.innerHTML = `<form class="modal"><h3>${esc(title)}</h3><div class="grid2">${fields.map(f => `<label class="f"${f.full || f.type === 'textarea' ? ' style="grid-column:1/-1"' : ''}>${esc(f.label)}${inp(f)}</label>`).join('')}</div>${note ? `<p class="note">${esc(note)}</p>` : ''}<div class="actions"><button type="button" class="btn" data-x="c">Cancelar</button><button class="btn pri">${esc(okText)}</button></div></form>`;
      document.body.appendChild(bg);
      const close = v => { bg.remove(); resolve(v); };
      bg.querySelector('[data-x=c]').onclick = () => close(null);
      bg.querySelector('form').onsubmit = ev => {
        ev.preventDefault(); const out = {};
        for (const f of fields) { const el = bg.querySelector(`[data-k="${f.k}"]`); out[f.k] = el.value; if (f.required && !String(el.value).trim()) { el.focus(); return toast(`${f.label} es obligatorio.`, 'err'); } }
        close(out);
      };
      const first = bg.querySelector('input,select,textarea'); if (first) first.focus();
    });
  }
  const confirmBox = msg => form('Confirmar', [], { okText: 'Aceptar', note: msg });
  async function run(fn) { try { await fn(); } catch (e) { fail(e); } }

  // ── Datos base ──────────────────────────────────────────────────────────
  async function loadCondos(selectId) {
    st.condos = (await api('GET', 'condos')).condos;
    const sel = $('#condo-sel');
    sel.innerHTML = st.condos.map(c => `<option value="${c.id}">${esc(c.name)}${c.status === 'inactive' ? ' (inactivo)' : ''}</option>`).join('') || '<option value="">Sin condominios</option>';
    const id = selectId || st.condo?.id || st.condos[0]?.id;
    st.condo = st.condos.find(c => c.id === id) || st.condos[0] || null;
    if (st.condo) sel.value = st.condo.id;
    $('#condo-edit').hidden = !st.condo;
  }
  const cid = () => st.condo.id;
  async function loadUnits() { st.units = (await api('GET', `condos/${cid()}/units`)).units; return st.units; }
  const unitOpts = () => st.units.filter(u => u.status === 'active').map(u => [u.id, `${u.code}${u.owner_name ? ' · ' + u.owner_name : ''}`]);

  // ── Pestañas ────────────────────────────────────────────────────────────
  function renderTabs() { $('#tabs').innerHTML = TABS.map(([k, l]) => `<button data-t="${k}" class="${k === st.tab ? 'on' : ''}">${l}</button>`).join(''); }
  async function show() {
    renderTabs();
    const c = $('#content');
    if (!st.condo) { c.innerHTML = '<div class="card empty"><b>Aún no hay condominios.</b><br>Crea el primero con «+ Condominio».</div>'; return; }
    c.innerHTML = '<div class="empty">Cargando…</div>';
    try { await views[st.tab](c); } catch (e) { c.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
  }
  const views = {};

  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function barChart(m) {
    const W = 560; const H = 190; const pl = 8; const pb = 22; const pt = 8; const max = Math.max(1, ...m.flatMap(x => [x.billed, x.collected, x.expenses]));
    const gw = (W - pl) / m.length; const bw = Math.min(22, gw / 4); const ih = H - pb - pt;
    const col = ['#0ea5b7', '#15924a', '#f59e0b'];
    const bars = m.map((x, i) => [x.billed, x.collected, x.expenses].map((v, j) => { const h = Math.max(v > 0 ? 2 : 0, v / max * ih); return `<rect x="${(pl + i * gw + gw / 2 + (j - 1.5) * (bw + 3)).toFixed(1)}" y="${(pt + ih - h).toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="3" fill="${col[j]}"><title>${['Facturado', 'Cobrado', 'Gastos'][j]}: ${money(v)}</title></rect>`; }).join('') + `<text x="${(pl + i * gw + gw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${MES[Number(x.month.slice(5)) - 1]}</text>`).join('');
    return `<div class="legend"><span><i style="background:${col[0]}"></i>Facturado</span><span><i style="background:${col[1]}"></i>Cobrado</span><span><i style="background:${col[2]}"></i>Gastos</span></div><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Facturado, cobrado y gastos de los últimos 6 meses"><line x1="${pl}" x2="${W}" y1="${pt + ih}" y2="${pt + ih}" stroke="currentColor" opacity=".15"/>${bars}</svg>`;
  }
  const ring = pct => { const r = 44; const c = 2 * Math.PI * r; const v = pct === null ? 0 : pct; return `<div class="ring"><svg width="104" height="104" viewBox="0 0 104 104"><circle cx="52" cy="52" r="${r}" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="9"/><circle cx="52" cy="52" r="${r}" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(c * v / 100).toFixed(1)} ${c.toFixed(1)}"/></svg><b>${pct === null ? '—' : pct + '%'}<small>cobrado</small></b></div>`; };
  views.resumen = async c => {
    const d = await api('GET', `condos/${cid()}/dashboard`);
    const k = (ic, l, v, color, bad) => `<div class="kpi${bad ? ' bad' : ''}" style="--c:${color}"><span class="ic">${ic}</span><span>${l}</span><b>${v}</b></div>`;
    const maxCat = Math.max(1, ...d.expense_by_category.map(x => x.amount)); const maxDebt = Math.max(1, ...d.top_debtors.map(x => x.overdue_amount));
    const cs = st.condo;
    c.innerHTML = `<div class="hero">${ring(d.collection_rate)}<div><h2>${esc(cs.name)}</h2><p>${esc([cs.rnc && 'RNC ' + cs.rnc, cs.address, cs.contact].filter(Boolean).join(' · ') || 'Completa los datos con «Editar»')}</p><div class="chips"><span class="chip">${d.units} unidades</span><span class="chip">Cuota base ${money(cs.default_fee)}</span><span class="chip">Vence el día ${cs.due_day}</span><span class="chip">${esc(cs.currency)}</span></div></div></div>
      <div class="kpis">${k('🧾', 'Facturado este mes', money(d.billed_month), '#0ea5b7')}${k('💵', 'Cobrado este mes', money(d.collected_month), '#15924a')}${k('📥', 'Por cobrar', money(d.receivable), '#6366f1')}${k('⚠️', 'Vencido', money(d.overdue), '#dc2626', d.overdue > 0)}${k('👥', 'Propietarios morosos', d.morosos, '#f97316', d.morosos > 0)}${k('🧰', 'Gastos del mes', money(d.expenses_month), '#f59e0b')}${k('🛠️', 'Solicitudes abiertas', d.open_requests, '#8b5cf6')}</div>
      <div class="cols"><div class="card"><h3>Últimos 6 meses</h3>${barChart(d.monthly)}</div>
      <div class="card"><h3>Mayores deudas vencidas</h3>${d.top_debtors.map(x => `<div class="rowbar bad"><div class="t"><span><b>${esc(x.code)}</b> ${esc(x.owner_name || '')}</span><b>${money(x.overdue_amount)}</b></div><div class="b"><i style="width:${(x.overdue_amount / maxDebt * 100).toFixed(0)}%"></i></div></div>`).join('') || '<p class="note">Nadie tiene deuda vencida. 🎉</p>'}</div></div>
      <div class="cols"><div class="card"><h3>Gastos del año por categoría</h3>${d.expense_by_category.map(x => `<div class="rowbar"><div class="t"><span>${esc(x.category)}</span><b>${money(x.amount)}</b></div><div class="b"><i style="width:${(x.amount / maxCat * 100).toFixed(0)}%"></i></div></div>`).join('') || '<p class="note">Aún no hay gastos este año.</p>'}</div>
      <div class="card"><h3>Próximas reservas</h3><ul class="list">${d.upcoming_bookings.map(r => `<li><span>${esc(r.day)} · ${esc(r.start_time)}–${esc(r.end_time)}</span><b>${esc(r.area)}${r.unit ? ' · ' + esc(r.unit) : ''}</b></li>`).join('') || '<li class="note">Sin reservas próximas.</li>'}</ul>
      <h3 style="margin-top:14px">Solicitudes abiertas</h3><ul class="list">${d.recent_requests.map(r => `<li><span>${esc(r.title)}${r.unit ? ' · ' + esc(r.unit) : ''}</span><span class="tag ${r.priority === 'alta' ? 'bad' : ''}">${esc(r.state.replace('_', ' '))}</span></li>`).join('') || '<li class="note">Ninguna pendiente.</li>'}</ul></div></div>`;
  };

  // ── Unidades ────────────────────────────────────────────────────────────
  const unitFields = u => [
    { k: 'code', label: 'Unidad / apartamento', value: u.code, required: true }, { k: 'owner_name', label: 'Propietario', value: u.owner_name },
    { k: 'owner_id', label: 'Cédula / RNC', value: u.owner_id }, { k: 'owner_email', label: 'Correo', type: 'email', value: u.owner_email },
    { k: 'owner_phone', label: 'Teléfono', value: u.owner_phone }, { k: 'occupant_name', label: 'Inquilino / ocupante', value: u.occupant_name },
    { k: 'aliquot', label: 'Alícuota (%)', type: 'number', step: '0.0001', value: u.aliquot ?? 0 }, { k: 'monthly_fee', label: 'Cuota mensual', type: 'number', step: '0.01', value: u.monthly_fee ?? st.condo.default_fee },
    ...(u.id ? [{ k: 'status', label: 'Estado', type: 'select', value: u.status, options: [['active', 'Activa'], ['inactive', 'Inactiva']] }] : []), { k: 'notes', label: 'Notas', type: 'textarea', rows: 2, value: u.notes },
  ];
  views.unidades = async c => {
    await loadUnits();
    const rows = st.units.map(u => `<tr class="click" data-id="${u.id}"><td><b>${esc(u.code)}</b></td><td>${esc(u.owner_name || '—')}</td><td>${esc(u.owner_phone || '')}</td><td>${esc(u.owner_email || '')}</td><td class="n">${Number(u.aliquot)}%</td><td class="n">${money(u.monthly_fee)}</td><td>${u.status === 'active' ? '' : '<span class="tag">Inactiva</span>'}</td></tr>`).join('');
    c.innerHTML = `<div class="bar"><button class="btn pri" id="u-new">+ Unidad</button><button class="btn" id="u-imp">Importar lista</button><span class="note">Toca una unidad para editarla.</span></div>
      <div class="tw"><table><thead><tr><th>Unidad</th><th>Propietario</th><th>Teléfono</th><th>Correo</th><th class="n">Alícuota</th><th class="n">Cuota</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">Sin unidades. Agrega la primera o importa la lista.</td></tr>'}</tbody></table></div>`;
    $('#u-new').onclick = () => run(async () => { const v = await form('Nueva unidad', unitFields({})); if (v) { await api('POST', `condos/${cid()}/units`, v); toast('Unidad creada'); show(); } });
    $('#u-imp').onclick = () => run(async () => {
      const v = await form('Importar unidades', [{ k: 'text', label: 'Una unidad por línea: código; propietario; correo; teléfono; cuota', type: 'textarea', rows: 10 }], { okText: 'Importar', note: 'Separa con punto y coma o tabulador (puedes pegar desde Excel). Si el código ya existe, se actualiza.' });
      if (!v) return;
      const units = v.text.split('\n').map(l => l.split(/;|\t/).map(x => x.trim())).filter(p => p[0]).map(p => ({ code: p[0], owner_name: p[1], owner_email: p[2], owner_phone: p[3], monthly_fee: p[4] || undefined }));
      const r = await api('POST', `condos/${cid()}/units/import`, { units });
      toast(`${r.created} creadas, ${r.updated} actualizadas${r.errors.length ? `, ${r.errors.length} con error (fila ${r.errors[0].row}: ${r.errors[0].error})` : ''}`, r.errors.length ? 'err' : ''); show();
    });
    c.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => run(async () => { const u = st.units.find(x => x.id === tr.dataset.id); const v = await form(`Unidad ${u.code}`, unitFields(u)); if (v) { await api('PATCH', `units/${u.id}`, v); toast('Unidad guardada'); show(); } }));
  };

  // ── Cuotas y cobros ─────────────────────────────────────────────────────
  views.cobros = async c => {
    await loadUnits();
    const a = await api('GET', `condos/${cid()}/accounts`);
    const rows = a.accounts.map(r => `<tr class="click" data-id="${r.unit_id}"><td><b>${esc(r.code)}</b></td><td>${esc(r.owner_name || '—')}</td><td class="n">${money(r.charged)}</td><td class="n">${money(r.paid)}</td><td class="n ${r.balance > 0 ? 'neg' : 'pos'}">${money(r.balance)}</td><td class="n">${r.overdue_amount > 0 ? `<span class="tag bad">${money(r.overdue_amount)}</span>` : '<span class="tag ok">Al día</span>'}</td><td class="n">${r.aging.d60 + r.aging.d90 + r.aging.d90p > 0 ? money(r.aging.d60 + r.aging.d90 + r.aging.d90p) : ''}</td></tr>`).join('');
    c.innerHTML = `<div class="bar"><button class="btn pri" id="c-gen">Generar cuotas del mes</button><button class="btn" id="c-pay">+ Registrar pago</button><button class="btn" id="c-chg">+ Cargo extra</button><button class="btn" id="c-csv">Descargar CSV</button></div>
      <div class="tw"><table><thead><tr><th>Unidad</th><th>Propietario</th><th class="n">Facturado</th><th class="n">Pagado</th><th class="n">Saldo</th><th class="n">Vencido</th><th class="n">+60 días</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">Agrega unidades para empezar a cobrar.</td></tr>'}</tbody>
      <tfoot><tr><td colspan="2">Totales · ${a.totals.morosos} moroso(s)</td><td class="n">${money(a.totals.charged)}</td><td class="n">${money(a.totals.paid)}</td><td class="n">${money(a.totals.balance)}</td><td class="n">${money(a.totals.overdue_amount)}</td><td></td></tr></tfoot></table></div><p class="note">Toca una unidad para ver su estado de cuenta e imprimirlo. Los pagos se aplican a la deuda más antigua primero.</p>`;
    $('#c-gen').onclick = () => run(async () => { const v = await form('Generar cuotas', [{ k: 'period', label: 'Mes', type: 'month', value: per(), required: true }], { okText: 'Generar', note: 'Crea la cuota de cada unidad activa con su cuota mensual. Si ya existe ese mes, no la duplica.' }); if (!v) return; const r = await api('POST', `condos/${cid()}/charges/generate`, { period: v.period.replace('-', '') }); toast(`${r.created} cuotas creadas (${money(r.total)})${r.skipped ? `, ${r.skipped} ya existían` : ''}`); show(); });
    $('#c-pay').onclick = () => run(async () => { const v = await payForm(); if (v) { await api('POST', `condos/${cid()}/payments`, v); toast('Pago registrado'); show(); } });
    $('#c-chg').onclick = () => run(async () => { const v = await form('Cargo extra', [{ k: 'unit_id', label: 'Unidad', type: 'select', options: unitOpts() }, { k: 'kind', label: 'Tipo', type: 'select', options: [['extra', 'Cuota extraordinaria'], ['mora', 'Recargo por mora'], ['otro', 'Otro']] }, { k: 'concept', label: 'Concepto', required: true, full: true }, { k: 'amount', label: 'Monto (negativo = crédito)', type: 'number', step: '0.01', required: true }, { k: 'period', label: 'Mes', type: 'month', value: per() }], { note: 'Para cobrar a todas las unidades una cuota extraordinaria, repite el cargo por unidad.' }); if (v) { v.period = v.period.replace('-', ''); await api('POST', `condos/${cid()}/charges`, v); toast('Cargo creado'); show(); } });
    $('#c-csv').onclick = () => csv(`cuentas-${st.condo.name}.csv`, [['Unidad', 'Propietario', 'Correo', 'Teléfono', 'Facturado', 'Pagado', 'Saldo', 'Vencido'], ...a.accounts.map(r => [r.code, r.owner_name, r.owner_email, r.owner_phone, r.charged, r.paid, r.balance, r.overdue_amount])]);
    c.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => run(() => statement(tr.dataset.id)));
  };
  const payForm = (unit_id) => form('Registrar pago', [{ k: 'unit_id', label: 'Unidad', type: 'select', value: unit_id, options: unitOpts() }, { k: 'amount', label: 'Monto', type: 'number', step: '0.01', required: true }, { k: 'paid_at', label: 'Fecha', type: 'date', value: today() }, { k: 'method', label: 'Método', type: 'select', options: [['transferencia', 'Transferencia'], ['efectivo', 'Efectivo'], ['cheque', 'Cheque'], ['tarjeta', 'Tarjeta'], ['otro', 'Otro']] }, { k: 'reference', label: 'Referencia / # cheque', full: true }, { k: 'notes', label: 'Notas', full: true }]);
  async function statement(unitId) {
    const s = await api('GET', `units/${unitId}/statement`);
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    const ch = s.charges.map(r => `<tr><td>${perLabel(r.period)}</td><td>${esc(r.concept)}</td><td class="n">${money(r.amount)}</td><td class="n">${r.pending > 0 ? `<span class="neg">${money(r.pending)}</span>` : '—'}</td><td class="noprint">${r.kind === 'cuota' ? '' : `<button class="btn sm bad" data-vc="${r.id}">Anular</button>`}</td></tr>`).join('');
    const pg = s.payments.map(p => `<tr><td>${esc(p.paid_at)}</td><td>Recibo ${p.receipt_no} · ${esc(p.method)} ${esc(p.reference || '')}</td><td class="n pos">${money(p.amount)}</td><td class="noprint"><button class="btn sm bad" data-vp="${p.id}">Anular</button></td></tr>`).join('');
    bg.innerHTML = `<div class="modal" style="width:min(760px,100%)"><h3>Estado de cuenta · ${esc(s.unit.code)} ${esc(s.unit.owner_name || '')}</h3><p class="note">${esc(s.condo.name)} · al ${today()}</p>
      <div class="kpis"><div class="kpi"><span>Facturado</span><b>${money(s.account.charged)}</b></div><div class="kpi"><span>Pagado</span><b>${money(s.account.paid)}</b></div><div class="kpi ${s.account.balance > 0 ? 'bad' : ''}"><span>Saldo</span><b>${money(s.account.balance)}</b></div></div>
      <div class="tw"><table><thead><tr><th>Mes</th><th>Cargo</th><th class="n">Monto</th><th class="n">Pendiente</th><th class="noprint"></th></tr></thead><tbody>${ch || '<tr><td colspan="5" class="empty">Sin cargos</td></tr>'}</tbody></table></div>
      <div class="tw" style="margin-top:10px"><table><thead><tr><th>Fecha</th><th>Pago</th><th class="n">Monto</th><th class="noprint"></th></tr></thead><tbody>${pg || '<tr><td colspan="4" class="empty">Sin pagos</td></tr>'}</tbody></table></div>
      <div class="actions"><button class="btn" data-x="c">Cerrar</button><button class="btn" data-x="p">Imprimir</button><button class="btn pri" data-x="pay">+ Pago</button></div></div>`;
    document.body.appendChild(bg);
    bg.querySelector('[data-x=c]').onclick = () => bg.remove();
    bg.querySelector('[data-x=p]').onclick = () => window.print();
    bg.querySelector('[data-x=pay]').onclick = () => { bg.remove(); run(async () => { const v = await payForm(unitId); if (v) { await api('POST', `condos/${cid()}/payments`, v); toast('Pago registrado'); await show(); statement(unitId).catch(fail); } }); };
    bg.querySelectorAll('[data-vc]').forEach(b => b.onclick = () => run(async () => { if (!await confirmBox('¿Anular este cargo?')) return; await api('DELETE', `charges/${b.dataset.vc}`); bg.remove(); await show(); statement(unitId).catch(fail); }));
    bg.querySelectorAll('[data-vp]').forEach(b => b.onclick = () => run(async () => { if (!await confirmBox('¿Anular este pago?')) return; await api('DELETE', `payments/${b.dataset.vp}`); bg.remove(); await show(); statement(unitId).catch(fail); }));
  }
  function csv(name, rows) {
    const body = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + body], { type: 'text/csv;charset=utf-8' })); a.download = name.replace(/[^\w.\- ]+/g, '_'); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ── Gastos ──────────────────────────────────────────────────────────────
  views.gastos = async c => {
    const { expenses } = await api('GET', `condos/${cid()}/expenses?year=${st.year}`);
    const total = expenses.reduce((s, e) => s + Number(e.amount), 0);
    c.innerHTML = `<div class="bar"><label class="f">Año<input id="g-year" type="number" value="${st.year}" min="2020" max="2100"></label><button class="btn pri" id="g-new">+ Gasto</button><button class="btn" id="g-csv">Descargar CSV</button></div>
      <div class="tw"><table><thead><tr><th>Fecha</th><th>Categoría</th><th>Proveedor</th><th>NCF</th><th>Detalle</th><th class="n">Monto</th><th></th></tr></thead><tbody>${expenses.map(e => `<tr><td>${esc(e.spent_at)}</td><td>${esc(e.category)}</td><td>${esc(e.vendor || '')}</td><td>${esc(e.ncf || '')}</td><td>${esc(e.description || '')}</td><td class="n">${money(e.amount)}</td><td><button class="btn sm bad" data-v="${e.id}">Anular</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">Sin gastos en este año.</td></tr>'}</tbody><tfoot><tr><td colspan="5">Total ${st.year}</td><td class="n">${money(total)}</td><td></td></tr></tfoot></table></div>`;
    $('#g-year').onchange = e => { st.year = Number(e.target.value) || st.year; show(); };
    $('#g-new').onclick = () => run(async () => { const v = await form('Nuevo gasto', [{ k: 'spent_at', label: 'Fecha', type: 'date', value: today() }, { k: 'category', label: 'Categoría (ej. Seguridad, Limpieza)', required: true }, { k: 'vendor', label: 'Proveedor' }, { k: 'vendor_rnc', label: 'RNC del proveedor' }, { k: 'ncf', label: 'NCF / e-CF' }, { k: 'amount', label: 'Monto', type: 'number', step: '0.01', required: true }, { k: 'description', label: 'Detalle', full: true }]); if (v) { await api('POST', `condos/${cid()}/expenses`, v); toast('Gasto registrado'); show(); } });
    $('#g-csv').onclick = () => csv(`gastos-${st.year}.csv`, [['Fecha', 'Categoría', 'Proveedor', 'RNC', 'NCF', 'Detalle', 'Monto'], ...expenses.map(e => [e.spent_at, e.category, e.vendor, e.vendor_rnc, e.ncf, e.description, e.amount])]);
    c.querySelectorAll('[data-v]').forEach(b => b.onclick = () => run(async () => { if (!await confirmBox('¿Anular este gasto?')) return; await api('DELETE', `expenses/${b.dataset.v}`); show(); }));
  };

  // ── Presupuesto ─────────────────────────────────────────────────────────
  views.presupuesto = async c => {
    const b = await api('GET', `condos/${cid()}/budget?year=${st.year}`);
    const r = b.report;
    c.innerHTML = `<div class="bar"><label class="f">Año<input id="b-year" type="number" value="${st.year}" min="2020" max="2100"></label><button class="btn pri" id="b-edit">Editar presupuesto</button></div>
      <div class="tw"><table><thead><tr><th>Categoría</th><th class="n">Presupuesto</th><th class="n">Gastado</th><th class="n">Diferencia</th><th class="n">% usado</th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.category)}</td><td class="n">${money(x.budget)}</td><td class="n">${money(x.actual)}</td><td class="n ${x.diff < 0 ? 'neg' : 'pos'}">${money(x.diff)}</td><td class="n">${x.pct === null ? '—' : x.pct + '%'}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Define el presupuesto del año por categoría.</td></tr>'}</tbody><tfoot><tr><td>Total</td><td class="n">${money(r.total.budget)}</td><td class="n">${money(r.total.actual)}</td><td class="n">${money(r.total.diff)}</td><td class="n">${r.total.pct === null ? '—' : r.total.pct + '%'}</td></tr></tfoot></table></div>
      <p class="note">Presupuesto mensual equivalente: ${money(r.total.budget / 12)} · para cubrirlo con las unidades activas la cuota promedio sería ${money(st.condo.units ? r.total.budget / 12 / st.condo.units : 0)}.</p>`;
    $('#b-year').onchange = e => { st.year = Number(e.target.value) || st.year; show(); };
    $('#b-edit').onclick = () => run(async () => {
      const v = await form(`Presupuesto ${st.year}`, [{ k: 'text', label: 'Una categoría por línea: categoría; monto anual', type: 'textarea', rows: 12, value: b.lines.map(l => `${l.category}; ${l.amount}`).join('\n') }], { note: 'Ejemplo: «Seguridad; 480000». El gasto real se compara con los gastos registrados en el año.' });
      if (!v) return;
      const lines = v.text.split('\n').map(l => l.split(/;|\t/).map(x => x.trim())).filter(p => p[0]).map(p => ({ category: p[0], amount: p[1] || 0 }));
      await api('PUT', `condos/${cid()}/budget`, { year: st.year, lines }); toast('Presupuesto guardado'); show();
    });
  };

  // ── Avisos y actas ──────────────────────────────────────────────────────
  views.avisos = async c => {
    const { notices } = await api('GET', `condos/${cid()}/notices`);
    c.innerHTML = `<div class="bar"><button class="btn pri" id="n-new">+ Aviso o acta</button></div>${notices.map(n => `<div class="card"><h3>${n.kind === 'acta' ? '📋 Acta' : '📢 Aviso'} · ${esc(n.title)}</h3><p class="note">${esc(n.held_at || String(n.created_at).slice(0, 10))}</p><div style="white-space:pre-wrap">${esc(n.body || '')}</div><div class="actions noprint"><button class="btn sm" data-p="${n.id}">Imprimir</button><button class="btn sm bad" data-v="${n.id}">Anular</button></div></div>`).join('') || '<div class="card empty">Sin avisos ni actas.</div>'}`;
    $('#n-new').onclick = () => run(async () => { const v = await form('Nuevo aviso o acta', [{ k: 'kind', label: 'Tipo', type: 'select', options: [['aviso', 'Aviso'], ['acta', 'Acta de asamblea']] }, { k: 'held_at', label: 'Fecha', type: 'date', value: today() }, { k: 'title', label: 'Título', required: true, full: true }, { k: 'body', label: 'Contenido', type: 'textarea', rows: 8 }]); if (v) { await api('POST', `condos/${cid()}/notices`, v); toast('Guardado'); show(); } });
    c.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { const card = b.closest('.card'); document.querySelectorAll('.card').forEach(x => { x.classList.toggle('noprint', x !== card); }); window.print(); document.querySelectorAll('.card').forEach(x => x.classList.remove('noprint')); });
    c.querySelectorAll('[data-v]').forEach(b => b.onclick = () => run(async () => { if (!await confirmBox('¿Anular este registro?')) return; await api('DELETE', `notices/${b.dataset.v}`); show(); }));
  };

  // ── Solicitudes de mantenimiento ────────────────────────────────────────
  views.solicitudes = async c => {
    await loadUnits();
    const { requests } = await api('GET', `condos/${cid()}/requests`);
    const code = id => st.units.find(u => u.id === id)?.code || '—';
    const states = [['abierta', 'Abierta'], ['en_proceso', 'En proceso'], ['resuelta', 'Resuelta'], ['cerrada', 'Cerrada']];
    c.innerHTML = `<div class="bar"><button class="btn pri" id="r-new">+ Solicitud</button></div><div class="tw"><table><thead><tr><th>Fecha</th><th>Unidad</th><th>Solicitud</th><th>Prioridad</th><th>Estado</th></tr></thead><tbody>${requests.map(r => `<tr><td>${esc(String(r.created_at).slice(0, 10))}</td><td>${esc(code(r.unit_id))}</td><td><b>${esc(r.title)}</b><br><span class="note">${esc(r.description || '')}</span></td><td><span class="tag ${r.priority === 'alta' ? 'bad' : ''}">${esc(r.priority)}</span></td><td><select data-s="${r.id}">${states.map(([v, l]) => `<option value="${v}"${v === r.state ? ' selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Sin solicitudes.</td></tr>'}</tbody></table></div>`;
    $('#r-new').onclick = () => run(async () => { const v = await form('Nueva solicitud', [{ k: 'unit_id', label: 'Unidad (opcional)', type: 'select', options: [['', 'Área común'], ...unitOpts()] }, { k: 'priority', label: 'Prioridad', type: 'select', value: 'normal', options: ['baja', 'normal', 'alta'] }, { k: 'title', label: 'Qué se necesita', required: true, full: true }, { k: 'description', label: 'Detalle', type: 'textarea', rows: 3 }]); if (v) { await api('POST', `condos/${cid()}/requests`, v); toast('Solicitud creada'); show(); } });
    c.querySelectorAll('[data-s]').forEach(s => s.onchange = () => run(async () => { await api('PATCH', `requests/${s.dataset.s}`, { state: s.value }); toast('Estado actualizado'); }));
  };

  // ── Reservas de áreas comunes ───────────────────────────────────────────
  views.reservas = async c => {
    await loadUnits();
    const { bookings } = await api('GET', `condos/${cid()}/bookings?from=${today()}`);
    const code = id => st.units.find(u => u.id === id)?.code || '—';
    const areas = st.condo.areas?.length ? st.condo.areas : [];
    c.innerHTML = `<div class="bar"><button class="btn pri" id="k-new">+ Reserva</button>${areas.length ? '' : '<span class="note">Define las áreas (salón, piscina…) en «Editar» del condominio.</span>'}</div><div class="tw"><table><thead><tr><th>Día</th><th>Horario</th><th>Área</th><th>Unidad</th><th>Notas</th><th></th></tr></thead><tbody>${bookings.map(r => `<tr><td>${esc(r.day)}</td><td>${esc(String(r.start_time).slice(0, 5))}–${esc(String(r.end_time).slice(0, 5))}</td><td>${esc(r.area)}</td><td>${esc(code(r.unit_id))}</td><td>${esc(r.notes || '')}</td><td><button class="btn sm bad" data-v="${r.id}">Cancelar</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Sin reservas próximas.</td></tr>'}</tbody></table></div>`;
    $('#k-new').onclick = () => run(async () => { const v = await form('Nueva reserva', [areas.length ? { k: 'area', label: 'Área', type: 'select', options: areas } : { k: 'area', label: 'Área', required: true }, { k: 'unit_id', label: 'Unidad', type: 'select', options: [['', '—'], ...unitOpts()] }, { k: 'day', label: 'Día', type: 'date', value: today(), required: true }, { k: 'start_time', label: 'Desde', type: 'time', value: '18:00', required: true }, { k: 'end_time', label: 'Hasta', type: 'time', value: '22:00', required: true }, { k: 'notes', label: 'Notas', full: true }]); if (v) { await api('POST', `condos/${cid()}/bookings`, v); toast('Reserva creada'); show(); } });
    c.querySelectorAll('[data-v]').forEach(b => b.onclick = () => run(async () => { if (!await confirmBox('¿Cancelar esta reserva?')) return; await api('DELETE', `bookings/${b.dataset.v}`); show(); }));
  };

  // ── Condominio: crear / editar ──────────────────────────────────────────
  const condoFields = c => [
    { k: 'name', label: 'Nombre', value: c.name, required: true, full: true }, { k: 'rnc', label: 'RNC', value: c.rnc }, { k: 'contact', label: 'Contacto / teléfono', value: c.contact },
    { k: 'address', label: 'Dirección', value: c.address, full: true }, { k: 'currency', label: 'Moneda', type: 'select', value: c.currency || 'DOP', options: ['DOP', 'USD'] },
    { k: 'due_day', label: 'Día de vencimiento (1–28)', type: 'number', value: c.due_day ?? 5 }, { k: 'default_fee', label: 'Cuota base mensual', type: 'number', step: '0.01', value: c.default_fee ?? 0 },
    { k: 'areas', label: 'Áreas comunes reservables (una por línea)', type: 'textarea', rows: 3, value: (c.areas || []).join('\n') },
    ...(c.id ? [{ k: 'status', label: 'Estado', type: 'select', value: c.status, options: [['active', 'Activo'], ['inactive', 'Inactivo']] }] : []),
  ];
  $('#condo-new').onclick = () => run(async () => { const v = await form('Nuevo condominio', condoFields({})); if (v) { const r = await api('POST', 'condos', v); await loadCondos(r.condo.id); toast('Condominio creado'); show(); } });
  $('#condo-edit').onclick = () => run(async () => { const v = await form('Editar condominio', condoFields(st.condo)); if (v) { await api('PATCH', `condos/${cid()}`, v); await loadCondos(cid()); toast('Guardado'); show(); } });
  $('#condo-sel').onchange = e => { st.condo = st.condos.find(c => c.id === e.target.value) || null; show(); };
  $('#tabs').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { st.tab = b.dataset.t; show(); } };

  (async () => { try { await loadCondos(); await show(); } catch (e) { $('#content').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } })();
})();
