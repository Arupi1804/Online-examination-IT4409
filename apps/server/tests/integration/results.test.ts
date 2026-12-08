import { randomInt, randomUUID } from 'node:crypto';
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
import { gradeAttempt } from '../../src/modules/attempts/services/grading.js';
import { createResultsRouter } from '../../src/modules/results/controllers/results.controller.js';

// Uses PostgreSQL with database/init/*.sql applied: CI's service, or locally
// `pnpm infra:up` with the root .env. Skipped when DATABASE_URL is unset.
config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)) });

const origin = 'http://localhost:5173';
const sessions = new AuthSessions({
  store: new AuthSessionStore(createClient(), 'oe:test:v1'),
  secret: 'results-test-secret-at-least-32-characters',
  clientOrigin: origin,
  secureCookie: false,
});
let prisma: PrismaClient;

function appAs(user?: { id: string; role: Role }) {
  const apiRouter = Router();
  apiRouter.use(createResultsRouter(prisma, sessions.requireRoles('TEACHER')));
  return createApp(origin, {
    apiRouter,
    sessionMiddleware: (req, _res, next) => {
      if (user) req.principal = { ...user, userId: user.id, sid: 'test' };
      next();
    },
  });
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomCode = () =>
  Array.from(
    { length: 6 },
    () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)],
  ).join('');

type Question = {
  id: string;
  options: string[];
  correct: string[];
  points: number;
};

describe.skipIf(!process.env.DATABASE_URL)('exam results and stats API', () => {
  const run = randomUUID().slice(0, 8);
  const ids = {
    teacher: '',
    otherTeacher: '',
    anh: '',
    binh: '',
    chi: '',
    dung: '',
  };
  const q: Question[] = [];
  let examId = '';
  let emptyExamId = '';
  let teacher: ReturnType<typeof appAs>;

  async function newQuestion(
    type: 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE',
    correct: boolean[],
    points: number,
  ): Promise<Question> {
    const row = await prisma.question.create({
      data: {
        ownerId: ids.teacher,
        type,
        content: `${type} ${run}`,
        options: {
          create: correct.map((isCorrect, orderIndex) => ({
            content: `Đáp án ${orderIndex}`,
            isCorrect,
            orderIndex,
          })),
        },
      },
      include: { options: { orderBy: { orderIndex: 'asc' } } },
    });
    return {
      id: row.id,
      options: row.options.map((o) => o.id),
      correct: row.options.filter((o) => o.isCorrect).map((o) => o.id),
      points,
    };
  }

  async function newExam() {
    const now = Date.now();
    const exam = await prisma.exam.create({
      data: {
        ownerId: ids.teacher,
        title: `Kết quả ${run}`,
        roomCode: roomCode(),
        durationSec: 900,
        status: 'RUNNING',
        startTime: new Date(now - 600_000),
        endTime: new Date(now + 300_000),
        maxAttempts: 3,
        questions: {
          create: q.map((x, orderIndex) => ({
            questionId: x.id,
            orderIndex,
            points: x.points,
          })),
        },
      },
    });
    return exam.id;
  }

  /** An attempt with its answers; submitted ones are graded like submit. */
  async function attempt(
    userId: string,
    picks: Record<number, string[]>,
    durationSec: number | null,
    id?: string,
    exam = examId,
  ) {
    const startedAt = new Date(Date.now() - 500_000);
    const graded = gradeAttempt(
      q.map((x, i) => ({
        questionId: x.id,
        points: x.points,
        correctOptionIds: x.correct,
        selectedOptionIds: picks[i] ?? [],
      })),
    );
    const done = durationSec !== null;
    const row = await prisma.attempt.create({
      data: {
        id,
        examId: exam,
        userId,
        startedAt,
        status: done ? 'SUBMITTED' : 'IN_PROGRESS',
        submittedAt: done
          ? new Date(startedAt.getTime() + durationSec * 1000)
          : null,
        score: done ? graded.score : null,
        maxScore: done ? graded.maxScore : null,
      },
    });
    for (const [i, optionIds] of Object.entries(picks)) {
      const questionId = q[Number(i)]!.id;
      await prisma.answer.create({
        data: {
          attemptId: row.id,
          examId: exam,
          questionId,
          selectedOptions: {
            create: optionIds.map((optionId) => ({ optionId })),
          },
        },
      });
    }
    return row.id;
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
    });
    const users = [
      ['teacher', 'TEACHER', 'Teacher'],
      ['otherTeacher', 'TEACHER', 'Other'],
      ['anh', 'STUDENT', 'Anh'],
      ['binh', 'STUDENT', 'Binh'],
      ['chi', 'STUDENT', 'Chi'],
      ['dung', 'STUDENT', 'Dung'],
    ] as const;
    for (const [key, role, name] of users) {
      const user = await prisma.user.create({
        data: {
          email: `results-${key}-${run}@test.local`,
          passwordHash: 'x',
          name,
          role,
        },
      });
      ids[key] = user.id;
    }
    // maxScore 4 = 1 + 2.5 + 0.5
    q.push(await newQuestion('SINGLE', [true, false], 1));
    q.push(await newQuestion('MULTIPLE', [true, true, false], 2.5));
    q.push(await newQuestion('TRUE_FALSE', [true, false], 0.5));
    examId = await newExam();
    emptyExamId = await newExam();

    const right = (i: number) => q[i]!.correct;
    // Ids sort Anh before Binh, so only the duration can put Binh first.
    const tail = randomUUID().slice(-12);
    // Anh: 1 point, then 3 points slowly. Only the 3-point attempt counts.
    await attempt(ids.anh, { 0: right(0) }, 100);
    await attempt(
      ids.anh,
      { 1: right(1), 2: right(2) },
      300,
      `00000000-0000-4000-8000-${tail}`,
    );
    // Binh: 3 points, faster than Anh, so ranked first.
    await attempt(
      ids.binh,
      { 1: right(1), 2: right(2) },
      60,
      `ffffffff-0000-4000-8000-${tail}`,
    );
    // Chi: answered question 1 wrong, 0 points.
    await attempt(ids.chi, { 0: [q[0]!.options[1]!] }, 50);
    // Dung: still working; listed in results, left out of stats.
    await attempt(ids.dung, { 0: right(0) }, null);

    teacher = appAs({ id: ids.teacher, role: 'TEACHER' });
  });

  afterAll(async () => {
    const exam = { ownerId: ids.teacher };
    await prisma.answer.deleteMany({ where: { attempt: { exam } } });
    await prisma.attempt.deleteMany({ where: { exam } });
    await prisma.exam.deleteMany({ where: exam });
    await prisma.question.deleteMany({ where: { ownerId: ids.teacher } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await prisma.$disconnect();
  });

  it("only lets the exam's teacher read results and stats", async () => {
    for (const path of ['results', 'stats']) {
      const url = `/api/v1/exams/${examId}/${path}`;
      expect((await request(appAs()).get(url)).status).toBe(401);
      const student = appAs({ id: ids.anh, role: 'STUDENT' });
      expect((await request(student).get(url)).status).toBe(403);
      const other = appAs({ id: ids.otherTeacher, role: 'TEACHER' });
      expect((await request(other).get(url)).status).toBe(404);
      const bad = await request(teacher).get(`/api/v1/exams/nope/${path}`);
      expect(bad.status).toBe(404);
    }
  });

  it('lists every attempt with sorting, filtering and paging', async () => {
    const list = (query: string) =>
      request(teacher).get(`/api/v1/exams/${examId}/results?${query}`);

    const byScore = await list('');
    expect(byScore.status).toBe(200);
    expect(byScore.body.meta).toEqual({ page: 1, pageSize: 20, total: 5 });
    // In-progress attempts have no score and come last.
    expect(byScore.body.data.map((r: { score: number }) => r.score)).toEqual([
      3,
      3,
      1,
      0,
      null,
    ]);
    expect(byScore.body.data[0]).toMatchObject({
      examId,
      status: 'SUBMITTED',
      maxScore: 4,
      answeredCount: 2,
      violationCount: 0,
      user: { name: expect.any(String), email: expect.any(String) },
    });

    const ascending = await list('sort=score:asc');
    expect(ascending.body.data.map((r: { score: number }) => r.score)).toEqual([
      0,
      1,
      3,
      3,
      null,
    ]);
    const byName = await list('sort=name:asc');
    expect(
      byName.body.data.map((r: { user: { name: string } }) => r.user.name),
    ).toEqual(['Anh', 'Anh', 'Binh', 'Chi', 'Dung']);
    const bySubmit = await list('sort=submittedAt:asc');
    expect(bySubmit.body.data.at(-1).status).toBe('IN_PROGRESS');

    const working = await list('status=IN_PROGRESS');
    expect(working.body.meta.total).toBe(1);
    expect(working.body.data[0]).toMatchObject({
      user: { id: ids.dung },
      score: null,
      submittedAt: null,
      answeredCount: 1,
    });

    const lastPage = await list('page=3&pageSize=2');
    expect(lastPage.body.data).toHaveLength(1);
    expect(lastPage.body.meta).toEqual({ page: 3, pageSize: 2, total: 5 });

    for (const query of [
      'page=0',
      'page=10001',
      'pageSize=101',
      'sort=score',
      'status=DONE',
    ]) {
      expect((await list(query)).status).toBe(400);
    }
  });

  it("counts each student's best submitted attempt in the stats", async () => {
    const res = await request(teacher).get(`/api/v1/exams/${examId}/stats`);
    expect(res.status).toBe(200);
    const stats = res.body.data;
    expect(stats).toMatchObject({
      attemptCount: 5,
      submittedCount: 4,
      studentCount: 3,
      maxScore: 4,
      average: 2,
      median: 3,
      highest: 3,
      lowest: 0,
    });
    // 3/4 = 75% twice, 0% once.
    expect(stats.distribution.map((d: { count: number }) => d.count)).toEqual([
      1, 0, 0, 0, 0, 0, 0, 2, 0, 0,
    ]);
    expect(stats.distribution[7]).toEqual({
      fromPercent: 70,
      toPercent: 80,
      count: 2,
    });
    expect(stats.questions).toEqual([
      expect.objectContaining({
        questionId: q[0]!.id,
        answeredCount: 1,
        correctRate: 0,
      }),
      expect.objectContaining({
        questionId: q[1]!.id,
        answeredCount: 2,
        correctRate: 0.67,
      }),
      expect.objectContaining({
        questionId: q[2]!.id,
        answeredCount: 2,
        correctRate: 0.67,
      }),
    ]);
    // Same score: the faster student ranks first.
    expect(stats.leaderboard).toEqual([
      { rank: 1, userId: ids.binh, name: 'Binh', score: 3, durationSec: 60 },
      { rank: 2, userId: ids.anh, name: 'Anh', score: 3, durationSec: 300 },
      { rank: 3, userId: ids.chi, name: 'Chi', score: 0, durationSec: 50 },
    ]);
  });

  // Review #17: 1.4 s and 0.6 s both round to 1 s. Compared in seconds, the
  // ids (chosen to sort the slower attempt first) decided the order.
  it('ranks equal scores by the exact duration, not rounded seconds', async () => {
    const tieExamId = await newExam();
    const tail = randomUUID().slice(-12);
    const right = { 0: q[0]!.correct };
    await attempt(
      ids.binh,
      right,
      1.4,
      `00000000-0000-4000-8000-${tail}`,
      tieExamId,
    );
    await attempt(
      ids.chi,
      right,
      0.6,
      `ffffffff-0000-4000-8000-${tail}`,
      tieExamId,
    );
    const res = await request(teacher).get(`/api/v1/exams/${tieExamId}/stats`);
    expect(res.status).toBe(200);
    expect(res.body.data.leaderboard).toEqual([
      { rank: 1, userId: ids.chi, name: 'Chi', score: 1, durationSec: 1 },
      { rank: 2, userId: ids.binh, name: 'Binh', score: 1, durationSec: 1 },
    ]);
  });

  it('returns empty stats for an exam nobody has submitted', async () => {
    const res = await request(teacher).get(
      `/api/v1/exams/${emptyExamId}/stats`,
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      attemptCount: 0,
      submittedCount: 0,
      studentCount: 0,
      maxScore: 4,
      average: null,
      median: null,
      highest: null,
      lowest: null,
      leaderboard: [],
    });
    expect(
      res.body.data.distribution.every((d: { count: number }) => d.count === 0),
    ).toBe(true);
    expect(res.body.data.questions).toHaveLength(3);
  });

  it('exports the results as .xlsx and .pdf for the exam teacher only', async () => {
    const url = (format: string) =>
      `/api/v1/exams/${examId}/export?format=${format}`;
    const download = (format: string) =>
      request(teacher)
        .get(url(format))
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });

    const xlsx = await download('xlsx');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(xlsx.headers['content-disposition']).toMatch(
      /^attachment; filename="bang-diem-[A-HJ-NP-Z2-9]{6}\.xlsx"$/,
    );
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.body as Buffer);
    const sheet = book.worksheets[0]!;
    const values = (n: number) =>
      (sheet.getRow(n).values as unknown[]).slice(1);
    expect(values(1)).toEqual([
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
    ]);
    // Header + all 5 attempts: score desc, equal scores by name (Anh before
    // Binh), the attempt in progress last.
    expect(sheet.actualRowCount).toBe(6);
    expect(values(2).slice(0, 6)).toEqual([
      1,
      'Anh',
      expect.any(String),
      'Đã nộp',
      3,
      4,
    ]);
    expect(values(6).slice(1, 4)).toEqual([
      'Dung',
      expect.any(String),
      'Đang làm',
    ]);

    const pdf = await download('pdf');
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const bytes = (pdf.body as Buffer).toString('latin1');
    expect(bytes.startsWith('%PDF-')).toBe(true);
    // The Vietnamese-capable font is embedded, not a built-in PDF font.
    expect(bytes).toContain('DejaVuSans');

    for (const format of ['', 'csv']) {
      expect((await request(teacher).get(url(format))).status).toBe(400);
    }
    const other = appAs({ id: ids.otherTeacher, role: 'TEACHER' });
    expect((await request(other).get(url('xlsx'))).status).toBe(404);
    const student = appAs({ id: ids.anh, role: 'STUDENT' });
    expect((await request(student).get(url('pdf'))).status).toBe(403);
  });
});
