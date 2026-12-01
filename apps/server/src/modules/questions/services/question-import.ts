import ExcelJS from 'exceljs';
import { ERROR_CODES, QuestionInput } from '@online-exam/shared';
import { HttpError } from '../../../core/errors/http-error.js';

export const MAX_IMPORT_ROWS = 500;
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

/**
 * Reads questions from the first sheet of an .xlsx file (columns in
 * docs/openapi.yaml). All or nothing: any invalid row fails the import with
 * every problem listed as `rows[<Excel row>].<column>`. Empty rows are
 * skipped.
 */
export async function parseQuestionSheet(
  buffer: Buffer,
): Promise<QuestionInput[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw fileError('Not a valid .xlsx file');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw fileError('The file has no sheet');

  // Header names are matched without case, so "OptionA" works too.
  const column = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, col) => {
    const name = COLUMNS.find(
      (c) => c.toLowerCase() === cell.text.trim().toLowerCase(),
    );
    if (name) column.set(name, col);
  });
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
