/**
 * PDF via pdfkit, police Atkinson Hyperlegible (OFL) embarquée (fichiers WOFF dans `assets/fonts/`).
 * En-tête (cabinet, titre, date, utilisateur) sur chaque page et pied de page numéroté (EF-83) ;
 * mention stupéfiants si concerné (EF-66). Texte seul : ni lien, ni JavaScript, ni pièce jointe.
 * Lisible en noir et blanc : filets et libellés textuels, aucune information portée par la couleur.
 */
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { cleanText } from './sanitize.js';
import { NARCOTIC_NOTICE, headerLine, type Cell, type ReportDocument } from './types.js';

export const PDF_CONTENT_TYPE = 'application/pdf';

const MARGIN = 36;
const FONT_SIZE = 9;
const PAD = 3;

type FontBuffers = { regular: Buffer; bold: Buffer };
let fonts: FontBuffers | undefined;

/** Chargée une fois ; en exécutable unique (SEA), remplacer par `sea.getAsset` (voir §1.1). */
function loadFonts(): FontBuffers {
  fonts ??= {
    regular: readFileSync(
      new URL('../assets/fonts/atkinson-hyperlegible-latin-400-normal.woff', import.meta.url),
    ),
    bold: readFileSync(
      new URL('../assets/fonts/atkinson-hyperlegible-latin-700-normal.woff', import.meta.url),
    ),
  };
  return fonts;
}

function show(value: Cell): string {
  if (value === null) return '';
  return typeof value === 'number' ? String(value) : cleanText(value);
}

export function toPdf(doc: ReportDocument): Promise<Buffer> {
  const f = loadFonts();
  const pdf = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    autoFirstPage: false,
    pdfVersion: '1.7',
    info: {
      Title: cleanText(doc.title),
      Author: cleanText(doc.generatedBy),
      Creator: 'Gestion des stocks',
      Producer: 'Gestion des stocks',
    },
  });
  pdf.registerFont('Regular', f.regular);
  pdf.registerFont('Bold', f.bold);

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });

  pdf.addPage();
  const pageW = pdf.page.width;
  const pageH = pdf.page.height;
  const contentW = pageW - 2 * MARGIN;
  const topY = MARGIN + 34;
  const bottomY = pageH - MARGIN - 22;
  const totalWeight = doc.columns.reduce((a, c) => a + c.weight, 0) || 1;
  const widths = doc.columns.map((c) => (c.weight / totalWeight) * contentW);
  const xs = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((a, w) => a + w, 0));

  let y = topY;
  pdf.font('Bold').fontSize(14).text(doc.title, MARGIN, y, { width: contentW });
  y = pdf.y + 2;
  pdf
    .font('Regular')
    .fontSize(FONT_SIZE)
    .text(`Édité le ${doc.generatedAt} par ${doc.generatedBy}`, MARGIN, y, { width: contentW });
  y = pdf.y;
  for (const m of doc.meta) {
    pdf.text(m, MARGIN, y, { width: contentW });
    y = pdf.y;
  }
  y += 8;

  const rowHeight = (cells: readonly string[], bold: boolean): number => {
    pdf.font(bold ? 'Bold' : 'Regular').fontSize(FONT_SIZE);
    let h = 0;
    cells.forEach((text, i) => {
      h = Math.max(h, pdf.heightOfString(text, { width: (widths[i] ?? 10) - 2 * PAD }));
    });
    return h + 2 * PAD;
  };

  const drawRow = (cells: readonly string[], bold: boolean, h: number): void => {
    pdf.font(bold ? 'Bold' : 'Regular').fontSize(FONT_SIZE);
    cells.forEach((text, i) => {
      pdf.text(text, (xs[i] ?? MARGIN) + PAD, y + PAD, {
        width: (widths[i] ?? 10) - 2 * PAD,
        align: doc.columns[i]?.type === 'int' ? 'right' : 'left',
        lineBreak: true,
      });
    });
    pdf
      .moveTo(MARGIN, y + h)
      .lineTo(MARGIN + contentW, y + h)
      .lineWidth(bold ? 1 : 0.4)
      .strokeColor('#000000')
      .stroke();
    y += h;
  };

  const header = doc.columns.map((c) => c.label);
  const drawHeader = (): void => {
    drawRow(header, true, rowHeight(header, true));
  };
  drawHeader();

  const groupIdx = doc.groupBy ? doc.columns.findIndex((c) => c.key === doc.groupBy) : -1;
  let currentGroup: string | undefined;
  for (const row of doc.rows) {
    const cells = row.map(show);
    const h = rowHeight(cells, false);
    const group = groupIdx >= 0 ? (cells[groupIdx] ?? '') : undefined;
    const needsGroup = group !== undefined && group !== currentGroup;
    const gh = needsGroup ? rowHeight([group], true) : 0;
    if (y + gh + h > bottomY) {
      pdf.addPage();
      y = topY;
      drawHeader();
      if (group !== undefined) currentGroup = undefined;
    }
    if (group !== undefined && group !== currentGroup) {
      currentGroup = group;
      pdf
        .font('Bold')
        .fontSize(FONT_SIZE + 1)
        .text(`> ${group}`, MARGIN + PAD, y + PAD, {
          width: contentW - 2 * PAD,
        });
      y += rowHeight([group], true) + 2;
    }
    drawRow(cells, false, h);
  }
  if (doc.rows.length === 0) {
    pdf
      .font('Regular')
      .fontSize(FONT_SIZE)
      .text('Aucune ligne.', MARGIN + PAD, y + PAD);
    y = pdf.y + PAD;
  }

  if (doc.narcotic) {
    y += 10;
    pdf.font('Bold').fontSize(FONT_SIZE);
    const h = pdf.heightOfString(NARCOTIC_NOTICE, { width: contentW - 12 }) + 10;
    if (y + h > bottomY) {
      pdf.addPage();
      y = topY;
    }
    pdf.rect(MARGIN, y, contentW, h).lineWidth(1).strokeColor('#000000').stroke();
    pdf.text(`ATTENTION - ${NARCOTIC_NOTICE}`, MARGIN + 6, y + 5, { width: contentW - 12 });
  }

  // En-tête et pied sur toutes les pages (zone de marge : on lève la marge basse pour écrire).
  const range = pdf.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    pdf.switchToPage(i);
    pdf.page.margins.bottom = 0;
    pdf.font('Regular').fontSize(8);
    pdf.text(headerLine(doc), MARGIN, MARGIN - 8, {
      width: contentW,
      height: 12,
      lineBreak: false,
      ellipsis: true,
    });
    pdf
      .moveTo(MARGIN, MARGIN + 6)
      .lineTo(MARGIN + contentW, MARGIN + 6)
      .lineWidth(0.5)
      .strokeColor('#000000')
      .stroke();
    const footer = doc.narcotic
      ? `Contient des produits stupéfiants - ne remplace pas le registre officiel.   Page ${i + 1} / ${range.count}`
      : `Page ${i + 1} / ${range.count}`;
    pdf.text(footer, MARGIN, pageH - MARGIN + 4, {
      width: contentW,
      height: 12,
      align: 'right',
      lineBreak: false,
    });
  }
  pdf.end();
  return done;
}
