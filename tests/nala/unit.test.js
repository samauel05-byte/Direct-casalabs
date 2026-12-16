const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const money = require('../../lib/nala/money');
const ids = require('../../lib/nala/ids');
const { validate } = require('../../lib/nala/validate');
const formats = require('../../lib/nala/formats');
const excel = require('../../lib/nala/excel');

const client = { id: 'c1', legal_name: 'Cliente Demo SRL', rnc: '101010632' };
const base606 = {
  emisor_nombre: 'Proveedor SRL', emisor_id: '130000001', receptor_id: '101010632', ncf: 'B0100000123',
  fecha_comprobante: '2026-08-14', moneda: 'DOP', tipo_bienes_servicios: '02', forma_pago: '02',
  monto_servicios: '1000.00', itbis: '180.00', total: '1180.00',
};
const approved = (fields, extra = {}) => ({ id: extra.id || 'i-' + Math.random().toString(16).slice(2), status: 'approved', fields, corrected_fields: Object.keys(fields), batch_id: 'b1', ...extra });

test('money: exact decimals, no float drift, null stays null', () => {
  assert.equal(money.sum(['0.10', '0.20']), '0.30');
  assert.equal(money.normalize('1,234.5'), '1234.50');
  assert.equal(money.normalize('10.005'), '10.01');
  assert.equal(money.normalize(null), null);
  assert.equal(money.sum([null, undefined]), null);
  assert.throws(() => money.normalize('1.234,56'));
  assert.equal(money.multiply('100.00', '58.4321'), '5843.21');
  assert.equal(money.multiply('1000.00', '0.18'), '180.00');
  assert.equal(money.sub('1180.00', '1180.00'), '0.00');
});

test('ids: RNC and cédula check digits follow the DGII tool algorithm', () => {
  const rnc = ids.analyzeTaxId('101-01063-2');
  assert.equal(rnc.kind, 'rnc'); assert.equal(rnc.structureValid, true); assert.equal(rnc.checkDigitValid, true); assert.equal(rnc.tipoId, '1');
  assert.equal(ids.analyzeTaxId('101010633').checkDigitValid, false);
  const ced = ids.analyzeTaxId('001-0000001-8');
  assert.equal(ced.kind, 'cedula'); assert.equal(ced.checkDigitValid, ids.cedulaCheckDigit('0010000001') === 8);
  assert.equal(ids.analyzeTaxId('12345').structureValid, false);
  assert.equal(ids.analyzeTaxId('00000000000').structureValid, false);
});

test('ids: NCF and e-CF structure', () => {
  assert.equal(ids.analyzeNcf('B0100000001').valid, true);
  assert.equal(ids.analyzeNcf('E310000000001').electronic, true);
  assert.equal(ids.analyzeNcf('B010000001').valid, false);
  assert.equal(ids.analyzeNcf('B9900000001').valid, false);
  assert.equal(ids.analyzeNcf('A010010010100000001').legacy, true);
});

test('validate: a correct 606 invoice has no critical issues', () => {
  const r = validate({ format: '606', period: '202608', fields: base606, client, correctedFields: Object.keys(base606) });
  assert.deepEqual(r.issues.filter(i => i.severity === 'critical'), []);
  assert.equal(r.computed.calculatedTotal, '1180.00');
  assert.equal(r.computed.difference, '0.00');
});

test('validate: detects missing, invalid, mismatched and misplaced data', () => {
  const r = validate({ format: '606', period: '202607', client, fields: { ...base606, emisor_id: '12345', ncf: 'X1', total: '1500.00', receptor_id: '401506254', moneda: null, moneda_simbolo: '$', itbis_retenido: '50.00' } });
  const codes = r.issues.map(i => i.code);
  for (const code of ['ID_INVALIDO', 'NCF_INVALIDO', 'DIFERENCIA_TOTAL', 'EMPRESA_INCORRECTA', 'FECHA_POSTERIOR_PERIODO', 'FECHA_PAGO_REQUERIDA']) {
    assert.ok(codes.includes(code), `falta ${code}: ${codes}`);
  }
  assert.ok(!codes.includes('MONEDA_NO_IDENTIFICADA'), 'la moneda siempre es pesos: ya no se pide confirmarla');
});

test('validate: la moneda es siempre pesos (DOP), sin importar el documento; no se convierte ni se exige tasa', () => {
  for (const moneda of ['USD', null, 'EUR']) {
    const r = validate({ format: '606', period: '202608', fields: { ...base606, moneda, monto_servicios: '100.00', itbis: '18.00', total: '118.00', tasa_cambio: '60.25' }, client });
    assert.equal(r.computed.currency, 'DOP');
    assert.ok(!r.issues.some(i => ['MONEDA_NO_IDENTIFICADA', 'MONEDA_INVALIDA', 'MONEDA_EXTRANJERA', 'TASA_OPCIONAL', 'TASA_INVALIDA'].includes(i.code)));
    assert.equal(r.computed.dop, null);
  }
});

test('validate: unknown amounts are not converted to zero', () => {
  const r = validate({ format: '606', period: '202608', client, fields: { ...base606, monto_servicios: null, itbis: null, total: null } });
  assert.ok(r.issues.some(i => i.code === 'MONTO_FACTURADO_REQUERIDO'));
  assert.ok(r.issues.some(i => i.code === 'ITBIS_NO_IDENTIFICADO'));
  assert.equal(r.computed.subtotal, null);
});

test('validate: 607 payment breakdown and consumer summary', () => {
  const sale = { emisor_id: '101010632', receptor_id: '130000001', ncf: 'B0100000050', fecha_comprobante: '2026-08-02', moneda: 'DOP', tipo_ingreso: '01', monto_facturado: '500.00', itbis: '90.00', total: '590.00' };
  assert.ok(validate({ format: '607', period: '202608', client, fields: sale }).issues.some(i => i.code === 'FORMA_PAGO_607_FALTA'));
  assert.equal(validate({ format: '607', period: '202608', client, fields: { ...sale, pago_tarjeta: '590.00' } }).critical_count, 0);
  const consumo = validate({ format: '607', period: '202608', client, fields: { ...sale, receptor_id: null, ncf: 'B0200000009', pago_efectivo: '590.00' } });
  assert.equal(consumo.consumerSummary, true);
  assert.equal(consumo.critical_count, 0);
  assert.ok(validate({ format: '607', period: '202607', client, fields: { ...sale, pago_tarjeta: '590.00' } }).issues.some(i => i.code === 'FECHA_POSTERIOR_PERIODO'));
});

test('validate: a repeated invoice is blocked with a clear message; the original is not', () => {
  const copy = validate({ format: '606', period: '202608', client, fields: base606,
    duplicates: [{ id: 'other', status: 'approved', previous: true, where: 'el lote «Compras agosto» (08/2026)', state: 'aprobada el 05/08/2026', export: 'DGII_F_606_101010632_202608.TXT (enviado a la DGII)' }] });
  const dup = copy.issues.find(i => i.code === 'DUPLICADO');
  assert.equal(dup.severity, 'critical'); assert.equal(dup.ref, 'other');
  assert.match(dup.message, /^Comprobante repetido\. El NCF B0100000123 \(130000001\) ya está aprobada el 05\/08\/2026 en el lote «Compras agosto» \(08\/2026\) y ya se exportó en DGII_F_606_101010632_202608\.TXT \(enviado a la DGII\)/);
  const original = validate({ format: '606', period: '202608', client, fields: base606, correctedFields: Object.keys(base606), duplicates: [{ id: 'later', status: 'pending_review', previous: false, where: 'el lote «Repetido»' }] });
  assert.equal(original.critical_count, 0);
  assert.equal(original.issues.find(i => i.code === 'COPIA_POSTERIOR').severity, 'info');
});

test('606 TXT: las líneas salen en el ORDEN DE CARGA del lote (documento y página), no por fecha ni NCF', () => {
  const mk = (id, ncf, fecha, extra) => approved({ ...base606, ncf, fecha_comprobante: fecha }, { id, ...extra });
  const snap = formats.buildSnapshot({ format: '606', period: '202608', client, invoices: [
    mk('x3', 'B0100000003', '2026-08-01', { _batch_at: '2026-09-01T10:00', _doc_at: '2026-09-01T10:00', document_id: 'd1', page_from: 3, page_to: 3 }),
    mk('x1', 'B0100000009', '2026-08-30', { _batch_at: '2026-09-01T10:00', _doc_at: '2026-09-01T10:00', document_id: 'd1', page_from: 1, page_to: 1 }),
    mk('y1', 'B0100000001', '2026-08-02', { _batch_at: '2026-09-01T10:00', _doc_at: '2026-09-01T10:05', document_id: 'd2', page_from: 1, page_to: 1 }),
    mk('x2', 'B0100000005', '2026-08-15', { _batch_at: '2026-09-01T10:00', _doc_at: '2026-09-01T10:00', document_id: 'd1', page_from: 2, page_to: 2 }),
  ] });
  assert.deepEqual(snap.lines.map(l => l.invoice_id), ['x1', 'x2', 'x3', 'y1']);
});

test('606 TXT matches the official macro layout', () => {
  const snap = formats.buildSnapshot({ format: '606', period: '202608', client, invoices: [
    approved({ ...base606, isr_tipo_retencion: '2', isr_retenido: '100.00', fecha_pago: '2026-08-20' }, { id: 'b' }),
    approved({ ...base606, emisor_id: '401506254', ncf: 'E310000000007', fecha_comprobante: '2026-08-01', monto_servicios: null, monto_bienes: '50.00', itbis: '0.00', total: '50.00' }, { id: 'a' }),
  ] });
  assert.deepEqual(snap.errors, []);
  const txt = formats.toTxt(snap);
  const lines = txt.split('\r\n');
  assert.equal(lines[0], '606|101010632|202608|2');
  // «Monto Retención Renta» siempre se escribe (0.00): la DGII rechaza el 606 con «Retencion Renta:(), Numero NO válido» si va vacío.
  assert.equal(lines[1], '401506254|1|02|E310000000007||20260801|||50.00|50.00|0.00||||0.00|||0.00|||||02');
  assert.equal(lines[2], '130000001|1|02|B0100000123||20260814|20260820|1000.00||1000.00|180.00||||180.00||02|100.00|||||02');
  assert.equal(txt.endsWith('\r\n'), false);
  const check = formats.validateTxt('606', txt);
  assert.deepEqual(check.problems, []);
  assert.equal(snap.file_name, 'DGII_F_606_101010632_202608.TXT');
});

test('607 TXT: single-digit tipo de ingreso, consumer invoices summarized, e-CF excluded', () => {
  const sale = { emisor_id: '101010632', receptor_id: '130000001', ncf: 'B0100000050', fecha_comprobante: '2026-08-02', moneda: 'DOP', tipo_ingreso: '01', monto_facturado: '500.00', itbis: '90.00', total: '590.00', pago_tarjeta: '590.00' };
  const snap = formats.buildSnapshot({ format: '607', period: '202608', client, invoices: [
    approved(sale, { id: 'x1' }),
    approved({ ...sale, receptor_id: null, ncf: 'B0200000001', pago_tarjeta: null, pago_efectivo: '590.00' }, { id: 'x2' }),
    approved({ ...sale, ncf: 'E320000000001' }, { id: 'x3' }),
    { id: 'x4', status: 'pending_review', fields: sale },
  ] });
  assert.deepEqual(snap.errors, []);
  const txt = formats.toTxt(snap);
  assert.equal(txt, '607|101010632|202608|1\r\n130000001|1|B0100000050||1|20260802||500.00|90.00||||||||||590.00||||');
  assert.equal(snap.consumer_summary.count, 1);
  assert.equal(snap.excluded.length, 3);
  assert.deepEqual(formats.validateTxt('607', txt).problems, []);
});

test('snapshot blocks export when an approved invoice now has critical issues', () => {
  const snap = formats.buildSnapshot({ format: '606', period: '202608', client, invoices: [approved({ ...base606, total: '999.00' })] });
  assert.ok(snap.errors.some(e => e.code === 'DIFERENCIA_TOTAL'));
});

test('Excel: identifiers as text, amounts as numbers, same order as TXT', async () => {
  const snap = formats.buildSnapshot({ format: '606', period: '202608', client, invoices: [approved({ ...base606, emisor_id: '001000000' + '18'.slice(0, 2) }), approved({ ...base606, ncf: 'B0100000124' })] });
  const buf = await excel.buildOfficial(snap, { exportId: 'test' });
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('Formato 606');
  assert.equal(ws.getCell('B2').value, '101010632');
  assert.equal(ws.getCell('B7').value, snap.lines[0].values[0]);
  assert.equal(typeof ws.getCell('B7').value, 'string');
  assert.equal(ws.getCell('E7').value, snap.lines[0].values[3]);
  const montoCol = 2 + snap.columns.findIndex(c => c.key === 'total_monto_facturado');
  assert.equal(ws.getRow(7).getCell(montoCol).value, 1000);
  assert.equal(ws.getRow(8).getCell(5).value, snap.lines[1].values[3]);
  assert.ok(ws.sheetProtection && ws.sheetProtection.sheet);
  // Listas desplegables de la DGII (tipo de bienes y forma de pago), con el texto de la opción.
  const tipoCol = 2 + snap.columns.findIndex(c => c.key === 'tipo_bienes_servicios');
  const tipoCell = ws.getRow(7).getCell(tipoCol);
  assert.match(tipoCell.value, /^\d\d ?-/);
  assert.equal(tipoCell.dataValidation.type, 'list');
  assert.equal(tipoCell.protection.locked, false);
  assert.ok(wb.getWorksheet('Listas'));
  const custom = await excel.buildCustom(snap, ['x_counterpart', 'rnc_cedula', 'itbis']);
  const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(custom);
  const ws2 = wb2.worksheets[0];
  assert.equal(ws2.getCell('A1').value, 'Proveedor');
  assert.equal(ws2.getCell('C2').value, 180);
});

test('606: filas en el formato exacto de la Herramienta DGII (pegar en B12)', () => {
  const snap = { format: '606', header: { rnc: '131944401', period: '202509', count: 1 }, lines: [{ values: ['00112345678', '2', '09', 'B0100000001', '', '20250905', '', '', '1000.00', '1000.00', '180.00', '', '', '', '180.00', '', '', '', '', '', '', '', '01'] }] };
  const tool = formats.toolRows606(snap);
  assert.equal(tool.start_cell, 'B12');
  assert.equal(tool.columns.length, 25);
  const r = tool.rows[0];
  assert.equal(r.length, 25);
  assert.equal(r[0], '00112345678', 'la cédula conserva los ceros (columna B es texto)');
  assert.equal(r[2], '09 -COMPRAS Y GASTOS QUE FORMARAN PARTE DEL COSTO DE VENTA ', 'texto exacto de la lista oficial');
  assert.deepEqual(r.slice(5, 9), ['202509', '05', '', ''], 'fecha en AAAAMM + DD; sin fecha de pago');
  assert.equal(r[24], '01 - EFECTIVO');
  assert.equal(r[18], '', 'sin tipo de retención');
  assert.equal(tool.tsv.split('\t').length, 25);
  assert.equal(formats.toolRows606({ ...snap, format: '607' }), null);
});

// ── Plantilla DGII del usuario (.xlsm con macro) y TXT de ejemplo ─────────
const tplLib = require('../../lib/nala/dgii-template');

const { fakeTool, fakeTool606 } = require('./support/dgii-tool');

test('plantilla .xlsm del usuario: se detecta, se llena y conserva el macro', async () => {
  const { buffer, vba } = await fakeTool606();
  const layout = await tplLib.analyzeExcel(buffer, 'Herramienta606.xlsm');
  assert.equal(layout.fillable, true, layout.message);
  assert.equal(layout.has_macros, true);
  assert.deepEqual([layout.sheet, layout.start_col, layout.start_row], ['Herramienta Formato 606', 'B', 12]);
  assert.deepEqual(layout.header_cells, { rnc: 'C4', period: 'C5', count: 'C6' });
  const values = ['00112345678', '2', '09', 'B0100000001', '', '20250905', '', '', '1000.00', '1000.00', '180.00', '', '', '', '180.00', '', '', '', '', '', '', '', '01'];
  const tool = formats.toolRows606({ format: '606', header: { rnc: '131944401', period: '202509' }, lines: [{ values }, { values: [...values.slice(0, 3), 'B0100000002', ...values.slice(4)] }] });
  const filled = await tplLib.fillExcel(buffer, layout, tool);
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(filled);
  assert.deepEqual(Buffer.from(await zip.file('xl/vbaProject.bin').async('nodebuffer')), vba, 'el macro queda intacto');
  const XLSX = require('xlsx');
  const ws = XLSX.read(filled, { type: 'buffer' }).Sheets['Herramienta Formato 606'];
  assert.equal(ws.C4.v, '131944401'); assert.equal(ws.C5.v, 202509); assert.equal(ws.C6.v, 2);
  assert.equal(ws.B12.v, '00112345678'); assert.equal(ws.B12.t, 's', 'la cédula es texto (conserva los ceros)');
  assert.equal(ws.D12.v.trim(), '09 -COMPRAS Y GASTOS QUE FORMARAN PARTE DEL COSTO DE VENTA');
  assert.equal(ws.G12.v, '202509'); assert.equal(ws.H12.v, 5);
  assert.equal(ws.L12.v, 1000); assert.equal(ws.N12.v, 180); assert.equal(ws.Z12.v, '01 - EFECTIVO');
  assert.equal(ws.E13.v, 'B0100000002'); assert.equal(ws.A12.v, 1, 'la columna de líneas no se toca');
  assert.equal(ws.K12, undefined, 'monto vacío queda vacío');
});

test('plantilla .xls original: se guarda pero pide guardarla como .xlsm', async () => {
  const r = await tplLib.analyzeExcel(Buffer.from('d0cf11e0a1b11ae1' + '00'.repeat(32), 'hex'), 'Formato606.xls');
  assert.equal(r.kind, 'xls'); assert.equal(r.fillable, false); assert.match(r.message, /\.xlsm/);
});

test('TXT de ejemplo: aprende montos sin decimales y ITBIS vacío, y el TXT sale igual', () => {
  const row = (ncf, serv, total, itbis, adel, pago) => ['101010101', '1', '02', ncf, '', '20250905', '', serv, '', total, itbis, '', '', '', adel, '', '', '', '', '', '', '', pago].join('|');
  const sample = `606|131944401|202509|2\r\n${row('B0100000001', '1000', '1000', '', '', '01')}\r\n${row('B0100000002', '500.5', '500.5', '90', '90', '02')}`;
  const a = tplLib.analyzeTxt(sample);
  assert.deepEqual(a.problems, []);
  assert.equal(a.lines, 2);
  assert.deepEqual(a.style, { amount_format: 'excel', blank_zero: ['itbis', 'itbis_adelantar'] });
  const learned = tplLib.learnedStyle([{ lines: 2, problems: [], style: a.style }]);
  assert.equal(learned.amount_format, 'excel');
  const col = formats.SCHEMAS['606'].find(c => c.key === 'itbis');
  assert.equal(formats.cellTextForTest(col, '0.00', learned), '', 'ITBIS cero vacío como en el ejemplo');
  assert.equal(formats.cellTextForTest(col, '1000.00', learned), '1000');
  assert.equal(formats.cellTextForTest(col, '500.50', learned), '500.5');
  assert.equal(formats.cellTextForTest(col, '0.00', null), '0.00', 'sin ejemplos se mantiene 0.00');
  const txt = '606|131944401|202509|1\r\n' + ['101010101', '1', '02', 'B0100000001', '', '20250905', '', '', '1000', '1000', '', '', '', '', '', '', '', '', '', '', '', '', '01'].join('|');
  assert.deepEqual(formats.validateTxt('606', txt, learned).problems, []);
});

// ── Formato 607: misma experiencia que el 606 ───────────────────────────
test('607: filas en el formato exacto de la Herramienta DGII (pegar en B12)', () => {
  const values = ['00113918861', '1', 'B0100000005', '', '1', '20190715', '', '1000', '180', '0', '0', '0', '0', '0', '0', '0', '1000', '0', '0', '0', '0', '0', '0'];
  const snap = { format: '607', header: { rnc: '131944401', period: '201907', count: 1 }, lines: [{ values }] };
  const tool = formats.toolRows(snap);
  assert.equal(tool.format, '607');
  assert.equal(tool.start_cell, 'B12');
  assert.equal(tool.columns.length, 23, 'la 607 tiene 23 columnas (B..X)');
  const r = tool.rows[0];
  assert.equal(r.length, 23);
  assert.equal(r[0], '00113918861', 'el RNC/cédula conserva los ceros (columna B es texto)');
  assert.equal(r[4], '01 - Ingresos por Operaciones (No Financieros)', 'tipo de ingreso: dígito → texto de la lista oficial');
  assert.equal(r[5], '20190715', 'fecha de comprobante en una sola columna AAAAMMDD (no se parte)');
  assert.equal(r[6], '', 'sin fecha de retención');
  assert.equal(tool.tsv.split('\r\n')[0].split('\t').length, 23);
  assert.equal(formats.toolRows606(snap), null, 'toolRows606 solo responde al 606');
});

test('607: la herramienta .xlsm del usuario se detecta, se llena y conserva el macro', async () => {
  const { buffer, vba } = await fakeTool('607');
  const layout = await tplLib.analyzeExcel(buffer, 'Herramienta607.xlsm');
  assert.equal(layout.fillable, true, layout.message);
  assert.equal(layout.format, '607');
  assert.deepEqual([layout.sheet, layout.start_col, layout.end_col, layout.start_row], ['Herramienta Formato 607', 'B', 'X', 12]);
  assert.deepEqual(layout.header_cells, { rnc: 'C4', period: 'C5', count: 'C6' });
  const values = ['00113918861', '1', 'B0100000005', '', '1', '20190715', '', '1000', '180', '0', '0', '0', '0', '0', '0', '0', '1000', '0', '0', '0', '0', '0', '0'];
  const tool = formats.toolRows({ format: '607', header: { rnc: '131944401', period: '201907' }, lines: [{ values }, { values: [...values.slice(0, 2), 'B0100000006', ...values.slice(3)] }] });
  const filled = await tplLib.fillExcel(buffer, layout, tool);
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(filled);
  assert.deepEqual(Buffer.from(await zip.file('xl/vbaProject.bin').async('nodebuffer')), vba, 'el macro queda intacto');
  const XLSX = require('xlsx');
  const ws = XLSX.read(filled, { type: 'buffer' }).Sheets['Herramienta Formato 607'];
  assert.equal(ws.C4.v, '131944401'); assert.equal(ws.C5.v, 201907); assert.equal(ws.C6.v, 2);
  assert.equal(ws.B12.v, '00113918861'); assert.equal(ws.B12.t, 's', 'el RNC/cédula es texto (conserva los ceros)');
  assert.equal(ws.F12.v, '01 - Ingresos por Operaciones (No Financieros)', 'tipo de ingreso como texto de la lista');
  assert.equal(ws.G12.v, '20190715', 'fecha de comprobante en una sola columna, como texto de 8 dígitos');
  assert.equal(ws.I12.v, 1000, 'monto facturado numérico'); assert.equal(ws.J12.v, 180);
  assert.equal(ws.D12.v, 'B0100000005', 'NCF en la columna D (Número Comprobante Fiscal)');
  assert.equal(ws.D13.v, 'B0100000006'); assert.equal(ws.A12.v, 1, 'la columna de líneas no se toca');
});

test('607: TXT de ejemplo se analiza con el esquema del 607', () => {
  const schema607 = formats.SCHEMAS['607'];
  assert.equal(schema607.length, 23);
  const cells = ['00113918861', '1', 'B0100000005', '', '1', '20190715', '', '1000.00', '180.00', '0.00', '', '', '', '', '', '', '1000.00', '', '', '', '', '', ''];
  const sample = `607|131944401|201907|1\r\n${cells.join('|')}`;
  const a = tplLib.analyzeTxt(sample, '607');
  assert.equal(a.format, '607');
  assert.deepEqual(a.problems, []);
  assert.equal(a.lines, 1);
  assert.equal(a.rnc, '131944401');
});

const { completeCounterparty, normName } = require('../../lib/nala/counterparty');

test('counterparty: normaliza nombres (acentos y puntuación)', () => {
  assert.equal(normName('A.G y S. Ferreservís'), 'A G Y S FERRESERVIS');
  assert.equal(normName('  Texaco   Friusa '), 'TEXACO FRIUSA');
  assert.equal(normName(null), '');
});

test('606: completa el RNC del proveedor desde el historial del cliente (nombre→RNC)', async () => {
  const dir = new Map([['A G Y S FERRESERVIS', '130043671']]);
  const f = { emisor_nombre: 'A.G y S. Ferreservís', emisor_id: null };
  await completeCounterparty(f, '606', new Set(), { directory: dir, selfRncs: ['132715268'] });
  assert.equal(f.emisor_id, '130043671');
});

test('607: completa el RNC del cliente usando los campos del receptor', async () => {
  const dir = new Map([['SUPER TIENDA SRL', '101234567']]);
  const f = { receptor_nombre: 'Super Tienda SRL', receptor_id: '' };
  await completeCounterparty(f, '607', new Set(), { directory: dir });
  assert.equal(f.receptor_id, '101234567');
});

test('counterparty: nunca pisa un campo corregido a mano ni usa el RNC del propio cliente', async () => {
  const dir = new Map([['PROVEEDOR X', '130043671'], ['MI EMPRESA', '132715268']]);
  // corregido a mano: no se toca aunque el RNC esté vacío
  const corr = { emisor_nombre: 'Proveedor X', emisor_id: '' };
  await completeCounterparty(corr, '606', new Set(['emisor_id']), { directory: dir });
  assert.equal(corr.emisor_id, '');
  // el RNC del propio cliente nunca se usa como contraparte
  const self = { emisor_nombre: 'Mi Empresa', emisor_id: null };
  await completeCounterparty(self, '606', new Set(), { directory: dir, selfRncs: ['132715268'] });
  assert.equal(self.emisor_id, null);
  // con RNC ya presente, no se cambia
  const has = { emisor_nombre: 'Proveedor X', emisor_id: '130000009' };
  await completeCounterparty(has, '606', new Set(), { directory: dir });
  assert.equal(has.emisor_id, '130000009');
});

const { batchProgress } = require('../../lib/nala/progress');

test('progress: no retrocede cuando un PDF se parte en más trabajos', () => {
  // 1 PDF subido: sólo su 'prepare' encolado.
  const doc = [{ id: 'd1', kind: 'pdf', status: 'queued' }];
  let p = batchProgress(doc, [{ document_id: 'd1', status: 'queued' }]);
  assert.equal(p.percent, 0);
  // 'prepare' termina y encola 3 'extract' (el total de trabajos salta de 1 a 4).
  const jobs2 = [{ document_id: 'd1', status: 'succeeded' },
    { document_id: 'd1', status: 'queued' }, { document_id: 'd1', status: 'queued' }, { document_id: 'd1', status: 'queued' }];
  const p2 = batchProgress(doc, jobs2);
  assert.ok(p2.percent >= p.percent, `no debe bajar: ${p.percent} -> ${p2.percent}`);
  // Con el viejo cálculo trabajos-hechos/totales daría 1/4 = 25% tras haber
  // mostrado 0%, pero aquí sube de forma monótona dentro del documento.
  // A medida que terminan los extracts, sube hasta que el documento queda listo.
  const p3 = batchProgress([{ id: 'd1', kind: 'pdf', status: 'processed' }], jobs2.map(j => ({ ...j, status: 'succeeded' })));
  assert.equal(p3.percent, 100);
});

test('progress: ponderado por documento, un ZIP cuenta sus hijos (no el contenedor)', () => {
  const docs = [
    { id: 'z', kind: 'zip', status: 'processed' },      // contenedor: no cuenta
    { id: 'a', parent_id: 'z', kind: 'image', status: 'processed' },
    { id: 'b', parent_id: 'z', kind: 'image', status: 'queued' },
  ];
  const jobs = [{ document_id: 'a', status: 'succeeded' }, { document_id: 'b', status: 'queued' }];
  const p = batchProgress(docs, jobs);
  assert.equal(p.docs_total, 2);
  assert.equal(p.docs_done, 1);
  assert.equal(p.percent, 50);
});

test('progress: lote vacío y lote totalmente terminado', () => {
  assert.equal(batchProgress([], []).percent, 0);
  const docs = [{ id: 'a', kind: 'image', status: 'processed' }, { id: 'b', kind: 'image', status: 'failed' }];
  assert.equal(batchProgress(docs, [{ document_id: 'a', status: 'succeeded' }, { document_id: 'b', status: 'failed' }]).percent, 100);
});

test('extractor: sin saldo de OpenAI corta el reintento y lleva marcador', () => {
  const { isNoCredits, NO_CREDITS_TAG } = require('../../lib/nala/extractor');
  assert.equal(isNoCredits(429, '{"error":{"code":"insufficient_quota","message":"You have no credits remaining"}}'), true);
  assert.equal(isNoCredits(429, 'Rate limit reached for requests'), false);
  assert.equal(isNoCredits(500, 'insufficient_quota'), false);
  assert.equal(NO_CREDITS_TAG, '[SIN_SALDO_IA]');
});

test('validate: factura de un mes anterior en el 606 es solo informativa (no exige motivo)', () => {
  const { validate } = require('../../lib/nala/validate');
  const r = validate({ format: '606', period: '202605', fields: { rnc_cedula: '131793916', ncf: 'B0100000001', fecha_comprobante: '2026-03-10', monto_bienes: '1000.00', itbis: '180.00', total: '1180.00' } });
  const it = r.issues.find(i => i.code === 'COMPROBANTE_PERIODO_ANTERIOR');
  assert.ok(it);
  assert.equal(it.severity, 'info');
  assert.equal(r.issues.filter(i => i.severity === 'warning' && i.code === 'COMPROBANTE_PERIODO_ANTERIOR').length, 0);
});

test('b11: filas pegadas desde Excel → campos del 606 sin errores de validación', () => {
  const b11 = require('../../lib/nala/b11');
  const { validate } = require('../../lib/nala/validate');
  const txt = 'Fecha\tNCF\tNo.ck\tCedula \tNombre\tMonto\tRetencion\tValor de pago \n30/09/2026\tB1100001422\t13\t05500418123\tJUAN PEREZ\t13402.06\t402.06\t13000\n05/09/2026\t\t7\t40214390318\tNULO\t100\t0\t100\n';
  const r = b11.parse(txt, { retentionRate: 3 });
  assert.equal(r.rows.length, 1);
  assert.equal(r.skipped.length, 1);
  const f = { ...r.rows[0].fields, receptor_id: '132614666', receptor_nombre: 'ANNIBEL SRL' };
  assert.equal(f.itbis, '2412.37');
  assert.equal(f.itbis_retenido, '2412.37');
  assert.equal(f.isr_retenido, '402.06');
  assert.equal(f.total, '15814.43');
  const v = validate({ format: '606', period: '202609', fields: f, client: { rnc: '132614666', legal_name: 'ANNIBEL SRL' } });
  assert.deepEqual(v.issues.filter(i => i.severity !== 'info'), []);
});

test('b11: sin encabezado usa el orden de su Excel; deduce el monto del valor de pago y la retención por porcentaje', () => {
  const b11 = require('../../lib/nala/b11');
  const r = b11.parse('04/11/2026\t\t13\t05500418123\tJORDANI\t\t\t50000', { retentionRate: 2 });
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].fields.monto_servicios, '50000.00');
  assert.equal(r.rows[0].fields.isr_retenido, '1000.00');
  assert.equal(b11.parse('xx').rows.length, 0);
});

test('b11: hoja del IR-17 sin títulos (Cédula, NCF, Base, 3%, 18%, Total, A pagar), con tabs o pegada de un PDF, no confunde las columnas', () => {
  const b11 = require('../../lib/nala/b11');
  const rows = ['05500418123 B1100001565 13,402.06 402.06 2,412.37 15,814.43 13,000.00', '40214390318 B1100001566 15,463.92 463.92 2,783.51 18,247.43 15,000.00'];
  for (const txt of [rows.join('\n'), rows.map(l => l.replace(/ /g, '\t')).join('\n')]) {
    const r = b11.parse(txt, { period: '202611' });
    assert.equal(r.rows.length, 2);
    assert.equal(r.rows[0].fields.emisor_id, '05500418123');
    assert.equal(r.rows[0].fields.emisor_nombre, null);
    assert.equal(r.rows[0].fields.monto_servicios, '13402.06');
    assert.equal(r.rows[0].fields.isr_retenido, '402.06');
    assert.equal(r.rows[0].fields.itbis, '2412.37');
    assert.equal(r.rows[0].fields.fecha_comprobante, '2026-11-30');
    assert.equal(r.warnings.length, 0);
  }
  // la casilla «Calcular ITBIS» apagada no borra el ITBIS que trae la hoja
  const off = b11.parse(rows[0].replace(/ /g, '\t'), { period: '202611', itbis: false }).rows[0].fields;
  assert.equal(off.itbis, '2412.37'); assert.equal(off.itbis_retenido, '2412.37'); assert.equal(off.total, '15814.43');
  assert.equal(b11.parse('05500418123\tB1100001565\t13,402.06\t402.06\t13,000.00', { period: '202611', itbis: false }).rows[0].fields.itbis, '0.00');
  // cédula incompleta: se importa con las columnas bien y se avisa
  const w = b11.parse('4021439031\tB1100001566\t15,463.92\t463.92\t2,783.51\t18,247.43\t15,000.00', { period: '202611' });
  assert.equal(w.rows[0].fields.emisor_id, '4021439031'); assert.equal(w.rows[0].fields.monto_servicios, '15463.92'); assert.equal(w.warnings.length, 1);
});

test('b11: Excel (.xlsx) subido se lee igual que pegado', async () => {
  const ExcelJS = require('exceljs');
  const b11 = require('../../lib/nala/b11');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoja1');
  ws.addRow(['Fecha', 'NCF', 'No.ck', 'Cedula ', 'Nombre', 'Monto', 'Retencion', 'Valor de pago ']);
  ws.addRow([new Date(Date.UTC(2026, 8, 30)), 'B1100001422', 13, '05500418123', 'JUAN PEREZ', 13402.06, 402.06, 13000]);
  ws.addRow([new Date(Date.UTC(2026, 8, 5)), null, 7, null, 'NULO', 100, 0, 100]);
  const buf = await wb.xlsx.writeBuffer();
  const text = await b11.workbookToText(Buffer.from(buf));
  const r = b11.parse(text, { retentionRate: 3 });
  assert.equal(r.rows.length, 1);
  assert.equal(r.skipped.length, 1);
  assert.equal(r.rows[0].fields.fecha_comprobante, '2026-09-30');
  assert.equal(r.rows[0].fields.isr_retenido, '402.06');
});

test('b11: hoja mensual del IR-17 (cédula, NCF, base, tasas en el encabezado) y hoja por período', async () => {
  const ExcelJS = require('exceljs');
  const b11 = require('../../lib/nala/b11');
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Hoja1').addRow(['Fecha', 'NCF', 'No.ck', 'Cedula', 'Nombre', 'Monto']);
  const ws = wb.addWorksheet('SEPTIEMBRE 2026');
  for (let i = 0; i < 4; i++) ws.addRow(['ANNIBEL']);
  ws.addRow([null, 'CEDULA/PASS', 'NCF', 'Base', 0.03, 0.18, 'TOTAL', 'A pagar']);
  ws.addRow([null, '05500418123', 'B1100001422', 13402.06, 402.0618, 2412.3708, 15814.4308, 12999.9982]);
  ws.addRow([null, '40214390318', 'B1100001423', 8247.42, 247.4226, 1484.5356, 9731.9556, 7999.9974]);
  ws.addRow([null, null, null, 21649.48, 649.4844, 3896.9064, 25546.3864, 20999.9956]); // fila de totales
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const text = await b11.workbookToText(buf, { period: '202609' });
  assert.equal(b11.workbookToText.lastSheet, 'SEPTIEMBRE 2026');
  const r = b11.parse(text, { period: '202609', isrTipo: '02' });
  assert.equal(r.rows.length, 2);
  const f = r.rows[0].fields;
  assert.equal(f.ncf, 'B1100001422'); assert.equal(f.emisor_id, '05500418123');
  assert.equal(f.isr_retenido, '402.06'); assert.equal(f.itbis, '2412.37'); assert.equal(f.isr_tipo_retencion, '02');
  assert.equal(f.fecha_comprobante, '2026-09-30');
});

test('b11: tipo de bien/servicio 09 obligado y el comprobante valida sin errores críticos', () => {
  const b11 = require('../../lib/nala/b11');
  const { validate } = require('../../lib/nala/validate');
  const r = b11.parse('30/09/2026\tB1100001422\t13\t05500418123\tJUAN PEREZ\t13402.06\t402.06\t13000', { tipoBienes: '09', isrTipo: '02' });
  const f = { ...r.rows[0].fields, tipo_bienes_servicios: '09', receptor_id: '132614666', receptor_nombre: 'ANNIBEL SRL' };
  assert.equal(f.tipo_bienes_servicios, '09');
  assert.equal(f.isr_tipo_retencion, '02');
  const v = validate({ format: '606', period: '202609', fields: f, client: { rnc: '132614666', legal_name: 'ANNIBEL SRL' } });
  assert.equal(v.issues.filter(i => i.severity === 'critical').length, 0);
});

test('ventas607: Excel del POS (NCF, RNC, Nombre, Fecha aaaammdd, Importe, ITBIS, Total)', () => {
  const v = require('../../lib/nala/ventas607');
  const t = 'NCF\tRNC\tNombre\tNumDoc\tFecha\tImporte\tITBIS\tTotalTicket\n        B0100001115\t133651726\tNOVOA CARPINTERIA\t01/099398\t20261002\t1080\t194.4\t1274.4\n        B0100001118\t22301270108\tangel garcia\t01/099517\t20261005\t2880\t518.4\t3398.4';
  const r = v.parse(t, { formaPago: '02' });
  assert.equal(r.rows.length, 2); assert.deepEqual(r.errors, []);
  const f = r.rows[0].fields;
  assert.equal(f.ncf, 'B0100001115'); assert.equal(f.fecha_comprobante, '2026-10-02'); assert.equal(f.tipo_id, '1');
  assert.equal(f.monto_facturado, '1080.00'); assert.equal(f.itbis, '194.40'); assert.equal(f.total, '1274.40'); assert.equal(f.pago_cheque, '1274.40');
  assert.equal(r.rows[1].fields.tipo_id, '2');
});

test('ventas607: reporte con RNC entre paréntesis y tipo de cobro', () => {
  const v = require('../../lib/nala/ventas607');
  const t = 'Comprobante Fiscal\tFecha\tVendido a\tVentas Brutas\tVentas Brutas Sin Impuestos\tImpuesto\tTipo de Cobro\nB0100000846\t31-10-2026 10:30 am\tDEBEPESA SRL (131-31015-1)\tRD$16,461.00\tRD$13,950.00\tRD$2,511.00\tTarjeta de Crédito';
  const f = v.parse(t).rows[0].fields;
  assert.equal(f.receptor_id, '131310151'); assert.equal(f.receptor_nombre, 'DEBEPESA SRL'); assert.equal(f.monto_facturado, '13950.00'); assert.equal(f.pago_tarjeta, '16461.00');
});

test('ventas607: «Ingresos según terceros» de la DGII sin encabezado reconocible (RNC, Nombre, Año, Período, NCF, Fecha mm/dd, Tipo, Monto, ITBIS retenido, ITBIS)', () => {
  const v = require('../../lib/nala/ventas607');
  const rows = [
    ['122010106', 'CONSTRUCTORA DUPLA SRL', '2026', '202610', 'E310000000006', '10/01/2026', 'FACTURA DE CRÉDITO FISCAL ELECTRÓNICO', '2', '60078.30', '3244.32', '10814.09'],
    ['132310764', 'CONSTRUCTORA SCHIFFINO VARGAS SRL', '2026', '202610', 'E310000000009', '10/01/2026', 'FACTURA DE CRÉDITO FISCAL ELECTRÓNICO', '2', '33000', '', '5940'],
    ['130390452', 'PORTO VALENCIA S A', '2026', '202610', 'E310000000012', '10/26/2026', 'FACTURA DE CRÉDITO FISCAL ELECTRÓNICO', '2', '1000', '', '180'],
  ];
  const r = v.parse(['Ingresos Según Terceros', '', ...rows.map(x => x.join('\t'))].join('\n'), { period: '202610' });
  assert.deepEqual(r.errors, []); assert.equal(r.rows.length, 3);
  const f = r.rows[0].fields;
  assert.equal(f.ncf, 'E310000000006'); assert.equal(f.receptor_id, '122010106'); assert.equal(f.receptor_nombre, 'CONSTRUCTORA DUPLA SRL');
  assert.equal(f.fecha_comprobante, '2026-10-01', '10/01/2026 con período 202610 es 1 de octubre (mm/dd)');
  assert.equal(f.monto_facturado, '60078.30'); assert.equal(f.itbis, '10814.09', 'el ITBIS es la columna ≈ 18 %, no la retención');
  assert.equal(r.rows[2].fields.fecha_comprobante, '2026-10-26');
});

test('ventas607: encabezado con «ITBIS Retenido» no se confunde con el ITBIS facturado; fecha dd/mm sigue igual sin período', () => {
  const v = require('../../lib/nala/ventas607');
  const t = 'Número Comprobante Fiscal\tRNC\tNombre\tFecha\tMonto Facturado\tITBIS Retenido\tITBIS Facturado\nB0100000001\t131000001\tCLIENTE SRL\t05/10/2026\t1000\t54\t180';
  const r = v.parse(t);
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows[0].fields.itbis, '180.00'); assert.equal(r.rows[0].fields.monto_facturado, '1000.00');
  assert.equal(r.rows[0].fields.fecha_comprobante, '2026-10-05');
});

test('lista de NCF de un banco (606): el monto de la fila es la base aunque el modelo no la clasifique, y el prompt pide servicios y tipo 07', () => {
  const E = require('../../lib/nala/extractor');
  const inv = { emisor: { nombre: 'Banco Santa Cruz', rnc_cedula: '102012921' }, receptor: { nombre: null, rnc_cedula: null }, ncf: 'E310005148659', fecha_emision: '2026-11-13', moneda_codigo: 'DOP', moneda_simbolo: 'RD$',
    monto_bienes: null, monto_servicios: null, subtotal: '100.00', itbis: null, total: '100.00', forma_pago_codigo: '02', tipo_bienes_servicios_sugerido: null, campos_baja_confianza: [] };
  const { fields } = E.toFields('606', inv, {});
  assert.equal(fields.monto_bienes, '100.00'); assert.equal(fields.itbis, null); assert.equal(fields.forma_pago, '02');
  // una factura normal sin clasificar y con ITBIS impreso sigue dejando la base en blanco
  assert.equal(E.toFields('606', { ...inv, subtotal: '100.00', itbis: '18.00', total: '118.00' }, {}).fields.monto_bienes, null);
  assert.match(E.PROMPT, /monto_servicios = el Monto de la fila/); assert.match(E.PROMPT, /tipo_bienes_servicios_sugerido = "07"/);
});

test('lista de NCF que vuelve como una sola factura: se pide otra vez con el número de filas y se usa la respuesta que trae más', async () => {
  const E = require('../../lib/nala/extractor');
  const keepKey = process.env.OPENAI_API_KEY, realFetch = global.fetch; process.env.OPENAI_API_KEY = 'test';
  const inv = n => ({ pagina_desde: 1, pagina_hasta: 1, continua_en_otra_pagina: false, ncf: n });
  const calls = [];
  global.fetch = async (url, o) => { const body = JSON.parse(o.body); const text = body.messages[0].content.map(c => c.text || '').join('\n'); calls.push(text);
    const again = /ATENCIÓN: en este material hay 5 filas/.test(text);
    const facturas = again ? ['E1', 'E2', 'E3', 'E4', 'E5'].map(inv) : [inv('E1')];
    return { ok: true, json: async () => ({ model: 'm', usage: null, choices: [{ message: { content: JSON.stringify({ filas_con_ncf_visibles: 5, facturas, paginas_sin_factura: [] }) } }] }) }; };
  try {
    const r = await E.extract({ format: '606', documentName: 'lista.png', pageFrom: 1, pageTo: 1, parts: [{ kind: 'image', mimeType: 'image/png', base64: 'AA==' }] });
    assert.equal(r.invoices.length, 5); assert.equal(calls.length, 2);
    // si la primera ya trae todas las filas no se vuelve a llamar
    calls.length = 0; global.fetch = async () => { calls.push(1); return { ok: true, json: async () => ({ model: 'm', choices: [{ message: { content: JSON.stringify({ filas_con_ncf_visibles: 2, facturas: [inv('A'), inv('B')], paginas_sin_factura: [] }) } }] }) }; };
    assert.equal((await E.extract({ format: '606', documentName: 'x.png', pageFrom: 1, pageTo: 1, parts: [{ kind: 'image', mimeType: 'image/png', base64: 'AA==' }] })).invoices.length, 2); assert.equal(calls.length, 1);
  } finally { global.fetch = realFetch; if (keepKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = keepKey; }
  assert.deepEqual(E.RESPONSE_SCHEMA.required, ['filas_con_ncf_visibles', 'facturas', 'paginas_sin_factura']);
});

test('revertir en lote: la ruta existe, valida la selección y la lista tiene casillas para las aprobadas y el botón', async () => {
  const fs = require('fs'), path = require('path');
  const root = path.join(__dirname, '../..');
  assert.match(fs.readFileSync(path.join(root, 'api/nala.js'), 'utf8'), /invoices\\\/revert-bulk/);
  const sbp = require.resolve('../../lib/supabase'); const hadSb = require.cache[sbp]; require.cache[sbp] = { id: sbp, filename: sbp, loaded: true, exports: { from() { throw new Error('sin base de datos en esta prueba'); }, rpc() {} } };
  const inv = require('../../lib/nala/api/invoices');
  if (hadSb) require.cache[sbp] = hadSb; else delete require.cache[sbp];
  assert.equal(typeof inv.revertBulk, 'function');
  const ctx = { require() {}, tenantId: 't' };
  await assert.rejects(() => inv.revertBulk(ctx, { ids: [] }), e => e.status === 400);
  await assert.rejects(() => inv.revertBulk(ctx, { ids: Array.from({ length: 101 }, (_, i) => String(i)) }), e => e.status === 400 && /100/.test(e.message));
  let denied = false; await inv.revertBulk({ require() { denied = true; throw Object.assign(new Error('Sin permiso'), { status: 403 }); } }, { ids: ['x'] }).catch(e => { assert.equal(e.status, 403); });
  assert.equal(denied, true);
  const ui = fs.readFileSync(path.join(root, 'public/nala/js/views-audit.js'), 'utf8');
  assert.match(ui, /id="bulk-revert"/); assert.match(ui, /data-st="approved"/); assert.match(ui, /invoices\/revert-bulk/); assert.match(ui, /id="sel-approved"/);
});

test('lectura compacta (reintento de páginas densas): una línea por comprobante se convierte en facturas y el pipeline la usa tras un tiempo agotado', async () => {
  const E = require('../../lib/nala/extractor');
  const lines = ['E310005148659|2026-11-13|RD$|||100.00|102012921|Banco Santa Cruz|1', '', '|||||||'];
  lines[1] = 'e31 0005207246|2026-11-24|RD$|152.29|27.41|179.70|102012921|Banco Santa Cruz|2';
  const inv = E.compactToInvoices(lines, '606');
  assert.equal(inv.length, 2);
  assert.equal(inv[0].ncf, 'E310005148659'); assert.equal(inv[0].total, '100.00'); assert.equal(inv[0].subtotal, '100.00'); assert.equal(inv[0].itbis, null); assert.equal(inv[0].emisor.rnc_cedula, '102012921');
  assert.equal(inv[1].ncf, 'E310005207246'); assert.equal(inv[1].itbis, '27.41'); assert.equal(inv[1].pagina_desde, 2); assert.equal(inv[1].lectura_compacta, true);
  assert.equal(E.compactToInvoices(lines, '607')[0].monto_servicios, null);
  // pasa por toFields igual que una lectura normal (la base se arrastra por bienes)
  assert.equal(E.toFields('606', inv[1], {}).fields.monto_bienes, '152.29');
  const keepKey = process.env.OPENAI_API_KEY, realFetch = global.fetch; process.env.OPENAI_API_KEY = 'test'; let body;
  global.fetch = async (u, o) => { body = JSON.parse(o.body); return { ok: true, json: async () => ({ model: 'm', choices: [{ message: { content: JSON.stringify({ filas: lines.slice(0, 2), paginas_sin_factura: [] }) } }] }) }; };
  try {
    const r = await E.extractCompact({ format: '606', documentName: 'x.pdf', pageFrom: 1, pageTo: 2, parts: [{ kind: 'image', mimeType: 'image/jpeg', base64: 'AA==' }] });
    assert.equal(r.invoices.length, 2); assert.equal(r.compact, true); assert.equal(body.response_format.json_schema.name, 'comprobantes_compactos'); assert.equal(body.max_tokens, 8000);
  } finally { global.fetch = realFetch; if (keepKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = keepKey; }
  const pipe = require('fs').readFileSync(require('path').join(__dirname, '../../lib/nala/pipeline.js'), 'utf8');
  assert.match(pipe, /timedOut \? await extractor\.extractCompact\(args\) : await extractor\.extract\(args\)/); assert.match(pipe, /aborted\|timed\? \?out\|tiempo/);
});

test('lectura compacta: las fechas imposibles (AAAA-DD-MM) se corrigen o se dejan vacías en vez de romper el guardado', () => {
  const E = require('../../lib/nala/extractor');
  assert.equal(E.fixIsoDate('2026-13-11'), '2026-11-13');   // día y mes intercambiados
  assert.equal(E.fixIsoDate('2026-11-13'), '2026-11-13');
  assert.equal(E.fixIsoDate('2026-02-30'), null);           // no existe
  assert.equal(E.fixIsoDate('2026-13-45'), null);
  assert.equal(E.fixIsoDate(null), null);
  const inv = E.compactToInvoices(['E310005148659|2026-13-11|RD$|||100.00|102012921|Banco|1', 'E310005207246|2026-02-31|RD$|||179.70|102012921|Banco|1'], '606');
  assert.equal(inv[0].fecha_emision, '2026-11-13'); assert.equal(inv[1].fecha_emision, null);
});
