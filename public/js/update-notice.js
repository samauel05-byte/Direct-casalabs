/* Aviso de nueva versión (módulos propios de Direct).
 * Pregunta cada 2 min (y al volver a la pestaña) qué versión está publicada (/api/version). Si cambió desde que se abrió esta página,
 * muestra arriba a la derecha «Aviso de nueva versión». Al pulsar «Actualizar» recarga la página: la sesión, la bóveda y los datos
 * viven en sessionStorage/localStorage y en el servidor, así que no se borra nada. Si hay cambios sin guardar, pide confirmar antes.
 * Dentro de un iframe no hace nada (lo muestra la página que lo contiene). */
(function () {
  'use strict';
  if (window.__directUpdateNotice) return;
  window.__directUpdateNotice = true;
  try { if (window.top !== window.self) return; } catch (_) { return; }   // iframe: que avise la página anfitriona

  var POLL_MS = 2 * 60 * 1000, REMIND_MS = 15 * 60 * 1000, MIN_GAP_MS = 20 * 1000;
  var baseline = null, lastCheck = 0, shownFor = null, dismissedAt = 0, box = null;

  function fetchVersion() {
    return fetch('/api/version', { cache: 'no-store', credentials: 'omit' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.v ? String(j.v) : null; })
      .catch(function () { return null; });   // sin red o el servidor no responde: se ignora y se vuelve a intentar
  }

  function css() {
    if (document.getElementById('dun-css')) return;
    var s = document.createElement('style'); s.id = 'dun-css';
    s.textContent = '#dun{position:fixed;top:14px;right:14px;z-index:2147483000;width:min(340px,calc(100vw - 28px));background:#12203a;color:#fff;border-radius:14px;box-shadow:0 14px 40px rgba(0,0,0,.35);padding:14px 16px 14px 14px;display:flex;gap:12px;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;animation:dunin .35s ease}'
      + '@keyframes dunin{from{transform:translateY(-12px);opacity:0}to{transform:none;opacity:1}}'
      + '#dun .dun-ico{flex:none;width:34px;height:34px;border-radius:50%;background:#2563eb;display:flex;align-items:center;justify-content:center}'
      + '#dun b{display:block;font-size:14.5px;margin-bottom:2px}#dun p{margin:0 0 10px;color:#c9d4ea;font-size:13px}'
      + '#dun .dun-btns{display:flex;gap:8px}#dun button{font:inherit;font-size:13px;font-weight:700;border:0;border-radius:9px;padding:8px 12px;cursor:pointer}'
      + '#dun .dun-go{background:#2563eb;color:#fff}#dun .dun-go:hover{background:#1d4ed8}#dun .dun-later{background:rgba(255,255,255,.1);color:#dbe5f7}#dun .dun-later:hover{background:rgba(255,255,255,.18)}'
      + '#dun button:focus-visible{outline:2px solid #93c5fd;outline-offset:2px}@media (prefers-reduced-motion:reduce){#dun{animation:none}}';
    (document.head || document.documentElement).appendChild(s);
  }

  function unsavedWarning() {
    try { if (typeof window.directHasUnsaved === 'function' && window.directHasUnsaved()) return true; } catch (_) { /* ignorar */ }
    try { if (window.NALA && window.NALA.dirty) return true; } catch (_) { /* ignorar */ }
    return false;
  }

  // Antes de recargar, las pantallas con guardado propio (p. ej. Estimación Fiscal) pueden guardar lo pendiente:
  // escuchan «direct:before-update» y llaman detail.wait(promesa); la promesa resuelve false si NO se pudo guardar.
  // Se espera hasta 6 s; si algo no se guardó se pregunta antes de recargar.
  function apply() {
    if (unsavedWarning() && !window.confirm('Tienes cambios sin guardar en esta pantalla. Si actualizas ahora se pierden. ¿Actualizar de todos modos?')) return;
    var tasks = [];
    try { window.dispatchEvent(new CustomEvent('direct:before-update', { detail: { wait: function (p) { tasks.push(Promise.resolve(p).catch(function () { return false; })); } } })); } catch (_) { /* ignorar */ }
    if (!tasks.length) { window.location.reload(); return; }
    var timeout = new Promise(function (ok) { setTimeout(function () { ok([false]); }, 6000); });
    Promise.race([Promise.all(tasks), timeout]).then(function (res) {
      if (res.some(function (r) { return r === false; }) && !window.confirm('No se pudieron guardar tus últimos cambios. Si actualizas ahora se pierden. ¿Actualizar de todos modos?')) return;
      window.location.reload();
    });
  }

  function show(version) {
    css(); shownFor = version;
    if (box && box.parentNode) box.parentNode.removeChild(box);
    box = document.createElement('div'); box.id = 'dun'; box.setAttribute('role', 'alert');
    box.innerHTML = '<div class="dun-ico" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg></div>'
      + '<div><b>Aviso de nueva versión</b><p>Hay una actualización disponible. Al actualizar no se borra nada: tu sesión y tus datos se conservan.</p>'
      + '<div class="dun-btns"><button type="button" class="dun-go">Actualizar ahora</button><button type="button" class="dun-later">Más tarde</button></div></div>';
    box.querySelector('.dun-go').addEventListener('click', apply);
    box.querySelector('.dun-later').addEventListener('click', function () { dismissedAt = Date.now(); if (box && box.parentNode) box.parentNode.removeChild(box); box = null; });
    (document.body || document.documentElement).appendChild(box);
  }

  function check(force) {
    var now = Date.now();
    if (!force && now - lastCheck < MIN_GAP_MS) return;
    lastCheck = now;
    fetchVersion().then(function (v) {
      if (!v) return;
      if (baseline === null) { baseline = v; return; }
      if (v === baseline) return;
      if (box && shownFor === v) return;                                          // ya se está mostrando
      if (dismissedAt && shownFor === v && now - dismissedAt < REMIND_MS) return; // dijo «más tarde»: se recuerda a los 15 min
      show(v);
    });
  }

  function start() {
    check(true);
    setInterval(function () { if (!document.hidden) check(false); }, POLL_MS);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) check(false); });
    window.addEventListener('focus', function () { check(false); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.__directUpdateNotice = { check: check, apply: apply };
})();
