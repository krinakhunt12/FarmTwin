import PDFDocument from 'pdfkit';
import type { Response } from 'express';

export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralise spreadsheet formulas, but leave genuine negative numbers alone.
  const safe = typeof value !== 'number' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function toCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export interface PdfChart {
  title: string;
  unit: string;
  points: Array<{ label: string; value: number }>;
}

export interface PdfSection {
  heading: string;
  lines: string[];
}

export function streamPdfReport(
  res: Response,
  options: {
    filename: string;
    title: string;
    subtitle: string;
    disclaimer: string;
    sections: PdfSection[];
    charts?: PdfChart[];
  }
): void {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${options.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);

  const doc = new PDFDocument({ margin: 48, size: 'A4' });
  doc.pipe(res);
  const width = doc.page.width - 96;
  const ensureSpace = (needed: number) => {
    if (doc.y + needed > doc.page.height - 60) doc.addPage();
  };
  const heading = (text: string) => {
    ensureSpace(60);
    doc.fillColor('#183D2B').fontSize(13).font('Helvetica-Bold').text(text, 48, doc.y, { width });
    doc.moveTo(48, doc.y + 3).lineTo(48 + width, doc.y + 3).strokeColor('#E1E6DC').lineWidth(1).stroke();
    doc.moveDown(0.6);
  };

  // Header band (solid forest green, no gradients)
  doc.rect(0, 0, doc.page.width, 86).fill('#183D2B');
  doc.fillColor('#C7F36B').fontSize(10).font('Helvetica-Bold').text('FARMTWIN — DIGITAL FARM SIMULATOR', 48, 22);
  doc.fillColor('#FFFFFF').fontSize(20).text(options.title, 48, 38);
  doc.fillColor('#E1E6DC').fontSize(10).font('Helvetica').text(options.subtitle, 48, 63);
  doc.y = 108;

  // Horizontal bar charts
  for (const chart of options.charts ?? []) {
    if (chart.points.length === 0) continue;
    heading(`${chart.title} (${chart.unit})`);
    const max = Math.max(...chart.points.map((p) => Math.abs(p.value)), 1);
    for (const point of chart.points.slice(0, 14)) {
      ensureSpace(18);
      const y = doc.y;
      doc.fillColor('#647067').fontSize(8.5).font('Helvetica').text(point.label.slice(0, 26), 48, y + 2, { width: 130, lineBreak: false });
      const bar = Math.max(1, (Math.abs(point.value) / max) * (width - 220));
      doc.rect(184, y, bar, 11).fill(point.value < 0 ? '#D9534F' : '#738A52');
      doc.fillColor('#17251D').text(Math.round(point.value).toLocaleString('en-IN'), 190 + bar, y + 2, { lineBreak: false });
      doc.y = y + 16;
    }
    doc.moveDown(0.8);
  }

  for (const section of options.sections) {
    heading(section.heading);
    doc.fillColor('#17251D').fontSize(10).font('Helvetica');
    for (const line of section.lines) {
      ensureSpace(30);
      doc.text(line, 52, doc.y, { width: width - 8 });
      doc.moveDown(0.25);
    }
    doc.moveDown(0.8);
  }

  ensureSpace(60);
  const boxY = doc.y + 8;
  doc.rect(48, boxY, width, 46).fillAndStroke('#F5F2E9', '#E1E6DC');
  doc.fillColor('#647067').fontSize(8.5).font('Helvetica-Oblique').text(
    `Disclaimer: ${options.disclaimer} Generated on ${new Date().toISOString()}.`,
    58,
    boxY + 9,
    { width: width - 20 }
  );

  doc.end();
}
