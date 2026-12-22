/* Estimación fiscal del año: resumen, compras vs DGII, ventas vs terceros, nómina TSS, anticipos, capital e IR-2 estimado.
   Se apoya en lo que ya tiene la página (DATA, NALA_SRC, RNC, ANIO, token, markDirty…). Todo se guarda en DATA.ef
   (junto al resto de pestañas, por empresa y año). Los archivos se leen en el navegador. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const r2=v=>Math.round((Number(v)||0)*100)/100;
const M=v=>'RD$ '+Number(r2(v)).toLocaleString('es-DO',{minimumFractionDigits:2,maximumFractionDigits:2});
const MS=['','Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const NC=v=>String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9]/g,'');
const esc2=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=v=>String(v==null?'':v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const num=v=>{ if(typeof v==='number') return v; const t=String(v==null?'':v).trim(); if(!t) return 0; try{ const x=parseNumDO(t); return Number.isFinite(x)?x:0; }catch(e){ const x=parseFloat(t.replace(/[^0-9.\-]/g,'')); return Number.isFinite(x)?x:0; } };
const tlabel=k=>k==='sin'?'Sin tipo':(k+(typeof TIPOS_GASTO!=='undefined'&&TIPOS_GASTO[k]?' — '+TIPOS_GASTO[k]:''));
const codeOf=s=>{ const m=String(s==null?'':s).trim().match(/^0?(\d{1,2})\b/); return m?String(+m[1]).padStart(2,'0'):''; };
const EF=()=>{ const e=(DATA.ef=DATA.ef||{}); e.ant=Array.isArray(e.ant)&&e.ant.length===12?e.ant:Array(12).fill(0); e.cap=e.cap||0; e.invI=e.invI||0; e.invF=e.invF||0; e.adj=e.adj||{}; e.tss=e.tss||[]; e.tssFiles=e.tssFiles||[]; return e; };
// Cuadro «Qué está leyendo de NALA» (lo define la página); si no está disponible, no se muestra nada.
// Enlace a NALA (facturas de ese mes y formato); sin NALA/empresa, queda el texto solo.
const NL=(label,fmt,m)=>(typeof NALA_SRC!=='undefined'&&NALA_SRC&&NALA_SRC.client&&NALA_SRC.client.id?`<a class="nl" data-nala="${fmt}|${NALA_SRC.anio}${String(m).padStart(2,'0')}" title="Abrir en NALA las facturas de este mes">${label}</a>`:label);
const ORIGEN=w=>(typeof nalaOrigenHtml==='function'?nalaOrigenHtml(w):'');
let DET={c606:[],c607:[],loaded:false,busy:false,note:''};   // detalle NCF por NCF traído de NALA (solo en pantalla)
let MSG='';

/* ── Lectura de PDF con texto (no escaneado): se reconstruye la tabla por posiciones y se usa el mismo lector que el Excel ── */
const isPdf=f=>/\.pdf$/i.test(f.name||'')||f.type==='application/pdf';
async function loadPdfLib(){
  if(window.pdfjsLib) return;
  await new Promise((ok,bad)=>{ const el=document.createElement('script'); el.src='/cami/vendor/pdf.min.js'; el.onload=ok; el.onerror=()=>bad(new Error('No se pudo cargar el lector de PDF')); document.head.appendChild(el); });
  window.pdfjsLib.GlobalWorkerOptions.workerSrc='/cami/vendor/pdf.worker.min.js';
}
// Devuelve una matriz de filas (arreglo de celdas de texto), con las celdas alineadas por columna según el encabezado.
async function pdfToAoa(file,hints){
  await loadPdfLib();
  const pdf=await window.pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
  const lines=[]; let chars=0;
  for(let pn=1;pn<=Math.min(pdf.numPages,60);pn++){
    const page=await pdf.getPage(pn); const tc=await page.getTextContent(); const items=tc.items.filter(it=>String(it.str||'').trim());
    chars+=items.reduce((n,it)=>n+String(it.str).trim().length,0);
    const ys=[]; // agrupa por línea (misma y con tolerancia)
    items.sort((a,b)=>b.transform[5]-a.transform[5]||a.transform[4]-b.transform[4]);
    for(const it of items){ const y=it.transform[5]; let ln=ys.find(l=>Math.abs(l.y-y)<=2.5); if(!ln){ ln={y,items:[]}; ys.push(ln); } ln.items.push(it); }
    ys.sort((a,b)=>b.y-a.y).forEach(l=>{
      l.items.sort((a,b)=>a.transform[4]-b.transform[4]);
      const cells=[]; // une trozos cercanos en una celda; una separación mayor abre otra celda
      l.items.forEach(it=>{ const x=it.transform[4], w=it.width||0, t=String(it.str).trim(), last=cells[cells.length-1];
        if(last&&x-last.x1<=Math.max(5,(it.height||9)*0.7)){ last.t+=' '+t; last.x1=x+w; } else cells.push({t,x0:x,x1:x+w}); });
      lines.push(cells);
    });
  }
  if(chars<30) throw new Error('El PDF no trae texto (parece escaneado). Súbelo en NALA o usa el Excel.');
  // Encabezado: la primera línea con 3+ celdas donde alguna coincide con lo esperado; las demás líneas se alinean a sus columnas por centro.
  let hi=-1; for(let i=0;i<Math.min(40,lines.length);i++){ const cs=lines[i].map(c=>norm(c.t)).filter(Boolean); if(cs.length>=3&&cs.some(c=>hints.test(c))){ hi=i; break; } }
  if(hi<0) throw new Error('No encontré la fila de encabezados en el PDF.');
  const head=lines[hi], ctr=c=>(c.x0+c.x1)/2, hc=head.map(ctr);
  const aoa=[head.map(c=>c.t)];
  for(let i=hi+1;i<lines.length;i++){
    const row=Array(head.length).fill('');
    lines[i].forEach(c=>{ let best=0,d=1e9; hc.forEach((x,ix)=>{ const dd=Math.min(Math.abs(x-ctr(c)),Math.abs(head[ix].x0-c.x0),Math.abs(head[ix].x1-c.x1)); if(dd<d){ d=dd; best=ix; } }); row[best]=row[best]?row[best]+' '+c.t:c.t; });
    if(row.filter(Boolean).length>=2) aoa.push(row);
  }
  return aoa;
}
/* ── Lectura de archivos (Excel/CSV/PDF): busca la fila de encabezados ── */
async function readSheet(file,hints){
  if(isPdf(file)){
    const aoa=await pdfToAoa(file,hints);
    const head=aoa[0].map((h,ix)=>String(h||'').trim()||('col'+ix));
    const rows=aoa.slice(1).filter(r=>r.some(c=>String(c).trim()!=='')).map(r=>{ const o={}; head.forEach((h,ix)=>{o[h]=r[ix]==null?'':r[ix];}); return o; });
    if(!rows.length) throw new Error('El PDF no tiene filas debajo del encabezado.');
    return {head,rows};
  }
  await loadXlsxLib();
  const wb=XLSX.read(new Uint8Array(await file.arrayBuffer()),{type:'array',raw:false});
  let best=null;
  for(const name of wb.SheetNames){
    const aoa=XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:'',raw:false});
    let hi=-1; for(let i=0;i<Math.min(25,aoa.length);i++){ const cells=aoa[i].map(norm).filter(Boolean); if(cells.length>=3&&cells.some(c=>hints.test(c))){ hi=i; break; } }
    if(hi<0) continue;
    const head=aoa[hi].map((h,ix)=>String(h||'').trim()||('col'+ix));
    const rows=aoa.slice(hi+1).filter(r=>r.some(c=>String(c).trim()!=='')).map(r=>{ const o={}; head.forEach((h,ix)=>{o[h]=r[ix]==null?'':r[ix];}); return o; });
    if(!best||rows.length>best.rows.length) best={head,rows};
  }
  if(!best) throw new Error('No encontré la fila de encabezados en el archivo.');
  return best;
}
const findCol=(heads,...res)=>{ for(const re of res){ const h=heads.find(x=>re.test(norm(x))); if(h) return h; } return null; };
// Reporte de comprobantes (Gastos NCF, datos de terceros, 606/607 de NALA): una fila por comprobante.
function parseComprobantes(rows,heads){
  const c={ncf:findCol(heads,/^ncf$/,/^(numero|no|nro)_?(de_)?(ncf|comprobante)/,/^ncf(?!.*modif)/,/comprobante/),rnc:findCol(heads,/^rnc/,/cedula/,/identificacion/),
    monto:findCol(heads,/^total.*monto.*factur/,/monto.*factur.*total/,/^monto_total/,/^monto_factur(?!.*(serv|bien))/,/^monto$/,/^total_factur/,/monto(?!.*(serv|bien))/),
    itbis:findCol(heads,/^itbis.*factur/,/^itbis(?!.*(reten|percib|costo|adelant|proporc))/),tipo:findCol(heads,/tipo.*(gasto|bien|servicio)/,/^tipo_gasto/,/gasto/)};
  if(!c.ncf) throw new Error('No encontré la columna del NCF.');
  const out=rows.map(r=>[NC(r[c.ncf]),c.rnc?String(r[c.rnc]||'').replace(/\D/g,''):'',c.monto?Math.abs(num(r[c.monto])):0,c.itbis?Math.abs(num(r[c.itbis])):0,c.tipo?codeOf(r[c.tipo]):'']).filter(x=>x[0]);
  return {rows:out,hasTipo:!!c.tipo};
}
function compare(mine,theirs){
  const grp=l=>{ const m=new Map(); l.forEach(x=>{ const e=m.get(x[0])||[x[0],x[1],0,0,x[4]]; e[2]=r2(e[2]+x[2]); e[3]=r2(e[3]+x[3]); m.set(x[0],e); }); return m; };
  const a=grp(mine),b=grp(theirs),soloMio=[],soloSuyo=[],difs=[];
  a.forEach((x,k)=>{ const y=b.get(k); if(!y) soloMio.push(x); else if(Math.abs(x[2]-y[2])>1||Math.abs(x[3]-y[3])>1) difs.push([k,x[1]||y[1],x[2],y[2],x[3],y[3]]); });
  b.forEach((y,k)=>{ if(!a.has(k)) soloSuyo.push(y); });
  const sum=(m,i)=>r2([...m.values()].reduce((n,x)=>n+x[i],0));
  return {soloMio,soloSuyo,difs,mio:sum(a,2),suyo:sum(b,2),mioI:sum(a,3),suyoI:sum(b,3),na:a.size,nb:b.size};
}
function table(head,rows,right){
  if(!rows.length) return '';
  return `<div class="ex-tw"><table class="ex-t"><thead><tr>${head.map(h=>`<th>${esc2(h)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,150).map(r=>`<tr>${r.map((c,i)=>`<td${right&&right.includes(i)?' class="r"':''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${rows.length>150?`<p class="ex-note">Mostrando 150 de ${rows.length}.</p>`:''}`;
}
function cmpHtml(c,la,lb){
  const ok=Math.abs(c.mio-c.suyo)<=1&&!c.soloMio.length&&!c.soloSuyo.length&&!c.difs.length;
  const rowsOf=l=>l.map(x=>[esc2(x[0]),esc2(x[1]),M(x[2]),M(x[3])]);
  return `<div class="ex-alert ${ok?'ok':'warn'}"><b>${ok?'Las dos cifras coinciden.':'Hay diferencias.'}</b> ${la}: ${M(c.mio)} (${c.na} NCF) · ${lb}: ${M(c.suyo)} (${c.nb} NCF) · diferencia <b>${M(c.mio-c.suyo)}</b>.</div>`
   +(c.soloSuyo.length?`<h4 class="ex-h">En ${lb} pero no en ${la} (${c.soloSuyo.length})</h4>${table(['NCF','RNC','Monto','ITBIS'],rowsOf(c.soloSuyo),[2,3])}`:'')
   +(c.soloMio.length?`<h4 class="ex-h">En ${la} pero no en ${lb} (${c.soloMio.length})</h4>${table(['NCF','RNC','Monto','ITBIS'],rowsOf(c.soloMio),[2,3])}`:'')
   +(c.difs.length?`<h4 class="ex-h">Mismo NCF con montos distintos (${c.difs.length})</h4>${table(['NCF','RNC',la+' monto',lb+' monto',la+' ITBIS',lb+' ITBIS'],c.difs.map(x=>[esc2(x[0]),esc2(x[1]),M(x[2]),M(x[3]),M(x[4]),M(x[5])]),[2,3,4,5])}`:'');
}

/* ── Cifras del año ── */
function monthly(){
  const a=Array.from({length:13},()=>({n:0,m:0,i:0})),b=Array.from({length:13},()=>({n:0,m:0,i:0}));
  ((typeof NALA_SRC!=='undefined'&&NALA_SRC&&NALA_SRC.meses)||[]).forEach(x=>{ const k=parseInt(String(x.period).slice(4),10)||0, t=x.format==='606'?a:x.format==='607'?b:null; if(!t) return; t[k].n+=x.aprobados||0; t[k].m+=num(x.total_monto); t[k].i+=num(x.itbis); });
  return {c:a,v:b};
}
function figures(){
  const e=EF(),mo=monthly(),tot=l=>r2(l.reduce((n,x)=>n+x.m,0));
  const gastos=(DATA.gastos||[]).map(g=>({code:codeOf(g.tipo_gasto),label:g.tipo_gasto,monto:num(g.monto),n:num(g.cantidad_ncf)}));
  const byCode={}; gastos.forEach(g=>{ const k=g.code||'sin'; byCode[k]=r2((byCode[k]||0)+g.monto); });
  const ventas=tot(mo.v), comprasNala=tot(mo.c), comprasTipo=r2(gastos.reduce((n,g)=>n+g.monto,0));
  const compras=comprasTipo||comprasNala;
  const tss=r2(e.tss.reduce((n,x)=>n+x.salario+x.otras+x.retrib,0)), tssIsr=r2(e.tss.reduce((n,x)=>n+x.isr,0));
  const nomina=tss||byCode['01']||0, c09=byCode['09']||0;
  const costo=r2((e.invI||0)+c09-(e.invF||0));
  const otros=r2(Object.keys(byCode).filter(k=>!['01','04','09','10'].includes(k)).reduce((n,k)=>n+byCode[k],0));
  const gastosTot=r2(otros+nomina), utilidad=r2(ventas-costo-gastosTot);
  const adj=e.adj, adic=num(adj.adic), ded=num(adj.ded), perd=num(adj.perd);
  const antes=r2(utilidad+adic-ded), perdAp=r2(Math.min(perd,Math.max(antes,0))), renta=r2(Math.max(antes-perdAp,0)), isr=r2(renta*.27);
  const ant=r2(e.ant.reduce((n,x)=>n+num(x),0)), antA=r2(e.ant.slice(0,4).reduce((n,x)=>n+num(x),0)), antB=r2(ant-antA);
  const cred=r2(ant+num(adj.ret)+num(adj.saldo)+num(adj.act));
  return {mo,byCode,ventas,compras,comprasNala,tss,tssIsr,nomina,usaTss:!!tss,c09,costo,otros,gastosTot,utilidad,adic,ded,perdAp,renta,isr,ant,antA,antB,cred,resultado:r2(isr-cred),capital:num(e.cap),invI:num(e.invI),invF:num(e.invF),hay:!!(ventas||compras||tss||ant)};
}

/* ── Pantallas ── */
function kpi(c,ico,l,v,s){ return `<div class="ex-k" style="--c:${c}"><div class="ex-kl">${ico} ${l}</div><div class="ex-kv">${v}</div><div class="ex-ks">${s||'&nbsp;'}</div></div>`; }
function steps(F){
  const e=EF(),st=[['Compras 606',!!F.compras],['Ventas 607',!!F.ventas],['Nómina TSS',!!e.tss.length],['Anticipos',F.ant>0],['Capital e inventario',F.capital>0||F.invI>0||F.invF>0]];
  return `<div class="ex-steps">${st.map(([t,d],i)=>`<span class="${d?'done':''}"><b>${d?'✓':i+1}</b>${t}</span>`).join('')}</div>`;
}
function vResumen(){
  const F=figures(),mx=Math.max(1,...F.mo.c.map(x=>x.m),...F.mo.v.map(x=>x.m));
  const bars=[1,2,3,4,5,6,7,8,9,10,11,12].map(m=>`<div class="ex-bar" title="${MS[m]}: ventas ${M(F.mo.v[m].m)} · compras ${M(F.mo.c[m].m)}"><div class="ex-bb"><i class="v" style="height:${Math.round(F.mo.v[m].m/mx*100)}%"></i><i class="c" style="height:${Math.round(F.mo.c[m].m/mx*100)}%"></i></div><small>${MS[m]}</small></div>`).join('');
  const rows=[];for(let m=1;m<=12;m++){ const a=F.mo.c[m],b=F.mo.v[m]; if(a.n||b.n) rows.push([NL(MS[m],'',m),NL(String(a.n),'606',m),NL(M(a.m),'606',m),NL(M(a.i),'606',m),NL(String(b.n),'607',m),NL(M(b.m),'607',m),NL(M(b.i),'607',m)]); }
  const T=(l,k)=>r2(l.reduce((n,x)=>n+x[k],0));
  if(rows.length) rows.push(['<b>Total</b>',`<b>${T(F.mo.c,'n')}</b>`,`<b>${M(T(F.mo.c,'m'))}</b>`,`<b>${M(T(F.mo.c,'i'))}</b>`,`<b>${T(F.mo.v,'n')}</b>`,`<b>${M(T(F.mo.v,'m'))}</b>`,`<b>${M(T(F.mo.v,'i'))}</b>`]);
  const res=F.resultado,pay=res>0;
  $('sx0').innerHTML=`<div class="ex-wrap">${ORIGEN('both')}${steps(F)}
   <div class="ex-ks4">${kpi('var(--green)','💳','Ventas del año (607)',M(F.ventas),'base sin impuestos')+kpi('var(--purple)','🧾','Compras del año (606)',M(F.compras),'por tipo de gasto')+kpi('var(--warn)','👥','Nómina (TSS)',M(F.nomina),F.usaTss?`${EF().tss.length} empleados`:'tipo 01 del 606')+kpi('var(--acc)','📈','Utilidad estimada',M(F.utilidad),'antes de ajustes')}</div>
   <div class="ex-res ${pay?'pay':'fav'}"><div><small>IR-2 estimado · ${pay?'ISR a pagar':res<0?'Saldo a favor':'Cuadre exacto'}</small><strong>${M(Math.abs(res))}</strong></div><span>Renta neta imponible ${M(F.renta)} · ISR 27 % ${M(F.isr)} · créditos ${M(F.cred)} (anticipos ${M(F.ant)})</span></div>
   <div class="ex-two"><div class="ex-card"><h3>Mes a mes</h3><div class="ex-leg"><span><i class="v"></i>Ventas</span><span><i class="c"></i>Compras</span></div><div class="ex-bars">${bars}</div></div>
   <div class="ex-card"><h3>IR-2 estimado</h3>${table(['Concepto','Monto'],[
     ['Ingresos (607)',M(F.ventas)],[`Costo de ventas <span class="ex-s">inv. inicial + compras 09 − inv. final</span>`,M(F.costo)],[`Gastos de personal <span class="ex-s">${F.usaTss?'nómina TSS':'tipo 01'}</span>`,M(F.nomina)],['Otros gastos admitidos',M(F.otros)],
     ['<b>Utilidad antes de ajustes</b>',`<b>${M(F.utilidad)}</b>`],['Adiciones − deducciones',M(F.adic-F.ded)],['Pérdidas compensadas',M(F.perdAp)],['<b>Renta neta imponible</b>',`<b>${M(F.renta)}</b>`],['ISR 27 %',M(F.isr)],['Créditos (anticipos, retenciones, saldo, activos)',M(F.cred)],[`<b>${pay?'ISR a pagar':'Saldo a favor'}</b>`,`<b>${M(Math.abs(res))}</b>`],['Capital social <span class="ex-s">informativo</span>',M(F.capital)]],[1])}
   <p class="ex-note">Estimación con lo que hay cargado; no sustituye la revisión del contador.</p></div></div>
   <div class="ex-card"><h3>Resumen por mes (606 y 607 aprobados en NALA)</h3>${rows.length?table(['Mes','606 fact.','606 monto','606 ITBIS','607 fact.','607 monto','607 ITBIS'],rows,[1,2,3,4,5,6]):'<p class="ex-note">Todavía no hay 606/607 aprobados de este año en NALA para esta empresa.</p>'}</div></div>`;
}
function vCompras(){
  const e=EF(),F=figures(); let cmp='';
  const gd=e.gd; 
  if(gd&&gd.rows&&gd.rows.length){
    const byD={}; gd.rows.forEach(x=>{ const k=x[4]||'sin'; byD[k]=r2((byD[k]||0)+x[2]); });
    const ks=[...new Set([...Object.keys(F.byCode),...(gd.hasTipo?Object.keys(byD):[])])].sort();
    const totD=r2(gd.rows.reduce((n,x)=>n+x[2],0));
    cmp+=`<div class="ex-alert ${Math.abs(F.compras-totD)<=1?'ok':'warn'}"><b>${Math.abs(F.compras-totD)<=1?'Las cifras coinciden.':'Hay diferencia.'}</b> Mi 606: ${M(F.compras)} · Gastos NCF de la DGII: ${M(totD)} · diferencia <b>${M(F.compras-totD)}</b>.</div>`;
    if(gd.hasTipo) cmp+=table(['Tipo de gasto','Mi 606','DGII','Diferencia'],ks.map(k=>{ const a=F.byCode[k]||0,b=byD[k]||0,d=r2(a-b); return [esc2(tlabel(k)),M(a),M(b),Math.abs(d)>1?`<b class="ex-bad">${M(d)}</b>`:M(d)]; }),[1,2,3]);
    if(DET.c606.length){ cmp+=`<h3 class="ex-h2">NCF por NCF (detalle de NALA vs. reporte DGII)</h3>`+cmpHtml(compare(DET.c606,gd.rows),'Mi 606','DGII'); }
    else cmp+=`<p class="ex-note">Para ver los NCF que faltan o difieren, pulsa «Traer el detalle NCF de NALA».</p>`;
  }
  const tipos=Object.keys(F.byCode).sort().map(k=>[esc2(tlabel(k)),M(F.byCode[k])]);
  $('sx1').innerHTML=`<div class="ex-wrap">${ORIGEN('606')}<div class="ex-card"><h3>Compras del año por tipo de gasto</h3><p class="ex-note">Sale de la pestaña «Gastos NCF» (que se llena sola con lo aprobado en NALA).</p>${tipos.length?table(['Tipo de gasto','Monto'],[...tipos,['<b>Total</b>',`<b>${M(F.compras)}</b>`]],[1]):'<p class="ex-note">Aún no hay gastos cargados.</p>'}</div>
   <div class="ex-card"><h3>Compáralo con el reporte «Gastos NCF» de la DGII</h3><div class="ex-acts"><label class="ex-btn">📂 Subir reporte de la DGII (Excel o PDF)<input type="file" id="ex-gd" accept=".xlsx,.xls,.xlsm,.csv,.pdf" hidden></label><button class="ex-btn" id="ex-det" type="button">☁️ Traer el detalle NCF de NALA</button>${gd?`<span class="ex-chip">✓ ${esc2(gd.name)} · ${gd.rows.length} comprobantes</span><button class="ex-btn ghost" id="ex-gd-x" type="button">Quitar</button>`:''}</div><div class="ex-note" id="ex-msg1">${esc2(MSG)}</div>${cmp}</div></div>`;
}
function vVentas(){
  const e=EF(),F=figures(); let cmp='';
  const tr=e.terc;
  if(tr&&tr.rows&&tr.rows.length){
    const totT=r2(tr.rows.reduce((n,x)=>n+x[2],0));
    cmp+=`<div class="ex-alert ${Math.abs(F.ventas-totT)<=1?'ok':'warn'}"><b>${Math.abs(F.ventas-totT)<=1?'Las cifras coinciden.':'Hay diferencia.'}</b> Mi 607: ${M(F.ventas)} · Datos de terceros: ${M(totT)} · diferencia <b>${M(F.ventas-totT)}</b>.</div>`;
    if(DET.c607.length) cmp+=`<h3 class="ex-h2">NCF por NCF (detalle de NALA vs. datos de terceros)</h3>`+cmpHtml(compare(DET.c607,tr.rows),'Mi 607','Terceros');
    else cmp+=`<p class="ex-note">Para ver los NCF que faltan o difieren, pulsa «Traer el detalle NCF de NALA».</p>`;
  }
  const rows=[];for(let m=1;m<=12;m++){ const b=F.mo.v[m]; if(b.n) rows.push([NL(MS[m],'607',m),NL(String(b.n),'607',m),NL(M(b.m),'607',m),NL(M(b.i),'607',m)]); }
  $('sx2').innerHTML=`<div class="ex-wrap">${ORIGEN('607')}<div class="ex-card"><h3>Ventas del año por mes (607 aprobado en NALA)</h3>${rows.length?table(['Mes','Facturas','Monto','ITBIS'],[...rows,['<b>Total</b>','',`<b>${M(F.ventas)}</b>`,'']],[1,2,3]):'<p class="ex-note">Todavía no hay 607 aprobados de este año.</p>'}</div>
   <div class="ex-card"><h3>Compáralo con los datos de terceros de la DGII</h3><div class="ex-acts"><label class="ex-btn">📂 Subir datos de terceros (Excel o PDF)<input type="file" id="ex-tr" accept=".xlsx,.xls,.xlsm,.csv,.pdf" hidden></label><button class="ex-btn" id="ex-det2" type="button">☁️ Traer el detalle NCF de NALA</button>${tr?`<span class="ex-chip">✓ ${esc2(tr.name)} · ${tr.rows.length} comprobantes</span><button class="ex-btn ghost" id="ex-tr-x" type="button">Quitar</button>`:''}</div><div class="ex-note" id="ex-msg2">${esc2(MSG)}</div>${cmp}</div></div>`;
}
function tssAgg(){ return EF().tss; }
function vTss(){
  const e=EF(),list=tssAgg().map(x=>({...x,total:r2(x.salario+x.otras+x.retrib)}));
  const tot=r2(list.reduce((n,x)=>n+x.total,0)),isr=r2(list.reduce((n,x)=>n+x.isr,0));
  $('sx3').innerHTML=`<div class="ex-wrap"><div class="ex-card"><h3>Nómina del año (TSS)</h3><p class="ex-note">Sube los Excel de la TSS (uno por mes o varios a la vez). Se suman por empleado: salario, otras remuneraciones, retribuciones y el ISR retenido.</p>
   <div class="ex-acts"><label class="ex-btn">📂 Subir Excel o PDF de la TSS<input type="file" id="ex-tss" accept=".xlsx,.xls,.xlsm,.csv,.pdf" multiple hidden></label>${list.length?`<span class="ex-chip">✓ ${e.tssFiles.length} archivo${e.tssFiles.length!==1?'s':''} · ${list.length} empleados</span><button class="ex-btn ghost" id="ex-tss-x" type="button">Limpiar nómina</button>`:''}</div><div class="ex-note" id="ex-msg3">${esc2(MSG)}</div>
   ${list.length?table(['Empleado','Cédula','Meses','Salario','Otras remuneraciones','Retribuciones','Total pagado','ISR retenido'],[...list.map(x=>[esc2(x.nombre||'—'),esc2(x.doc),String(x.meses),M(x.salario),M(x.otras),M(x.retrib),`<b>${M(x.total)}</b>`,M(x.isr)]),['<b>Total</b>','',`<b>${list.length}</b>`,M(list.reduce((n,x)=>n+x.salario,0)),M(list.reduce((n,x)=>n+x.otras,0)),M(list.reduce((n,x)=>n+x.retrib,0)),`<b>${M(tot)}</b>`,`<b>${M(isr)}</b>`]],[2,3,4,5,6,7]):''}</div></div>`;
}
function vAnticipos(){
  const e=EF(),F=figures(),inp=(id,v,ph)=>`<input type="number" min="0" step="0.01" id="${id}" value="${v?v:''}" placeholder="${ph||'0.00'}" class="ex-in">`;
  $('sx4').innerHTML=`<div class="ex-wrap"><div class="ex-card"><h3>Anticipos pagados en el año</h3><p class="ex-note">Los primeros 4 meses el cliente paga un anticipo (A) y del mes 5 al 12 otro (B). Anota cada pago: se suman solos.</p>
   <div class="ex-grid">${e.ant.map((v,i)=>`<label class="ex-f">${i<4?'Anticipo A':'Anticipo B'} · ${MS[i+1]}${inp('ex-a'+i,v)}</label>`).join('')}</div>
   <div class="ex-tot"><span>Meses 1–4: <b id="ex-antA">${M(F.antA)}</b></span><span>Meses 5–12: <b id="ex-antB">${M(F.antB)}</b></span><span>Total anticipos: <b id="ex-ant">${M(F.ant)}</b></span></div></div>
   <div class="ex-card"><h3>Capital social e inventario</h3><div class="ex-grid">${[['ex-cap','Capital social',e.cap],['ex-invI','Inventario inicial del año',e.invI],['ex-invF','Inventario final del año',e.invF]].map(([id,l,v])=>`<label class="ex-f">${l}${inp(id,v)}</label>`).join('')}</div></div>
   <div class="ex-card"><h3>Ajustes fiscales y créditos</h3><div class="ex-grid">${[['adic','Adiciones fiscales'],['ded','Deducciones fiscales'],['perd','Pérdidas compensables'],['ret','Retenciones de ISR'],['saldo','Saldo a favor anterior'],['act','Crédito por impuesto a los activos']].map(([k,l])=>`<label class="ex-f">${l}${inp('ex-j-'+k,e.adj[k])}</label>`).join('')}</div></div></div>`;
  e.ant.forEach((_,i)=>{ $('ex-a'+i).addEventListener('input',ev=>{ e.ant[i]=num(ev.target.value); upd(); }); });
  [['ex-cap','cap'],['ex-invI','invI'],['ex-invF','invF']].forEach(([id,k])=>$(id).addEventListener('input',ev=>{ e[k]=num(ev.target.value); upd(); }));
  ['adic','ded','perd','ret','saldo','act'].forEach(k=>$('ex-j-'+k).addEventListener('input',ev=>{ e.adj[k]=num(ev.target.value); upd(); }));
  function upd(){ const G=figures(); $('ex-antA').textContent=M(G.antA); $('ex-antB').textContent=M(G.antB); $('ex-ant').textContent=M(G.ant); markDirty(); vResumen(); }
}
function renderAllEx(){ try{ vResumen(); vCompras(); vVentas(); vTss(); if(!document.activeElement||!/^ex-/.test(document.activeElement.id||'')) vAnticipos(); wire(); }catch(e){ console.error(e); } }

/* ── Acciones ── */
function msg(t){ MSG=t||''; ['ex-msg1','ex-msg2','ex-msg3'].forEach(i=>{ const el=$(i); if(el) el.textContent=MSG; }); }
async function onReport(inp,key){
  const file=inp.files&&inp.files[0]; inp.value=''; if(!file) return;
  try{ msg('Leyendo '+file.name+'…'); const s=await readSheet(file,/ncf|comprobante/); const p=parseComprobantes(s.rows,s.head); EF()[key]={name:file.name,rows:p.rows,hasTipo:p.hasTipo}; msg(''); markDirty(); renderAllEx(); }
  catch(er){ msg(file.name+': '+(er.message||er)); }
}
async function onTss(inp){
  const files=[...(inp.files||[])]; inp.value=''; const e=EF();
  for(const file of files){
    if(e.tssFiles.includes(file.name)){ msg(file.name+' ya estaba cargado.'); continue; }
    try{
      const s=await readSheet(file,/salario|sueldo|cedula|nombre|remuneracion/); const h=s.head;
      const c={nombre:findCol(h,/nombre/,/empleado|trabajador/),doc:findCol(h,/cedula|documento|nss|identificacion/),sal:findCol(h,/salario.*(ss|cotiz)/,/^salario/,/sueldo/),otr:findCol(h,/otras.*remun/,/remuneracion|bono|comision|incentivo/),ret:findCol(h,/retribuci/),isr:findCol(h,/isr|renta|retencion/)};
      if(!c.sal&&!c.otr&&!c.ret) throw new Error('no encontré columnas de salario o remuneraciones');
      const by=new Map(e.tss.map(x=>[x.doc||String(x.nombre).toUpperCase(),x]));
      s.rows.forEach(r=>{ const nombre=c.nombre?String(r[c.nombre]||'').trim():'',doc=c.doc?String(r[c.doc]||'').replace(/\D/g,''):'',sal=c.sal?Math.abs(num(r[c.sal])):0,otr=c.otr?Math.abs(num(r[c.otr])):0,rt=c.ret?Math.abs(num(r[c.ret])):0,isr=c.isr?Math.abs(num(r[c.isr])):0;
        if(!(nombre||doc)||!(sal||otr||rt)) return; const k=doc||nombre.toUpperCase(); const x=by.get(k)||{nombre,doc,meses:0,salario:0,otras:0,retrib:0,isr:0}; x.meses++; x.salario=r2(x.salario+sal); x.otras=r2(x.otras+otr); x.retrib=r2(x.retrib+rt); x.isr=r2(x.isr+isr); if(!x.nombre) x.nombre=nombre; by.set(k,x); });
      e.tss=[...by.values()]; e.tssFiles.push(file.name); msg(''); markDirty();
    }catch(er){ msg(file.name+': '+(er.message||er)); }
  }
  renderAllEx();
}
// El detalle NCF por NCF traído de NALA se recuerda en esta pestaña (sessionStorage) para que al recargar la página no se pierda.
const detKey=()=>'dgii_det_'+String(RNC||'').replace(/\D/g,'')+'_'+ANIO;
function saveDet(){ try{ sessionStorage.setItem(detKey(),JSON.stringify({at:Date.now(),c606:DET.c606,c607:DET.c607})); }catch(e){ /* sin espacio: queda solo en pantalla */ } }
function restoreDet(){
  try{ const j=JSON.parse(sessionStorage.getItem(detKey())||'null'); if(!j||!Array.isArray(j.c606)||!Array.isArray(j.c607)) return null;
    const d=new Date(j.at); const f=d.toLocaleDateString('es-DO')+' '+d.toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit'});
    return {det:{c606:j.c606,c607:j.c607,loaded:true,busy:false},nota:`Detalle de NALA recuperado (traído el ${f}). Pulsa «Traer el detalle NCF de NALA» para actualizarlo.`}; }catch(e){ return null; }
}
async function loadDetail(){
  if(DET.busy) return; if(!RNC){ msg('Elige una empresa primero.'); return; }
  DET.busy=true; msg('Trayendo el detalle de NALA mes a mes…'); const out={c606:[],c607:[]}; let fail=0;
  for(let m=1;m<=12;m++){
    try{
      const get=()=>fetch(`${API}?rnc=${encodeURIComponent(RNC)}&periodo=${ANIO}${String(m).padStart(2,'0')}&tipo=cami-nala`,{headers:authH(token())});
      let r=await get(); if(r.status===401&&await requestRefresh()) r=await get();
      if(r.status===403){ msg('Tu usuario no tiene acceso al detalle de CAMI; se muestran solo los totales.'); DET.busy=false; return; }
      if(!r.ok){ fail++; continue; }
      const j=await r.json(); if(!j.client) { msg('Esta empresa no está registrada en NALA.'); DET.busy=false; return; }
      for(const fmt of ['606','607']){ const x=j.formatos&&j.formatos[fmt]; if(!x||!x.aprobados) continue;
        const rows=(x.rows||[]).map(rw=>{ const o={}; (x.headers||[]).forEach(h=>{ o[h]=rw[h]==null?'':rw[h]; }); return o; });
        try{ out['c'+fmt].push(...parseComprobantes(rows,x.headers||[]).rows); }catch(e){ fail++; } }
    }catch(er){ fail++; }
  }
  DET={c606:out.c606,c607:out.c607,loaded:true,busy:false}; saveDet(); msg(`Detalle de NALA: ${out.c606.length} del 606 y ${out.c607.length} del 607${fail?` (${fail} mes(es) con error)`:''}.`); renderAllEx();
}
function wire(){
  const on=(id,fn,ev)=>{ const el=$(id); if(el) el.addEventListener(ev||'click',fn); };
  on('ex-gd',e=>onReport(e.target,'gd'),'change'); on('ex-tr',e=>onReport(e.target,'terc'),'change'); on('ex-tss',e=>onTss(e.target),'change');
  on('ex-det',loadDetail); on('ex-det2',loadDetail);
  on('ex-gd-x',()=>{ delete EF().gd; markDirty(); renderAllEx(); }); on('ex-tr-x',()=>{ delete EF().terc; markDirty(); renderAllEx(); });
  on('ex-tss-x',()=>{ if(confirm('¿Quitar toda la nómina cargada?')){ const e=EF(); e.tss=[]; e.tssFiles=[]; markDirty(); renderAllEx(); } });
}
/* ── Enlaza con la página ── */
window.EstimacionPdf={readSheet,parseComprobantes,isPdf,codeOf,num};
const _ra=window.renderAll, _rn=window.renderNala;
window.renderAll=function(){ _ra(); const r=restoreDet(); DET=r?r.det:{c606:[],c607:[],loaded:false,busy:false}; if(r) msg(r.nota); renderAllEx(); };
window.renderNala=function(){ _rn(); renderAllEx(); };
// Excel: agrega las hojas de la estimación a «Exportar Excel»
const _ex=window.exportEstimacion;
window.exportEstimacion=async function(){
  window.__exWb=null; const _w=XLSX&&XLSX.writeFile; 
  try{ await loadXlsxLib(); const orig=XLSX.writeFile; XLSX.writeFile=function(wb,name){ try{ addSheets(wb); }catch(e){ console.error(e); } XLSX.writeFile=orig; return orig.call(XLSX,wb,name); }; }catch(e){}
  return _ex.apply(this,arguments);
};
function addSheets(wb){
  const F=figures(),e=EF(),A=(rows,name)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),name);
  const mo=[['Mes','606 facturas','606 monto','606 ITBIS','607 facturas','607 monto','607 ITBIS']]; for(let m=1;m<=12;m++){ const a=F.mo.c[m],b=F.mo.v[m]; if(a.n||b.n) mo.push([MS[m],a.n,a.m,a.i,b.n,b.m,b.i]); } A(mo,'Mensual');
  if(e.tss.length) A([['Empleado','Cédula','Meses','Salario','Otras remuneraciones','Retribuciones','Total','ISR retenido'],...e.tss.map(x=>[x.nombre,x.doc,x.meses,x.salario,x.otras,x.retrib,r2(x.salario+x.otras+x.retrib),x.isr])],'Nómina TSS');
  A([['Concepto','Monto'],['Ingresos (607)',F.ventas],['Costo de ventas',F.costo],['Gastos de personal',F.nomina],['Otros gastos',F.otros],['Utilidad antes de ajustes',F.utilidad],['Renta neta imponible',F.renta],['ISR 27%',F.isr],['Anticipos meses 1-4',F.antA],['Anticipos meses 5-12',F.antB],['Créditos',F.cred],['Resultado (positivo = a pagar)',F.resultado],['Capital social',F.capital]],'IR-2 estimado');
}
window.EX_figures=figures; // para pruebas
renderAllEx();
})();
