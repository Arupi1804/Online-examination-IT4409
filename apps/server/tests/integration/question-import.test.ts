import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { createClient } from 'redis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Role } from '@online-exam/shared';
import { createApp } from '../../src/app.js';
import {
  AuthSessions,
  AuthSessionStore,
} from '../../src/modules/auth/index.js';
import { createQuestionsRouter } from '../../src/modules/questions/controllers/questions.controller.js';

// Uses PostgreSQL with database/init/*.sql applied: CI's service, or locally
// `pnpm infra:up` with the root .env. Skipped when DATABASE_URL is unset.
config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)) });

const origin = 'http://localhost:5173';
const sessions = new AuthSessions({
  store: new AuthSessionStore(createClient(), 'oe:test:v1'),
  secret: 'question-import-test-secret-32-chars',
  clientOrigin: origin,
  secureCookie: false,
});
let prisma: PrismaClient;

function appAs(user?: { id: string; role: Role }) {
  const apiRouter = Router();
  apiRouter.use(
    '/questions',
    createQuestionsRouter(prisma, sessions.requireRoles('TEACHER')),
  );
  return createApp(origin, {
    apiRouter,
    sessionMiddleware: (req, _res, next) => {
      if (user) req.principal = { ...user, userId: user.id, sid: 'test' };
      next();
    },
  });
}

type Cell = string | number | null;
const HEADER = [
  'type',
  'content',
  'explanation',
  'optionA',
  'optionB',
  'optionC',
  'optionD',
  'optionE',
  'optionF',
  'correct',
];
// [type, content, explanation, A, B, C, correct]
const row = (
  type: string,
  content: string,
  options: Cell[],
  correct: string,
  explanation: Cell = null,
): Cell[] => [
  type,
  content,
  explanation,
  ...options,
  ...Array<Cell>(6 - options.length).fill(null),
  correct,
];

async function workbook(rows: Cell[][], header: string[] = HEADER) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Câu hỏi');
  sheet.addRow(header);
  for (const r of rows) sheet.addRow(r);
  return Buffer.from(await book.xlsx.writeBuffer());
}

describe.skipIf(!process.env.DATABASE_URL)('question import API', () => {
  const run = randomUUID().slice(0, 8);
  const ids = { teacher: '', student: '' };
  let teacher: ReturnType<typeof appAs>;
  const upload = (file: Buffer, name = 'cau-hoi.xlsx', field = 'file') =>
    request(teacher).post('/api/v1/questions/import').attach(field, file, name);
  const count = () =>
    prisma.question.count({ where: { ownerId: ids.teacher } });

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
    });
    for (const [key, role] of [
      ['teacher', 'TEACHER'],
      ['student', 'STUDENT'],
    ] as const) {
      const user = await prisma.user.create({
        data: {
          email: `import-${key}-${run}@test.local`,
          passwordHash: 'x',
          name: key,
          role,
        },
      });
      ids[key] = user.id;
    }
    teacher = appAs({ id: ids.teacher, role: 'TEACHER' });
  });

  afterAll(async () => {
    await prisma.question.deleteMany({ where: { ownerId: ids.teacher } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await prisma.$disconnect();
  });

  it('imports every row in file order and skips empty rows', async () => {
    // Column names in any case; numbers are read as text; "a, c" works.
    const header = HEADER.map((h) => (h === 'type' ? 'Type' : h));
    const file = await workbook(
      [
        row('SINGLE', 'Thủ đô Việt Nam?', ['Hà Nội', 'Huế'], 'A', 'Hà Nội'),
        [],
        row('multiple', 'Số nguyên tố?', [2, 4, 3], 'a, c'),
        row('TRUE_FALSE', 'Trái đất phẳng', ['Đúng', 'Sai'], 'B'),
      ],
      header,
    );
    const res = await upload(file);
    expect(res.status).toBe(201);
    expect(res.body.data.createdCount).toBe(3);

    const created = await prisma.question.findMany({
      where: { id: { in: res.body.data.questionIds } },
      include: { options: { orderBy: { orderIndex: 'asc' } } },
    });
    const byId = new Map(created.map((q) => [q.id, q]));
    const ordered = (res.body.data.questionIds as string[]).map(
      (id) => byId.get(id)!,
    );
    expect(
      ordered.map((q) => ({
        type: q.type,
        content: q.content,
        explanation: q.explanation,
        options: q.options.map((o) => [o.content, o.isCorrect]),
      })),
    ).toEqual([
      {
        type: 'SINGLE',
        content: 'Thủ đô Việt Nam?',
        explanation: 'Hà Nội',
        options: [
          ['Hà Nội', true],
          ['Huế', false],
        ],
      },
      {
        type: 'MULTIPLE',
        content: 'Số nguyên tố?',
        explanation: null,
        options: [
          ['2', true],
          ['4', false],
          ['3', true],
        ],
      },
      {
        type: 'TRUE_FALSE',
        content: 'Trái đất phẳng',
        explanation: null,
        options: [
          ['Đúng', false],
          ['Sai', true],
        ],
      },
    ]);
  });

  it('lists every bad row by its Excel row number and creates nothing', async () => {
    const before = await count();
    const file = await workbook([
      row('SINGLE', 'Hợp lệ', ['A', 'B'], 'A'), // row 2
      row('ESSAY', 'Tự luận', ['A', 'B'], 'A'), // row 3
      row('SINGLE', 'Hai đáp án đúng', ['A', 'B'], 'A,B'), // row 4
      row('MULTIPLE', 'Chọn ô trống', ['A', 'B'], 'C'), // row 5
      row('TRUE_FALSE', 'Ba lựa chọn', ['Đúng', 'Sai', 'Không rõ'], 'A'), // 6
      row('SINGLE', '', ['A', 'B'], 'A'), // row 7
      row('SINGLE', 'Một lựa chọn', ['A'], 'A'), // row 8
      // A letter without an option must fail, not be dropped silently.
      row('SINGLE', 'Chữ cái lạ', ['A', 'B'], 'A, G'), // row 9
    ]);
    const res = await upload(file);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const fields = res.body.error.details.map(
      (d: { field: string }) => d.field,
    );
    expect(fields).toEqual([
      'rows[3].type',
      'rows[4].correct',
      'rows[5].correct',
      'rows[6].correct',
      'rows[7].content',
      'rows[8].options',
      'rows[9].correct',
    ]);
    expect(await count()).toBe(before);
  });

  it('rejects files that are missing, broken, too big or not a question sheet', async () => {
    const before = await count();
    const expectFileError = async (
      res: request.Response,
      issue: string | RegExp,
    ) => {
      expect(res.status).toBe(400);
      expect(res.body.error.details).toEqual([
        { field: 'file', issue: expect.stringMatching(issue) },
      ]);
    };

    await expectFileError(
      await request(teacher).post('/api/v1/questions/import'),
      'required',
    );
    await expectFileError(
      await upload(Buffer.from('type,content\n'), 'cau-hoi.csv'),
      'Not a valid .xlsx',
    );
    await expectFileError(
      await upload(Buffer.alloc(2 * 1024 * 1024 + 1)),
      'at most 2 MB',
    );
    await expectFileError(
      await upload(await workbook([]), 'cau-hoi.xlsx', 'upload'),
      'file',
    );
    await expectFileError(
      await upload(
        await workbook(
          [['SINGLE', 'Thiếu cột', null, 'A', 'B']],
          HEADER.filter((h) => h !== 'correct'),
        ),
      ),
      'Missing column correct',
    );
    await expectFileError(
      await upload(
        await workbook(
          [row('SINGLE', 'Trùng cột', ['A', 'B'], 'A').concat('C')],
          [...HEADER, 'OptionA'],
        ),
      ),
      'Duplicate column optionA',
    );
    await expectFileError(await upload(await workbook([])), 'no questions');
    // A valid first sheet plus a hidden one that unpacks to ~13 MB from a
    // few KB: refused before exceljs loads it.
    const bomb = new ExcelJS.Workbook();
    bomb
      .addWorksheet('Câu hỏi')
      .addRows([HEADER, row('SINGLE', 'Hợp lệ', ['A', 'B'], 'A')]);
    const filler = bomb.addWorksheet('Phụ');
    for (let i = 0; i < 400; i++) {
      filler.addRow([`${i}`.padEnd(32_000, 'x')]);
    }
    const bombFile = Buffer.from(await bomb.xlsx.writeBuffer());
    expect(bombFile.length).toBeLessThan(200 * 1024);
    await expectFileError(
      await upload(bombFile),
      'Unpacked file is over 10 MB',
    );
    const tooMany = Array.from({ length: 501 }, (_, i) =>
      row('SINGLE', `Câu ${i}`, ['A', 'B'], 'A'),
    );
    await expectFileError(await upload(await workbook(tooMany)), 'At most 500');

    const student = appAs({ id: ids.student, role: 'STUDENT' });
    const forbidden = await request(student)
      .post('/api/v1/questions/import')
      .attach('file', await workbook([]), 'cau-hoi.xlsx');
    expect(forbidden.status).toBe(403);
    expect(await count()).toBe(before);
  });
});
