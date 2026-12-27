import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import type { VerifiedCitation } from './types.js';

function sanitizeWinAnsi(text: string): string {
  // Replace rupee / special unicode characters safely for Helvetica PDF StandardFont
  return text
    .replace(/₹/g, 'INR ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function wrapText(text: string, maxChars = 88): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      if (line.length + 1 + words[i].length <= maxChars) {
        line += ` ${words[i]}`;
      } else {
        out.push(line);
        line = words[i];
      }
    }
    out.push(line);
  }
  return out;
}

export async function exportReportAsPdf(params: {
  title: string;
  caseTitle: string;
  contentMarkdown: string;
  citations: VerifiedCitation[];
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const forest = rgb(0.106, 0.263, 0.196); // #1B4332
  const gold = rgb(0.69, 0.553, 0.231); // #B08D3B
  const ink = rgb(0.094, 0.141, 0.118);
  const muted = rgb(0.35, 0.4, 0.37);

  let page = pdf.addPage([595, 842]);
  let y = 785;

  const ensureSpace = (needed = 24) => {
    if (y - needed < 56) {
      page = pdf.addPage([595, 842]);
      y = 785;
    }
  };

  page.drawText('CASELEAF AI — VERIFIED LEGAL RESEARCH REPORT', { x: 48, y, size: 8.5, font: bold, color: gold });
  y -= 20;
  page.drawText(sanitizeWinAnsi(params.title).slice(0, 80), { x: 48, y, size: 16, font: bold, color: forest });
  y -= 16;
  page.drawText(sanitizeWinAnsi(`Matter: ${params.caseTitle}`), { x: 48, y, size: 10, font, color: muted });
  y -= 12;
  page.drawText(`Generated: ${new Date().toISOString().slice(0, 10)} | Note: Research aid only, not legal advice.`, {
    x: 48,
    y,
    size: 8.5,
    font,
    color: muted,
  });
  y -= 10;
  page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 0.75, color: gold });
  y -= 22;

  const lines = wrapText(sanitizeWinAnsi(params.contentMarkdown.replace(/[#*`]/g, '')), 88);
  for (const line of lines) {
    ensureSpace(15);
    page.drawText(line, { x: 48, y, size: 10, font, color: ink });
    y -= 14;
  }

  if (params.citations.length > 0) {
    y -= 14;
    ensureSpace(36);
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 0.5, color: forest });
    y -= 18;
    page.drawText('Verified Source References', { x: 48, y, size: 12, font: bold, color: forest });
    y -= 16;

    for (const c of params.citations) {
      ensureSpace(40);
      const header = `[${c.evidenceLabel}] ${c.documentTitle} (v${c.versionNumber}, p.${c.pageNumber}${c.mediaTimestamp ? `, ${c.mediaTimestamp}` : ''}) - ${c.claimType}`;
      page.drawText(sanitizeWinAnsi(header).slice(0, 95), { x: 48, y, size: 9, font: bold, color: forest });
      y -= 12;
      const quoteLines = wrapText(sanitizeWinAnsi(`"${c.quote}"`), 84);
      for (const ql of quoteLines.slice(0, 4)) {
        ensureSpace(12);
        page.drawText(ql, { x: 58, y, size: 8.5, font, color: muted });
        y -= 11;
      }
      y -= 6;
    }
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function exportReportAsDocx(params: {
  title: string;
  caseTitle: string;
  contentMarkdown: string;
  citations: VerifiedCitation[];
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      children: [
        new TextRun({ text: 'CASELEAF AI — LEGAL RESEARCH REPORT', bold: true, color: 'B08D3B', size: 18 }),
      ],
    }),
    new Paragraph({
      text: params.title,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: `Matter: ${params.caseTitle}  |  Generated: ${new Date().toISOString().slice(0, 10)}`, color: '55625B', size: 20 }),
      ],
      spacing: { after: 200 },
    }),
  ];

  for (const rawLine of params.contentMarkdown.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      children.push(new Paragraph({ text: '' }));
      continue;
    }
    if (line.startsWith('## ')) {
      children.push(new Paragraph({ text: line.replace(/^##\s+/, ''), heading: HeadingLevel.HEADING_2, spacing: { before: 160, after: 80 } }));
    } else if (line.startsWith('# ')) {
      children.push(new Paragraph({ text: line.replace(/^#\s+/, ''), heading: HeadingLevel.HEADING_1, spacing: { before: 200, after: 100 } }));
    } else {
      children.push(new Paragraph({ text: line.replace(/\*\*/g, ''), spacing: { after: 80 } }));
    }
  }

  if (params.citations.length > 0) {
    children.push(
      new Paragraph({
        text: 'Verified Source References',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 100 },
      })
    );
    for (const c of params.citations) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `[${c.evidenceLabel}] ${c.documentTitle} (v${c.versionNumber}, p.${c.pageNumber}${c.mediaTimestamp ? `, ${c.mediaTimestamp}` : ''}) · ${c.claimType}`,
              bold: true,
              color: '1B4332',
              size: 20,
            }),
          ],
        }),
        new Paragraph({
          children: [new TextRun({ text: `"${c.quote}"`, italics: true, color: '55625B', size: 19 })],
          spacing: { after: 100 },
        })
      );
    }
  }

  const doc = new Document({
    sections: [{ properties: {}, children }],
  });
  return Packer.toBuffer(doc);
}
