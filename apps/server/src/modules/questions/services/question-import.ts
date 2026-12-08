import { inflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { ERROR_CODES, QuestionInput } from '@online-exam/shared';
import { HttpError } from '../../../core/errors/http-error.js';

export const MAX_IMPORT_ROWS = 500;
// 500 long questions fit easily; a 2 MB zip bomb can unpack to gigabytes.
export const MAX_UNZIPPED_BYTES = 10 * 1024 * 1024;
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const REQUIRED = ['type', 'content', 'optionA', 'optionB', 'correct'];
const COLUMNS = [
  'type',
  'content',
  'explanation',
  ...LETTERS.map((l) => `option${l}`),
  'correct',
];

type Detail = { field: string; issue: string };
const invalid = (details: Detail[]) =>
  new HttpError(400, ERROR_CODES.VALIDATION_FAILED, 'Invalid import', details);
const fileError = (issue: string) => invalid([{ field: 'file', issue }]);
const notXlsx = () => fileError('Not a valid .xlsx file');

/**
 * Unpacks every part of the zip with a byte cap before exceljs loads it, so a
 * small file cannot inflate (in any sheet) past MAX_UNZIPPED_BYTES. Sizes come
 * from actually inflating, not from the headers, which can lie.
 */
function checkUnzippedSize(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > zip.length) throw notXlsx();
  let at = zip.readUInt32LE(end + 16); // start of the central directory
  let left = MAX_UNZIPPED_BYTES;
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    // No zip64: a 2 MB upload never needs it.
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) {
      throw notXlsx();
    }
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    // Header + file name + extra field + comment.
    at +=
      46 +
      zip.readUInt16LE(at + 28) +
      zip.readUInt16LE(at + 30) +
      zip.readUInt16LE(at + 32);
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) {
      throw notXlsx();
    }
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + packed);
    if (data.length !== packed) throw notXlsx();
    let size: number;
    if (method === 0) size = packed;
    else if (method !== 8) throw notXlsx();
    else {
      try {
        size = inflateRawSync(data, { maxOutputLength: left + 1 }).length;
      } catch (error) {
        if (error instanceof RangeError) size = left + 1;
        else throw notXlsx();
      }
    }
    left -= size;
    if (left < 0) {
      throw fileError(`Unpacked file is over ${MAX_UNZIPPED_BYTES >> 20} MB`);
    }
  }
}

/**
 * Reads questions from the first sheet of an .xlsx file (columns in
 * docs/openapi.yaml). All or nothing: any invalid row fails the import with
 * every problem listed as `rows[<Excel row>].<column>`. Empty rows are
 * skipped.
 */
export async function parseQuestionSheet(
  buffer: Buffer,
): Promise<QuestionInput[]> {
  checkUnzippedSize(buffer);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw notXlsx();
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw fileError('The file has no sheet');

  // Header names are matched without case, so "OptionA" works too.
  const column = new Map<string, number>();
  const duplicate = new Set<string>();
  sheet.getRow(1).eachCell((cell, col) => {
    const name = COLUMNS.find(
      (c) => c.toLowerCase() === cell.text.trim().toLowerCase(),
    );
    if (name && column.has(name)) duplicate.add(name);
    else if (name) column.set(name, col);
  });
  if (duplicate.size > 0) {
    throw invalid(
      [...duplicate].map((c) => ({
        field: 'file',
        issue: `Duplicate column ${c}`,
      })),
    );
  }
  const missing = REQUIRED.filter((c) => !column.has(c));
  if (missing.length > 0) {
    throw invalid(
      missing.map((c) => ({ field: 'file', issue: `Missing column ${c}` })),
    );
  }

  const rows: { number: number; text: (name: string) => string }[] = [];
  for (let n = 2; n <= sheet.rowCount; n++) {
    const row = sheet.getRow(n);
    const text = (name: string) => {
      const col = column.get(name);
      return col ? row.getCell(col).text.trim() : '';
    };
    if (COLUMNS.every((c) => text(c) === '')) continue;
    rows.push({ number: n, text });
    if (rows.length > MAX_IMPORT_ROWS) {
      throw fileError(`At most ${MAX_IMPORT_ROWS} questions per file`);
    }
  }
  if (rows.length === 0) throw fileError('The file has no questions');

  const inputs: QuestionInput[] = [];
  const details: Detail[] = [];
  for (const { number, text } of rows) {
    const at = (field: string, issue: string) =>
      details.push({ field: `rows[${number}].${field}`, issue });
    const filled = LETTERS.filter((l) => text(`option${l}`) !== '');
    const correct = new Set(
      text('correct')
        .toUpperCase()
        .split(/[\s,;]+/)
        .filter(Boolean),
    );
    const unknown = [...correct].filter(
      (l) => !filled.includes(l as (typeof LETTERS)[number]),
    );
    if (unknown.length > 0) {
      at('correct', `No option for ${unknown.join(', ')}`);
      continue;
    }
    const parsed = QuestionInput.safeParse({
      type: text('type').toUpperCase(),
      content: text('content'),
      explanation: text('explanation') || null,
      options: filled.map((l) => ({
        content: text(`option${l}`),
        isCorrect: correct.has(l),
      })),
    });
    if (parsed.success) {
      inputs.push(parsed.data);
      continue;
    }
    for (const issue of parsed.error.issues) {
      const [key, index] = issue.path;
      const field =
        key !== 'options'
          ? String(key)
          : typeof index === 'number'
            ? `option${filled[index]}`
            : issue.code === 'custom'
              ? 'correct'
              : 'options';
      at(field, issue.message);
    }
  }
  if (details.length > 0) throw invalid(details);
  return inputs;
}
