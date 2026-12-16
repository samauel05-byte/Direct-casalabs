// Invoice extraction with OpenAI (vision + PDF input). The model only reads
// what is printed; it returns null for anything not visible and never
// computes totals. All arithmetic and fiscal checks happen in validate.js.
// The API key is read from the server environment (OPENAI_API_KEY), exactly
// as the existing NALA routes do, and never leaves the server.

const OPENAI_URL = (process.env.NALA_OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions';
const MODEL = () => process.env.NALA_OPENAI_MODEL || 'gpt-4o';

const nullable = type => ({ type: [type, 'null'] });
const PARTY = { type: 'object', additionalProperties: false, required: ['nombre', 'rnc_cedula'], properties: { nombre: nullable('string'), rnc_cedula: nullable('string') } };
const AMOUNT_KEYS = ['monto_bienes', 'monto_servicios', 'subtotal', 'descuento', 'itbis', 'itbis_retenido', 'isr_retenido', 'isc', 'otros_impuestos', 'propina_legal', 'total'];
const INVOICE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['pagina_desde', 'pagina_hasta', 'continua_en_otra_pagina', 'emisor', 'receptor', 'ncf', 'ncf_modificado', 'fecha_emision', 'fecha_pago',
    'moneda_codigo', 'moneda_simbolo', ...AMOUNT_KEYS, 'forma_pago_texto', 'forma_pago_codigo', 'tipo_bienes_servicios_sugerido', 'tipo_ingreso_sugerido',
    'descripcion', 'campos_baja_confianza'],
  properties: {
    pagina_desde: { type: 'integer' }, pagina_hasta: { type: 'integer' }, continua_en_otra_pagina: { type: 'boolean' },
    emisor: PARTY, receptor: PARTY,
    ncf: nullable('string'), ncf_modificado: nullable('string'),
    fecha_emision: nullable('string'), fecha_pago: nullable('string'),
    moneda_codigo: nullable('string'), moneda_simbolo: nullable('string'),
    ...Object.fromEntries(AMOUNT_KEYS.map(k => [k, nullable('string')])),
    forma_pago_texto: nullable('string'), forma_pago_codigo: nullable('string'),
    tipo_bienes_servicios_sugerido: nullable('string'), tipo_ingreso_sugerido: nullable('string'),
    descripcion: nullable('string'),
    campos_baja_confianza: { type: 'array', items: { type: 'string' } },
  },
};
const RESPONSE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['filas_con_ncf_visibles', 'facturas', 'paginas_sin_factura'],
  properties: { filas_con_ncf_visibles: { type: 'integer' }, facturas: { type: 'array', items: INVOICE_SCHEMA }, paginas_sin_factura: { type: 'array', items: { type: 'integer' } } },
};

const PROMPT = `Eres un lector de comprobantes fiscales de República Dominicana. Transcribe datos; no calcules ni supongas.
Reglas:
- El material puede tener varias páginas y varias facturas por página, o una factura que ocupa varias páginas. Devuelve UNA entrada por cada comprobante (NCF/e-CF) distinto, con las páginas (numeradas desde 1 dentro de este material) donde aparece.
- LISTADOS DE VENTAS: si el material es un reporte o captura de ventas con UNA FILA POR COMPROBANTE (columnas como ID de venta, Fecha, Comprobante Fiscal/NCF, Vendido a/Cliente, Ventas Brutas, Ventas sin impuestos, Impuesto, Tipo de cobro), devuelve UNA entrada por cada fila, con su propio NCF. En esos reportes quien emite es la empresa dueña del reporte (deja emisor en null); receptor = «Vendido a»/Cliente, y si su RNC o cédula está entre paréntesis junto al nombre, sepáralo (rnc_cedula solo dígitos, nombre sin el paréntesis). subtotal = ventas SIN impuestos; itbis = columna Impuesto; total = Ventas Brutas (con impuestos). Tipo de cobro → forma_pago_codigo (Transferencia/Cheque/Depósito → 02, Tarjeta → 03, Efectivo → 01, Crédito → 04). Las notas o comentarios de la fila no son datos del comprobante. No omitas filas: cuenta las filas del listado y devuelve tantas entradas como filas.
- LISTADOS DE COMPROBANTES DE UN PROVEEDOR (compras 606): si el material es una lista, tabla o estado con UNA FILA POR CADA NCF/e-CF (p. ej. «Comprobante fiscal por cargos» de un banco o procesador de tarjetas, o la lista «NCF · Moneda · Monto · Fecha Generación» de un banco), devuelve UNA entrada por cada fila, con su propio NCF transcrito carácter por carácter. fecha_emision = la fecha de ESA fila (columna Fecha / Fecha Generación; no la de firma ni la de vencimiento). total = el Monto de la fila; subtotal = ese mismo monto; itbis = null (no lo inventes ni lo calcules si la fila no lo imprime). emisor = el proveedor dueño de la lista: su nombre y RNC pueden estar en el título («BANCO SANTA CRUZ»), el encabezado, el pie de página («… RNC: 1-31-08355-2», solo dígitos) o escritos a mano arriba de la hoja; si el RNC no aparece ni se lee, déjalo en null. El receptor es el cliente de la empresa; si no aparece en la lista, déjalo en null. En listas y facturas de COMISIONES o CARGOS BANCARIOS (comisiones de afiliados, cargos de tarjeta, cargos o comisiones de un banco o procesador de tarjetas) devuelve forma_pago_codigo = "02" (se debitan de la cuenta), aunque el documento no diga la forma de pago. En esas mismas listas y facturas de cargos bancarios clasifica la base: monto_servicios = el Monto de la fila (es un servicio financiero; nunca lo dejes vacío) y tipo_bienes_servicios_sugerido = "07" (gastos financieros). Si la fila está en US$ (u otra moneda extranjera), transcribe el monto tal cual y pon moneda_simbolo = "US$" (moneda_codigo = "USD"); no lo conviertas. Ignora los números escritos a mano al margen de cada fila (son numeración del contador, no datos), las marcas, los códigos de seguridad, las fechas de firma y los totales de la lista. No omitas filas: cuenta las filas y devuelve tantas entradas como NCF, aunque la lista continúe en otra página (pagina_desde/pagina_hasta = la página donde está cada fila).
- Si un dato no está impreso o no es legible, devuelve null. Nunca pongas 0 para un monto que no aparece. Nunca inventes un NCF, RNC o fecha.
- Montos: transcribe el valor impreso normalizado con punto decimal y sin separador de miles (ej. "1,234.50" → "1234.50"). No sumes ni calcules montos que no estén impresos. ÚNICA excepción (compras 606): si la base sin impuestos no está impresa por separado pero sí el Total y el ITBIS, la base de bienes/servicios = Total − ITBIS − otros impuestos impresos (ISC, otros, propina). Nunca uses el Total con impuestos como base.
- subtotal: el monto antes de impuestos tal como aparece impreso.
- monto_bienes vs monto_servicios: clasifica la base (SIEMPRE sin impuestos: no incluyas ITBIS, ISC ni otros impuestos) según lo que se compra. BIENES = productos/mercancía (ferretería, repuestos, combustible/gasolina, supermercado, materiales, equipos). SERVICIOS = restaurante/bar/hotel, honorarios, consultoría, alquiler, mano de obra, reparación, telecomunicaciones, energía eléctrica, agua, transporte, seguros. POLÍTICA DE LA FIRMA: coloca la base en monto_bienes (la mayoría son compras de bienes; los pocos servicios los cambia el auditor a mano) y deja monto_servicios en null. Si el documento NO permite identificar qué se compró, deja AMBAS casillas en null (en blanco): no adivines. En recibos de supermercado/retail donde sólo se imprime el Total (con ITBIS incluido) y el ITBIS por separado, la base = Total − ITBIS − otros impuestos impresos; NO pongas el Total con impuestos como base. Si el recibo muestra «Subtotal Gravado» y «Subtotal Exento» por separado, la base es la SUMA de ambos (los bienes/servicios exentos también forman parte del monto facturado; sólo se excluyen el ITBIS y demás impuestos). Equivale a Total − ITBIS − otros impuestos. Regla firme: si aparece "propina legal" (normalmente 10%), es un consumo de restaurante/bar y la base va SIEMPRE en monto_servicios, NUNCA en monto_bienes.
- IMPORTANTE: no dejes en null un monto que SÍ aparece impreso. Búscalo activamente y transcríbelo:
  · total: el total final del comprobante. Etiquetas típicas: "Total", "TOTAL", "Total a Pagar", "Total General", "Total RD$", "Valor Total", "Monto Total", "Neto a Pagar". Suele ser el número más grande, abajo a la derecha. Transcribe el impreso; no lo calcules.
  · subtotal: el monto antes de impuestos ("Subtotal", "Sub-Total", "Valor", "Importe", "Gravado", "Base Imponible").
  · itbis: el ITBIS/IVA impreso. Etiquetas: "ITBIS", "I.T.B.I.S.", "ITBIS 18%", "ITBIS 16%", "Impuesto", "IVA", "Tax". Captura el valor impreso aunque el ITBIS venga incluido en el precio ("ITBIS incluido"). En recibos de supermercado/ferretería/retail el ITBIS casi siempre está impreso, a veces en varias líneas por tasa (ITBIS 18%, ITBIS 16%…) que debes SUMAR. Búscalo siempre; no lo calcules ni lo pongas en 0; déjalo null SÓLO si de verdad no aparece en el documento.
- itbis_retenido e isr_retenido: sólo si el documento los muestra.
- propina_legal: la propina legal (10%) si aparece. isc: impuesto selectivo. otros_impuestos: otras tasas impresas (ej. CDT).
- moneda_simbolo: el símbolo o texto exacto impreso junto a los montos ("RD$", "US$", "$", "USD", "€"…). moneda_codigo: el código ISO SOLO si el documento lo indica explícitamente (RD$ o "pesos dominicanos" → DOP; US$, USD o "dólares" → USD). Si sólo aparece "$", moneda_codigo = null.
- fecha_emision: la fecha impresa del comprobante, normalizada a AAAA-MM-DD. Acepta cualquier formato impreso y conviértelo (DD/MM/AAAA, DD-MM-AAAA, "15 de enero de 2026", AAAAMMDD). En República Dominicana el orden es día/mes/año: "05/03/2026" = 2026-03-05, NO 2026-05-03. No inviertas día y mes. No inventes el día si no aparece. fecha_pago sólo si está impresa.
- ncf / e-CF: transcribe el comprobante fiscal EXACTAMENTE como está impreso, carácter por carácter, en mayúsculas y SIN espacios ni guiones. Formatos válidos: NCF = una letra (B, A, P…) + 2 dígitos + 8 dígitos = 11 caracteres; e-CF = la letra E + 2 dígitos + 10 dígitos = 13 caracteres. Búscalo junto a etiquetas como "NCF", "e-CF", "NCF/e-CF", "Comprobante", "No. Comprobante", "Comprobante Fiscal". NO lo confundas con el número de factura interno, de orden, de pedido ni de cotización. Antes de responder, cuenta los dígitos y verifica que el total de caracteres sea 11 o 13; si no cuadra o algún carácter es dudoso, pon "ncf" en campos_baja_confianza. ncf_modificado: sólo en notas de crédito/débito, con el mismo cuidado.
- emisor: quien EMITE el comprobante; su RNC suele estar arriba, junto al logo/membrete o la razón social del vendedor. receptor: el cliente/comprador; su RNC suele aparecer bajo "Cliente", "Señores", "Facturar a", "RNC Cliente" o "RNC/Cédula". NO intercambies los dos RNC. rnc_cedula: SÓLO los dígitos, completos y sin puntos ni guiones; RNC de empresa = 9 dígitos, cédula = 11 dígitos. Transcríbelo dígito por dígito; si falta un dígito o alguno es dudoso, pon "emisor" o "receptor" en campos_baja_confianza en vez de adivinar.
- forma_pago_codigo sólo si la forma de pago es identificable: 01 efectivo, 02 cheque/transferencia/depósito, 03 tarjeta, 04 crédito, 05 permuta, 06 nota de crédito, 07 mixto.
- tipo_bienes_servicios_sugerido (compras 606, 01-11) y tipo_ingreso_sugerido (ventas 607, 01-06): tu mejor clasificación; será confirmada por un humano.
- campos_baja_confianza: nombres de campos cuya lectura sea dudosa.
- filas_con_ncf_visibles: ANTES de devolver las facturas, cuenta cuántos NCF/e-CF distintos se ven en todo el material (cada fila de una lista cuenta como uno; no cuentes los números escritos a mano en el margen) y pon ese número aquí. Luego devuelve en facturas tantas entradas como NCF contaste.
- paginas_sin_factura: páginas que no contienen ningún comprobante.`;

function mapCurrency(code, symbol) {
  const c = String(code || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(c)) return c;
  const s = String(symbol || '').trim().toUpperCase().replace(/\s+/g, '');
  if (['RD$', 'RD', 'DOP', 'RDS'].includes(s)) return 'DOP';
  if (['US$', 'USD', 'U$S', 'U$'].includes(s)) return 'USD';
  if (['€', 'EUR'].includes(s)) return 'EUR';
  return null; // "$" alone is ambiguous by design
}

const cleanAmount = v => {
  if (v === null || v === undefined) return null;
  const t = String(v).trim().replace(/[^\d.,-]/g, '');
  if (!t) return null;
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t;
  return /^-?\d+(\.\d+)?$/.test(normalized) ? normalized : String(v);
};
const cleanDate = v => (/^\d{4}-\d{1,2}-\d{1,2}$/.test(String(v || '').trim()) ? fixIsoDate(v) : (v ? String(v).trim() : null));
const cleanId = v => (v ? String(v).replace(/\D/g, '') || null : null);
const code2 = v => (/^\d{1,2}$/.test(String(v || '').trim()) ? String(v).trim().padStart(2, '0') : null);

// Maps one extracted invoice to NALA's canonical fields for a 606 or 607 batch.
function toFields(format, inv, clientSettings = {}) {
  const suggested = [];
  const lowConfidenceRaw = Array.isArray(inv.campos_baja_confianza) ? inv.campos_baja_confianza : [];
  const f = {
    emisor_nombre: inv.emisor?.nombre || null, emisor_id: cleanId(inv.emisor?.rnc_cedula),
    receptor_nombre: inv.receptor?.nombre || null, receptor_id: cleanId(inv.receptor?.rnc_cedula),
    ncf: inv.ncf ? String(inv.ncf).trim().toUpperCase().replace(/\s+/g, '') : null,
    ncf_modificado: inv.ncf_modificado ? String(inv.ncf_modificado).trim().toUpperCase().replace(/\s+/g, '') : null,
    fecha_comprobante: cleanDate(inv.fecha_emision),
    moneda: 'DOP', // siempre pesos (obligatorio)
    moneda_simbolo: inv.moneda_simbolo || null,
    itbis: cleanAmount(inv.itbis), itbis_retenido: cleanAmount(inv.itbis_retenido), isr_retenido: cleanAmount(inv.isr_retenido),
    isc: cleanAmount(inv.isc), otros_impuestos: cleanAmount(inv.otros_impuestos), propina: cleanAmount(inv.propina_legal),
    total: cleanAmount(inv.total),
  };
  const subtotal = cleanAmount(inv.subtotal);
  if (format === '606') {
    f.monto_bienes = cleanAmount(inv.monto_bienes);
    f.monto_servicios = cleanAmount(inv.monto_servicios);
    // Política: la base de las compras (606) se arrastra SIEMPRE por BIENES. Si el modelo la puso en
    // servicios (o repartió entre ambas), todo se junta en bienes; el auditor puede cambiarla a mano.
    if (f.monto_servicios !== null) {
      const sum = (f.monto_bienes !== null ? Number(f.monto_bienes) : 0) + Number(f.monto_servicios);
      f.monto_bienes = Number.isFinite(sum) ? sum.toFixed(2) : f.monto_bienes;
      f.monto_servicios = null;
    }
    // Listas de NCF (una fila = un comprobante, solo con NCF, fecha y monto): si el modelo dejó ambas casillas vacías pero el monto impreso
    // es el único dato (subtotal = total y ningún ITBIS), ese monto ES la base; como las compras se arrastran siempre por bienes, no se deja en blanco.
    if (f.monto_bienes === null && f.monto_servicios === null && subtotal !== null && inv.total !== null && inv.total !== undefined && f.itbis === null && Number(subtotal) === Number(f.total)) f.monto_bienes = subtotal;
    // Si el documento no deja identificar qué se compró (el modelo dejó ambas casillas vacías), el monto
    // se deja EN BLANCO para que el auditor lo clasifique; no se rellena a ciegas.
    f.fecha_pago = cleanDate(inv.fecha_pago);
    f.forma_pago = code2(inv.forma_pago_codigo) || code2(clientSettings.default_forma_pago);
    if (clientSettings.default_tipo_bienes_servicios) f.tipo_bienes_servicios = code2(clientSettings.default_tipo_bienes_servicios);
    else if (code2(inv.tipo_bienes_servicios_sugerido)) { f.tipo_bienes_servicios = code2(inv.tipo_bienes_servicios_sugerido); suggested.push('tipo_bienes_servicios'); }
    else f.tipo_bienes_servicios = null;
  } else {
    f.monto_facturado = subtotal;
    if (clientSettings.default_tipo_ingreso) f.tipo_ingreso = code2(clientSettings.default_tipo_ingreso);
    else if (code2(inv.tipo_ingreso_sugerido)) { f.tipo_ingreso = code2(inv.tipo_ingreso_sugerido); suggested.push('tipo_ingreso'); }
    else f.tipo_ingreso = null;
    // With a single identified payment method the whole printed total belongs
    // to it; mixed or unknown methods are left for the auditor.
    const bucket = { '01': 'pago_efectivo', '02': 'pago_cheque', '03': 'pago_tarjeta', '04': 'pago_credito', '05': 'pago_permuta' }[code2(inv.forma_pago_codigo)];
    if (bucket && f.total !== null) { f[bucket] = f.total; suggested.push(bucket); }
  }
  const map = { emisor: ['emisor_nombre', 'emisor_id'], receptor: ['receptor_nombre', 'receptor_id'], fecha_emision: ['fecha_comprobante'], subtotal: [format === '606' ? 'monto_bienes' : 'monto_facturado'],
    propina_legal: ['propina'], moneda_codigo: ['moneda'], moneda_simbolo: ['moneda'] };
  const lowConfidence = [...new Set(lowConfidenceRaw.flatMap(k => map[k] || [k]))];
  return { fields: f, suggested, lowConfidence, truncated: !!inv.continua_en_otra_pagina };
}

const NO_CREDITS_TAG = '[SIN_SALDO_IA]';
function isNoCredits(status, text) {
  return (status === 429 || status === 402) && /insufficient_quota|credit_balance_exhausted|billing_hard_limit|no credits remaining/i.test(String(text || ''));
}

class ExtractionError extends Error {
  constructor(message, { retryable = true, status = null } = {}) { super(message); this.retryable = retryable; this.status = status; }
}

// parts: [{ kind: 'image', mimeType, base64 } | { kind: 'pdf', base64, filename }]
// ocrText: texto opcional de un OCR previo (Tesseract) como referencia; la
// imagen sigue mandando y el OCR sólo ayuda a cotejar números difíciles.
async function extract({ format, documentName, pageFrom, pageTo, parts, ocrText = null, signal }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new ExtractionError('OPENAI_API_KEY no está configurada en el servidor.', { retryable: false });
  const content = [{ type: 'text', text: `${PROMPT}\n\nFormato del lote: ${format === '606' ? '606 (compras: el emisor es el proveedor)' : '607 (ventas: el receptor es el cliente)'}.\nDocumento: ${documentName} (páginas ${pageFrom}-${pageTo}).` }];
  for (const part of parts) {
    if (part.kind === 'image') content.push({ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.base64}`, detail: 'high' } });
    else content.push({ type: 'file', file: { filename: part.filename, file_data: `data:application/pdf;base64,${part.base64}` } });
  }
  if (ocrText && String(ocrText).trim()) {
    content.push({ type: 'text', text: `Texto OCR de referencia (Tesseract; puede traer errores de lectura). Úsalo SÓLO para cotejar y no dejar vacíos montos, NCF o RNC cuando la imagen sea difícil de leer. Si hay conflicto, manda lo que ves en la imagen; no copies ciegamente del OCR:\n"""\n${String(ocrText).trim().slice(0, 6000)}\n"""` });
  }
  const call = async userContent => {
    let response;
    try {
      response = await fetch(OPENAI_URL, {
        method: 'POST', signal,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: MODEL(), temperature: 0, max_tokens: 16000,
          messages: [{ role: 'user', content: userContent }],
          response_format: { type: 'json_schema', json_schema: { name: 'comprobantes', strict: true, schema: RESPONSE_SCHEMA } },
        }),
      });
    } catch (error) {
      throw new ExtractionError(`No se pudo contactar el servicio de IA: ${error.message}`);
    }
    if (!response.ok) {
      const text = (await response.text()).slice(0, 500);
      // Sin saldo / cuota agotada: reintentar no sirve. Se corta de inmediato con un
      // marcador que la interfaz muestra SOLO al administrador.
      if (isNoCredits(response.status, text)) throw new ExtractionError(`${NO_CREDITS_TAG} OpenAI sin saldo (insufficient_quota). Recarga el saldo y pulsa «Reprocesar fallidos».`, { retryable: false, status: response.status });
      const retryable = response.status === 429 || response.status >= 500;
      throw new ExtractionError(`Servicio de IA respondió ${response.status}: ${text}`, { retryable, status: response.status });
    }
    const data = await response.json();
    const choice = data.choices?.[0];
    if (choice?.message?.refusal) throw new ExtractionError(`La IA rechazó el documento: ${choice.message.refusal}`, { retryable: false });
    let parsed;
    try { parsed = JSON.parse(choice?.message?.content || ''); } catch { throw new ExtractionError('La respuesta de la IA no es JSON válido.'); }
    if (!Array.isArray(parsed.facturas)) throw new ExtractionError('La respuesta de la IA no contiene facturas.');
    return { parsed, data };
  };
  let { parsed, data } = await call(content);
  // Una lista con una fila por NCF que vuelve como UNA sola factura (o con menos filas de las que la propia IA contó) se pide otra vez,
  // diciéndole cuántas filas hay. Solo se acepta la segunda respuesta si trae más comprobantes que la primera.
  const seen = Number(parsed.filas_con_ncf_visibles) || 0;
  if (seen >= 3 && parsed.facturas.length < Math.ceil(seen * 0.9)) {
    const again = [...content, { type: 'text', text: `ATENCIÓN: en este material hay ${seen} filas con NCF/e-CF distintos y tu respuesta anterior solo trajo ${parsed.facturas.length} entrada(s). Es una lista con UNA FILA POR COMPROBANTE: devuelve EXACTAMENTE ${seen} entradas en facturas, una por cada NCF, cada una con su propio NCF, su fecha y su monto. No agrupes filas ni las resumas.` }];
    try {
      const second = await call(again);
      if (second.parsed.facturas.length > parsed.facturas.length) { parsed = second.parsed; data = second.data; }
    } catch (e) { if (e && e.retryable === false) throw e; /* si falla la segunda lectura se conserva la primera */ }
  }
  return { invoices: parsed.facturas, emptyPages: parsed.paginas_sin_factura || [], model: data.model || MODEL(), usage: data.usage || null };
}

// ── Lectura COMPACTA (reintento de páginas densas) ────────────────────────────────────────────────────────────────
// Una página con muchas filas (listas de decenas de NCF) devuelta como objetos JSON completos tarda más del tiempo de un trabajo
// (45 s) y se abortaba tres veces seguidas. Aquí cada comprobante es UNA línea de texto «NCF|FECHA|MONEDA|SUBTOTAL|ITBIS|TOTAL|RNC|NOMBRE»,
// unas 4 veces más corta, y se convierte después en la misma estructura de factura. Solo se usa al reintentar tras un tiempo agotado.
const COMPACT_SCHEMA = { type: 'object', additionalProperties: false, required: ['filas', 'paginas_sin_factura'],
  properties: { filas: { type: 'array', items: { type: 'string' } }, paginas_sin_factura: { type: 'array', items: { type: 'integer' } } } };
const COMPACT_PROMPT = `Eres un lector de comprobantes fiscales de República Dominicana. Transcribe lo impreso; no calcules ni supongas.
Devuelve UNA cadena por cada comprobante (NCF/e-CF) distinto del material, con 9 campos separados por "|" en este orden EXACTO:
NCF|FECHA|MONEDA|SUBTOTAL|ITBIS|TOTAL|RNC_EMISOR|NOMBRE_EMISOR|PAGINA
- NCF: exactamente como está impreso, en mayúsculas, sin espacios ni guiones (NCF = letra + 2 dígitos + 8 dígitos; e-CF = E + 2 dígitos + 10 dígitos). Una fila por cada NCF; no omitas filas ni las agrupes.
- FECHA: AAAA-MM-DD (en República Dominicana el orden impreso es día/mes/año: 05/03/2026 = 2026-03-05).
- MONEDA: RD$, US$ u otro símbolo impreso junto a los montos; vacío si no se ve.
- SUBTOTAL, ITBIS, TOTAL: valor impreso con punto decimal y sin separador de miles (1,234.50 → 1234.50). Si un monto no está impreso déjalo VACÍO (nunca 0, nunca lo calcules). En listas con una sola columna de monto, ponlo en TOTAL y repítelo en SUBTOTAL.
- RNC_EMISOR: solo dígitos del RNC/cédula de quien emite (vacío si no se lee); NOMBRE_EMISOR: razón social de quien emite (vacío si no se lee; en una lista de un banco o proveedor es el dueño de la lista).
- PAGINA: número de página (desde 1 dentro de este material) donde está el comprobante.
- Ignora números escritos a mano en el margen, marcas, sellos y totales de la hoja. Un campo vacío se deja entre barras: «B0100000001|2026-11-05|RD$|||1500.00|||1».
- paginas_sin_factura: páginas sin ningún comprobante.`;

// La lectura compacta a veces escribe AAAA-DD-MM (p. ej. «2026-13-11» por 13/11/2026). Se acepta solo una fecha real: si el mes es > 12 y el día ≤ 12 se intercambian;
// si aun así no existe, se deja vacía (el comprobante queda con aviso de fecha) en vez de romper el guardado.
function fixIsoDate(v) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(v || '').trim());
  if (!m) return v ? String(v).trim() : null;
  let [, y, a, b] = m; a = Number(a); b = Number(b);
  if (a > 12 && b <= 12) [a, b] = [b, a];
  const d = new Date(Date.UTC(Number(y), a - 1, b));
  if (a < 1 || a > 12 || b < 1 || d.getUTCFullYear() !== Number(y) || d.getUTCMonth() !== a - 1 || d.getUTCDate() !== b) return null;
  return `${y}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
}
const numOrNull = v => { const t = String(v == null ? '' : v).trim(); return t ? t : null; };
// Convierte las líneas compactas en las mismas estructuras que devuelve la lectura normal.
function compactToInvoices(lines, format) {
  const out = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const f = String(line || '').split('|').map(x => x.trim());
    const ncf = (f[0] || '').toUpperCase().replace(/[\s-]/g, '');
    if (!ncf && !numOrNull(f[5])) continue;
    const page = Number.parseInt(f[8], 10); const pg = Number.isInteger(page) && page > 0 ? page : 1;
    const symbol = numOrNull(f[2]); const subtotal = numOrNull(f[3]) || numOrNull(f[5]);
    out.push({
      pagina_desde: pg, pagina_hasta: pg, continua_en_otra_pagina: false,
      emisor: { nombre: numOrNull(f[7]), rnc_cedula: numOrNull(f[6]) }, receptor: { nombre: null, rnc_cedula: null },
      ncf: ncf || null, ncf_modificado: null, fecha_emision: fixIsoDate(numOrNull(f[1])), fecha_pago: null,
      moneda_codigo: null, moneda_simbolo: symbol,
      monto_bienes: null, monto_servicios: format === '606' ? subtotal : null, subtotal, descuento: null, itbis: numOrNull(f[4]), itbis_retenido: null, isr_retenido: null, isc: null, otros_impuestos: null, propina_legal: null, total: numOrNull(f[5]),
      forma_pago_texto: null, forma_pago_codigo: null, tipo_bienes_servicios_sugerido: null, tipo_ingreso_sugerido: null,
      descripcion: null, campos_baja_confianza: ['tipo_bienes_servicios'], lectura_compacta: true,
    });
  }
  return out;
}
async function extractCompact({ format, documentName, pageFrom, pageTo, parts, signal }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new ExtractionError('OPENAI_API_KEY no está configurada en el servidor.', { retryable: false });
  const content = [{ type: 'text', text: `${COMPACT_PROMPT}\n\nFormato del lote: ${format === '606' ? '606 (compras: el emisor es el proveedor)' : '607 (ventas: el receptor es el cliente)'}.\nDocumento: ${documentName} (páginas ${pageFrom}-${pageTo}).` }];
  for (const part of parts) {
    if (part.kind === 'image') content.push({ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.base64}`, detail: 'high' } });
    else content.push({ type: 'file', file: { filename: part.filename, file_data: `data:application/pdf;base64,${part.base64}` } });
  }
  let response;
  try {
    response = await fetch(OPENAI_URL, { method: 'POST', signal, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL(), temperature: 0, max_tokens: 8000, messages: [{ role: 'user', content }],
        response_format: { type: 'json_schema', json_schema: { name: 'comprobantes_compactos', strict: true, schema: COMPACT_SCHEMA } } }) });
  } catch (error) { throw new ExtractionError(`No se pudo contactar el servicio de IA: ${error.message}`); }
  if (!response.ok) {
    const text = (await response.text()).slice(0, 500);
    if (isNoCredits(response.status, text)) throw new ExtractionError(`${NO_CREDITS_TAG} OpenAI sin saldo (insufficient_quota). Recarga el saldo y pulsa «Reprocesar fallidos».`, { retryable: false, status: response.status });
    throw new ExtractionError(`Servicio de IA respondió ${response.status}: ${text}`, { retryable: response.status === 429 || response.status >= 500, status: response.status });
  }
  const data = await response.json();
  const choice = data.choices?.[0];
  if (choice?.message?.refusal) throw new ExtractionError(`La IA rechazó el documento: ${choice.message.refusal}`, { retryable: false });
  let parsed; try { parsed = JSON.parse(choice?.message?.content || ''); } catch { throw new ExtractionError('La respuesta de la IA no es JSON válido.'); }
  if (!Array.isArray(parsed.filas)) throw new ExtractionError('La respuesta de la IA no contiene filas.');
  return { invoices: compactToInvoices(parsed.filas, format), emptyPages: parsed.paginas_sin_factura || [], model: data.model || MODEL(), usage: data.usage || null, compact: true };
}

module.exports = { fixIsoDate, extractCompact, compactToInvoices, NO_CREDITS_TAG, isNoCredits, extract, toFields, mapCurrency, ExtractionError, RESPONSE_SCHEMA, PROMPT };
