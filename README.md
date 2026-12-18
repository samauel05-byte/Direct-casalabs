# DIRECT — Plataforma contable multiempresa

Sistema para equipos contables que centraliza clientes, credenciales cifradas y herramientas de trabajo para los portales dominicanos.

> **Nota de mantenimiento:** este README y [`ABOUT.md`](ABOUT.md) se mantienen al día con cada cambio del repositorio. Si modificas funcionalidad, actualízalos en el mismo cambio.

## Modelo multiempresa

Hay dos niveles claramente separados:

1. **Empresa operadora (tenant):** por ejemplo, `Save` o `Contadores del Este`. Cada usuario inicia sesión dentro de una sola empresa operadora.
2. **Clientes:** son las empresas que atiende esa operadora. Sus credenciales, RNC, archivos y resultados pertenecen exclusivamente a su empresa operadora.

Los módulos Direct, CAMI, NALA, IR-2 y Estimación Fiscal son funciones comunes del producto: se habilitan para cada empresa operadora contratante, pero sus consultas siempre usan el tenant del usuario autenticado. Por eso Contadores del Este nunca puede ver datos de Save, aun cuando ambos utilicen exactamente los mismos módulos.

## URL de producción

**[https://app.casalabs.com.do](https://app.casalabs.com.do)**

---

## Portales soportados

Direct abre cada portal en una pestaña nueva. Según el portal, el acceso es de tres tipos:

- **Auto-login por relay:** el relay (Cloudflare Worker) sirve el portal y rellena y envía el formulario automáticamente.
- **Semi-automático:** el portal usa un proveedor de identidad externo que impide el auto-login; Direct abre el portal y guía el pegado de las credenciales paso a paso.
- **Abrir directo / solo abrir:** abre el portal (o formulario público) sin rellenar.

| Portal | Clave | Acceso |
|--------|-------|--------|
| DGII — Dirección General de Impuestos Internos | `dgii` | Auto-login por relay (incluye tarjeta de códigos) |
| TSS — Tesorería de la Seguridad Social | `tss` | Auto-login por relay (SUIR WebForms) |
| Ministerio de Trabajo (OVI) | `trabajo` | Auto-login por relay (SPA) |
| SISALRIL | `sirla` | Semi-automático (Keycloak, ver abajo) |
| Cardnet | `carnet` | Auto-login por relay |
| Azul | `azul` | Auto-login por relay |
| IDOPPRIL | `idoppril` | Auto-login por relay |
| ONAPI | `onapi` | Auto-login por relay |
| Formalízate | `formalizate` | Auto-login por relay |
| Cámara de Comercio (Firma digital) | `camara` | Formulario público por relay |
| Digisign — Facturación electrónica (`facturacion.digisign.do/login`, correo + contraseña) | `digisign` | Auto-login por relay de un clic si hay una sola credencial (`oneClick` en `INST`: sin credencial abre el formulario de guardado y entra al guardar); con varias, lista de empresas |
| Correo GD (Webmail) | `gdmail` | Abrir directo |
| Nexo — Gestor de pendientes (`https://nexo.casalabs.com.do/`) | `nexo` | Solo abre |
| Citrus — Pagos y servicios | `citrus` | Auto-login por relay |

**SISALRIL** inicia sesión con Keycloak en un dominio aparte (`idp.sisalril.gob.do`) que rechaza cualquier origen que no sea el suyo, por lo que el auto-login por relay no es posible. Direct ofrece un panel semi-automático de 2 pasos: copia el correo al abrir y la contraseña con un toque, para pegarlos en el portal real.

---

## El relay (Cloudflare Worker)

Los portales se abren a través de `portal-rd-relay.samauel05.workers.dev`, que:

- Sirve la página del portal y le inyecta el script de auto-login (credenciales solo en el hash de la URL, nunca al servidor del relay).
- El origen permitido por CORS del relay es `https://app.casalabs.com.do` (el dominio antiguo `direct-save.vercel.app` ya no se usa).
- Reescribe recursos y navegación para que el portal siga funcionando dentro del relay «como un sistema normal», sin extensiones de navegador.
- **Aísla la sesión de cada empresa por `flow`**: al abrir una segunda empresa del mismo portal, su sesión no hereda la de la primera (cookies con prefijo `serp_<flow>_`). Aplica tanto a los portales clásicos (DGII, etc.) como a los SPA (Ministerio de Trabajo, SISALRIL).
- Avisa a Direct el resultado del inicio de sesión por `postMessage`.
- **Token Digital de la DGII**: si la pantalla de la Oficina Virtual trae la casilla «Token Digital» (`tokenInput()`), el robot calcula el TOTP en la página (`totpCode`, RFC 6238, mismo formato que `public/js/totp.js`, incluidas las claves `serp:` calibradas) con `p.totp` (solo en el hash) y envía; sin `p.totp` deja el foco en la casilla y no envía. Mientras haya casilla de token no se escribe la tarjeta de códigos en ella. La DGII muestra el token en una **segunda pantalla** (Usuario de solo lectura + Clave + «Token Digital» + Continuar): tras enviar la primera pantalla, `waitAndRun` detecta esa casilla, la llena y pulsa Continuar **una sola vez** (guarda `serp-dgii-token-submit-<flujo>` en sessionStorage para no repetir envíos y evitar bloqueos de la cuenta).
- **Jalado automático 606/607 (solo DGII)**: cuando la Oficina Virtual se abre desde Estimación Fiscal con «Jalar de DGII» (el lanzamiento lleva `capture` en el hash), el relay inyecta un botón flotante «Traer 606/607 a SERP» que serializa las tablas de la pantalla (p. ej. «Consulta de Envíos») y las manda a la app por `postMessage`; la app las pasa a su importador con vista previa. Aislado tras esa bandera: no aparece en aperturas normales ni en otros portales.

- **Descargas:** toda respuesta con `Content-Disposition: attachment` (aunque venga como `text/html`, p. ej. el Excel de «Consulta de envíos» de la DGII) y toda respuesta que no sea HTML se devuelve en crudo, con su tipo y nombre de archivo y sin inyectar `<base>` ni scripts (`isAttachment` en `worker.js`; prueba en `tests/direct/worker.test.js`).

El relay se despliega automáticamente desde `main`.

---

## Seguridad

- **Permisos al día al recargar:** al restaurar una sesión guardada en la pestaña, Direct pide a `GET /api/auth/login` los permisos actuales (`syncPermissions` en `public/index.html`) y actualiza la sesión local. Así un módulo nuevo asignado a alguien (p. ej. Cobros) aparece al recargar, sin cerrar sesión; antes dependía de lo guardado al iniciar sesión.
- **Sesión compartida entre pestañas de módulos**: Direct (`broadcastSession`) publica `{token, sid}` en el `BroadcastChannel` `serp-session` al iniciar/renovar sesión y responde a `{type:'need'}` (renovando si el token vence en < 90 s). `public/serp-host.js` mantiene el último token (`__serpToken`, `sessionStorage.dtoken`) y expone `serpRequestToken()`; CAMI (`analisis.js`) lo usa tras un 401. El canal es de mismo origen y no incluye el refresh token.
- **Token Digital DGII (TOTP)**: `public/js/totp.js` implementa RFC 6238 con WebCrypto (HMAC-SHA1/256/512, 6–8 dígitos, periodo configurable; acepta clave base32 o enlace `otpauth://`). La clave se guarda en el campo `totp` del secreto cifrado de la credencial DGII (igual que `dgiiCodes`); el código se calcula sólo en el navegador. Nota de seguridad: guardar contraseña y segundo factor en la misma bóveda reduce la protección del 2FA al secreto de la bóveda; se acepta por conveniencia operativa del contador. Pruebas con los vectores de la RFC: `tests/direct/totp.test.js`. Si lo que se pega es un UUID (identificador del token, no la clave), el formulario lo avisa: con un UUID no se pueden generar códigos; hace falta el enlace `otpauth://` del QR. Para tokens con UUID existe la **calibración** (`TOTP.calibrate`): prueba modos de clave (`hexbytes`, `text`, `textup`, `textnd`, `textndup`) × SHA-1/256/512 × periodo 30/60 s contra un código real del celular (±2 pasos) y guarda la combinación como `serp:<modo>:<alg>:<periodo>:<dígitos>:<uuid>`.
- **KDF versionado de la bóveda**: la llave de usuario (contraseña → AES-GCM) se deriva con PBKDF2-SHA256. La sal guardada en `direct_profiles.user_key_salt` lleva su versión: `v2$<base64>` = 600.000 iteraciones; sin prefijo = legado (200.000). Al iniciar sesión con una sal legada, el cliente re-envuelve el **mismo** secreto de bóveda con una sal v2 (verifica que abre) y lo envía con `PATCH /api/auth/login` (`prevSalt` como compare-and-swap; sólo el propio usuario). La derivación del secreto aleatorio de 32 bytes hacia `masterKey` (`deriveKeyFromBytes`, 200.000) **no cambia**: cambiarla invalidaría todas las credenciales guardadas. Pruebas: `tests/direct/kdf*.test.js`.
```
Contraseña del usuario (solo en memoria del navegador)
        │
        ▼ PBKDF2 · SHA-256 · 200 000 iteraciones + salt personal
        │
        ▼ Clave de usuario (desencripta la clave de bóveda)
        │
        ▼ Secreto de bóveda (bytes aleatorios, en memoria únicamente)
        │
        ▼ PBKDF2 · SHA-256 · 200 000 iteraciones + vaultSalt global
        │
        ▼ MasterKey AES-256-GCM
        │
        ├─ Cifra cada credencial antes de subirla al servidor
        └─ Descifra al abrirla — el servidor nunca ve texto plano
```

- El servidor **nunca** recibe credenciales en texto plano
- Todo el cifrado/descifrado ocurre en el navegador (Web Crypto API)
- El secreto de bóveda existe **solo en memoria de sesión**
- Cada usuario tiene su propio salt y su copia cifrada del secreto de bóveda
- Los nombres de empresa van cifrados: solo se descifran en el navegador
- **Aislamiento multiempresa**: clientes y credenciales se consultan con el tenant del perfil autenticado
- **Sesión única por usuario**: un nuevo inicio desde otro equipo bloquea automáticamente la sesión anterior
- **Renovación silenciosa de sesión**: el `access_token` dura 1 h; el navegador guarda el `refresh_token` solo en `sessionStorage` (vida de la pestaña) y lo canjea en `POST /api/auth/refresh`, que renueva contra Supabase **en el servidor** (la anon key no sale de ahí). La renovación es proactiva (unos minutos antes de vencer) y reactiva (al recibir un 401 se renueva y se reintenta la petición una vez antes de bloquear la bóveda). Respeta la sesión única: un navegador ya desplazado por otro no puede renovarse (se valida `X-Direct-Session` contra `direct_active_sessions`). El iframe de Estimación Fiscal solicita la renovación a la app padre y reintenta su guardado.
- **RLS sin acceso directo desde navegador**: las operaciones pasan por rutas autenticadas del servidor (rol de servicio)

---

## Módulos

**Verificar claves en lote (`DX.verifyKeys`, `public/js/direct-extras.js`):** solo DGII. Abre UNA ventana con el clic (para no ser bloqueada) y, por cada credencial, llama `autoLoginForm(..., win)` con `window.__serpEnteringCred` fijado; el relay informa `serp-login-result` (`ok`/`failed`) y el manejador de DX lo entrega a `DX.verifyHook`. Espera 60 s por empresa, pausa 3,5 s entre empresas, un intento por empresa sin reintentos; los toasts de «clave rechazada» se silencian mientras `DX.verifying`. El botón vive en la barra `#verify-bar` de la vista Empresas de la DGII.

**Edición de credenciales (`saveCompany`/`openCompanyModal`, `public/index.html`):** el portal sale de la credencial editada (`_coInst`), no de `activePortal` (que es `null` al abrir «Actualizar clave» desde el Inicio); el payload parte del texto descifrado previo (no pierde `rnc`, `cedula`, etc.); `apiRequest` no lanza con 403/400/500, así que `saveCompany` y los borrados exigen `ok === true` y usan el `updated_at` del servidor. `PUT /api/credentials/:id` lo pueden usar los usuarios con acceso a Direct solo para actualizar una credencial existente que ven (portal en `portals_direct`, id en `companies_direct` si hay empresas asignadas, mismo portal/categoría); crear, eliminar (`DELETE`) e importar (`POST /api/credentials`) siguen siendo solo del administrador. Pruebas: `tests/direct/credentials-put.test.js`.

**Buscador de Direct (`public/index.html`):** `buildHomeIndex` indexa las credenciales descifradas y, además, los clientes de `GET /api/clients` que no tienen credencial (`sinAcceso`, sin chips de acceso); la búsqueda por RNC compara solo dígitos. `renderHomeResults` sugiere RNC con distancia de edición ≤ 1 cuando no hay resultados (≥ 7 dígitos). La vista Empresas usa `data-digits` y el Panel de Nómina compara RNC sin guiones.

**NALA — B11 sin títulos:** `lib/nala/b11.js` `parse` ya no supone el orden Fecha, NCF, CK, Cédula, Nombre… cuando la primera fila con NCF trae la cédula justo antes (hojas del IR-17: Cédula, NCF, Base, 3 %, 18 %, Total, A pagar): `inferCols` deduce monto, retención, ITBIS, total y pago por su contenido. `splitLine` acepta también columnas separadas por espacios (texto copiado de un PDF). `parse` devuelve `warnings` (cédula/RNC con menos o más de 9/11 dígitos) y la importación los muestra en el aviso. La carga de archivos sigue aceptando solo .xlsx, .csv y .txt (un PDF hay que copiarlo y pegarlo).

**NALA — ITBIS del B11:** `b11.parse` usa el ITBIS de la hoja cuando existe (columna `itbis` o `18 %`), con la casilla «Calcular ITBIS» encendida o apagada; la casilla solo calcula `monto × 18 %` cuando la hoja no trae ITBIS (apagada y sin ITBIS → 0).

**Portales de entrada directa (Digisign):** con una sola credencial guardada el clic en la tarjeta entra directo por el relay (`oneClick`); la tarjeta muestra un menú de tres puntos (**⋯**) con **Editar credenciales**, que abre la lista de empresas para editar usuario y clave. Sin credenciales abre el formulario para guardar la primera.

**Eliminar usuarios:** `DELETE /api/users/:id` reasigna a quien elimina lo que el usuario creó (`direct_client_imports.uploaded_by`, `direct_clients.created_by`, `nala_batches.created_by`, `nala_documents.uploaded_by`, `nala_exports.created_by`, que son `RESTRICT` y antes impedían borrar la cuenta) y luego borra la cuenta de acceso. No permite eliminar la propia cuenta ni al administrador de la plataforma. Si el usuario tiene historial en NALA, la migración `202612120001_nala_events_actor_eliminado.sql` deja que el disparador de inmutabilidad acepte únicamente el cambio `actor → NULL` (FK `ON DELETE SET NULL`) y guarda quién era en `nala_events.details.actor_eliminado` (el correo, o el id si la cuenta ya no existe al momento de borrar). Prueba: `tests/direct/users-delete.test.js`.

**¿Olvidaste tu clave? (pantalla de entrada):** el enlace abre una ventana (`modal-forgot`) que hace `POST /api/auth/login` con `{forgot:true, username, note?}` (misma función que el inicio de sesión, para no sumar otra función serverless). El servidor valida el usuario, aplica límites (`forgot`: 5 por hora por conexión; `forgot-user`: 2 por hora por usuario) y manda un correo por el buzón corporativo a `DIRECT_ADMIN_EMAIL` (por omisión `info@casalabs.com.do`; admite varias direcciones separadas por coma). Responde igual exista o no el usuario. NO cambia la clave: la restablece un administrador en Usuarios → candado, que además rearma la bóveda cifrada con la contraseña (el servidor nunca la conoce). Prueba: `tests/direct/forgot-password.test.js`.

**Datos de contacto de usuarios:** columnas `direct_profiles.first_name`, `last_name`, `contact_email`, `phone` (migración `202612140001_usuarios_datos_contacto.sql`, ya aplicada). `lib/user-contact.js` (`parseContact`) las limpia y valida (correo con formato válido; teléfono de 7 a 30 caracteres con números, espacios y `+ - ( ) .`; vacío → `null`; lo que no viene no se toca) y la usan `POST /api/users` y `PUT /api/users/:id` (en el PUT se validan antes de cambiar la contraseña). `GET /api/users` las devuelve; la pantalla de Usuarios las pide en el modal y las muestra bajo el usuario. Prueba: `tests/direct/user-contact.test.js`.

**Recuperar la clave por correo (migración `202612140002_recuperar_clave.sql`, ya aplicada):** `POST /api/auth/login` (misma función serverless) con `{forgot:true, email}` → si el correo está en `direct_profiles.contact_email` de **una sola** persona, crea un token de un solo uso (`direct_password_resets`, solo su hash; vence en 30 min) y manda el enlace `/recuperar?t=…` por el buzón corporativo; la respuesta es siempre la misma (límites: 5/h por conexión y 3/h por correo). `{resetCheck:true, token}` comprueba el enlace y `{reset:true, token, password, pub, privIv, privCt, salt}` (`public/recuperar.html`) gasta el token de forma atómica, cambia la contraseña en Auth, cierra sesiones y deja `vault_pending=true` con la llave pública RSA y la privada cifrada con la contraseña nueva (`public/js/vault-recovery.js`: PBKDF2 600.000 + AES-GCM y RSA-OAEP 2048). El secreto de la bóveda nunca pasa por el servidor: un administrador con la bóveda abierta pulsa **Activar bóveda** (Usuarios) y su navegador cifra el secreto con la llave pública (`PUT /api/users/:id {vaultTransfer}`, solo si está pendiente). En el siguiente inicio de sesión (`vaultPending`/`recovery` en la respuesta del login) la persona lo recupera con su contraseña y `PATCH {finishRecovery:true}` guarda la envoltura normal. Hasta entonces entra sin bóveda y los portales con claves muestran un aviso. La rama por usuario (`{forgot:true, username}`) sigue avisando al administrador por correo (`DIRECT_ADMIN_EMAIL`, por omisión info@casalabs.com.do). Pruebas: `tests/direct/password-reset.test.js`, `tests/direct/vault-recovery.test.js`, `tests/direct/forgot-password.test.js`.

**Cuatro buzones de correo (Cobros):** `ROUTE`/`accountFor(kind)` en `lib/cobros/messaging.js` reparte los envíos. **info@casalabs.com.do** solo **recibe**: ahí llegan las respuestas de futuros clientes (`INFO_IMAP_USER`/`INFO_IMAP_PASS` + `MAIL_IMAP_HOST`; es el buzón que lee `scanInbox`; sin él se usa el IMAP de Cobros). **no-reply@casalabs.com.do** (`NOREPLY_SMTP_USER`/`PASS`) envía las **promociones**, los avisos de cobro, recordatorios y **recibos de pago**; nadie lo lee, así que las promociones llevan «Responder a» **info@** y los avisos de cobro y recibos «Responder a» **administracion@**. **administracion@casalabs.com.do** (`ADMINISTRACION_SMTP_USER`/`PASS`; también vale `FACTURAS_*`) envía las **facturas** y todo lo administrativo (avisos internos de los planes, kind `plan`). **ventas@casalabs.com.do** (`VENTAS_SMTP_USER`/`PASS`) es de Samuel: **cotizaciones** y las respuestas a prospectos de la pestaña Respuestas (kind `reply`, con el enlace de prueba). Todos usan el mismo servidor SMTP de Direct (`MAIL_SMTP_HOST`). Si la cuenta de un tipo aún no está configurada, ese correo sale por la cuenta de Cobros (`COBROS_SMTP_USER`/`PASS`; no se deja de enviar) y el Resumen de Cobros lo advierte en amarillo mostrando de qué dirección sale cada tipo y dónde se reciben las respuestas (`providers().senders` e `inbox`: solo direcciones, nunca claves). Las direcciones esperadas se cambian con `ADMINISTRACION_FROM_EXPECTED`, `NOREPLY_FROM_EXPECTED`, `VENTAS_FROM_EXPECTED` e `INFO_ADDRESS`. La posición de lectura del buzón se guarda por buzón (`cobros_inbox_state`, clave `inbox-info`). Los avisos de plan a clientes siguen yendo a `plan.notify_email` (por omisión `info@casalabs.com.do`). Prueba en `tests/cobros/unit.test.js`.
**Omitir recientes:** `sendCampaign` con lista de correos consulta `cobros_log` (`kind='promo'`, `status='sent'`, últimos `RECENT_PROMO_DAYS` = 7 días) y salta a esos destinatarios salvo que el cuerpo traiga `skipRecent: false` (la casilla `#skip-recent`, marcada por omisión). `skipped.recent` cuenta los omitidos; si todos se omiten responde 200 sin enviar ni crear campaña.
**Progreso y freno:** la pantalla envía la lista en tandas de 12 (`CH`; máximo 150 por corrida, `RUN_MAX`) llamando a `campaigns/send` con `campaign_id` para continuar la misma campaña (los contadores se suman) y dibuja la barra (`#send-bar`). Si toda una tanda falla con un error de buzón (`MAILBOX_BLOCKED_RE`: «outbound mail disabled», «sender address rejected», límites, autenticación…), `sendCampaign` responde `blocked` y deja el resto en `pending`. `POST campaigns/:id/delete` (`deleteCampaign`) elimina una campaña y sus envíos fallidos.
**Envío por tandas con límite de tiempo:** `sendCampaign` envía en grupos de `CONCURRENCY` y deja de lanzar tandas a los `SEND_BUDGET_MS` (40 s; la función de Vercel muere a los 60 s). Lo no enviado (más los que pasan del tope de `MAX_RECIPIENTS`) vuelve en `pending` y la pantalla lo deja en la lista para continuar con otro clic. Sin esto, una lista de 150 correos (~0,5 s cada uno) daba «Error 504» y dejaba la campaña en `sending`.
**Cola de correos sueltos (`cobros_outbox`):** tabla (`to_email`, `to_name`, `subject`, `body`, `sender` ventas|noreply|administracion, `campaign_id`, `status` queued|sending|sent|failed|skipped; migración `202612150002_cobros_outbox.sql`, RLS cerrada). `runOutbox` (lib/cobros/api.js) la procesa en la pasada del cron `slot=inbox` (cada ~10 min, antes de leer la bandeja): «reclama» cada fila (`queued`→`sending`) para no duplicar, omite a quien esté en `cobros_optouts`, añade el pie de baja y las cabeceras `List-Unsubscribe`, y envía con `dispatch({ kind:'promo', via })` — `via` elige el buzón (`ventas`→`quote`=ventas@, sin «Responder a», así que las respuestas llegan a ventas@) mientras el historial lo registra como `promo`. Si hay `campaign_id` suma los contadores de esa campaña. Prueba en `tests/cobros/outbox.test.js`.
**Ofertas de las promociones automáticas:** `L.OFFERS` = `general` (páginas web y sistemas), `topografia` (ToPo-CaSa), `nexo` (seguimiento de pendientes para equipos) y `direct` (bóveda de credenciales con acceso a portales sin extensiones, flujo 606/607 y herramientas contables, dirigida a contadores). Cada oferta tiene 3 versiones de asunto y mensaje (se elige una estable por correo), sin precios ni funciones inventadas, y la validación `L.OFFERS.includes(b.offer)` está en `sendCampaign`/`previewCampaign`. Pruebas en `tests/cobros/unit.test.js`.
**Grupos guardados (Promociones):** tabla `cobros_groups` (`tenant_id`, `name` único sin distinguir mayúsculas, `emails` jsonb `[{email,name}]`; migración `202612150001_cobros_grupos.sql`, RLS cerrada). API en `lib/cobros/api.js`: `GET groups`, `POST groups` (crea o reemplaza por nombre; máx. 2000 correos, se limpian repetidos e inválidos), `POST groups/:id/delete` y `POST groups/from-campaign` (arma el grupo con los destinatarios de `cobros_log` de una campaña ya enviada). En la pantalla, elegir un grupo en *Audiencia* carga sus correos en la lista (editable) y se envía como cualquier lista (hasta 150 por envío, bajas respetadas). Prueba en `tests/cobros/groups.test.js`.
**Probar buzones:** el botón «Probar buzones» del Resumen llama a `POST /api/cobros?route=mailboxes/test` (`testMailboxes` en `lib/cobros/api.js`): envía un correo de prueba por cada cuenta de envío (kinds `factura`, `promo`, `quote`) al correo indicado y hace un inicio de sesión IMAP (`probe` en `lib/cobros/inbox.js`) en el buzón de entrada; devuelve el resultado por buzón, sin claves; si un envío falla añade `diag` (usuario, servidor, puerto, largo de la clave y si lleva espacios/comillas en los extremos). `lib/mail.js` (`first`) recorta espacios y saltos de línea de todas las variables de correo.

**NALA — revertir aprobación:** `POST invoices/:id/revert` ya no exige `reason` (sin motivo se registra «Reabierta para editar»); la UI solo pide confirmar. Excluir y reubicar siguen exigiendo motivo.
**NALA — revertir en lote:** `POST /api/nala/invoices/revert-bulk` (`revertBulk` en `lib/nala/api/invoices.js`, permiso `revert`, `{ids, reason?}`, máx. 100 por llamada) llama a `revert` por cada id: devuelve `reverted` y `skipped` (con el motivo, p. ej. exportación enviada/aceptada por la DGII o «Sólo se revierten comprobantes aprobados»). En la lista (`public/nala/js/views-audit.js`) las filas aprobadas llevan casilla (`data-st="approved"`; las de cotejo verde `data-st="green"` siguen para «Aprobar seleccionadas»), `#sel-approved` marca todas las aprobadas y `#bulk-revert` revierte por tandas de 25 con avance en el botón. Prueba en `tests/nala/unit.test.js`.

**NALA — errores de la DGII → factura:** `views-export.js` expone `NALA.dgiiErrors` (`parse`/`match`): extrae del texto pegado pares `RNC-NCF`, NCF sueltos y números de línea, los cruza con `snapshot.lines` del archivo exportado (columnas `ncf` y `rnc_cedula`, `line_no`) y enlaza cada coincidencia a `#/auditoria/<invoice_id>`; también sugiere la acción de `DGII_ALERTS` según el texto. También se abre desde el botón «Errores de la DGII» de la lista de exportaciones (`dgiiErrorsModal`: elige el archivo, carga su `snapshot` con `GET exports/:id` y reutiliza el mismo cuadro). Pruebas: `tests/direct/nala-dgii-errors.test.js`.

**NALA — edición rápida desde la lista de Auditoría:** el botón **«✎ Editar»/«✎ Corregir»** aparece en toda factura editable (no solo en las que tienen observaciones) y abre el panel en línea con los campos importantes siempre visibles —606: tipo de bien/servicio (tipo de gasto), monto en servicios, monto en bienes e ITBIS; 607: tipo de ingreso, monto facturado e ITBIS— más los campos señalados; lo demás se edita en «Abrir detalle». **IR-17/B11 por archivo:** el botón «+ B11» del lote 606 también acepta subir el Excel (`.xlsx`, `.csv` o `.txt`; `POST batches/:id/b11` con `file_base64`/`file_name`, máx. 4 MB), que se lee con `b11.workbookToText` (primera hoja visible, primeras 12 columnas) igual que si se pegara.

**NALA — comisiones bancarias:** la regla de listados del `PROMPT` (`extractor.js`) fija `forma_pago_codigo = "02"` para comisiones/cargos de bancos y procesadores; `validate.js` sigue exigiendo la forma de pago (obligatoria en el 606) cuando falta en cualquier otra factura.

**NALA — barra de sombreado:** `paintShade` (`views-audit.js`) muestra por formato `Subtotal · ITBIS · Propina legal (suma de `fields.propina`, solo si hay) · Total`, donde Total = Σ`subtotal_dop` + Σ`itbis_dop` (no usa `total_dop`, para no incluir la propina).

**NALA — columna «Forma de pago» en la lista:** `fpText`/`fpCell` en `views-audit.js` (celda `data-c="fp"`, entre «Total» y «Estado»; `cols` pasó a 12 + extras). 606: `fields.forma_pago` con el catálogo `catalogs.formaPago`; 607: las casillas `pago_*` con monto distinto de cero (una = su nombre; varias = «Mixto (A + B)»). Se refresca en la edición en línea.

**NALA — cambio de empresa en Auditoría:** `NALA.setScope` (`public/nala/js/app.js`) ahora, en `#/auditoria` y `#/lotes`, elimina de la URL los parámetros `batch`, `client`, `period` y `format` al cambiar el filtro de arriba (conserva `status`, `has`, `q`); antes `listQuery` usaba `params.client ?? s.client` y el `client` fijado por las pestañas 606/607 ganaba sobre la empresa elegida.

**NALA — orden manual de filas:** columna `nala_invoices.sort_pos` (migración `202611160001_nala_sort_pos.sql`, ya aplicada). `cmpRows` (`lib/nala/api/invoices.js`) ordena la lista: documento → `page_from` → `page_to` → `sort_pos` (las que tienen posición, primero) → número final de `extraction_key` (orden de lectura) → fecha → id. `POST /api/nala/invoices/:id/move` `{dir:'up'|'down'}` (permiso `edit`, `moveRow`) numera las filas de la misma página (documento + página) y intercambia dos; queda en el historial. UI: botones `data-mv` ▲ ▼ en la primera columna de la lista de un lote. Pruebas: `tests/nala/order.test.js`. Nota: la unicidad de NCF aprobados (`nala_invoices_approved_unique`) sigue vigente; cambiar NCF para reordenar ya no es necesario.

**CAMI — notas de crédito por tipo de comprobante:** la fila `byNcf['04']` (B04/E34) de «Compras por tipo de comprobante» usa `itbis` como cifra (con «−») y el subtotal como texto auxiliar; el «Total compras facturadas (neto de notas de crédito)» sigue calculándose con el monto.

**CAMI — notas de crédito por forma de pago (v2):** en `process606` (`itbis-web.html`) `p._pagoKey = ncfCode==='04' ? 'creditNote' : compraPagoKey(...)`: todo B04/E34 se acumula en `byPago.creditNote` sin importar la forma de pago del 606 (y por tanto sale de las demás filas). 
**CAMI — notas de crédito por forma de pago:** en `public/cami/itbis-web.html` (cuadre del IT-1, «Compras por forma de pago»), la fila `creditNote` usa `byPago.creditNote.itbis` como cifra (con «−» si es negativo) y deja el subtotal como texto auxiliar; el resto de las filas no cambia.

**NALA — numeración de filas:** la columna `#` de la lista de Auditoría muestra siempre `n + 1` (consecutivo en el lote); solo se muestra el número (la página del archivo va en el `title` de la celda, `byPage` en `views-audit.js`). Ya no se muestra la nota de «páginas que no aparecen».

**NALA — filtro de NCF raro:** `GET /api/nala/invoices?has=ncf` se filtra en `list()` por `issues` que contengan `NCF_INVALIDO`, `NCF_FALTANTE`, `NCF_NO_ADMITIDO`, `NCF_19_POSICIONES` o `NCF_MODIFICADO_INVALIDO`; opción «NCF con formato raro» en `#f-has`.

**NALA — listas de NCF (606):** el `PROMPT` de `lib/nala/extractor.js` incluye la regla «LISTADOS DE COMPROBANTES DE UN PROVEEDOR» (una entrada por fila: `ncf`, `fecha_emision` de la fila, `total`=`subtotal`=Monto, `itbis` null, `emisor` del título/pie/manuscrito, receptor null, se ignora la numeración manuscrita del margen) y `max_tokens` sube a 16000 para listas largas. La clave de OpenAI y su lectura no cambian.
**NALA — lectura compacta en el reintento:** en `lib/nala/pipeline.js`, `extract` usa `extractor.extractCompact` cuando el intento anterior terminó por tiempo (`job.last_error` ~ «aborted/timeout» y `job.attempts` > 1; el reclamo `nala_claim_jobs` conserva `last_error` y suma el intento). `extractCompact` (`lib/nala/extractor.js`) pide `filas`: una cadena `NCF|FECHA|MONEDA|SUBTOTAL|ITBIS|TOTAL|RNC_EMISOR|NOMBRE_EMISOR|PAGINA` por comprobante (`max_tokens` 8000, esquema `comprobantes_compactos`) y `compactToInvoices` las convierte en la misma estructura (606: `monto_servicios` = subtotal, que `toFields` arrastra a bienes; `tipo_bienes_servicios` queda por confirmar; `lectura_compacta: true`; `fixIsoDate` corrige fechas AAAA-DD-MM como «2026-13-11» o las deja vacías, porque una fecha imposible rompía el guardado). Antes una página de ~25 filas como JSON completo tardaba >45 s y el trabajo fallaba tras 3 intentos. Prueba en `tests/nala/unit.test.js`.
**NALA — conteo de filas y segunda lectura:** `RESPONSE_SCHEMA` (lib/nala/extractor.js) pide `filas_con_ncf_visibles` antes de `facturas` (el modelo cuenta los NCF visibles y luego devuelve tantos). En `extract`, si el conteo es ≥ 3 y `facturas.length < ceil(0,9 × conteo)`, se repite la llamada con un aviso («hay N filas… devuelve EXACTAMENTE N») y se usa la segunda respuesta solo si trae más comprobantes; si la segunda falla se conserva la primera. Prueba en `tests/nala/unit.test.js`.
**NALA — listas de NCF de bancos, monto como base:** el `PROMPT` pide además `monto_servicios` = Monto de la fila, `tipo_bienes_servicios_sugerido` = «07» (gastos financieros) y, si la fila es US$, `moneda_simbolo` «US$» sin convertir. `toFields` (606) añade una red de seguridad: si ambas casillas llegan vacías pero `subtotal` = `total` y no hay ITBIS, `monto_bienes` = el monto impreso (las compras se arrastran siempre por bienes). Una factura con ITBIS impreso y sin clasificar sigue dejando la base en blanco. Prueba en `tests/nala/unit.test.js`.

**NALA — visor (corrección):** el temporizador de `mountViewer` ya no llama a `loadingTask.destroy()` (destruía el worker compartido de pdf.js → `sendWithPromise` nulo); solo abandona la carga por rangos y reintenta con `disableRange/disableStream`.

**NALA — nombre de la contraparte:** `POST /api/nala/invoices/:id/counterpart-name` (`renameCounterpart`, permiso `edit`, `{ name, version }`) cambia solo `emisor_nombre` (606) / `receptor_nombre` (607) y `counterpart_name` en cualquier estado sin cambiar el estado; lo marca como corregido y lo registra como evento `saved`. UI: botón `#rename-cp` en el detalle cuando el formulario está bloqueado. **Visor de PDF:** `mountViewer` abre por rangos (15 s) y reintenta con `disableRange/disableStream` (90 s); si falla muestra el error.

**NALA — edición en línea:** `buildEditor` (`views-audit.js`) muestra siempre `emisor_nombre` (606) / `receptor_nombre` (607) además de los campos señalados y los de tipo/montos/ITBIS.

**NALA — eliminar desde la lista:** `delBtn` en `reviewCell` (`views-audit.js`) añade «🗑 Eliminar» (`POST invoices/:id/exclude` con motivo; aprobadas requieren `revert`) o «Restaurar» (`POST invoices/:id/restore`) por fila, con un único manejador delegado (`root._rowAct`). Es exclusión reversible (los eventos de auditoría referencian la factura con `on delete restrict`), no borrado físico.

**NALA — visor ↔ formulario:** `mountViewer(el, documentId, startPage, onPage)` llama a `onPage(página)` al usar ◀ ▶; el espacio de trabajo busca en `NALA.cache.auditList.pages` (`{id, doc, from, to}`) la factura del mismo documento que cubre esa página y navega a ella.

**NALA — 607 desde «Nuevo lote»:** `POST /api/nala/invoices/import-ventas607` (`importVentas607ForPeriod`, permiso `upload`; body `client_id`, `period`, `text`/archivo, `tipo_ingreso`, `forma_pago`) busca el último lote 607 del período o lo crea y reutiliza `importVentas607Into`; devuelve `batch_id`. En la UI, botón `#xl` de `uploadForm` (607 → ventas; 606 → IR-17/B11 con `invoices/import-b11`). Dentro de un lote, la lista de Auditoría pide también `excluded` (`views-audit.js › listQuery`).

**NALA — ventas 607 desde Excel / reportes:** `lib/nala/ventas607.js` (`parse`, `workbookToText` con SheetJS para .xls/.xlsx) + `POST /api/nala/batches/:id/ventas607` (`invoices.importVentas607`, lotes 607; `{text|file_base64,file_name, tipo_ingreso, forma_pago}`): reconoce columnas por encabezado (NCF, RNC/Cédula, Nombre/Cliente, Fecha incl. `aaaammdd`, Importe/Ventas sin impuestos, ITBIS/Impuesto, Total, Tipo de cobro), crea `nala_invoices` 607 `pending_review` con `extraction_meta.source='excel_607'` y no duplica NCF. UI: `NALA.openVentas607` y botón «+ Ventas (Excel)». El prompt de `lib/nala/extractor.js` incluye la regla «LISTADOS DE VENTAS» (una entrada por fila de un reporte de ventas en imagen/PDF).

**NALA — `ITBIS_RETENIDO_EXCEDE` pasa de `critical` a `warning`** (lib/nala/validate.js): ya no bloquea aprobar/exportar; se acepta como advertencia en la exportación.

**NALA — tema oscuro, exportar y retenciones 607:** `.shade-bar` usa `var(--surface)`/`var(--text)` (antes `--card`, inexistente → blanca en oscuro). `ROLE_PERMISSIONS` en `lib/nala/context.js`: `auditor` y `lectura` incluyen `export`. `FORMA_PAGO_607_DIFERENCIA` (lib/nala/validate.js): si hay `itbis_retenido`/`isr_retenido`, se compara contra total − retenciones (cuadra → sin aviso; no cuadra → `warning`); sin retenciones sigue siendo `critical`.

**NALA — ITBIS y propina libres:** se eliminaron las advertencias `ITBIS_TASA` (ITBIS > 18 % del monto) y `PROPINA_DIFERENTE` (propina ≠ 10 %) de `lib/nala/validate.js`. Ya no se avisa ni se bloquea por esos montos; sigue la conciliación del total (`DIFERENCIA_TOTAL`) y las demás reglas de ITBIS (retenido/costo no pueden exceder el facturado).

**NALA — Consulta RNC: empresa ya existente y cambio de responsable sin borrar nada:** `GET /api/nala/rnc/:id` devuelve ahora `registered` (`{id, legal_name, assigned_to[], mine, limited}`) cuando ese RNC/cédula ya es una empresa del tenant, **aunque no sea de quien consulta** (antes se veía «no registrada» y se ofrecía duplicarla; ahora no se ofrece «Registrar»). La tarjeta «Esta empresa ya está en NALA» dice quién la trabaja y permite `POST /api/nala/clients/:id/assign` `{mode: 'move'|'add', to_user_id?}` (`core.assignClient`): quien tiene empresas asignadas (p. ej. Elizabeth) puede **«Pasármela a mí»** o **«Agregármela»**; pasarla a otra persona exige `team_manage`. Solo cambia `nala_member_clients` (se registra `client_reassigned`/`client_shared`): lotes, comprobantes, exportaciones y archivos no se tocan. No aplica a administradores ni a quien ve todas las empresas. Si no hay ningún botón aplicable (quien consulta ve todas las empresas y no existe nadie con «empresas asignadas»), la tarjeta lo explica. `POST /api/nala/clients` acepta `from_rnc: true` (permiso `rnc` en vez de `clients_manage`) y, si quien registra ve solo sus empresas, la asigna a esa persona en `nala_member_clients`.

**Relay — casilla del token por contexto:** si `tokenInput()` no la reconoce, `tokenInputLoose()` toma una casilla visible y vacía dentro de un bloque con ≤2 casillas cuyo texto menciona «token» o «código de seguridad». Ojo: el script del relay vive en una plantilla de JS, las regex deben escribirse con `\\s` (si no, el navegador recibe `s`).

**CAMI — análisis guardado y ajustes manuales:** `analisis.js` captura `STATE['607']` completo (incluye `overrides` y `gravOverrides`); `restore` los pasa de nuevo a `process607` y el autoguardado se engancha también a `setTipo607`, `setGravado607`, `addScannedTo607`, `applyDgiiAdjust` y `clearDgiiAdjust` (las casillas sin `id` no disparaban `onEdit`). Prueba: `tests/cami/gravado-guardado.test.js`. Pendiente: el ajuste «no admitido por la DGII» del 606 (`dgiiAdj`) se recalcula al restaurar y no se conserva.

**CAMI — gravado manual (607):** `process607(rows, overrides, gravOverrides)` recibe un 3.er mapa índice → monto gravado; con `ITBIS>0` fija `_gravado`, `_tasa = ITBIS ÷ gravado` (ajustada a 18/16/10/9/8 si |dif| < 0,6) y `_exento = máx(base − gravado, 0)`, con `base` calculada igual que en el tipo manual. `setGravado607(i, valor)` y la columna «Monto gravado» de `#tipo-tb`; `facturas[]` expone `grav`, `exento`, `gravManual`. Prueba: `tests/cami/gravado-manual.test.js`.

**CAMI — monedas del escaneo:** `currency()` en `lib/cami-escaneo.js` mapea DOLLAR/US$ → USD, EURO/€ y también «OTROS» → EUR, PESOS/RD$ → DOP; sin pista se asume DOP.

**CAMI — tamaño del modal de revisión:** `SCAN_UI` (`zoom` 0,6–2 con `style.zoom` sobre `#scan-body`, `full` = pantalla completa) con `applyScanUI()`; se guarda en `localStorage['cami-scan-ui']`.

**NALA — ventas 607 desde Excel (lib/nala/ventas607.js):** `HEADERS` reconoce más variantes (e-NCF, «Número de comprobante», Razón social, Valor/Monto facturado) y una clave `ret` que ignora «ITBIS retenido»; si ninguna fila de las primeras 30 es un encabezado válido, `inferColumns()` deduce las columnas por contenido (NCF, fecha, RNC, nombre, importe = columna numérica de mayor mediana, ITBIS = la que ≈ 18/16/10/9/8 % del importe) y empieza en la primera fila con NCF. `date(v, period)` resuelve dd/mm vs mm/dd con el período del lote (los reportes de la DGII traen mm/dd). Pruebas en `tests/nala/unit.test.js`.

**NALA — quitar un archivo del lote:** `DELETE /api/nala/documents/:id` → `batches.removeDocument` (lib/nala/api/batches.js; permiso `reprocess`, mismo alcance por empresa que el lote): se niega con 409 si el archivo es un ZIP con hijos o si algún comprobante está en `nala_export_lines`; registra el evento `document_removed` (nombre, sha256, NCF) en el lote, borra el original del almacenamiento, sus `nala_invoices` y el `nala_documents` (los trabajos caen en cascada) y refresca el resumen. Botón «Quitar» en `views-batches.js`. Prueba: `tests/nala/remove-document.test.js` (base en memoria).

**CAMI — formato compacto de la IA:** `lib/cami-escaneo.js` pide `filas: string[]` con 9 campos separados por `|` (`NCF|FECHA|TOTAL_FACTURADO|MAS_ITBIS|TOTAL_PAGADO|CONDICIONES|MONEDA|NOTA|FACTURA`) y `parseLines()` los vuelve objetos antes de `normalize()`; `max_tokens` 4000. Un objeto JSON por fila excedía los 50 s por página (504).

**CAMI — escaneo por página:** `scanB02` envía UNA imagen por petición (2 en paralelo, 1 reintento ante 5xx/429, progreso en `#loader .loader-txt`) para no pasar los 60 s de la función; `lib/cami-escaneo.js` corta la llamada a la IA a los 50 s (`AbortController` → 504 con mensaje claro) y el esquema pidió menos campos (sin subtotal ni descuento) para acortar la respuesta. Las páginas que fallan se avisan y se conservan las leídas.

**CAMI — PDF de ventas multimoneda:** `handleFile` (itbis-web.html) revisa el texto del PDF (`pdfTextSample`): si no tiene texto (escaneado) o parece un reporte de ventas (`looksLikeSalesReport`: «reporte de ventas», «total facturado», «más ITBIS», «total pagado») lo manda a `scanB02` como 607 (desde la carga del 606 también, con aviso). `pdfToImages` renderiza hasta 12 páginas a JPEG y se envían en lotes de 3. `moneda` por sección (USD/EUR/DOP) y una tasa por moneda extranjera en el modal; todo se convierte a RD$ antes de `process607`.

**CAMI — escaneo de reporte B02:** `lib/cami-escaneo.js` (ruta `POST /api/ir2/resumen` con `tipo:'cami-escaneo'`, permiso `access_cami`/admin, límite 20 por 15 min por usuario, máx. 6 archivos / ~3,8 MB). Usa la misma IA que NALA (`OPENAI_API_KEY`, `NALA_OPENAI_MODEL`; la llave no sale del servidor) solo para **transcribir** la tabla (esquema estricto); `normalize()` valida NCF (`B02\d{8}` / `E32\d{10}`), fecha, base + ITBIS = total pagado (±0,02), ITBIS ≈ 18 %, NCF repetido y devoluciones. En el cliente (`itbis-web.html`: `scanB02`, `renderScanModal`, `addScannedTo607`) las fotos se reducen a ≤1900 px JPEG, se revisan en un modal y se agregan al 607 (`process607`) con la tasa USD→RD$ si hace falta. Pruebas: `tests/cami/escaneo.test.js`.

**CAMI — propina legal en el 607 (restaurantes):** `process607` lee `Monto Propina Legal` (alias `propina_legal` en `AL607`); si monto + ITBIS + propina = suma de formas de pago, la propina se marca como incluida (`_payPropina`) y `paymentSummary` queda sin propina (`propinaIncluida` guarda el total). Así `getCardConsolidation` compara el 607 con el reporte de la tarjeta (retención ÷ 2 % → base; ×18 % → ITBIS) sobre la misma base. Prueba: `tests/cami/restaurante-propina.test.js` (Playwright). Caso de referencia: ALMA 6 agosto 2026 (análisis de Marcela).

**CAMI — Azul (PDF «Estado de Cuenta por Cierre»):** `azulCertification(lines)` toma de la fila final del «Resumen Mensual de Facturación y Certificación de Retención de ITBIS» los dos importes (ITBIS reportado, ITBIS retenido); `processCardReport` entra en `modoReporte` cuando el reporte trae ITBIS: base = ventas − ITBIS reportado, `itbisTarjeta` = reportado, retención acreditable = retenido certificado. Sin ITBIS en el reporte (CardNET) se mantiene retención ÷ 2 % × 18 %. Antes se tomaba el total de ventas como «retención» (RD$ 926 037,21 ÷ 2 % → 46 M).

**CAMI — Excel del 606 con el ajuste:** `exportXLS('606')` añade al resumen el crédito ajustado, `dgiiAdj.total` y el crédito original, una hoja «Ajuste DGII» (facturas excluidas) y, en «Datos», las columnas «ITBIS por adelantar (ajustado)» y «Estado DGII» (alineadas con `revision[i]`). Sin ajuste el archivo es idéntico al anterior.

**CAMI — ajuste «no admitido por la DGII»:** `applyDgiiAdjust(opt)`/`clearDgiiAdjust()` (itbis-web.html) restan de `STATE['606'].summary` (`totAdel`, `credServ`, `credBien`) el ITBIS por adelantar de las facturas elegidas (`revision[].adel` y su parte de servicios `cs`), guardan el original en `dgiiAdj.orig` y ponen `summary.itbisNoAdmitido`. El IT-1 (`updateIT1`) y su exportación leen el crédito ya ajustado y muestran una fila informativa; el cuadre compara contra el crédito original. No persiste al recargar el 606.

**CAMI — reportes de tarjeta (607):** `public/cami/itbis-web.html`: cada tarjeta (`cardnet`/`azul`) tiene «Limpiar» (`resetCard(id)` pone `CARD_STATE[id]=null` y recalcula consolidado/IT-1) y «¿Cómo se calculó?» (`cardHowHTML`, usa `columnasUsadas`, `montoReporte` y `esPDF` que ahora devuelve `processCardReport`). Fórmula: retención 2 % del reporte (o monto × 2 %) → `totalSujetoRetencion = retención ÷ 0,02` → `itbisTarjeta = sujeto × 0,18` → total = sujeto + ITBIS.

**CAMI — cuadre con la DGII:** `public/cami/itbis-web.html` (`renderDgiiCheck`/`dgiiDiffSearch`): con el monto de la DGII calcula `totAdel − DGII` y busca subconjuntos de 1–3 facturas (`revision[].adel`, tolerancia ±0,02; triples solo hasta 260 filas) ordenados por cercanía; si la DGII es mayor avisa que faltan facturas. Las filas de revisión llevan ahora `adel`.

**Login:** en `index.html` `.on-dark` usa `direct-logo.png` y `.on-light` usa `direct-logo-light.png` (antes estaban cruzados); `.auth-logo-img` mide 64 px.

**Logo de Direct:** `public/img/direct-logo.png` (para fondo oscuro) y `direct-logo-light.png` (fondo claro) son PNG con canal alfa real (se quitó el fondo negro; versión clara = blancos pasados a azul marino), recortados y referenciados con `?v=2` para saltar la caché. El tema claro/oscuro elige el archivo (`index.html`, `activar.html`).

**Relay — traspaso a pestañas nuevas:** un enlace/formulario con `target` distinto de `_self`, o `window.open`, guarda el payload en `localStorage['serp-handoff']` (`serpHandoff()`, 15 s, se borra al leerse); el script de autollenado de la pestaña nueva lo recoge si no tiene `hash` ni payload de sesión.

**Relay — Token Digital a mitad de sesión:** `waitAndRun` (worker.js) ahora maneja la pantalla «Código de Seguridad» sin campo de clave (`!pEl`): si hay `p.totp`, `tokenInput()` la encuentra y el texto menciona código de seguridad/Token Digital, escribe el TOTP y pulsa «Continuar»; `midToken()` se vigila con `watchMidToken()` (cada 1 s hasta 15 min, también al declarar); registra los envíos en `serp-dgii-midtoken-<flow>`: nunca el mismo código dos veces y máximo 3 en 10 min. El payload sigue en `sessionStorage` de la pestaña. Prueba en tests/direct/worker.test.js.

**NALA — orden de exportación:** `buildSnapshot` (lib/nala/formats.js) ordena con `cmpExport`, equivalente a `cmpRows` de Auditoría: lote → documento (`_doc_at`) → `page_from`/`page_to` → `sort_pos` → índice de lectura (`extraction_key`) → fecha → NCF; las filas sin documento (B11/607 importadas) van al final de su lote. `exports.js` ahora trae `extraction_key` y `sort_pos`, e `importB11` guarda `sort_pos` = línea del Excel. Prueba en tests/nala/order.test.js.

**NALA — sombrear y sumar (Auditoría):** en la lista de Auditoría un clic en una fila la **sombrea** (Shift para un rango) y una barra fija muestra la suma de lo sombreado (Subtotal · ITBIS · Total, separada por 606/607 si hay de los dos); los montos ya no se suman solos en ningún lado: se quitaron las sumas de dinero del Panel de control y del Dashboard por empresa (se conservan los conteos; las del archivo de exportación siguen para cotejar con la DGII). El **NCF** de cada fila es el enlace que abre la factura. Arriba de la lista hay pestañas **606 · Compras / 607 · Ventas / 606 y 607** para ver ambos formatos de la misma empresa y período sin salir.

**CAMI → NALA (validar una factura):** `GET /api/ir2/resumen?tipo=cami-nala` devuelve por formato `links` (`{id, ncf}` de cada comprobante); en CAMI, al pasar el mouse por un NCF que vino de NALA se subraya y un clic abre ese comprobante en NALA (`/nala/index.html#/auditoria/<id>`, pestaña `serp-nala`), en cualquier tabla de CAMI.

**NALA — IR-17/B11 entra APROBADO y con tipo 09:** los comprobantes que se importan del Excel del IR-17 (`importB11Into`) se crean ya en estado `approved` (`approval_reason` «Importado del Excel del IR-17 (ya revisado)», evento `created_b11` con `auto_approved`) y con `tipo_bienes_servicios = '09'` obligado, porque el Excel ya se revisó fuera y NALA solo los prepara para la DGII; así salen directo en «Listos para exportar» y en CAMI. Si alguno trae errores críticos igual queda aprobado y el aviso lo cuenta (impiden exportar hasta corregirlos). Un NCF ya aprobado en el 606 del cliente se omite. «Tipo de retención (masivo)» sí cambia estos B11 aunque estén aprobados (`setApprovedField`).

**NALA — Excel soltado en «+ Archivos»:** si se suelta un Excel/CSV (`.xlsx`, `.xlsm`, `.csv`) en la pantalla de subir facturas de un lote 606, ya no da «Tipo no admitido»: se abre la ventana del IR-17/B11 con ese archivo ya elegido (`NALA.openB11(..., presetFile)`); en un lote 607 o en un lote nuevo avisa dónde subirlo.

**CAMI — RNC y período ya no quedan fijos:** CAMI recordaba en `localStorage` (`cami_nala_last`) el último RNC y período traídos de NALA y los volvía a poner en cada apertura (el usuario veía siempre el mismo RNC y «octubre»). Se quitó: CAMI abre **vacío**, borra esa clave guardada y solo rellena RNC, período y razón social cuando se llega desde el botón «↗ CAMI» de NALA (`?rnc=&periodo=&razon=`).

**NALA → CAMI (lote «Completado»):** los lotes con estado «Completado» tienen el botón **«↗ CAMI»** (lista de lotes y detalle) que abre `/cami/itbis-web.html?rnc=&periodo=AAAAMM&razon=` en la pestaña `serp-cami` (`NALA.camiUrl/openCami`). CAMI rellena RNC, razón social y período y trae solo lo aprobado en NALA (`loadFromNala`). Además, las pantallas 606 y 607 de CAMI tienen la barra **«O trae lo aprobado en NALA»** (RNC + período + «Traer de NALA») (ya no recuerdan lo último usado: el RNC y el período quedaban fijos; ver más arriba).

**NALA — B11 del IR-17 por hojas mensuales y tipo de retención masivo:** al subir el Excel del IR-17 con una hoja por mes (`SEPTIEMBRE 2026`: columnas Cédula/Pass · NCF · Base · tasa de retención · tasa de ITBIS · Total · A pagar) se usa la hoja del período del lote (`b11.sheetNameFor`); toma los **NCF B11** y cédulas del Excel, la retención y el ITBIS de cada fila (fecha = último día del período), omite los NCF que el cliente ya tiene en su 606 y la ventana permite elegir el **tipo de retención de ISR** (catálogo 01–09) para todas las filas. El botón **«Tipo de retención (masivo)»** del lote 606 (`POST batches/:id/retention` `{tipo, scope: b11|with_isr|all}`) cambia de una vez el tipo de los comprobantes pendientes (los aprobados no se tocan).

**NALA — IR-17/B11 también desde «Exportar»:** en «Listos para exportar», cada fila del 606 tiene el botón **«+ IR-17 (Excel)»** (`NALA.openB11`, misma ventana que el lote): `POST /api/nala/invoices/import-b11` `{client_id, period, text | file_base64}` usa el lote 606 más reciente de ese período o crea uno «IR-17 / B11 AAAAMM», e importa las filas (`importB11ForPeriod`). Los comprobantes quedan pendientes: la fila pasa a «Faltan N por auditar» hasta aprobarlos y se vuelve a exportar el mes.

**NALA — actualización automática:** `app.js` compara la huella (ETag) de los scripts de NALA al abrir, cada 5 minutos y al volver a la pestaña; si hay una versión nueva y no hay cambios sin guardar, recarga sola (con cambios sin guardar solo avisa). Evita que una pestaña abierta días siga con el código anterior.

**NALA — «✓ Aprobar» en el panel en línea:** solo se deshabilita si el comprobante tiene errores críticos; con advertencias se puede aprobar directo.

**NALA — aprobar con advertencias:** ya no hay cuadro de «Aprobar con advertencias» ni se exige comentario: `POST invoices/:id/approve` aprueba directo aunque haya advertencias (los errores críticos siguen bloqueando) y las deja registradas en `approval_warnings` y en el historial. La aprobación en bloque sigue saltando las que tienen advertencias.

**NALA — comprobantes B11 desde Excel (606):** botón **«+ B11 (pegar Excel)»** en el detalle de un lote 606 (`POST /api/nala/batches/:id/b11`, permiso `upload`). Se copian del Excel las columnas Fecha · NCF · No.ck · Cédula · Nombre · Monto · Retención · Valor de pago (con o sin títulos; `lib/nala/b11.js` detecta las columnas) y cada fila crea un comprobante **sin documento escaneado** (`document_id` nulo, `extraction_meta.source='excel_b11'`) con: tipo de id por longitud (9 → RNC, 11 → cédula), tipo de bien/servicio 02, forma de pago 02, monto en servicios, **ITBIS 18 % retenido al 100 %**, tipo de retención ISR 03 y la retención indicada (o % por omisión, 3), total = monto + ITBIS. Las filas «NULO» se omiten; si falta el NCF, el validador lo marca para completarlo. Quedan «pendientes de revisión» como las demás. Pruebas: `tests/nala/unit.test.js`.

**Correo — siempre desde el buzón corporativo:** todo correo que envía Direct (activación de licencias y alertas del Monitor) sale por `lib/mail.js`: **SMTP del buzón empresarial** (`MAIL_SMTP_HOST/PORT/USER/PASS`; también se aceptan `LICENSE_SMTP_*` y `MONITOR_SMTP_*`; **Cobros usa su propia cuenta**, ver «Cobros») y, si se define `MAIL_IMAP_HOST` (+ `MAIL_IMAP_PORT`, `MAIL_IMAP_USER/PASS`, `MAIL_IMAP_SENT`), **guarda una copia en «Enviados» por IMAP** (IMAP no puede enviar, solo guarda la copia; si falla, el envío no se cancela). El remitente es siempre la cuenta del buzón (`MAIL_FROM_NAME` solo cambia el nombre visible). Se eliminó Resend: sin buzón configurado, el correo no se envía. Pruebas: `tests/direct/mail.test.js`.

**NALA — facturas de meses anteriores (606):** `validate.js` marca `COMPROBANTE_PERIODO_ANTERIOR` como **informativo** (`info`) en vez de advertencia: una factura de un mes pasado que se reporta en el 606 del mes actual ya no exige confirmar advertencia ni motivo para aprobar (se sigue mostrando el aviso). El 607 sigue exigiendo reubicar (`PERIODO_INCORRECTO`). Las ya cargadas conservan la advertencia hasta pulsar «Revalidar» en el lote.

**Pantalla de Accesos (`#portals-main`):** `renderPortalGrid` agrupa las tarjetas en `<section class="home-group">` dentro de `#home-groups` (grid de 2 columnas); los grupos de hasta 4 tarjetas llevan `home-group-sm` y, desde 1000 px de ancho, se colocan lado a lado; el resto ocupa toda la fila. Ancho máximo 1240 px, tarjetas de mínimo 118 px (`.portal-grid`, estilos «Accesos» en `public/index.html`). El buscador usa `#home-groups` (se oculta al buscar), no cambió.
**CAMI 606 — detalle de retenciones:** `process606` (en `public/cami/itbis-web.html`) añade a `summary.retDetalle` una fila por factura con ITBIS retenido (`ncf, fecha, rnc, base, tasa, itbis, retenido, pct, tipo`); `pct` = retenido ÷ ITBIS facturado leído del 606, `tasa` = ITBIS ÷ monto y `tipo` es «30 %», «100 %», «Proveedor informal (E41)» (NCF B11/E41) u «Otro». `render606` lo pinta con `renderRetDetalle606` bajo las tarjetas de retención. El 607 no cambia. Pruebas en `tests/direct/cami-606-retenciones.test.js`.

**CAMI 606 — retención a informales:** en `process606`, una fila con NCF B11/E41, ITBIS facturado > 0 y sin ITBIS retenido recibe `_ret = _itbis` (100 %) con `_retCalc = true`; `retDetalle` la marca «· calculada» y `avisos` añade una franja amarilla con el conteo. Las que ya traen retención no se tocan.

**CAMI 606 — total de retenciones a pagar:** `renderRetDetalle606` añade bajo el detalle el total del ITBIS retenido a proveedores con su desglose por tipo (30 %, 100 %, informal). El cuadre del IT-1 no lo incluye (solo una nota): se declara y paga como agente de retención.

**CAMI 606 — base de la retención:** cada fila de `revision` en `process606` lleva `retBase` (ITBIS facturado), `retPct` (retenido ÷ ITBIS) y `retCalc`; `renderReview606` los muestra bajo el monto retenido («30 % de 180.00 de ITBIS · calculada»).

**CAMI IR-2 — estimación fiscal del año:** bloque `EF` en `public/cami/itbis-web.html` (`#ef-card`, dentro de `#mod-ir2`). `efFrom606`/`efFrom607` convierten cada archivo con `process606`/`process607`; `efParseReport` lee por encabezado los reportes de la DGII (gastos NCF y datos de terceros); `efCompare` cruza por NCF (solo de un lado, montos distintos con tolerancia de 1.00) y agrupa los gastos por `compraTipoKey`; `efFromNala` pide los 12 períodos a `/api/ir2/resumen?tipo=cami-nala`; los 12 anticipos (A: meses 1–4, B: 5–12) se suman en `efAnticipos` y actualizan `#ir2-anticipos`. Todo vive en el navegador (no se guarda). Pruebas en `tests/direct/cami-estimacion-fiscal.test.js`. Ampliación: `efMeses_` (resumen mensual por `efMes(fecha)`), `efParseTss`/`efTss` (nómina TSS por empleado, columnas detectadas por encabezado), entradas `ef-capital`, `ef-inv-ini`, `ef-inv-fin` y `efIr2Estimado` (ingresos 607 − costo [inv. inicial + compras tipo 09 − inv. final] − gastos [606 salvo 01/04/09/10 + nómina TSS o tipo 01] → ajustes del IR-2 → ISR 27 % − créditos), con `efExport` a Excel.

**CAMI 606 — columnas de ITBIS:** `process606` (en `public/cami/itbis-web.html`, la pantalla que abre Direct, y en `public/cami/index.html`) reconoce `itbis_costo` e `itbis_adelantado` primero por los alias de `AL606` y, si no están, por el texto del encabezado (`fzCol`: «itbis…cost…», «itbis…adelant/credito/recuper…»). Si no se reconoce ninguna de las dos y hay ITBIS facturado, devuelve `avisos[0]` (se muestra como franja amarilla en `render606`) y todo el ITBIS queda «por adelantar». Pruebas en `tests/direct/cami-itbis-costo.test.js`.
**Buscador de contribuyentes (DGII):** `GET /api/dgii/buscar?q=` (rewrite `/api/dgii/:path*` → `api/config.js?dgii=…`, `serveDgii`; requiere sesión, `allow('dgii-buscar', 40/min por usuario)`, mínimo 3 letras o 4 dígitos, 30 resultados) usa `search` de `lib/nala/rnc-registry.js`: busca en el padrón en memoria (`DGII_RNC.zip`, ~12 h de caché por instancia) todas las palabras en nombre y nombre comercial (sin tildes ni mayúsculas) o el prefijo del RNC. En `public/index.html`, `renderHomeDgii` muestra el botón bajo el buscador de Accesos; **no hay llamada al servidor al teclear** (solo al pulsar el botón o Enter en `#home-search`, `dgiiEnter`) (la bóveda se busca en el navegador) y la búsqueda no se guarda ni se registra. Pruebas en `tests/direct/dgii-busqueda.test.js`.
**Aviso de nueva versión:** `public/js/update-notice.js` (incluido al final del `<body>` de Direct y de cada módulo: `index.html`, CAMI, Cobros, Conciliación, DGII/Estimación, Estados, IR-2, Monitor, Mora, NALA, Nómina y sus subpáginas) consulta `GET /api/version` (rewrite a `api/config.js?version=1`; devuelve `VERCEL_GIT_COMMIT_SHA` o, si falta, `VERCEL_DEPLOYMENT_ID`; público, `no-store`) al abrir, cada 2 min, y al volver a la pestaña. Si el valor cambia respecto al de la carga, muestra la tarjeta «Aviso de nueva versión» arriba a la derecha: «Actualizar ahora» recarga (la sesión, `dvault` y los datos están en `sessionStorage`/`localStorage` y en el servidor, no se pierde nada; antes dispara `direct:before-update` y, si `window.directHasUnsaved()` o `NALA.dirty`, pide confirmar) y «Más tarde» recuerda a los 15 min. Dentro de un iframe no hace nada. Pruebas en `tests/direct/update-notice.test.js`. **Cómo comprobarlo en producción:** con la pantalla ya recargada (las abiertas antes de este código no lo traen), cualquier publicación en `main` cambia el commit desplegado y el aviso aparece en ≤ 2 min (o al volver a la pestaña); un cambio solo en la base de datos no lo activa.
**Aviso de cierre de sesión por inactividad:** a los 59 min sin actividad `_sessionWarnShow` (en `public/index.html`) abre `#modal-session-timeout`: anillo SVG con cuenta regresiva de 60 s (rojo en ≤10 s), «Mantener sesión abierta» (`sessionTimeoutExtend`) y «Cerrar sesión ahora» (`sessionTimeoutDeny`). Con el aviso abierto, `_resetSessionTimers` ignora la actividad (mouse, teclado) para no cancelar la cuenta: hay que pulsar un botón. Respeta `prefers-reduced-motion`.
**Licencias — suspender a Save:** el panel de licencias ya permite **Suspender/Reactivar** también a la firma Save (antes la API respondía 409 «La firma de la plataforma no se puede suspender»), para suspenderla por falta de pago. **root** (`is_platform_admin`) sigue exento del bloqueo en login y API, así que puede reactivarla desde el panel.

**CAMI — vista previa al compartir el enlace:** `og:image` de `public/cami/index.html` e `itbis-web.html` apunta a `app.casalabs.com.do/cami/assets/cami-logo-512.png?v=2` (antes a otro sitio); el favicon y el `apple-touch-icon` de `public/cami/assets/` usan el mismo logo (C azul cielo).

**Logo de CAMI:** `public/img/logo-cami.png` es ahora una «C» blanca sobre cuadrado azul cielo (mismo estilo que la «N» morada de NALA); se usa en el mosaico de Direct (`TOOL_LOGOS`).

**NALA — sin saldo de OpenAI:** `extractor.js` detecta `429/402` con `insufficient_quota`/`credit_balance_exhausted` y falla el trabajo **sin reintentar**, con el marcador `[SIN_SALDO_IA]`. En «Carga masiva y lotes» (`views-batches.js`, `fixErr`) solo el **administrador** (`NALA.state.me.is_admin`) ve el aviso «Se acabó el saldo de OpenAI… pulsa Reprocesar fallidos» (un solo cuadro con el conteo, en vez de un error por página); los demás usuarios ven «El servicio de lectura no está disponible por ahora. Avisa al administrador.» sin datos de la cuenta. Prueba: `tests/nala/unit.test.js`.

**Política de privacidad:** `public/privacidad.html` usa el nombre «Direct» (ya no «SERP»).

**Nexo para todos:** el portal Nexo (Otros accesos) se muestra a todo usuario que inicia sesión, tenga o no acceso a Direct ni asignado el portal en `portals_direct` (`renderPortalGrid`).

**Usuarios — nombres en la lista:** `GET /api/users` resuelve el nombre de cada usuario con `usernameMap` (paginado y con respaldo `getUserById` por cuenta), de modo que la lista de usuarios ya no muestra «?» si la consulta masiva de Supabase Auth falla o queda incompleta.

**NALA — zoom del panel de datos:** el panel derecho de la auditoría (Datos / Historial / Exportaciones) tiene botones −/+/100 % (0.7×–2×, `zoom` CSS sobre `#ebody`), igual que el visor de la factura; el nivel se recuerda en `localStorage` (`nala_editor_zoom`).

**NALA — TXT del 606:** `SCHEMAS['606']` marca `isr_retenido` («Monto Retención Renta») con `alwaysWrite`: `cellText` lo escribe siempre (`0.00` sin retención) e ignora el estilo aprendido (`blank_zero`), porque la DGII rechaza el archivo con «Retencion Renta:(), Numero NO válido» cuando va vacío. El 607 no cambia.

**CAMI — «Ventas adicionales no incluidas en los archivos» en blanco por análisis:** los ocho campos manuales (`in-b02-*` e `in-sale-*`) arrancan vacíos (antes `0`) y `syncAnalysisKey()` en `public/cami/itbis-web.html` los vacía (`clearExtraSales`) cuando cambia el RNC o el período, también al traer de NALA, para no arrastrar montos de un análisis al siguiente. Si el RNC y el período no cambian, no se borra lo digitado.

**CAMI ← NALA — RNC exacto antes que cédula:** si el RNC escrito coincide con el RNC de una empresa y con la cédula de otra (p. ej. la persona física y su EIRL), se usa la del RNC exacto (`lib/cami-nala.js` y `lib/nala/fiscal-summary.js`); la cédula solo se usa si no hay ninguna con ese RNC.

**CAMI ← NALA (autollenado)**: `GET /api/ir2/resumen?tipo=cami-nala&rnc=&periodo=AAAAMM` (`lib/cami-nala.js`, mismo permiso de CAMI/NALA y tenant; respeta `nala_member_clients`) devuelve, por formato, las filas **aprobadas** de `nala_invoices` armadas con `formats.buildSnapshot` y las etiquetas oficiales de la DGII (`headers` + `rows`), los pendientes, el resumen de consumo B02/E32 (<RD$250.000) y los e-CF excluidos del 607. `public/cami/itbis-web.html` (`loadFromNala`) lo pasa por `process606`/`process607` como si fuera un archivo (marca `fromNala`), sin pisar archivos subidos a mano salvo con el botón «Traer de NALA». Pruebas: `tests/cami/nala-source.test.js`.

**CAMI — cuadros de compras** (`process606` también suma `totIsc`, `totOtrosImp` y `totPropina`, columnas ISC / Otros Impuesto/Tasas / Propina legal, que se muestran como líneas informativas y no entran en el cálculo del ITBIS) (el signo de nota de crédito del 606 sale solo del NCF vía `compraNcfCode`; la columna «Tipo Bienes y Servicios» 01–11 es tipo de gasto, y «Tipo de Ingreso» del 607 se ignora como tipo de comprobante): `process606` agrega `summary.compras` (`byNcf`, `byPago`, `byTipo`: cantidad, monto e ITBIS) usando `compraNcfCode`, `compraPagoKey` y `compraTipoKey` (alias nuevo `forma_pago` en `AL606`); `updateIT1` los muestra junto a los de ventas y oculta el bloque de ventas si no hay 607. Son informativos en pantalla (la plantilla oficial del IT-1 no trae casillas de compras por tipo).

**CAMI — IT-1 con un solo archivo**: `updateIT1`/`exportIT1DGII` usan `it1S6()`/`it1S7()`, que devuelven el resumen cargado o uno vacío (`empty606Summary`/`empty607Summary`); el IT-1 se habilita con 606, 607 o ambos.

**Conciliación bancaria** (`/conciliacion/`): herramienta 100 % del lado del navegador (sin API ni datos en el servidor). `engine.js` (UMD, también corre en Node) normaliza montos (`1,234.56`, `1.234,56`, `(500)`, `DB/CR`) y fechas (dd/mm/yyyy, ISO, serial Excel) a centavos/ISO, adivina columnas por encabezado y concilia 1 a 1: puntaje por referencia (exacta/parcial), diferencia de fecha (tolerancia configurable) y descripción; estados `auto` / `review` (monto repetido, fecha distinta, posible duplicado) / `confirmed`; separa cargos bancarios (comisión, impuesto 0.15 %, ITBIS, intereses…) y detecta duplicados por lado. La salida a Excel (SheetJS vendorizado) trae Resumen, Conciliados, Por revisar, Solo en banco/libros, Cargos y Duplicados. Visible en Accesos para admin y quienes tengan NALA, IR-2 o Estimación. Pruebas: `npm run test:conciliacion`. Los CSV se leen como texto (UTF-8, o Windows-1252 si no lo es) y sin convertir fechas (`raw:true`), para que dd/mm/aaaa llegue intacto a `parseDate`; los `.xlsx`/`.xls` se leen como binario.

**Apertura de módulos**: NALA, CAMI, Nómina, IR-2, Estimación Fiscal y Monitor DGII se abren cada uno en su propia pestaña (`window.open` sin `noopener`, nombre `serp-<módulo>`; si ya existe se le da el foco). La pestaña hereda una copia de `sessionStorage` (token) y habla con el shell de Direct por `window.opener` mediante `public/serp-host.js` (`serpHost()`, `serpBack()` y tema `direct_theme`). El shell valida el origen de cada mensaje contra la ventana registrada (`_modWin`).

| Módulo | Descripción |
|--------|-------------|
| **Direct** | Bóveda de credenciales con portales gubernamentales y auto-login; inicio con avisos de contraseña, historial de entradas y permisos por empresa |
| **CAMI** | Herramienta ITBIS — cálculo de IVA / facturas 606/607 e IT-1 |
| **NALA** | Flujo fiscal 606 y 607: carga masiva, extracción OCR/IA, validación, auditoría, aprobación y exportación DGII; chat IA e IR-17; informativo en cero para períodos sin operaciones (ver `docs/nala/README.md`) |
| **Nómina** | **Panel general** (todas las empresas, calendario de la quincena, neto/aportes, qué requiere atención, CSV) y nómina por empresa con **empresas propias del módulo** (pestaña Empresas: el usuario crea la empresa y le sube la nómina): columnas dinámicas (monto/número/texto/fórmula sin `eval`), empleados, períodos editables con totales/neto y exportación a Excel (ver `docs/nomina/README.md`). Volantes itemizados (HTML/PDF, neto en letras), ficha del empleado con gráfica y volante por período, y avisos de cambios sin guardar. En la ventana **Novedad** del empleado, escribir un monto enciende solo el interruptor del concepto (antes se descartaba si no se encendía). Los montos aceptan comas, espacios y «RD$»; un valor no numérico devuelve error 400 con el nombre de la casilla (antes se descartaba en silencio). El imponible suma «Otros (+)» como `otros_mas*p_div/(1+cobra_entero)` (con «Cobra entero» el extra ya es del mes y no se duplica). Si una llamada devuelve 401, `api()` pide un token renovado a Direct (`serpRequestToken`, canal `serp-session`) y reintenta una vez; si no hay, muestra un mensaje claro. `nomina_settings` referencia `nomina_companies` (migración `202610300001`); antes apuntaba a `direct_clients` y guardar Ajustes devolvía el error 23503. |
| **IR-2** | Declaración de renta |
| **Estimación Fiscal** | Gastos NCF · Inmuebles · Retenciones · Vehículos · Envíos 606 · DGA |

**Estimación Fiscal ← NALA**: `GET /api/ir2/resumen?rnc=…&anio=…&tipo=dgii-modulos&fuente=nala` (mismo permiso que Estimación; sin función nueva por el límite de 12 de Vercel Hobby) devuelve, vía `lib/nala/fiscal-summary.js`, el resumen **solo de comprobantes aprobados** de la empresa NALA con ese RNC/cédula en el año: `meses` (por período y formato: aprobados, pendientes, total, ITBIS, retenciones, auditoría completa/en proceso, último archivo y referencia), `gastos` (606 por tipo de bienes y servicios) y `resumen`. `public/dgii/index.html` lo consulta al elegir empresa/año, llena Gastos NCF (filas con `origen:'nala'`, que no pisan filas manuales) y muestra la tabla mensual en Envíos. Empresa sin registro en NALA → `client:null`.
El histórico `envios606` se completa con `nalaEnvios()` (una fila por `meses[]` con aprobados > 0, `origen:'nala'`); `applyNalaEnvios()` reemplaza solo las filas `origen:'nala'` y conserva las manuales/importadas.

El botón «Anexo J del IR-2 ↗» de Gastos NCF pide confirmación, guarda y abre `/ir2/anexos.html?…&origen=gastos` con `window.open` en pestaña nueva (no reemplaza el iframe de Estimación); con `origen=gastos` el botón de volver de esa página cierra la pestaña.

Guardado de Estimación (`public/dgii/index.html`): autoguardado con debounce de 1.5 s (`markDirty`/`saveQuiet`), indicador `#sbadge`, `beforeunload` con cambios pendientes y bandera `LOADED` que impide guardar encima del registro cuando la carga falló (401 → renueva vía `dgii-session-refresh` y reintenta una vez). `onCell` solo actualiza totales (no reconstruye la tabla). `rncTyped` selecciona la empresa al teclear un RNC conocido.
| **Clientes** | Gestión de los clientes de la empresa operadora mediante Excel |

**Guía central de empresas**: `public/js/empresas.js` es el conector compartido que lee la lista de clientes (`/api/clients`, aislada por firma) y autocompleta **nombre ↔ RNC** donde se pidan (Estimación Fiscal, IR-2, CAMI). Al elegir/escribir el nombre rellena el RNC y viceversa; normaliza los datos (quita el prefijo «GENERALES » de la importación y deduplica por nombre). Cada módulo lo incluye y conecta su par de campos con `SERP_EMPRESAS.attach(nombreId, rncId)`. NALA usa la misma guía con su propia lista ya cargada (`NALA.state.clients`) en el formulario de empresa cliente.

Los nombres de empresa de la **bóveda de credenciales** (lista de empresas de un portal, buscador global de accesos, detalle y edición) también se limpian del prefijo heredado «GENERALES » al descifrarse en el navegador (`C._cleanCompany` dentro de `C.dec`, en `public/index.html`): es conservador (solo al inicio, nunca deja el nombre vacío) y, al guardar una credencial editada, el nombre queda limpio de forma permanente.

---

## Intereses moratorios (calculadora)

- **Página:** `public/mora/index.html` (sin API ni base de datos; cálculo en el navegador). Tile `mora` en «Herramientas contables» (`openMora()` en `public/index.html`), visible para cualquier usuario autorizado.
- **Motor:** `public/mora/js/engine.js` (isomórfico; `Mora.calcular`). Interés **compuesto** mes a mes: cada mes = `ROUND(saldo_inicial × tasa × fracción, 2)` y `saldo_final = saldo_inicial + interés` (acumulativo); modo `simple` calcula sobre el capital. Los meses se cuentan por aniversario desde la fecha de inicio (31 ene + 1 mes = 28/29 feb); `fraccion: 'completo'` cuenta el último mes incompleto entero y `'prorrata'` usa días/días del mes. `recargos`: 10 % el primer mes + 4 % por mes adicional sobre el capital (Art. 252 del Código Tributario), con tope opcional. La tasa por defecto es 1.10 % mensual y es editable: se debe verificar la vigente.
- **Excel:** la plantilla descargada (SheetJS, `/cami/vendor/xlsx.full.min.js`) lleva fórmulas vivas (`ROUND`, `SUM`) sobre celdas de capital, tasa y fechas.
- **Plantilla de liquidación año por año:** `public/mora/Plantilla_liquidacion_impuestos.xlsx`, generada con `scripts/gen-plantilla-mora.py` (openpyxl; luego se recalcula con LibreOffice para guardar los valores calculados). Hojas: `Instrucciones`, `Liquidación` (60 filas de entrada), `Parámetros` (tabla de regímenes por fecha: recargo 1.er mes, recargo por mes adicional, tope, interés mensual, fuente; y método compuesto/simple) y `Calc` (240 meses por fila: tasa, factor de interés acumulado y % de recargo de cada mes, usando el régimen vigente en ese mes con `MATCH(...,1)`). Regímenes precargados (marcados VERIFICAR): 2001 en adelante 10 % + 4 % con interés 1.10 %; desde 2026-07-01 (Ley 30-26) 3 % mensual con tope 100 % y tasa de interés a escribir. Avisa cuando falta una tasa o el vencimiento es anterior al primer régimen. No incluye amnistías, descuentos ni multas.
- **Acceso restringido:** columna `direct_profiles.access_mora` (migración `202611150001_mora_access.sql`, ya aplicada: la dan a Marcela, Camila y root). Se maneja como los demás accesos (`lib/auth.js`, `api/auth/login.js`, `api/users/*`, casilla «Intereses moratorios» en el formulario de usuarios de `public/index.html`). La tarjeta solo aparece con `access_mora` (sin atajo para `admin`). La pantalla pide confirmación al shell (`mora-ready` → `mora-init { allowed }`) y sin ella muestra «Sin acceso»; como es una calculadora sin datos de clientes, no hay endpoint propio (limitación de funciones de Vercel Hobby).
- **Plantilla (v2):** `scripts/gen-plantilla-mora.sh` (genera con openpyxl y recalcula con LibreOffice). Hojas: `Instrucciones`, `Liquidación` (con contribuyente y RNC), `Resumen por año` (SUMIF por año fiscal), `Parámetros` (regímenes + método + «Máximo de meses de recargo e interés» para amnistías) y `Calc`. Pruebas: `tests/mora/plantilla.test.js`.
- **Por mes o por año:** `Mora.tasaMensual(valor, 'mensual'|'anual')` (anual nominal / 12) y `Mora.porAnio(rows)` (agrupa por año calendario en que empieza cada mes). La pantalla tiene los selectores «por mes / por año» (tasa) y «Mes por mes / Año por año» (tabla); el Excel descargado agrega la hoja `Por año` (valores).
- **Redondeo y fin de semana (verificado con RD$4,375, 14-nov-2026):** DGII dio para ITB 06/2025 → vencimiento 21/07/2025 (el 20 fue domingo), próxima 21/11/2026, 16 meses, recargo 2,887.50 (66 %), interés 770.00, total 8,032.50. El interés simple se redondea una sola vez (`cum = round(capital × tasa × Σfactor)`; cada mes = diferencia de acumulados), no por mes; en el Excel descargado el acumulado es `ROUND($B$3*tasa*SUM(D…),2)` y el mes su diferencia. `Mora.vencimiento` pasa sábado/domingo al lunes; feriados no incluidos (la DGII dio 21/04/2026, un lunes, para ITB 03/2026).
- **Sin «Opciones avanzadas» (cambio posterior):** los campos de tasa, método, último mes y régimen siguen en el DOM dentro de un `<div hidden>` con los valores de la DGII (1.10 % simple, mes o fracción = mes completo, régimen 10 % + 4 % / 3 % con tope 100 %), y `read()` los sigue usando; `#desde` (vencimiento) solo se muestra con el impuesto «Otro».
- **Pantalla como la de la DGII:** campos `#vimp` (ITB/IR1/IR2/OTRO), `#vmes`, `#vanio`, `#cap`, `#hasta`, más `#vista` (mes/año); `#desde` (vencimiento) se rellena solo con `Mora.vencimiento` y se puede cambiar en «Opciones avanzadas» (tasa, método, último mes, régimen de recargo). `calcular()` devuelve además `vencimiento` y `proximo` (primer aniversario mensual ≥ fecha de pago, como la DGII). Las tarjetas de resultado siguen el orden de la DGII.
- **Cómo calcula la DGII (verificado, 14-nov-2026):** la calculadora oficial vive en el iframe `https://dgii.gov.do/app/WebApps/ConsultasWeb2/ConsultasWeb/calculadoras/recargos.aspx` (ASP.NET; campos: impuesto IR1/IR2/ITB, mes, año, monto, fecha de pago prevista; resultado: recargos, interés, monto, vencimiento original y próximo, meses en mora, total, base legal Ley 30-26). Con 4 consultas (ITB 03/2023, ITB 03/2026, IR2 12/2024, IR1 12/2024; monto 100,000; pago 20/11/2026) se dedujo: **interés = 1.10 % × meses (simple)**; **meses en mora** = períodos mensuales desde el vencimiento que empiezan antes de la fecha de pago («mes o fracción»); **recargo** mes a mes: 1.er mes = primerMes %, luego `max(acum, min(tope, acum + adicional))` con el régimen vigente cuando empieza cada mes (10 % + 4 % sin tope; desde el mes que empieza el 30-jun-2026, 3 % con tope 100 %). Los 4 casos (recargo 162 000 / 30 000 / 77 000 / 81 000; interés 47 300 / 7 700 / 20 900 / 22 000) están en `tests/mora/engine.test.js` y en la plantilla. Vencimientos: ITBIS día 20 del mes siguiente (la DGII dio 21/04/2026 para 03/2026: posible ajuste por feriado/fin de semana), IR-1 31-mar del año siguiente, IR-2 cierre + 120 días (`Mora.vencimiento`). Supuestos por confirmar: la fecha de corte del régimen (entre 22 y 30 de junio de 2026 según los datos) y los años anteriores a 2015. Las consultas se hicieron con pocas peticiones (la DGII devolvió 403 al insistir): no automatizar contra su calculadora.
- **Valores por defecto (ahora los de la DGII):** interés 1.10 % simple, recargo por régimen (editable en la pantalla y en la hoja Parámetros). Antes: valores indicados por Contabilidad (1 % y 10 % + 4 %).
- **Valores por defecto (confirmados por Contabilidad):** recargo 10 % el primer mes + 4 % por cada mes subsiguiente (acumulativo: 10, 14, 18…) e interés indemnizatorio 1 % mensual (calculadora y régimen precargado de la plantilla); editable. Fuentes públicas citan 1.10 %: verificar.
- **Recargo vs. interés:** cada fila de `rows` lleva `recargoPct`/`recargoAcum` (recargo acumulado del mes, sobre el capital) por separado de `interes`/`acumulado` (interés indemnizatorio); `total = capital + intereses + recargo`. Supuesto: el interés se calcula sobre el impuesto (más intereses acumulados si es compuesto), no sobre el recargo; verificar con la norma.
- **Tope de recargo:** `opts.topeRecargo` en `engine.js` (sin tope por defecto).
- **Tutorial:** `TOURS.mora` en `public/js/direct-tour.js`. **Pruebas:** `npm run test:mora`.

## Estados Financieros (Proyectados · Interinos · Del año)

Módulo de Contabilidad (`public/estados/`, API en `api/estados.js` → `lib/estados/`), integrado a Direct con el mismo login, el mismo menú de accesos y las mismas empresas (`direct_clients`). Se abre en su propia pestaña, como NALA/Nómina, y reutiliza `nala.css` (tema claro/oscuro y móvil).

**Modalidades (no son una lista genérica de reportes):**
- **Proyectados**: escenario (nombre libre; «Base» solo viene sugerido), período futuro, moneda, supuestos y valores estimados (`fin_assumptions`: tipo, concepto, descripción, período, cuenta, valor, fuente, pendiente). **No calcula nada**: no hay fórmulas definidas por Contabilidad; se muestra lo que el usuario cargó con la etiqueta PROYECTADO. Un supuesto «pendiente», un valor sin cifra o sin descripción dejan el informe incompleto.
- **Interinos**: fecha de inicio y de corte, período fiscal, registros contables reales (`fin_entries`), ajustes manuales (`fin_adjustments`). Muestra «la información llega hasta» y marca como incompleto: sin datos, datos que no llegan a la fecha de corte, clasificación parcial, descuadre o documentos obligatorios pendientes.
- **Del año**: año fiscal, inicio/cierre, registros, ajustes y asientos de cierre. Estado inicial «pendiente de cierre».

**Tablas** (`supabase/migrations/202611130001_estados_financieros.sql`, RLS cerrada, solo servidor): `fin_config`, `fin_members`, `fin_member_clients`, `fin_reports`, `fin_entries`, `fin_assumptions`, `fin_adjustments`, `fin_imports`, `fin_mappings`, `fin_versions`, `fin_events`; columna nueva `direct_profiles.access_estados`. Nada se borra: lo retirado queda `active=false`; cada modificación crea una fila en `fin_versions` (instantánea) y una en `fin_events`; el control de concurrencia usa `fin_reports.version`.

**Acceso y permisos:** el administrador de Direct ve todo. A los demás se les activa «Estados Financieros» en Usuarios (`access_estados`) y reciben un rol del módulo (`fin_members.fin_role`: `lectura`, `preparador`, `revisor`, `aprobador`, `contador`) más ajustes por permiso y alcance por empresa (`all_clients` / `fin_member_clients`), desde la pantalla «Equipo y permisos» (solo admin). Permisos: `view`, `proyectados_edit`, `interinos_load`, `anual_prepare`, `review`, `approve`, `close_reopen`, `templates_manage`, `team_manage`. Quien tiene acceso sin rol entra como solo lectura. Todo se valida en el servidor (`lib/estados/context.js`); una empresa no asignada responde 404.

**Flujo de estados** (`lib/estados/rules.js`): borrador / pendiente de cierre → en revisión → observado → aprobado → cerrado; «pendiente de legalización» existe pero está **apagado** hasta que Contabilidad lo confirme (Configuración); no se asume ningún organismo ni procedimiento. Aprobar/cerrar exige cero pendientes bloqueantes (`422` con la lista). Aprobado/cerrado bloquea el contenido; reabrir exige motivo y conserva en `fin_events` quién había aprobado/cerrado.

**Carga de datos (Excel .xlsx / CSV):** `POST reports/:id/import/preview` (lee el archivo, sugiere la asociación de columnas por encabezado o aplica la guardada en `fin_mappings`, valida y devuelve errores con fila/campo/explicación) y `…/import/confirm` (re-valida, no guarda nada si hay un solo error, guarda en bloques, registra el archivo con su SHA-256 en `fin_imports`, lo sube al almacenamiento privado si responde, crea versión y evento). `POST imports/:id/revert` (con motivo) deja las filas inactivas. Se validan fechas (y que caigan dentro del período), importes (punto decimal; coma decimal y negativos se rechazan), cuenta obligatoria, débito/crédito, moneda, período, RNC de la empresa, duplicados (en el archivo y contra lo ya cargado) y el cuadre débitos = créditos según `balance_rule` (por asiento / global / ninguna; **provisional** hasta confirmarla). `.xls` antiguo no se admite (guardar como .xlsx).

**Plantillas:** `GET templates/:modalidad` genera un Excel solo con encabezados (sin cifras) y una hoja de instrucciones con columnas «por confirmar con Contabilidad» y lo que falta entregar (`PENDING_FROM_ACCOUNTING`).

**Exportación:** `GET reports/:id/export` (Excel con encabezado completo: modalidad, empresa, período, moneda, estado, fecha de generación, responsables, origen, pendientes, resumen/registros/ajustes/historial) y «Imprimir / PDF» del navegador. Si el informe no está aprobado o tiene pendientes, el archivo y la pantalla dicen «DOCUMENTO PRELIMINAR» y el nombre termina en `_PRELIMINAR`.

**Comparaciones** (`GET reports/:id/compare`): apagadas por defecto (`compare_enabled`); solo misma empresa y moneda, con datos en ambos lados; real vs real por movimiento neto de cada cuenta, o proyectado vs real por código de cuenta de cada valor estimado.

**Estados financieros (paquete tipo «Estados Financieros Proyectados»):** modelo tomado de `ESTADOS_FINANCIEROS_ACINGENIERIA_SRL_2026.pdf` (Save Consultores): portada, informe del contador, **Estado de Situación Financiera, Estado de Resultados y Flujo de Efectivo**, cada uno anual y mes por mes (8 páginas; los meses en horizontal). `public/estados/js/statements-engine.js` (isomórfico: servidor y navegador) define las plantillas de líneas y **solo calcula los totales** del modelo (sumas/restas; balance anual = último mes, resultados anual = suma, acumulados = primer mes, efectivo inicial = final del mes anterior); **las cifras de cada línea las entrega Contabilidad** (digitadas o importadas) y nunca se inventan. Reproduce las cifras impresas del modelo (enero: total activos 265,788.25; flujo: efectivo final 0.06; anual: 5,153,405.72 = 100,000.00 + 239,231.20 + 4,814,174.52). Tabla `fin_statement_values` (informe, estado, línea, mes; migración `202611140001_estados_paquete.sql`) + `fin_reports.package` (datos del informe del contador) y `custom_lines` (líneas propias por informe, p. ej. «Inventario», que se suman a la sección elegida). API: `GET/PUT reports/:id/statements` (valida que solo se digiten líneas de entrada, importes con punto decimal, meses válidos; versión + instantánea con las cifras), `POST reports/:id/statements/import` (Excel con una hoja por estado y meses en columnas: reconoce líneas por nombre/alias, informa filas sin reconocer y **compara los totales del archivo con los calculados**; `confirm:true` guarda y registra el archivo en `fin_imports` con su SHA-256), `GET/PUT reports/:id/package` (portada, informe y firmante; datos de la firma —nombre, logo, dirección, teléfonos, firmante y texto base con variables `{EMPRESA} {RNC} {DESDE} {HASTA} {ANIO} {TIPO} {TIPOS}`— en `fin_config.firm`, pantalla Configuración). Comprobaciones: balance descuadrado (**bloqueante**, tolerancia 0.05), «Resultados del período» ≠ Estado de Resultados y efectivo final ≠ caja del balance (advertencias), meses sin cifras. Con cifras de estados, el informe cuenta como «con información» (proyectados ya no exige supuestos). UI: pestaña «Estados financieros» (cuadrícula editable con totales en vivo, «Cargar Excel de estados», «+ Agregar línea», «Datos del informe del contador», «Ver paquete / PDF») y vista de impresión `#/p/:id` (marca de agua «PRELIMINAR» si no está aprobado/completo). El Excel exportado incluye una hoja por estado. **Aplica a las tres modalidades**; para interinos y del año Direct no deriva los estados del libro mientras no se defina la asociación de cuentas a líneas.

**Pruebas:** `npm run test:estados` (33: validación de importes/columnas/cuadre, permisos, flujo, y un flujo completo contra una base en memoria `tests/estados/fake-supabase.js` que no sustituye las restricciones reales de Postgres; esas se comprobaron aparte aplicando la migración).

## Asistente de IA en los módulos (separado de NALA)

Además de la IA de NALA (que **no se toca** y mantiene su propia configuración de
OpenAI), los módulos de Direct tienen un **asistente de IA** propio:

- **Backend**: `api/ai.js` (ruta `/api/ai/chat`, reescrita en `vercel.json`),
  autenticado con la sesión de Direct. La **personalidad** del asistente la pone
  el servidor según el `module` (`accesos`, `nomina`, `contable`); el cliente
  nunca define el rol ni ve la llave.
- **Motor**: `lib/ai/assistant.js`, cliente compatible con OpenAI configurable por
  entorno: `AI_API_KEY`, `AI_BASE_URL` (por defecto OpenRouter) y `AI_MODEL`
  (fuerza un modelo concreto). Es **independiente** de las variables de NALA
  (`OPENAI_API_KEY`, `NALA_OPENAI_*`). Envía `reasoning:{enabled:false}` y, si el
  modelo igual deja `content` vacío, usa el campo `reasoning` como respaldo.
  **Cadena de modelos**: como muchos modelos gratis de OpenRouter son de
  razonamiento y, con contexto, se quedan sin presupuesto de tokens y devuelven
  el texto vacío, el motor prueba varios **en orden hasta que uno responde**
  (por defecto Gemma de instrucción primero, luego Nemotron). `AI_MODEL` fuerza
  uno solo si se prefiere.
- **Widget**: `public/js/ai-assistant.js`, un botón flotante ✨ + panel de chat
  reutilizable (UI pura); cada módulo lo monta con `AIAssistant.mount({module,
  auth, getContext, suggestions})`. Escapa el texto y solo permite **negrita**.
- **Contexto en vivo**: el widget envía como `context` lo que el usuario está
  viendo en pantalla (empresa, período, cifras, tablas del módulo). Si el módulo
  no define `getContext`, se usa `defaultContext()`, que toma el texto visible del
  contenido (hasta 3000 caracteres, sin el propio panel del asistente). El
  servidor lo inyecta en el *system prompt* como "Contexto del módulo", así el
  asistente responde sobre los datos reales que el usuario tiene abiertos (p. ej.
  "resume la nómina que tengo abierta") en vez de dar respuestas genéricas. No se
  envían contraseñas: las credenciales no están como texto visible.
- Montado en **Accesos** (shell, guía de trámites/portales), **Nómina**, **CAMI**,
  **DGII** e **IR-2**; cada uno con su personalidad (`accesos`/`nomina`/`contable`)
  y sus sugerencias.

Para activarlo basta poner `AI_API_KEY` (llave de OpenRouter u otro proveedor
compatible) en Vercel; sin la llave, el asistente responde que no está configurado.

---

## Favicon (logo en la pestaña de cada pantalla)

Toda página HTML de Direct y de sus módulos declara su ícono (`<link rel="icon">`), y existe `/favicon.ico` (32 y 48 px, PNG dentro del ICO) para los navegadores que lo piden solos. Antes Conciliación, Estimación Fiscal, Estados Financieros, IR-2 (3 páginas), Monitor DGII, NALA (2), Nómina y Autologin no declaraban ninguno y la pestaña salía en blanco. Direct y los módulos usan el logo de Direct (`/img/favicon.svg`, `favicon-32.png`, `favicon-48.png`, `apple-touch-icon.png`); NALA usa el suyo (`favicon-nala-32/64.png`) y CAMI conserva el propio (`cami/assets/favicon-*.png`). `vercel.json` los cachea 1 día. **Obligatorio para páginas nuevas:** `tests/direct/favicon.test.js` (en `npm run test:direct`) recorre todos los `.html` de `public/` y falla si alguno no declara un ícono que exista.

**Versión de los íconos (`?v=2`):** los navegadores guardan el favicon por URL durante mucho tiempo, así que tras cambiar el diseño siguieron mostrando el anterior (fondo negro). Todos los `<link rel="icon">`, `shortcut icon`, `apple-touch-icon` y los íconos de `manifest.webmanifest` llevan `?v=2`; al volver a cambiar un ícono, subir ese número en todas las páginas.

**Íconos sin fondo negro y uno por módulo:** `scripts/gen-favicons.js` (Chromium/playwright, sin red) genera todos los íconos. **Direct** (`favicon.svg`, `favicon-32/48.png`, `apple-touch-icon.png`, `icon-192/512.png`, `/favicon.ico`): silueta blanca de la nube con llave (sacada de `favicon.png`) sobre una ficha azul redondeada, con transparencia en las esquinas (los de pantalla completa: apple-touch e iconos de la app, sin esquinas). **Módulos** (`favicon-<mod>.svg`, `favicon-<mod>-32/48.png`, `apple-touch-<mod>.png`): ficha con el degradado de su tarjeta de Accesos y un símbolo blanco propio — Nómina (billete), IR-2 (%), Estimación Fiscal/`dgii` (calculadora), Estados (barras), Conciliación (flechas), Monitor DGII (pulso) e Intereses moratorios (reloj); NALA y CAMI conservan los suyos. `tests/direct/favicon.test.js` verifica que cada módulo use su ícono y no el de Direct.

**NALA — Auditoría de un lote de un solo PDF: «Pág.» en vez de «#»** (`views-audit.js`): en la vista por lote con un único archivo, la primera columna muestra la **página del archivo** (`page_from`, o `3–4` si abarca varias) en lugar de un contador, y debajo avisa qué páginas no están en la lista (excluidas o filtradas). Antes el contador no coincidía con la página: si las páginas 1, 2 y 4 estaban excluidas, la fila «1» abría la página 3 y parecía un salto. En el detalle, el contador dice «3 de 40 · página 5 del archivo». En vista unificada (varios archivos) se mantiene el contador, con tooltip.

## Tutoriales guiados (Direct y cada módulo)

`public/js/direct-tour.js` (+ `public/css/direct-tour.css`) es un motor de recorridos con foco sobre cada elemento. Define **un tutorial por pantalla** en `TOURS`: `home` (Accesos), `nala`, `cami`, `nomina`, `estados`, `ir2`, `dgii` (Estimación Fiscal), `conciliacion`, `monitor` y `clients`. Cada módulo lo carga (`<script src="/js/direct-tour.js">`), inserta su botón **«?»** en la cabecera (`DirectTour.button(id)`) y llama `DirectTour.auto(id, {ready})`, que espera a que la pantalla cargue y arranca **solo la primera vez** que esa persona la abre.

- **Una vez por persona y por equipo y por tutorial:** `localStorage` `direct_tour_v1:<usuario>[:<id>]` (el de Accesos conserva la clave sin sufijo). En las pestañas de módulos el usuario sale de `sessionStorage.dsession` (copiada al abrir la pestaña) o de `window.opener.currentUser`. Se repite con «?». Atajos: ← → y Esc. Registra `feature/tour:<id>` en la analítica de uso.
- **Pasos dinámicos:** cada paso apunta a uno o varios selectores (`target: [a, b]`: el primero visible gana, p. ej. el menú lateral o el botón ☰ en celular); los que no existen o están ocultos (por permisos o módulos no activados) se omiten solos. El de Accesos lista solo los módulos que la persona tiene.
- **Aspecto:** paleta clara u oscura según el fondo de cada página (`data-dt`), hoja inferior en celular (arriba si lo resaltado queda en la mitad de abajo), cuerpo con scroll y botones siempre visibles.
- En ≤640px la cabecera de Accesos compacta sus botones (`.hdr-right`) para que, con los de administrador, no se salgan de la pantalla.
- Para agregar o cambiar un tutorial basta editar su función en `TOURS` (títulos, HTML y selectores).

## Roles de usuario

| Rol | Permisos |
|-----|----------|
| `admin` | Gestiona usuarios, credenciales, clientes e importaciones de su propia empresa |
| `user` | Accede a los portales y datos asignados dentro de su propia empresa |

El admin puede:
- Crear y desactivar usuarios
- Asignar acceso a módulos (Direct / CAMI / NALA / Nómina / IR-2 / Estimación Fiscal / Estados Financieros)
- Asignar portales individuales a cada usuario
- **Asignar empresas (clientes) concretas a cada usuario**: un empleado ve solo las empresas que se le asignan (vacío = todas)
- Restablecer la contraseña de cualquier usuario

---

## Características de Direct

- **Auto-login**: un clic envía automáticamente las credenciales al portal en una nueva pestaña
- **Aviso de contraseña vencida**: si un portal rechaza la clave, la empresa se marca para actualizarla
- **Revisión de tarjetas de códigos DGII**: revisa/corrige la tarjeta y avisa si faltan códigos o hay repetidos
- **Historial de entradas**: registro de quién entró a qué portal y cuándo (solo admin)
- **Permisos por empresa**: cada usuario ve únicamente las empresas asignadas
- **Cifrado AES-256-GCM** en el navegador — las credenciales viajan y se almacenan siempre cifradas
- **Carga de clientes por Excel** con validación de estructura, formatos y duplicados
- **Sesión exclusiva**: al abrir el mismo usuario en otro equipo se bloquea la sesión anterior
- **Sincronización en tiempo real** — cualquier cambio se refleja al instante
- **Tema claro y cálido por defecto**, renovado y amigable (fondo tipo papel cálido, acentos azules); con tema oscuro y modo automático disponibles desde el selector de apariencia. La calidez es consistente en toda la app y en los módulos (NALA, CAMI, IR-2, Estimación Fiscal, páginas de anexos/resumen y la política de privacidad)
- **Experiencia móvil** pulida para uso en celular (ver abajo)
- **Monitor DGII**: estado de los servicios de facturación electrónica (e-CF) con comprobaciones automáticas cada minuto, disponibilidad e historial de incidentes (ver abajo)

---

## Monitor DGII (disponibilidad de facturación electrónica e-CF)

> **Programador:** las comprobaciones cada minuto las dispara el Cloudflare Worker (`worker.js`) **y, como respaldo independiente, un job `pg_cron` de Supabase** (`monitor-dgii`) que llama a `/api/monitor/cron` con el secreto del Vault. Ver `docs/monitor-dgii.md`.

Módulo dentro de Direct para consultar el estado de los servicios de la DGII. La
comprobación es la **“Obtención de semilla de autenticación”** e-CF: un `GET` de
solo lectura, sin certificado ni credenciales, que **no genera transacciones
fiscales**; valida el código HTTP y la estructura del XML `<SemillaModel>`.
Endpoints oficiales por ambiente (`testecf`, `certecf`, `ecf`) restringidos por
allowlist a `https://ecf.dgii.gov.do`.

Además comprueba la disponibilidad del **subsistema oficial de estatus e-CF**
(`statusecf.dgii.gov.do`, `GET` de solo lectura, sin credenciales). El estado
detallado por servicio de esa API requiere una **ApiKey emitida por la DGII**
(`Authorization: ApiKey …`); si se dispone de ella puede activarse en el futuro.
Otros portales de la DGII (p. ej. `www.dgii.gov.do`) bloquean el acceso desde
servidores, por lo que no son fuentes fiables de estado y no se monitorean.

- **Comprobación cada minuto** desde el servidor (Cloudflare Worker cron,
  independiente del navegador; evita duplicados entre instancias con single-flight).
- **Estados**: Operativo · Degradado · Sin respuesta/Inválida · Sin datos · Sin
  datos recientes · Pausado. Un fallo aislado no se presenta como caída general.
- **Incidentes**: abre tras 2 fallos consecutivos, cierra tras 2 respuestas válidas
  (umbrales configurables). Agrupa fallos del mismo servicio.
- **Métricas reales**: disponibilidad (válidas/ejecutadas) y cobertura
  (ejecutadas/esperadas) por 24h/7d/30d/90d; barras diarias de 90 días; gráfico de
  tiempos. Fechas en UTC, se muestran en America/Santo_Domingo.
- **Cuatro vistas**: Resumen (con resumen general que no se pinta verde si hay
  servicios sin comprobar, sin datos recientes o con incidentes), Incidentes,
  Registro de verificaciones (paginado; distingue programadas de manuales) y
  Configuración (solo admin, con auditoría de quién cambia qué y cuándo).
- **Métricas limpias**: una sola observación por intervalo programado; las
  verificaciones manuales y los reintentos no alteran los porcentajes.
- **Permisos**: todos los usuarios autorizados consultan; solo admin configura,
  pausa, verifica manualmente y administra alertas. Destinatarios de alertas
  privados por firma.
- **Alertas por correo** por cambio de estado (sin duplicados), por el **buzón
  corporativo** (`lib/mail.js`; ya no hay Resend), con
  envío de prueba; pendiente de configurar el proveedor y el heartbeat externo.

Detalles de activación, variables de entorno, fuente oficial y pruebas en
`docs/monitor-dgii.md`.

---

## Analítica de uso (aprender cómo se usa el sistema)

Para entender a qué se dedica cada usuario dentro de SERP y proponer mejoras, se
registra la **navegación del sistema** (no lo que pasa dentro de los portales):

- Tabla `direct_usage_events` (aislada por firma, RLS deny-all, solo servidor vía
  service role). Columnas: `kind` (`module_open` | `portal_view` | `view` |
  `search` | `session` | `feature`), `target` (clave opaca de módulo/portal/vista),
  `meta` (jsonb, solo contadores), `user_id`/`username`, `created_at`.
- API en `api/credentials.js` bajo `?usage=1`: `POST` registra (mejor esfuerzo,
  nunca rompe la app ni filtra errores), `GET` lista (solo admin) para el panel.
- Frontend: helper `trackUsage(kind, target, meta)` en `public/index.html`
  (fire-and-forget, aplasta repetidos en 3s). Instrumentado en apertura de
  portal/módulo, uso del buscador (solo cuenta) e inicio de sesión. Las entradas
  por empresa y los resultados de login siguen en `direct_access_events`.

**Privacidad (regla dura)**: nunca se guardan nombres de empresa, RNC, textos de
búsqueda ni nada de dentro de los portales del gobierno (va cifrado en el
navegador; el servidor no lo ve). La medición es **por usuario con nombre**, así
que debe declararse en la Política de Privacidad y en «Seguridad de los datos»
de Play Store.

**Panel de inteligencia (admin)**: `usageStats` (`?stats=1`) combina
`direct_access_events` y `direct_usage_events` y el panel (`DX.openUsage` en
`public/js/direct-extras.js`) muestra, además de KPIs y actividad por
día/portal/hora: **uso por módulo** (con aviso de módulos nunca usados),
**a qué se dedica cada usuario** (módulo y portal principal, sesiones, búsquedas)
y **cuellos de botella** (empresas con más logins rechazados; el nombre se
resuelve en el navegador). El reporte periódico de recomendaciones es la
siguiente etapa.

## Experiencia móvil

El sistema está pulido para usarse cómodo en el teléfono (preparación para el
lanzamiento en Play Store como app), manteniendo el estilo actual:

- `viewport-fit=cover` + `env(safe-area-inset-*)` para respetar notch y barra de
  gestos en pantalla completa; `theme-color` por tema para la barra del navegador.
- Campos de formulario a 16px en celular para que el navegador **no** haga zoom al
  enfocar; `text-size-adjust:100%` para que no infle el texto.
- Sin destello azul ni retardo de 300ms al tocar (`-webkit-tap-highlight-color`,
  `touch-action:manipulation`); sin scroll horizontal.
- En Accesos: cabecera y márgenes compactos, botón de editar empresa con mayor
  área táctil, y **modales como hoja inferior** en pantallas pequeñas.
- Los módulos (NALA, CAMI, IR-2, DGII, Estimación, Nómina, Conciliación, Estados Financieros) comparten
  `public/css/mobile-base.css` (ahora también enlazado en Direct, Nómina, Conciliación y Activar):
  en ≤640px los campos son de **16px con `!important`** (cada módulo declaraba su propio 11–14px después
  y en iPhone la pantalla se agrandaba sola al tocar un campo) y botones/campos tienen **≥36px** de alto.
- **NALA / Estados Financieros** (`nala.css`, ≤860px): los filtros de la barra superior (empresa, período,
  formato) quedan detrás del botón **«⚙ Filtros»** (`#filters-btn`, clase `.filters-open` en `.topbar`) en vez de
  ocupar un tercio de la pantalla; las tablas muestran cada fila en una línea y se deslizan de lado; las
  ventanas (`.modal`) son **hoja inferior** a todo el ancho con botones fijos abajo; el editor en línea de
  Auditoría cabe en la pantalla y los formularios pasan a una columna.
- **Estimación Fiscal (DGII)**: la cabecera pasa a varias líneas en ≤700px (antes «Exportar Excel» y «Guardar» quedaban
  fuera de la pantalla y no se podían usar en el celular).
- Verificación: Playwright a 390 y 360px (sin desbordes horizontales en ninguna pantalla; las pestañas largas
  se desplazan dentro de su barra).

---

## NALA — 606 y 607

- **Barra de filtros por pantalla**: `SCOPE_BY_VIEW` en `public/nala/js/app.js` define qué controles (empresa, período, formato) y la etiqueta de vista se muestran en cada vista; las que no filtran por ellos (Consulta RNC, Empresas clientes, Equipo, Configuración) no los muestran.
- **«Le toca a» en lotes**: con el permiso `team_manage`, la lista de lotes agrega la columna de oficiales asignados a la empresa (`GET team` → `nala_member_clients`); no lista a admins ni a miembros con `all_clients`.
NALA genera el TXT de la DGII y, además, deja las declaraciones listas en la **Herramienta de Envío oficial** de la DGII, con el mismo flujo para el **606** y el **607**:

- **Copiar y pegar**: entrega las filas en el formato exacto de la herramienta (606: 25 columnas B..Z; 607: 23 columnas B..X) para pegarlas en B12.
- **Excel con macro**: el usuario sube su herramienta oficial (.xlsm) en Configuración → Plantillas DGII y NALA se la devuelve llena (encabezado y filas), conservando el macro intacto.
- **Aprendizaje del TXT de ejemplo**: NALA aprende de TXT ya enviados cómo escribir montos y qué campos deja vacíos, por formato.
- **Enviar a la DGII de la empresa (asistido)**: en el detalle de una exportación, el botón **«Enviar a la DGII de la empresa»** descarga el TXT y pide al shell de Direct que abra la **Oficina Virtual de esa empresa ya logueada** (empareja el RNC de la exportación con su acceso DGII de la bóveda y usa el auto-login del relay, con la tarjeta de códigos cifrada). El usuario solo entra a **Remisión/Envío de Archivos**, adjunta el TXT descargado y envía; el archivo se adjunta a mano porque la DGII no permite adjuntarlo por código. Luego registra el número de recepción con «Registrar envío a DGII». Requiere la bóveda abierta y que exista el acceso DGII de la empresa; si no, NALA lo avisa. Mecanismo: `postMessage` `nala-open-dgii-envio` del iframe de NALA al shell (`public/index.html`), que responde con `nala-dgii-envio-result`.

Detalle en `docs/nala/README.md` y `docs/nala/dgii-606-607.md`.

---

## Cobros (módulo restringido · «Otros accesos»)

Módulo de Direct para gestionar clientes, cobros, recordatorios de pago y promociones por correo y WhatsApp. Aparece como la tarjeta **Cobros** en
«Otros accesos» y es **restringido**: solo lo ven quienes tengan el permiso `access_cobros` (sin atajo para administradores). La migración
`202611230001_cobros.sql` lo concede a **camila** y **root**; al resto se le da marcando «Cobros» en *Usuarios*.

- **Pantalla:** `public/cobros/index.html` (pestaña propia como Nómina/Monitor; recibe el token de Direct por `postMessage`, `cobros-ready` → `cobros-init`). Pestañas: Resumen, Clientes, Cotizaciones, Cobros, Planes, Promociones, Respuestas, Historial.
- **API:** `api/cobros.js` (una sola función; `/api/cobros/<ruta>` por rewrite) + `lib/cobros/{api,logic,messaging}.js`. Todo se filtra por `tenant_id` en el servidor.
- **Tablas:** `cobros_clients`, `cobros_invoices` (moneda `DOP`/`USD` con check), `cobros_campaigns`, `cobros_log`; RLS cerrada, solo service role.
- **Resumen:** por cobrar, vencido y cobrado del mes **separados por moneda** (RD$ y US$ nunca se suman).
- **Recordatorios:** manual (botón «Recordar») y automático con el cron diario `/api/cobros/cron` (`0 12 * * *` UTC, `Authorization: Bearer CRON_SECRET`): marca vencidos y avisa 3 días antes, 1 día antes, el día del vencimiento y cada 3 días en mora, máximo uno por día por cobro (hora `America/Santo_Domingo`).
- **Promociones:** correo, WhatsApp o ambos, a todos o a una etiqueta; variables `{{nombre}}` `{{empresa}}` `{{negocio}}`. Respeta siempre `opt_in_email`/`opt_in_whatsapp` (los recordatorios también). Cada promoción lleva «responde BAJA» y el botón **baja** por canal en *Clientes* apaga el consentimiento.
- **Registro:** cada envío, también el fallido, queda en `cobros_log` con su error. Si falta una credencial el envío falla de forma controlada y se registra; nada se cae.
- **Enlace de pago con PayPal:** al crear un cobro (casilla «Generar enlace de pago con PayPal») o con el botón **Enlace PayPal**, Cobros crea una factura en PayPal (API de Facturas v2, `lib/cobros/paypal.js`, credenciales `PAYPAL_CLIENT_ID`/`PAYPAL_CLIENT_SECRET` ya usadas por las licencias; la app de PayPal debe tener habilitado **Invoicing**) con `send_to_recipient:false` —PayPal no escribe al cliente— y guarda el enlace del pagador en el cobro, que viaja en los recordatorios. El cliente necesita correo. **PayPal no admite DOP**: un cobro en RD$ se factura en US$ con la tasa (RD$ por US$) que se indica y se guarda (`paypal_usd_amount`, `paypal_rate`); el cobro sigue en RD$ en Direct. El pago se detecta con el botón **Verificar pago** o en el cron diario, que marca como pagados los cobros que PayPal ya cobró y deja de recordarlos. Un enlace propio (Azul, CardNET…) se sigue pudiendo pegar a mano. Migración `202611240001_cobros_paypal.sql`. **Si PayPal responde 403 «insufficient permissions»**, la app de PayPal no tiene activado **Invoicing**: se activa en developer.paypal.com → Apps & Credentials → **Live** → la app → Features → Invoicing → Save (Cobros lo explica en el propio mensaje de error).
- **Qué ofrecer (promoción automática):** el cuadro del mensaje automático tiene el selector «Qué ofrecer»: *servicios generales* (páginas web y sistemas a la medida) o *ToPo-CaSa, nuestro sistema de topografía ya en funcionamiento* (para ingenieros y constructoras). `autoPromo(client, offer)` en `lib/cobros/logic.js` (`OFFERS = ['general','topografia']`; una oferta desconocida cae en general); `campaigns/send` y `campaigns/preview` reciben `offer`. El texto de topografía solo dice lo que sabemos (qué es y a quién va, con «responda me interesa» para recibir información), 3 versiones estables por correo, sin enlaces, precios ni funciones inventadas, y **sin firma propia** (la firma de la cuenta de correo sale sola); el enlace de baja se añade igual. Para añadir detalles (nombre del sistema, funciones, enlace) se edita ese texto.
- **Pagar también por transferencia o depósito:** los correos de cobro y recordatorio (aviso del cobro nuevo, vencimientos y mora; `remind()` en `lib/cobros/api.js`) agregan, después del enlace de PayPal, el bloque «También puedes pagar por transferencia o depósito» con banco, beneficiario, la cuenta de la **moneda del cobro** (si falta, la otra) y la cédula, y piden enviar el comprobante (`bankBlock` en `lib/cobros/logic.js`). Los datos NO están en el código: viven en la tabla `cobros_settings` (migración `202612070002_cobros_ajustes.sql`, RLS cerrada, clave `bank` con `{enabled, banco, beneficiario, cedula, cuentas:{DOP:{tipo,numero}, USD:{tipo,numero}}}`); `enabled:false` o sin fila → los mensajes salen como antes. Los comprobantes de pago y las promociones no los llevan.
- **Nombres de la lista limpios:** `cleanName` (`lib/cobros/logic.js`, también en `normalizeRecipients`) quita «< >», paréntesis, comillas y correos sueltos, arregla mayúsculas («starley ferreira G <>» → «Starley Ferreira», «FERRETERIA RAMIREZ SRL» → «Ferreteria Ramirez SRL») y descarta iniciales sueltas al final; si no queda nada útil, el saludo es «Hola,».
- **Agregar un correo suelto a una promoción:** debajo de «Audiencia» hay un campo «➕ Agregar un correo para enviarle la promoción» (con botón «Agregar correo» o Enter; el nombre puede ir al lado). Lo suma a la lista de la campaña y deja la audiencia en «lista de correos», con asunto y mensaje automáticos; se puede repetir para varios. Un solo correo sirve igual que una lista.
- **Promociones a una lista de correos (prospectos):** en *Audiencia* se elige «Lista de correos»: se pega la columna de Excel (correo y, opcional, el nombre al lado; también sirve una línea con comas) o se sube un `.xlsx`, `.xls`, `.csv` o `.txt` (se lee la primera hoja con el lector de Excel local de CAMI). Muestra el conteo de válidos, repetidos e inválidos; el servidor vuelve a validar, quita repetidos, **los correos de la lista de bajas** y a los clientes con el correo desactivado, y envía solo por correo, hasta 150 por envío (en tandas, para no arriesgar el buzón corporativo). `{{nombre}}` usa el nombre pegado junto al correo (sin nombre no queda «Hola ,»). Cada correo lleva el enlace de baja automática (ver abajo), y la tarjeta **Bajas** guarda los correos que lo pidieron (`cobros_optouts`, migración `202611250003_cobros_bajas.sql`; agregar uno también apaga el consentimiento si es cliente). Los envíos quedan en el Historial con el destino.
- **Asunto y mensaje automáticos (lista de correos):** al elegir «Lista de correos» solo se escribe el **nombre interno** de la campaña y se pega la lista; el asunto y el mensaje los genera `autoPromo()` (`lib/cobros/logic.js`) para cada destinatario: presentación de CaSa Labs, qué se ofrece (páginas web, sistemas a la medida, soporte), invitación a responder «me interesa» y firma (`COBROS_TAGLINE`, `COBROS_PLACE`), con el nombre de la persona (sin nombre: «Hola,» y «su negocio»). Hay **3 versiones**, elegidas de forma estable por el correo, para que no sean idénticos; sin enlaces extra (solo el de baja). La pantalla muestra la **vista previa** (`POST /api/cobros/campaigns/preview`, misma función que el envío) y el envío manda `auto: true`. Es solo canal Correo; la casilla «Prefiero escribir yo mismo el asunto y el mensaje» devuelve los campos manuales (que siguen siendo obligatorios en el resto de audiencias). En el historial la campaña queda con asunto «(automático)».
- **Resumen — cobrado total:** `L.totals` devuelve por moneda `receivable`, `overdue`, `paid` (del mes) y `paidTotal` (todos los cobros pagados, de cualquier mes); el Resumen muestra «Cobrado en total» al lado de «Cobrado este mes».
- **Reenviar la factura:** en la tabla de *Cobros* cada fila trae **Facturar** (crea el número FAC-#### y envía el PDF) y **Reenviar** (vuelve a enviar la factura; con número, el botón se llama «Reenviar factura»), en cualquier estado, y muestra «Factura enviada: fecha» (`factura_sent_at`). Usa `POST invoices/:id/factura`.
- **Respuestas a las promociones (pestaña «Respuestas»):** el cron `/api/cobros/cron?slot=inbox` (cada 10 min, `vercel.json`) lee el INBOX del correo de Cobros por IMAP (`lib/cobros/inbox.js`, `imapflow` + `mailparser`; posición guardada en `cobros_inbox_state`, sin marcar nada como leído) y guarda en `cobros_replies` (migración `202612080001_cobros_respuestas.sql`) los correos que contestan una promoción: se reconocen por el enlace de baja firmado que viaja citado en la respuesta (aunque la persona reenvíe desde otro correo) o, si no, porque el remitente ya recibió una promoción. Se ignoran respuestas automáticas, rebotes y correos propios; se corta el texto citado y se clasifica (*Interesado*, *No le interesa*, *Pidió la baja*, *Otra*). Quien responde pidiendo la baja entra solo en la lista de bajas. La pestaña muestra un contador de nuevas; en cada respuesta, **Enviar prueba…** abre un borrador editable con el enlace de prueba de ToPo-CaSa (se guarda una vez arriba, con un teléfono opcional, en `cobros_settings` clave `trial`) pidiendo que se comuniquen con nosotros; al enviarlo queda *Atendida* y registrado en el Historial (tipo «Respuesta»). También hay *Marcar atendido*, *Descartar* y **Revisar buzón ahora**. Lee el buzón **info@** (`INFO_IMAP_USER`/`INFO_IMAP_PASS` y `MAIL_IMAP_HOST`; si no está, el de Cobros); el borrador de respuesta se envía desde **ventas@**.
- **Baja automática con enlace:** cada promoción **por correo** termina con «puedes darte de baja aquí: https://app.casalabs.com.do/baja?t=…» y lleva las cabeceras estándar `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 8058), con lo que Gmail y Outlook muestran su botón «Cancelar suscripción» (baja de un clic). El enlace abre la página pública `public/baja.html` (ruta `/baja`), que muestra el correo enmascarado y pide **confirmar**: la baja se registra solo con el clic (POST a `/api/cobros/unsubscribe`, ruta pública de `api/cobros.js`, con límite de intentos), porque los filtros de correo abren los enlaces y no deben dar de baja a nadie. La baja entra en `cobros_optouts` y apaga el correo del cliente si lo es. El token es un HMAC firmado con la firma y el correo (`lib/cobros/unsub.js`; clave `COBROS_UNSUB_SECRET`, o `CRON_SECRET`, o la clave de servicio) y no caduca; nadie puede darse de baja por otro ni inventar un enlace. La base del enlace es `PUBLIC_APP_URL` (por defecto `https://app.casalabs.com.do`). WhatsApp conserva el aviso para responder BAJA y la tarjeta **Bajas** sigue sirviendo para agregar correos a mano. Los recordatorios, facturas y comprobantes (transaccionales) no llevan enlace de baja.
- **PayPal cobra lo que está en el sistema:** al crear el cobro con «Generar enlace de pago con PayPal», una línea muestra **en vivo cuánto cobrará PayPal**: en US$, «exactamente» el monto del cobro; en RD$, el equivalente en US$ (monto ÷ tasa, redondeado al centavo, la misma cuenta del servidor) con aviso de que PayPal no cobra en pesos. El botón «Enlace PayPal» de un cobro existente pide confirmar ese monto antes de generar el enlace. El cliente paga el monto exacto de la factura de PayPal por el enlace; PayPal no cobra solo (no hay débito automático).
- **Planes de cobro recurrente con corte automático (pestaña Planes):** un plan es un cobro mensual de un cliente (hoy: Save Consultores, **US$210 fijos**: Nexo US$154 + Direct US$56). Cada ciclo: **el día 25** (desde las 8:00 a. m. de RD) crea el cobro, genera su enlace de PayPal y se lo envía al cliente —si el enlace falla no se le escribe nada y se reintenta—; manda los avisos programados (por defecto 5, 3 y 1 días antes y el día límite); **detecta el pago solo** (`/api/cobros/cron?slot=watch`, cada 15 min) y manda el comprobante; y **el día 5 a las 11:55 a. m.** (`?slot=cutoff`, `55 15 * * *` UTC) confirma una última vez con PayPal y, si no se pagó, **suspende Direct y Nexo**. Cuando se registra el pago (PayPal, «Marcar pagado» o transferencia) los **reactiva solos**. Código: `lib/cobros/plans.js` (ciclos y corte, lógica pura), `lib/cobros/enforce.js` (suspender/reactivar) y `processPlan` en `lib/cobros/api.js`. Tablas `cobros_plans` y `cobros_plan_events` y columnas `plan_id`, `period`, `created_notice_at` en `cobros_invoices` (migración `202611260001_cobros_planes.sql`).
  - **Modo simulación (por defecto):** hace todo igual (crea y envía el cobro, detecta pagos) pero a la hora de corte **solo registra** «SIMULACIÓN: se habría suspendido…» y te avisa por correo; no toca ningún acceso. **Modo REAL:** solo root puede activarlo; exige escribir SUSPENDER, un correo de administración, destinos configurados y —si suspende Nexo— `NEXO_COBROS_SECRET` y una prueba de conexión con Nexo.
  - **Salvaguardas:** nunca se corta si PayPal no respondió, si el cobro no tiene enlace de pago (el cliente no pudo pagar), si el plan está pausado o si el cobro está pagado o cancelado; el corte no ocurre antes de la hora indicada (hora de RD, UTC-4 fijo); cada destino (Direct, Nexo) se intenta y se reintenta por separado; todo queda en el historial del plan y llega por correo. Solo root (administrador de la plataforma) crea, edita, pausa, cambia de modo, reactiva o borra planes; el resto del equipo de Cobros los ve.
  - **Direct:** suspender es `direct_tenants.license_status = 'suspended'` (reactivar: `'active'`): bloquea a **todos** los usuarios de la firma, no a root. **Ojo:** la única firma de Direct hoy es SAVE CONSULTORES SRL, que incluye a quienes usan Cobros; su licencia (`license_until`) además vence el 15/12/2026 (+5 días de gracia).
  - **Nexo:** otra base de datos. Cobros le habla por la Edge Function `cobros-license` (código en `supabase/nexo/cobros-license/`, con README de despliegue), protegida con el secreto compartido `NEXO_COBROS_SECRET` (Vercel y Nexo; URL opcional `NEXO_COBROS_URL`): `status`, `suspend`, `reactivate` por id o nombre exacto, nunca suspende «CaSa Labs» y deja cada cambio en `license_events`. La regla antigua de Nexo (`enforce_payment_deadlines`, `settings.payment_reminder`, límite el 15) sigue activa: al pasar una empresa a Cobros hay que quitarle `payment_reminder` para no tener dos reglas.
  - **Quien opera Cobros no se queda fuera:** `direct_profiles.keeps_access_when_suspended` (migración `202611270001_mantener_acceso_si_suspendida.sql`) deja entrar a una persona aunque la licencia de su firma esté suspendida o vencida, igual que root pero **sin** privilegios de administración (`bypassesLicense` en `lib/licenses.js`, usado en `lib/auth.js` y en el login). Por defecto nadie la tiene; se concedió a **camila**. Quitarla: `update direct_profiles set keeps_access_when_suspended = false where id = '…'`.
  - **Nexo se entera de cada pago:** al registrarse un pago del plan (PayPal, botón o transferencia) Cobros llama a la acción `mark_paid` de la función de Nexo con el período de Nexo (`período del cobro − 1 mes`: el ciclo del 25-nov al 5-dic es el 2026-11), para que la regla antigua de Nexo (`enforce_payment_deadlines`, límite el 15) **no suspenda a quien ya pagó**; si Nexo no responde se reintenta en cada revisión y queda en el historial. Se hace aunque el plan esté en simulación, en cuanto `NEXO_COBROS_SECRET` esté configurado.
  - **Pagos detectados cada 15 minutos:** el vigilante (`?slot=watch`) consulta a PayPal el cobro abierto del plan en cada pasada, no solo a la hora de corte.
  - **Errores de PayPal con motivo:** los errores 4xx de PayPal incluyen ahora su `details` (código, campo y descripción), y el historial del plan registra un `link_failed` nuevo cuando el motivo cambia, para saber qué corregir cuando no se puede generar el enlace.
  - **Frecuencia del plan (mensual, trimestral…):** `interval_months` (1, 2, 3, 4, 6 o 12; migración `202612070001_cobros_planes_frecuencia.sql`) y `anchor_month` (AAAA-MM del primer ciclo). Con frecuencia mayor a 1, `cycleFor` solo empieza un ciclo en los meses del ancla (p. ej. trimestral con ancla 2026-12: dic, mar, jun, sep) y entre ciclos sigue el último. El formulario del plan tiene el selector «Frecuencia» y «Mes del primer cobro»; la tarjeta dice «cada 3 meses». Primer uso: Jorge Cardoza, US$80 trimestral (cobrar el 5, límite el 10).
  - **Ciclo del mismo mes:** si el día límite es **mayor** que el de crear (p. ej. cobrar el 5 y límite el 10), el cobro vence el **mismo mes** (`cycleFor` en `lib/cobros/plans.js`); si es menor o igual (cobrar el 25, límite el 5) sigue venciendo el mes siguiente. El corte usa siempre la fecha de vencimiento del propio cobro. Plan de Save desde el 7 dic 2026: se envía el cobro el día 5 y se congela el día 10 a las 11:55 (RD).
  - **Resumen del día 25 («¿pagó?»):** al crear el cobro nuevo del ciclo, el correo de administración del plan recibe un resumen (`planPaymentDigest` en `lib/cobros/api.js`) con los cobros anteriores del cliente —pagados, pendientes o vencidos sin pagar, con los días de atraso— y una primera línea que dice si pagó todo lo anterior o no. Sale una sola vez por ciclo, aunque el plan esté en simulación.
  - **Correo de avisos de administración:** los planes nuevos lo traen puesto con `info@casalabs.com.do` (cambiable con `COBROS_ADMIN_EMAIL` o en «Opciones avanzadas»); el plan de Save ya lo tiene.
  - **Formulario del plan:** el calendario se lee como una frase («Se cobra el día 25 de cada mes, y el cliente tiene hasta el día 5 del mes siguiente para pagar») con un ejemplo en vivo con fechas; hora de corte, avisos, firma de Direct, empresa de Nexo y correo de administración están en «Opciones avanzadas».
  - Pruebas: `tests/cobros/plans.test.js` (ciclos, corte a las 11:55, simulación vs. real, salvaguardas, reactivación).
- **Tabla de cobros y edición:** cada fila muestra el cliente, el concepto (con 🔗 al enlace de pago y el número de factura), el monto, el vencimiento, el estado, los **Avisos** («Avisa: …» y «Enviados: N · último …») y dos líneas de acciones: **✏️ Editar · Facturar/Reenviar · Marcar pagado** y, debajo, **PDF · Enlace PayPal · Verificar pago · Avisos · Recordar**. **Editar** (cobros pendientes o vencidos; `PATCH /api/cobros/invoices/:id`) cambia cliente, concepto, monto, moneda, vencimiento y enlace de pago; si el cobro estaba vencido y se mueve el vencimiento al futuro, vuelve a pendiente. Si se cambia el **monto o la moneda** y el cobro tiene factura de PayPal, esa factura se **cancela** en PayPal (para que no se pague el monto viejo), el enlace se desvincula —hay que generar uno nuevo— y se descartan las líneas de la cotización (ya no suman). Un cobro pagado o cancelado no se edita.
- **Calendario de avisos (qué días y cuántos correos por día):** en el formulario de cobros hay un **calendario** donde se tocan los días exactos en que se envía un correo al cliente (el día de vencimiento sale con borde dorado). Atajos: «Todos los días hasta el vencimiento», «Última semana», «Día del vencimiento», «Limpiar» y «Marcar rango» (Desde/Hasta). Se elige además **cuántos correos por día** (1, 2 o 3): salen en las corridas del cron de las **8:00, 13:00 y 18:00 hora de RD** (`/api/cobros/cron?slot=1|2|3`, `0 12`, `0 17` y `0 22` UTC); un cobro con N correos al día usa las N primeras, y `last_reminder_day`/`reminders_today` evitan repetir una corrida. Casilla «Si vence sin pagarse, seguir avisando cada 3 días» (por defecto marcada). El botón **Calendario de avisos** de cada cobro abre el mismo calendario para cambiarlo. Sin días elegidos se avisa 3 y 1 días antes (regla anterior). **Cada correo sube de tono** según cuántos recordatorios ya se enviaron de ese cobro: 1.º «Se acerca tu fecha de pago», 2.º «Recordatorio: tu pago vence pronto», 3.º en adelante «Aviso importante: pago pendiente»; el día del vencimiento «Hoy vence tu pago» y vencido «Pago vencido». Columnas `remind_dates`, `remind_per_day`, `remind_overdue` (migración `202611250004_cobros_calendario_avisos.sql`); `remind_days` queda como regla antigua. Antes: «cantidad de avisos + primer aviso» (`spreadDays`), que el servidor aún acepta (p. ej. al convertir una cotización).
- **Tasa RD$ por US$ automática:** para el enlace de PayPal de un cobro en RD$ el campo de tasa se llena solo (`GET /api/cobros/fx`, `lib/cobros/fx.js`) con la tasa de mercado de `open.er-api.com` (diaria, sin llave), redondeada hacia arriba a 2 decimales y editable. Como los bancos venden más caro que el mercado, `COBROS_RATE_MARKUP_PCT` (ej. `1.5`) suma ese porcentaje para acercarse a la tasa de venta más alta; si la fuente falla se escribe a mano.
- **Cotizaciones y factura comercial (sin ITBIS, sin NCF):** pestaña **Cotizaciones**: cotización numerada por firma (`COT-0001`) con líneas (descripción, cantidad, precio), validez y notas; se **envía por correo con el PDF adjunto**, se descarga en PDF, se marca aceptada/rechazada y **se convierte en cobro** (mismas líneas, fecha de vencimiento y, si se quiere, enlace de PayPal). En **Cobros**, el botón **Facturar** envía al cliente la factura comercial (`FAC-0001`, número fijo por cobro) con el PDF adjunto y el enlace de pago si está pendiente; **PDF** la descarga. Este sistema **no maneja ITBIS** y los documentos dicen «sin valor fiscal (no incluye NCF)»: la factura con NCF/e-CF se sigue emitiendo en Digisign. PDF con `pdf-lib` (`lib/cobros/docs.js`); `lib/mail.js` acepta adjuntos. Tabla `cobros_quotes` y columnas `items`, `factura_seq`, `factura_sent_at` (migración `202611250002_cobros_cotizaciones.sql`). Los envíos usan el correo del cliente y respetan su consentimiento.
- **Formato de los PDF:** idéntico a la factura de muestra de CaSa Labs (`lib/cobros/docs.js`): logo, «FACTURADO A / COTIZADO A», tabla *Concepto · Descripción · Monto*, total, notas, **Pago recibido** (estado, método, ID de transacción y franja azul/verde con monto y fecha de pago; en una factura pendiente muestra «Pago» con el vencimiento y el enlace), términos y condiciones, y **Aceptación con la firma de CaSa Labs** y la línea para la firma del cliente. Cada línea admite una descripción opcional (periodo, alcance). El logo y la firma van en `lib/cobros/assets.js` (base64). Se pueden cambiar con `BUSINESS_NAME`, `COBROS_TAGLINE`, `COBROS_PLACE` y `COBROS_TERMS` (términos, una línea por punto).
- **Comprobante de pago automático:** al marcar un cobro como pagado (botón, o PayPal confirmado), Cobros envía al cliente un **comprobante de pago** (número `REC-XXXXXXXX`, concepto, monto, fecha y, si fue por PayPal, el equivalente en US$ y la tasa) por los canales que aceptó, **una sola vez** (`receipt_sent_at`); si el envío falla, el cron lo reintenta durante 3 días. Queda en el historial como «Comprobante». No es un comprobante fiscal con NCF. Migración `202611240002_cobros_recibos.sql`.
- **Correo propio de Cobros:** Cobros envía con **su propia cuenta**, sobre el mismo servidor SMTP de Direct pero con **otro usuario**: variables `COBROS_SMTP_USER` y `COBROS_SMTP_PASS` (obligatorias; el buzón debe existir en el servidor de correo). El servidor y el puerto se heredan de `MAIL_/LICENSE_/MONITOR_SMTP_HOST/PORT` salvo que se definan `COBROS_SMTP_HOST`/`COBROS_SMTP_PORT`; el nombre visible sale de `COBROS_FROM_NAME` (o `BUSINESS_NAME`); la copia en «Enviados» usa `MAIL_IMAP_HOST` (o `COBROS_IMAP_HOST`) con el usuario y la clave propios (`COBROS_IMAP_USER`/`COBROS_IMAP_PASS` si difieren). **Es estricto:** si falta `COBROS_SMTP_USER` o `COBROS_SMTP_PASS`, Cobros **no** usa el buzón compartido de licencias y Monitor: el envío falla de forma controlada, queda en el historial y la pantalla avisa «Falta configurar el correo de Cobros». Implementado con `accountConfig('COBROS')` en `lib/mail.js`; el buzón compartido no cambia.
- **Variables de entorno (Vercel):** `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` (ej. `whatsapp:+14155238886`), `BUSINESS_NAME` (valor de `{{negocio}}`; por defecto «Casa Labs») y `CRON_SECRET` (ya usado por NALA/Nómina; también acepta `COBROS_CRON_SECRET`).
- **Twilio (WhatsApp) — configuración:** `TWILIO_ACCOUNT_SID` (empieza con `AC`), `TWILIO_AUTH_TOKEN` (secreto: se pone solo en Vercel), y el remitente: `TWILIO_WHATSAPP_FROM` (`whatsapp:+1…`; el prefijo se añade solo) **o** `TWILIO_MESSAGING_SERVICE_SID` (`MG…`, tiene prioridad). El sandbox de Twilio (`whatsapp:+14155238886`) solo escribe a números que enviaron antes el código «join …». Con un número propio, WhatsApp solo permite **texto libre dentro de las 24 h** desde que el cliente escribió; para escribir primero (recordatorios, promociones) hace falta una **plantilla aprobada** (Twilio → Messaging → Content Template Builder). `twilioConfig`, `twilioError` (traduce códigos como 63016, 63015, 63007, 63003, 21211, 21608, 20003) y `twilioCheck` (comprueba las credenciales sin enviar) están en `lib/cobros/messaging.js`; el botón «Probar buzones» los usa y, si se da un número, envía un WhatsApp de prueba. Prueba en `tests/cobros/unit.test.js`.
- **Limitaciones:** WhatsApp fuera de la ventana de 24 h exige plantillas aprobadas por Meta (no incluidas); el cobro ocurre en el enlace de pago externo (Azul, CardNET, Fygaro, PayPal): el sistema registra y recuerda, **no procesa pagos**; los envíos masivos van sin cola (lotes de 5, máximo 150 destinatarios por campaña); la baja es manual (cuando el cliente responde BAJA se pulsa «baja»), un enlace de baja automático requeriría una ruta pública.
- **Pruebas:** `npm run test:cobros`.

## Estructura del proyecto

```
SERP/
├── api/                   — Funciones serverless (auth, credentials, clients, users, nala, nomina)
├── lib/                   — Núcleo: auth, tenant, db/supabase y librerías NALA y Nómina
├── public/
│   ├── activar.html       — Alta de una firma nueva con el enlace de licencia
│   ├── index.html         — App Direct (HTML + CSS + JS)
│   ├── js/                — direct-extras (inicio, historial, tarjetas, permisos)
│   ├── cobros/            — Cobros (clientes, recordatorios y promociones; restringido)
│   ├── nala/              — App NALA (módulos + asistente)
│   └── nomina/            — App Nómina (empleados, columnas, períodos)
├── worker.js              — Relay Cloudflare Worker de los portales
├── supabase/migrations/   — Migraciones SQL (tenants, sesión única, NALA, Nómina, eventos Direct, …)
├── tests/                 — Pruebas Node (test:direct, test:nala, test:nomina)
└── vercel.json            — Ruteo de API y archivos estáticos
```

---

## Tecnologías

- **Frontend**: HTML + CSS + JS vanilla — sin frameworks
- **Cifrado**: Web Crypto API (AES-256-GCM, PBKDF2)
- **Backend**: Vercel Serverless Functions (Node.js)
- **Base de datos**: Supabase (PostgreSQL + Auth)
- **Relay de portales**: Cloudflare Worker (`portal-rd-relay`)
- **Despliegue**: Vercel (dominio `app.casalabs.com.do`), auto-deploy desde `main`

---

## Licencias y alta de firmas nuevas

Cada cliente que compra Direct es una **firma (tenant)** propia, aislada de las demás. Todas comparten la misma infraestructura (el relay de Cloudflare y la clave de OpenAI son de la plataforma: **ninguna firma configura ni toca claves ni código**); una firma nueva solo carga su información (clientes y empresas por Excel, accesos) y empieza a trabajar.

- **Administrador de la plataforma:** el usuario `root` (firma Save) tiene `direct_profiles.is_platform_admin = true`. La gestión de licencias vive en la pestaña **Licencias** del módulo **Cobros** (solo se muestra al administrador de la plataforma: `GET /api/cobros/me` devuelve `platformAdmin`); ya no hay botón de llave en el encabezado. La pestaña usa la misma API de licencias y solo él puede usar `/api/licenses/list|create|resend|revoke|extend|suspend|resume`. Una firma de cliente, aunque su administrador sea `admin`, no puede.
- **Emitir:** en el panel se registra cliente, correo, plan (etiqueta), meses y tope de usuarios. Se crea una fila en `direct_licenses` con el **hash** del token (el token en claro solo viaja en el enlace) y se manda por correo `https://app.casalabs.com.do/activar?t=…` (SMTP `LICENSE_SMTP_*`; si no existen usa el buzón del monitor `MONITOR_SMTP_*` / `MONITOR_ALERT_FROM`; si no hay correo, el panel muestra el enlace para copiarlo). El enlace es de **un solo uso** y vence en 14 días; se puede reenviar (genera uno nuevo y anula el anterior) o anular.
- **Activar** (`/activar`, página pública): el cliente elige nombre de firma, usuario y contraseña. La bóveda se crea **en su navegador** con el mismo esquema que el primer uso de Direct (llave PBKDF2 `v2$` de la contraseña envuelve un secreto aleatorio; verificador en `direct_config`). El servidor reclama la licencia de forma atómica, crea la firma (`direct_tenants`), el usuario administrador (todos los módulos y portales), la config de la bóveda y, si algo falla, deshace todo y deja la licencia pendiente. Usuario repetido → 409; usuarios reservados (`root`, `admin`, `soporte`…) no se permiten.
- **Vigencia:** `direct_tenants.license_until` (la firma Save y las anteriores a las licencias tienen `null` = sin vencimiento). Pasado el vencimiento hay **5 días de gracia** (aviso en Accesos); después la firma no puede iniciar sesión ni usar la API (los datos se conservan). `license_status = 'suspended'` bloquea de inmediato. `lib/licenses.js` (`stateOf`, caché de 60 s por firma) lo aplica en `lib/auth.js` y en el login con un mensaje claro. El panel permite **+1 mes / +12 meses**, suspender y reactivar (la firma de la plataforma no se puede suspender).
- **Cobros manda sobre el vencimiento:** si la firma tiene un plan activo en Cobros (`cobros_plans.active` con `direct_tenant_id` = la firma), `stateOf(t, now, billed)` en `lib/licenses.js` ignora `license_until` (código `cobros`, sin bloqueo ni gracia): el acceso lo decide Cobros, que suspende (`license_status = 'suspended'`) al vencer un cobro sin pagar y reactiva al registrar el pago. `tenantState` lo consulta (`billedByCobros`) y la lista de Licencias lo muestra («Al día · manda Cobros», `billedTenantIds`). Una firma sin plan en Cobros sigue sujeta a la fecha y a los 5 días de gracia. Prueba en `tests/licenses/bypass.test.js`.
- **Administrador de la plataforma y vencimiento:** `root` (`is_platform_admin`) nunca queda bloqueado, aunque venza o se suspenda la licencia de su propia firma (`lib/auth.js` y login); los demás usuarios de esa firma sí. Así, si a la firma de la plataforma se le pone vencimiento (p. ej. un contrato de 2 años a US$150 al mes), `root` sigue administrando las licencias.
- **Tope de usuarios:** `direct_tenants.max_users` (null = sin tope) se valida al crear usuarios (`POST /api/users`).
- **Cobro con PayPal (suscripción mensual o anual por usuario):** los botones de tu web crean la suscripción elegida, de US$20 por usuario al mes o US$220 por usuario al año (un mes gratis), sin límite de usuarios. PayPal avisa al webhook `POST /api/licenses/paypal-webhook`, que **verifica la firma** con la API de PayPal, **consulta la suscripción** (la fuente de verdad es PayPal, no el aviso) y: (1) si es nueva y está `ACTIVE`, crea la licencia con el número exacto de usuarios pagados y le manda el enlace de activación; (2) en cada cobro (`PAYMENT.SALE.COMPLETED`) la vigencia de la firma pasa a `billing_info.next_billing_time` (idempotente: no se suma dos veces); (3) cancelar, suspender, vencer o fallar el cobro solo cambia `paypal_status`: lo ya pagado se respeta y, si no hay más cobros, la firma vence sola (gracia de 5 días). Una suspensión puesta a mano por root no se revierte con un cobro. El webhook escribe en los logs de Vercel cada aviso recibido, si la firma no se pudo verificar (y por qué) y el resultado (`[paypal] …`), para diagnosticar. Los avisos se registran en `direct_paypal_events` (sin duplicados; un aviso que falló se reintenta). Planes autorizados: mensual `P-40C63856H2223050UNLRQ22A` y anual `P-3Y610531YH220333YNLRQ22I`. Migración `202610290002_paypal.sql`.
- Migración `202610290001_licencias.sql`. Pruebas: `npm run test:licenses` (API de punta a punta en el stack local: permisos, activación, aislamiento, vencimiento, suspensión, tope).

---

## Pruebas

```bash
npm run test:direct   # app Direct + relay (worker.js)
npm run test:nala     # flujo fiscal NALA (unit + UI)
npm run test:licenses # licencias y alta de firmas (stack local)
```

---

## Acceso desde Nexo (identidad verificada)

Nexo (`nexo.casalabs.com.do`) y Direct usan proyectos de Supabase distintos, así que no comparten sesión. El botón **Direct** del menú de Nexo (solo personal de CaSa Labs y administración de la plataforma) pide a su función `direct-sso` un **pase firmado** (HMAC-SHA256, vigencia de 2 minutos) con el correo y nombre de la persona y abre `https://app.casalabs.com.do/#nexo=<pase>`.

- `public/index.html` (`readNexoPass` / `applyNexoHint`) borra el fragmento de la URL de inmediato y envía el pase a `POST /api/auth/login` con `{ nexoPass }`. `api/auth/login.js` (`nexoPass`) verifica la firma con `NEXO_SSO_SECRET` (variable de Vercel, igual a `app_settings.direct_sso_secret` en Nexo), la vigencia y busca el usuario en `direct_nexo_links`.
- Solo se **rellena el usuario** y se avisa «Identidad verificada desde Nexo». La contraseña de Direct sigue siendo obligatoria: con ella se abre la bóveda cifrada de credenciales, que el servidor nunca puede abrir. El pase no abre sesión por sí solo.
- Un correo de Nexo sin fila en `direct_nexo_links` recibe «Tu usuario de Nexo no está vinculado a Direct». La tabla (migración `202612120001_nexo_links.sql`) solo la lee el servidor (RLS activa, sin acceso de `anon`/`authenticated`). Hoy: `info@casalabs.com.do` → `root`. Para vincular a otra persona: `insert into public.direct_nexo_links (nexo_email, user_id) ...` con el correo en minúsculas.

## Migraciones requeridas

Aplica las migraciones de `supabase/migrations/` en orden (la más reciente, `202611130001_estados_financieros`, crea las tablas `fin_*` y `direct_profiles.access_estados`). Entre otras: crean el tenant inicial `Save` y asocian los datos actuales, activan la sesión única por usuario, crean las tablas de NALA y los eventos de Direct (historial de entradas y permisos por empresa).

---

## Alta de una empresa nueva y carga por Excel

**CAMI · análisis guardados.** Tabla `cami_analisis` (migración `202610230001_cami_analisis.sql`: por tenant, `borrador` único por usuario con índice parcial, `data` jsonb comprimido `{v,gz}`, `resumen` para la lista; RLS cerrada, solo service role). API en `lib/cami-analisis.js`, enrutada desde `api/ir2/resumen.js` con `?tipo=cami-analisis` (sin función serverless nueva): `GET` lista / `?id=` / `?borrador=1`, `POST` (borrador, copia nueva o actualizar por `id`), `DELETE`. Permiso: administrador o `access_cami`; borrar copia: autor o administrador. Cliente: `public/cami/analisis.js` (cargado al final de `itbis-web.html`): captura `STATE`/`CARD_STATE`/`IR2_STATE`, nombres de archivo y los campos con `id`; comprime con `CompressionStream`; autoguarda con debounce de 1.8 s enganchando `handleFile`/`handleCardFile`/`handleIR2File`/`resetMod`/`resetIR2` y los eventos `input`/`change`; usa el token de la pestaña de Direct (`window.opener`, con `directRefresh` ante un 401). Pruebas: `npm run test:cami`.

**Cron de Nómina.** `lib/nomina/cron.js` debe importar el cliente como `const supabase = require('../supabase')` (el módulo exporta el cliente directamente, no un objeto): con `{ supabase }` quedaba `undefined` y `/api/nomina/cron` (Vercel cron `0 13 * * *`) fallaba con «Cannot read properties of undefined (reading 'from')».

**Formulario IR-2 (`public/ir2/`).** `formulario.js` define las casillas del formulario (`CAS`: celda de la plantilla, tipo `in`/`calc`/`pct`), sus fórmulas (`compute`, mismas del Excel oficial) y `buildXlsx`, que edita el XML de `IR-2.template.xlsx` (copia del Excel de la DGII sin vínculos externos ni datos de empresa; hoja protegida como el original) escribiendo solo los valores de las celdas: conserva diseño, celdas combinadas y fórmulas internas, y deja `fullCalcOnLoad`. Las casillas calculadas escritas a mano se escriben como valor fijo. La pestaña «Formulario IR-2» de `index.html` toma los valores automáticos de `derivados()` (A/B ← ingresos brutos, 1 ← utilidad antes de ISR, 2 ← no deducibles, 3 ← exentos, 8 ← pérdidas anteriores, 13 ← anticipos, 14 ← retenciones, 21 ← ISR percibido) y guarda lo manual en `localStorage` (`ir2_form_<rnc>_<año>`). Pruebas: `npm run test:ir2`.

**Exportar Excel (Estimación Fiscal).** `exportEstimacion` (`public/dgii/index.html`) arma con SheetJS un libro con una hoja por módulo de `MODS` (columnas en `EXPORT_COLS`, totales en `EXPORT_SUMAR`) a partir de `DATA` y lo descarga como `ESTIMACION <NOMBRE> <AÑO>.xlsx`; sin llamadas al servidor.

**Importar IR-2 (Excel).** `importIr2File` (`public/dgii/index.html`, pestaña Gastos NCF) lee con `/cami/vendor/xlsx.full.min.js` la hoja `606` del Excel del IR-2: localiza el encabezado («Tipo Bienes y Servicios Comprados», «Total Monto Facturado»), agrupa por código de tipo (01–11) y arma filas `{tipo_gasto:'NN - Nombre', monto, cantidad_ncf, ajuste_de}` con el catálogo de NALA. Reemplaza las filas de los tipos presentes y verifica RNC (hoja `J`) y año (Fecha Comprobante). Suma las líneas del 606, no el resumen del archivo (que puede diferir).

**Anexo J (`public/ir2/anexos.html`).** `importGastos` lee `data.gastos` de `GET /api/ir2/resumen?tipo=dgii-modulos` enviando `Authorization` y `X-Direct-Session` (de `localStorage.direct_session_id`); sin ese encabezado el servidor responde 401. Si la respuesta no es OK se muestra un aviso en `#source-note`.

**Estimación Fiscal ← NALA (606).** `applyNalaGastos` (`public/dgii/index.html`) mezcla las filas `origen:'nala'` (refrescadas en cada carga desde `fuente=nala`) con las del usuario, que se conservan; una fila de NALA editada a mano pasa a ser del usuario y guarda `ajuste_de` (tipo de gasto original) para que no se vuelva a agregar. Aviso si una fila manual repite un tipo de gasto de NALA; «Dejar solo NALA» (`replaceGastosNala`) borra las manuales.

**CAMI — detección de columnas.** `detectCols` (`public/cami/itbis-web.html`) busca primero por alias exactos; para `itbis_retenido` (606/607) y `retenido` (tarjetas) añade un respaldo que acepta cualquier encabezado con «reten…» que no sea ISR/renta/tipo/porcentaje (p. ej. «ITBIS Retenido por Terceros» del 607 de NALA). En NALA, el cuadro de advertencias de exportación (`askWarnings`) trae el motivo prellenado.

**Sincronizar con la lista oficial (Direct).** Nombre y RNC de las empresas de la bóveda van dentro del `ct` cifrado de `direct_credentials`, por lo que solo se pueden cambiar en el navegador. El botón admin «Sincronizar con lista oficial» (`openSyncModal`/`applySync` en `public/index.html`) descifra cada credencial, la cruza con `GET /api/clients` (`direct_clients`) por RNC o nombre exacto (sin sufijos SRL/EIRL/SA…), y re-cifra con `companyName` y `rnc` oficiales vía `POST /api/credentials` (lotes de 40, mismos `id`). Opcionalmente crea las empresas oficiales ausentes como acceso `dgii` (`username` = RNC, clave vacía). Coincidencias por prefijo solo se listan.

**CAMI — tipo de ITBIS por factura (607) y revisión del 606** (`public/cami/itbis-web.html`). `process607(rows, overrides)` acepta un mapa `{índice de factura: tasa}`; con la tasa elegida y el ITBIS facturado reconstruye `_gravado = ITBIS / tasa` y deja el resto como `_exento`, y devuelve `facturas` (para el panel) y `overrides` (se guardan en el snapshot del análisis). `setTipo607` reprocesa `allRows` con los nuevos tipos y vuelve a renderizar. `process606` devuelve `revision`: una fila por factura con alertas (`Sin NCF`, `NCF inválido`, `NCF duplicado`, `Sin RNC`, `Sin fecha`, `ITBIS mayor al 18%`, `Retenido mayor al ITBIS`), mostradas en una tabla con búsqueda, filtro y páginas de 100. Por factura, si las formas de pago suman `|monto| + ITBIS` (y no `|monto|`), el monto del 607 se interpreta como **sin ITBIS** y `_total` = monto + ITBIS; así el cuadre de formas de pago del IT-1 no deja diferencia. `get607GrossTotal` aplica la misma regla en conjunto (formas de pago = bruto + ITBIS ⇒ bruto + ITBIS), y `analisis.js` reprocesa 606/607 desde `allRows` al restaurar un análisis guardado. `process607` devuelve `summary.constr` ({count, facturado sin ITBIS, gravado, exento, itbis}) de las facturas `C18`; `exportIT1DGII` pone `constr.facturado` en `T56` del Anexo A (casilla 34), cachea `W56/T59/W59/W60` (monto sujeto = 10 %), suma ese monto a `V26` del IT-1 y resta `constr.exento` de `V18` (la casilla 38 llega a `V20` por la fórmula de la plantilla). El tipo `C18` («18 % Construcción») calcula igual que 18 % (base gravada = ITBIS ÷ 0,18, el resto exento) pero suma en la tarjeta «ITBIS Construcción» (`byTasa.t10`) en vez de en la de 18 %.

Cuando se vende el sistema a una firma nueva (p. ej. `Contadores del Este`), se crea primero su **tenant** y su administrador. Ese administrador no hereda usuarios, clientes ni credenciales de Save. Luego se sube el Excel de esa firma, que valida encabezados, formatos y duplicados y crea/actualiza solo sus clientes. Una carga debe ejecutarse siempre dentro del tenant correcto.

El script `upload-companies.mjs` lee el Excel de credenciales y las sube a la bóveda cifrada:

```bash
DIRECT_ADMIN_PASS='…' node upload-companies.mjs ruta/al/archivo.xlsx   # DIRECT_ADMIN_USER opcional (por defecto root)
```

El script inicia sesión como admin, deriva el masterKey en local, cifra cada credencial con AES-256-GCM y hace PUT a la API. El servidor nunca ve las contraseñas en texto plano.

**Cobros — envíos repetidos:** tabla `cobros_repeats` (migración `202612180001_cobros_repeticiones.sql`): mensaje + lista (`emails`), `every_days` (1–90), `ends_at` (hasta 365 días), `next_run_at`, `runs`, `status` (`active`/`finished`/`stopped`). `api.runRepeats()` corre en la pasada `slot=inbox` del cron (antes de `runOutbox`): reclama la serie moviendo `next_run_at`, quita bajas (`cobros_optouts`) y clientes con `opt_in_email=false`, genera el mensaje (`L.autoPromo` o plantilla) y encola en `cobros_outbox` (buzón `noreply`); al llegar a `ends_at` queda `finished`. `runOutbox` revisa otra vez bajas y `opt_in_email` al enviar. Rutas `GET/POST repeats`, `POST repeats/:id/stop|delete`. UI en `public/cobros/index.html` (casilla «Repetir este envío automáticamente» y tarjeta «Envíos repetidos»). Pruebas en `tests/cobros/repeats.test.js`.

**Cobros — textos de promoción:** `L.autoPromo(client, offer)` (`lib/cobros/logic.js`) genera por destinatario el asunto y mensaje de las ofertas `general`, `topografia`, `nexo` y `direct` (3 variantes estables por correo, firma «Saludos, {negocio}», sin precios ni enlaces; el pie de baja se añade al enviar). Pruebas en `tests/cobros/unit.test.js`.

**Cobros — resumen (tablero):** `api.dashboard` (`lib/cobros/api.js`) ahora devuelve además `overdue` y `upcoming` (hasta 6 cada uno, con cliente, concepto, días), `monthly` (cobrado de los últimos 6 meses por moneda), `openCount`, `paidCount` y `promo` (`sent30`, `repeatsActive`, `repliesNew`, `optouts`, `failed30`; `null` si esa consulta falla). `vResumen` (`public/cobros/index.html`) lo pinta con tarjetas, gráfico de barras SVG/CSS, lista de vencimientos y atajos a las pestañas (`[data-tab]`). Pruebas en `tests/cobros/dashboard.test.js`.

**Cobros — pestaña Promociones:** `vPromos` (`public/cobros/index.html`) muestra estadísticas (`campaigns`, `repeats`, `optouts`, `groups`) y el formulario `#f-camp` en 3 pasos (`.step-h`): destinatarios, mensaje (`#offer-cards` con botones `.offer` que fijan el `<select id="offer" hidden>` y refrescan la vista previa) y envío (`#rp-seg`: «Enviar ahora» / «Repetir automáticamente», que marca `#rp-on` vía `rpSet`). Los ids y la lógica de envío por tandas, grupos y repeticiones no cambian.

**Cobros — pestaña Clientes:** `vClientes` (`public/cobros/index.html`) pinta estadísticas, el formulario `#f-cli` (oculto si ya hay clientes; se abre con `#cli-toggle`) y la tabla `#cli-body`, filtrada en el navegador por `#cli-q`, `#cli-tag` y `#cli-cons`. Las bajas y eliminaciones siguen usando `data-optout` y `data-delcli` (mismas rutas de la API).

**Cobros — Respuestas reales:** `scanInbox` (`lib/cobros/api.js`) solo guarda un correo reconocido por remitente (no por el enlace de baja) si `inbox.isReply(msg)` (lleva `In-Reply-To` o asunto «Re:/RV:») o si pide la baja; `classify` descarta más rebotes y respuestas automáticas. `repliesCount` y el tablero cuentan `status='new'` con `class` `interest`/`other`. La pantalla filtra en el navegador con `REPF`/`RFN` (Por atender, Interesados, Atendidas, No interesados, Bajas, Todas).

**Cobros — lectura de ventas@:** `scanInbox` (`lib/cobros/api.js`) lee primero el buzón de respuestas (info@) y después, si `VENTAS_IMAP_*` (o el usuario/clave de `VENTAS_SMTP_*` con `MAIL_IMAP_HOST`) está configurado y es otro usuario, el de ventas@ con la misma lógica (`scanBox`): posición propia en `cobros_inbox_state` (`inbox-ventas`), solo guarda respuestas reconocidas (`recognize` + `isReply`) y un fallo ahí se devuelve en `ventas.error` sin afectar a info@.

**CAMI — diseño de la estimación fiscal:** `#ef-card` usa las clases `.ef-*` (encabezado, `#ef-steps`, `#ef-kpis`, `.ef-tile` por archivo, `.ef-res` para el resultado). `efUi()` (llamada desde `efResumen`/`efInit`) marca las tarjetas de carga y los pasos y pinta las cifras clave. Los ids de los campos y la lógica de cálculo no cambian.

**Pulido visual compartido:** `public/css/direct-polish.css` (cargado al final de CAMI, NALA, Nómina, Estados, IR-2, Conciliación, Mora, Monitor y DGII, con `?v=1`) solo refina —sombras, transiciones, foco, filas resaltadas, diálogos, scroll fino, animación `dpIn`— y no fija colores de marca para respetar el modo oscuro de cada módulo (lo vigila `tests/direct/polish-css.test.js`). Para un cambio de estilo nuevo, sube el número de versión del enlace.

**Estimación Fiscal (módulo DGII) — estimación del año:** `public/dgii/estimacion.js` (cargado al final de `public/dgii/index.html`) agrega las pestañas `sx0`–`sx4` (Resumen, Compras vs DGII, Ventas vs Terceros, Nómina TSS, Anticipos y capital; las pestañas antiguas pasan a los índices 5–10 de `sw()`). Guarda en `DATA.ef` (`ant[12]`, `cap`, `invI`, `invF`, `adj`, `tss[]`, `gd`, `terc`) con el mismo guardado por empresa/año (`tipo=dgii-modulos`). Lee de NALA (`NALA_SRC.meses`, `DATA.gastos`) y, opcional, el detalle NCF de `tipo=cami-nala` (requiere permiso de CAMI). Los reportes de la DGII y la TSS se leen en el navegador (`readSheet` busca la fila de encabezados). `exportEstimacion` añade las hojas «Mensual», «Nómina TSS» e «IR-2 estimado». La sección «Estimación fiscal» dentro de `mod-ir2` de `public/cami/itbis-web.html` es heredada y no tiene acceso desde el menú de CAMI. Pruebas en `tests/direct/dgii-estimacion.test.js`.

**Diseño por módulo:** `public/css/direct-modern.css` (después de `direct-polish.css`) da a IR-2, Monitor DGII, Intereses moratorios y Nómina cabecera con degradado, pestañas en píldoras y tarjetas con acento, según `<html data-mx="ir2|monitor|mora|nomina">` (variables `--mx1/--mx2`). Para sumar otro módulo basta con declarar su `data-mx` y sus colores en ese archivo. Clientes (`#view-clients` de `public/index.html`) usa `drawClients()` con el buscador `#clients-q`. Pruebas en `tests/direct/polish-css.test.js`.

**Nómina — rediseño interno:** estilos añadidos al final del `<style>` de `public/nomina/index.html` (bloque «Rediseño interno de Nómina»: tarjetas con borde de acento, `.cal` con degradado, `.total-kpis .k` con barra, filas alternadas, `#grid` con primera columna fija); en `renderPanel` las etiquetas de las cifras llevan icono y en `renderEmployees` el nombre usa el avatar `.emp/.av`. La lógica de cálculo no cambia. La cabecera de Monitor DGII usa `.hdr .pill` con letra oscura (`direct-modern.css?v=2`).

**IR-2 — rediseño interno:** bloque «Rediseño interno de IR-2» al final del `<style>` de `public/ir2/index.html`: pestañas numeradas 1–7 (contador CSS), tarjetas con borde y título con barra, cifras (`.tile`) con barra de acento, resultado final (`.res-line.total`) con degradado, tablas con cabecera fija, filas alternadas y resaltado al pasar. Nueva franja fija `#ir-ribbon` bajo las pestañas con Ingresos brutos, Utilidad antes de ISR, Renta neta imponible, ISR a pagar y Saldo a pagar/a favor; se rellena desde `updateISR` y no se imprime. Los cálculos no cambian.

**Intereses moratorios — rediseño interno:** bloque «Rediseño interno de Intereses moratorios» al final del `<style>` de `public/mora/index.html`; `render()` antepone el banner `.mo-hero` (Total a pagar, desglose Impuesto + Recargos + Interés y meses en mora) a las tarjetas existentes; cifras `.kpi` con barra de acento, tabla con filas alternadas y pie resaltado, botones con degradado; en impresión el banner pasa a blanco y negro. El motor de cálculo (`engine.js`) no cambia.

**Monitor DGII — rediseño interno:** bloque «Rediseño interno de Monitor DGII» al final del primer `<style>` de `public/monitor/index.html`: pestañas en píldora con degradado, barra de filtros en tarjeta, cifras `.sumcard` con barra de acento (la de «Estado general» con degradado), tarjetas de servicio con borde izquierdo del color del estado (`svcCard` añade `svc st-<estado>`), cuadros de disponibilidad con borde, barras diarias más altas y botones/tablas/ventanas renovados. La lógica de consulta no cambia.

**Estados Financieros — rediseño interno:** bloque «Rediseño interno de Estados Financieros» al final de `public/estados/estados.css` (solo este módulo lo carga, encima de `nala.css`): acento verde azulado (`--accent` #0f766e; #2dd4bf en tema oscuro), menú lateral con degradado y opción activa resaltada, cabecera con barra de acento, tarjetas `.card` con borde superior, `.mod-card` de cada modalidad con banda de color y elevación al pasar, tablas con cabecera en mayúsculas y filas alternadas, y botones primarios con degradado. Las hojas del paquete para imprimir (`.pkg-*`) no cambian y en impresión se anulan los fondos alternados.

**Conciliación bancaria — rediseño interno:** bloque «Rediseño interno de Conciliación bancaria» al final del `<style>` de `public/conciliacion/index.html` (acento azul `--cx1/--cx2`): cabecera con degradado, tarjetas con borde superior y título con barra, zonas de carga `.drop` que se elevan al pasar o arrastrar, cifras `.k` con barra de color según el estado, pestañas en píldora con degradado y tablas con filas alternadas. Nota técnica: `direct-polish.css` se carga después y pone un `background-image` a `.btn.primary/.pri`, por eso los botones con degradado usan `html .btn.primary` / `html .btn.pri` (también corregido en Intereses moratorios y Estados, donde el botón principal salía sin fondo). El motor (`engine.js`) no cambia.

**NALA — rediseño interno:** nueva hoja `public/nala/css/nala-modern.css?v=2`, enlazada solo desde `public/nala/index.html` después de `direct-polish.css` (Estados Financieros comparte `nala.css` y no la carga). Variables `--nx1/--nx2` (violeta); menú lateral con degradado y opción activa resaltada, cabecera con barra de acento y chip de empresa/período en píldora, tarjetas con borde superior, cifras `.kpi` clicables que se elevan, porcentaje de avance con degradado, zonas de carga `.drop` con elevación, tablas con filas alternadas (respetando `tr.shaded` y `tr.inline-edit` de la auditoría), pestañas en píldora, insignias redondeadas y ventanas/avisos más suaves. Los botones primarios usan `html .btn.primary` para ganarle a `direct-polish.css`. La lógica de lectura, auditoría y exportación no cambia.

**CAMI — rediseño interno:** nueva hoja `public/cami/css/cami-modern.css?v=1`, enlazada en `public/cami/index.html` y `public/cami/itbis-web.html` justo después de `direct-polish.css`. Solo cambia el acabado (no toca la lógica de 606/607/IT-1/IR-2, el autollenado de la tarjeta DGII ni nada de OpenAI): menú lateral con degradado y opción activa resaltada, cabecera con franja de color y título grande, etiquetas de sección con barra, cifras `.kpi` con barra lateral del color de su tono (`g/a/r/c/v/t/m`), tarjetas (`processor-*`, `ret-*`, `manual-*`, `prereq-*`, `cuadre-*`) más redondeadas, tablas con cabecera degradada y resaltado al pasar, campos con foco azul, botón principal con degradado y zona de carga más amplia. Las reglas usan el prefijo `html` para ganar a los estilos de página y a `direct-polish.css`.

**NALA — validar e-CF en la DGII (fase 1):** en la auditoría, si el NCF del comprobante empieza por `E` + tipo (e-CF), aparece el panel «Validar este e-CF en la DGII» (`#ecf-box`). Se pega el enlace del código QR de la factura; `POST /api/nala/ecf/validate` (`invoices.validateEcf`, permiso `view`) lo lee con `lib/nala/ecf-timbre.js` (`parseQr`: solo dominios `*.dgii.gov.do`, valida RNC, e-NCF y código de seguridad), consulta el servicio público de la DGII `https://ecf.dgii.gov.do/ecf/consultatimbre` (sin claves ni certificados, tiempo máximo 12 s) y clasifica la respuesta (`classify`): aceptado, aceptado condicional, rechazado, anulado, no encontrado, no interpretable o DGII no disponible. Solo consulta; no cambia el comprobante. Fuente: «Descripción Técnica Servicios DGII» (02-01-2026). Probado en vivo contra la DGII solo para el caso «no encontrado»; el texto exacto de «aceptado» no se ha podido comprobar sin un e-CF real, por eso cualquier respuesta no reconocida se muestra como «no interpretable» con el texto de la DGII. Pruebas: `tests/direct/nala-ecf-timbre.test.js`. Fases siguientes (certificado cifrado en el navegador, cuadre 606/607) siguen pendientes.
