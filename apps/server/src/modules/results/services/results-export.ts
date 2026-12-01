import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { toAttemptSummary } from '../../attempts/services/attempt.service.js';

type Row = ReturnType<typeof toAttemptSummary>;
type Exam = { title: string; roomCode: string };

const STATUS: Record<string, string> = {
  IN_PROGRESS: 'Đang làm',
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động nộp',
  FORCE_SUBMITTED: 'Bị thu bài',
};
// ponytail: Vietnam time for every file; take the viewer's zone if needed.
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'medium',
});
const time = (d: Date | null) => (d ? clock.format(d) : '');

const HEADERS = [
  'STT',
  'Họ tên',
  'Email',
  'Trạng thái',
  'Điểm',
  'Điểm tối đa',
  'Số câu đã trả lời',
  'Số vi phạm',
  'Bắt đầu',
  'Nộp lúc',
];
const cells = (r: Row, i: number) => [
  i + 1,
  r.user.name,
  r.user.email,
  STATUS[r.status] ?? r.status,
  r.score ?? '',
  r.maxScore ?? '',
  r.answeredCount,
  r.violationCount,
  time(r.startedAt),
  time(r.submittedAt),
];

export async function toXlsx(exam: Exam, rows: Row[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.title = `Bảng điểm: ${exam.title}`;
  const sheet = workbook.addWorksheet('Bảng điểm');
  sheet.columns = HEADERS.map((header, i) => ({
    header,
    width: [6, 28, 32, 14, 8, 12, 18, 12, 22, 22][i],
  }));
  sheet.getRow(1).font = { bold: true };
  rows.forEach((r, i) => sheet.addRow(cells(r, i)));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// PDF's built-in fonts have no Vietnamese letters: embed DejaVu Sans.
const require = createRequire(import.meta.url);
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');
const WIDTHS = [28, 130, 160, 70, 40, 52, 62, 50, 89, 89];

export function toPdf(exam: Exam, rows: Row[]): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);

  const left = doc.page.margins.left;
  const right = left + WIDTHS.reduce((s, w) => s + w, 0);
  const drawRow = (values: unknown[], header: boolean) => {
    doc.font(header ? 'bold' : 'regular').fontSize(8);
    const texts = values.map(String);
    const height =
      Math.max(
        ...texts.map((t, i) =>
          doc.heightOfString(t, { width: WIDTHS[i]! - 4 }),
        ),
      ) + 6;
    if (doc.y + height > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      // Repeat the column titles on every page.
      if (!header) {
        drawRow(HEADERS, true);
        doc.font('regular').fontSize(8);
      }
    }
    const top = doc.y;
    let x = left;
    texts.forEach((t, i) => {
      doc.text(t, x + 2, top + 3, { width: WIDTHS[i]! - 4 });
      x += WIDTHS[i]!;
    });
    doc
      .moveTo(left, top + height)
      .lineTo(right, top + height)
      .strokeColor('#bbbbbb')
      .stroke();
    doc.x = left;
    doc.y = top + height;
  };

  doc.font('bold').fontSize(14).text(`Bảng điểm: ${exam.title}`);
  doc
    .font('regular')
    .fontSize(9)
    .text(
      `Mã phòng ${exam.roomCode} · ${rows.length} bài làm · Xuất lúc ${time(new Date())}`,
    )
    .moveDown();
  drawRow(HEADERS, true);
  rows.forEach((r, i) => drawRow(cells(r, i), false));
  doc.end();
  return done;
}
