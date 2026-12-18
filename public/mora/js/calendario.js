/* Calendario fiscal (obligaciones de la DGII por mes). Lógica pura, sin pantalla, para poder probarla.
   Fechas: se corren al lunes si caen en sábado o domingo. NO incluye feriados: se muestra un aviso en pantalla. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CalendarioFiscal = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 86400000;
  const pad = n => String(n).padStart(2, '0');
  const fmt = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const habil = d => { const w = d.getUTCDay(); return w === 6 ? new Date(d.getTime() + 2 * DAY) : (w === 0 ? new Date(d.getTime() + DAY) : d); };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  const TIPOS = {
    F606: { grupo: 'formatos', titulo: 'Formatos 606 y 607 (y 608/609 si aplican)', nota: 'Primeros 15 días del mes siguiente al período.' },
    IT1: { grupo: 'itbis', titulo: 'IT-1 · Declaración y pago del ITBIS', nota: 'Día 20 del mes siguiente al período.' },
    ANT: { grupo: 'anticipos', titulo: 'Anticipo del ISR', nota: 'Pago mensual hasta el día 15; verifique su base en la DGII.' },
    IR3: { grupo: 'retenciones', titulo: 'IR-3 / IR-17 · Retenciones e ISR retenido', nota: 'Día 10 del mes siguiente; verifique cada formulario en la DGII.' },
    IR1: { grupo: 'renta', titulo: 'IR-1 · Declaración de personas físicas', nota: '31 de marzo del año siguiente.' },
    IR2: { grupo: 'renta', titulo: 'IR-2 · Declaración de sociedades', nota: '120 días después del cierre del ejercicio.' },
  };
  const GRUPOS = { formatos: '606/607', itbis: 'ITBIS (IT-1)', anticipos: 'Anticipos', retenciones: 'Retenciones', renta: 'Renta (IR-1/IR-2)' };

  const item = (tipo, date, periodo, extra) => ({ tipo, grupo: TIPOS[tipo].grupo, titulo: TIPOS[tipo].titulo, nota: TIPOS[tipo].nota, fecha: fmt(habil(date)), periodo, ...extra });

  // Obligaciones cuyo vencimiento cae en el año `anio`. cierre = mes de cierre fiscal de las sociedades (1–12).
  function obligaciones(anio, { cierre = 12 } = {}) {
    const y = Number(anio), c = Number(cierre);
    if (!Number.isFinite(y) || y < 1990 || y > 2100) return [];
    const out = [];
    for (let m = 1; m <= 12; m++) {
      // El período es el mes anterior al del vencimiento.
      const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y; const periodo = `${MESES[pm - 1]} ${py}`;
      out.push(item('IR3', new Date(Date.UTC(y, m - 1, 10)), periodo));
      out.push(item('F606', new Date(Date.UTC(y, m - 1, 15)), periodo));
      out.push(item('ANT', new Date(Date.UTC(y, m - 1, 15)), `mes de ${MESES[m - 1]} ${y}`));
      out.push(item('IT1', new Date(Date.UTC(y, m - 1, 20)), periodo));
    }
    out.push(item('IR1', new Date(Date.UTC(y, 2, 31)), `año ${y - 1}`));
    // IR-2: 120 días después del cierre; puede caer en el año siguiente al del cierre.
    for (const cy of [y - 1, y]) {
      const fin = new Date(Date.UTC(cy, c, 0));
      const due = habil(new Date(fin.getTime() + 120 * DAY));
      if (due.getUTCFullYear() === y) out.push({ ...item('IR2', new Date(fin.getTime() + 120 * DAY), `ejercicio cerrado en ${MESES[c - 1]} ${cy}`) });
    }
    return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.tipo.localeCompare(b.tipo));
  }

  const dias = (desde, fecha) => Math.round((Date.parse(fecha + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / DAY);
  // Urgencia respecto de una fecha de referencia (AAAA-MM-DD): vencido | hoy | pronto (≤3) | semana (≤7) | futuro
  function urgencia(hoy, fecha) { const d = dias(hoy, fecha); return d < 0 ? 'vencido' : d === 0 ? 'hoy' : d <= 3 ? 'pronto' : d <= 7 ? 'semana' : 'futuro'; }

  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  // Archivo .ics (se abre en Google Calendar, Outlook o el calendario del teléfono) con alarmas 3 días y 1 día antes.
  function toIcs(lista, nombre = 'Calendario fiscal Direct') {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Direct//Calendario fiscal//ES', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(nombre)}`];
    for (const o of lista) {
      const d = o.fecha.replace(/-/g, ''); const next = fmt(new Date(Date.parse(o.fecha + 'T00:00:00Z') + DAY)).replace(/-/g, '');
      L.push('BEGIN:VEVENT', `UID:${o.tipo}-${d}-${o.periodo.replace(/\W+/g, '')}@direct.casalabs`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next}`,
        `SUMMARY:${esc(o.titulo)}`, `DESCRIPTION:${esc(`Período: ${o.periodo}. ${o.nota} Verifique feriados y su caso en dgii.gov.do.`)}`, 'TRANSP:TRANSPARENT');
      for (const t of ['-P3D', '-P1D']) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(o.titulo)}`, `TRIGGER:${t}`, 'END:VALARM');
      L.push('END:VEVENT');
    }
    L.push('END:VCALENDAR');
    return L.join('\r\n') + '\r\n';
  }

  return { TIPOS, GRUPOS, MESES, obligaciones, urgencia, dias, toIcs, habil, fmt };
});
