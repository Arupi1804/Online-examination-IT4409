import { Prisma, type PrismaClient } from '@prisma/client';
import { ERROR_CODES } from '@online-exam/shared';
import { HttpError } from '../../../core/errors/http-error.js';
import {
  summaryInclude,
  toAttemptSummary,
} from '../../attempts/services/attempt.service.js';
import { gradeAttempt } from '../../attempts/services/grading.js';
import type { ListResultsQuery } from '../dto/results.dto.js';

// Several reads, one snapshot: rows, totals and counts agree with each other.
const snapshot = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
};

async function assertOwnExam(
  tx: Prisma.TransactionClient,
  ownerId: string,
  examId: string,
) {
  const exam = await tx.exam.findFirst({
    where: { id: examId, ownerId },
    select: { id: true },
  });
  if (!exam) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Exam not found');
}

// Attempts still in progress have no score or submittedAt: listed last.
const orderBy: Record<
  ListResultsQuery['sort'],
  Prisma.AttemptOrderByWithRelationInput
> = {
  'score:desc': { score: { sort: 'desc', nulls: 'last' } },
  'score:asc': { score: { sort: 'asc', nulls: 'last' } },
  'submittedAt:asc': { submittedAt: { sort: 'asc', nulls: 'last' } },
  'name:asc': { user: { name: 'asc' } },
};

/** Every attempt of the teacher's exam, one row each. */
export async function listExamResults(
  prisma: PrismaClient,
  ownerId: string,
  examId: string,
  { page, pageSize, sort, status }: ListResultsQuery,
) {
  return prisma.$transaction(async (tx) => {
    await assertOwnExam(tx, ownerId, examId);
    const where: Prisma.AttemptWhereInput = { examId, status };
    const rows = await tx.attempt.findMany({
      where,
      include: summaryInclude,
      orderBy: [orderBy[sort], { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const total = await tx.attempt.count({ where });
    return {
      data: rows.map(toAttemptSummary),
      meta: { page, pageSize, total },
    };
  }, snapshot);
}

/** Every attempt for the export file, best score first, in one snapshot. */
export async function loadExportRows(
  prisma: PrismaClient,
  ownerId: string,
  examId: string,
) {
  return prisma.$transaction(async (tx) => {
    const exam = await tx.exam.findFirst({
      where: { id: examId, ownerId },
      select: { title: true, roomCode: true },
    });
    if (!exam) {
      throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Exam not found');
    }
    const rows = await tx.attempt.findMany({
      where: { examId },
      include: summaryInclude,
      orderBy: [
        orderBy['score:desc'],
        { user: { name: 'asc' } },
        { id: 'asc' },
      ],
    });
    return { exam, rows: rows.map(toAttemptSummary) };
  }, snapshot);
}

const hundredths = (n: number) => Math.round(n * 100);
const rate = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.round((part / whole) * 100) / 100;

/**
 * Scores, per-question difficulty and the top 10. Only submitted attempts
 * count, and a student who submitted several counts once, with the best:
 * highest score, then the fastest.
 */
export async function getExamStats(
  prisma: PrismaClient,
  ownerId: string,
  examId: string,
) {
  const { questions, attemptCount, submittedCount, ranked, answers } =
    await prisma.$transaction(async (tx) => {
      await assertOwnExam(tx, ownerId, examId);
      const questions = await tx.examQuestion.findMany({
        where: { examId },
        orderBy: { orderIndex: 'asc' },
        select: {
          points: true,
          question: {
            select: {
              id: true,
              content: true,
              options: { where: { isCorrect: true }, select: { id: true } },
            },
          },
        },
      });
      const attempts = await tx.attempt.findMany({
        where: { examId },
        select: {
          id: true,
          userId: true,
          status: true,
          score: true,
          startedAt: true,
          submittedAt: true,
          user: { select: { name: true } },
        },
      });
      const submitted = attempts.flatMap((a) =>
        a.status === 'IN_PROGRESS' || !a.submittedAt
          ? []
          : [
              {
                ...a,
                score: hundredths(a.score?.toNumber() ?? 0),
                durationMs: a.submittedAt.getTime() - a.startedAt.getTime(),
              },
            ],
      );
      // Compared in milliseconds: rounding to seconds first made a slower
      // student tie with a faster one (review #17).
      submitted.sort(
        (a, b) =>
          b.score - a.score ||
          a.durationMs - b.durationMs ||
          a.id.localeCompare(b.id),
      );
      const best = new Map<string, (typeof submitted)[number]>();
      for (const a of submitted) if (!best.has(a.userId)) best.set(a.userId, a);
      const ranked = [...best.values()];
      // Answers only for the chosen attempts, in the same snapshot.
      const answers = await tx.answer.findMany({
        where: { attemptId: { in: ranked.map((a) => a.id) } },
        select: {
          attemptId: true,
          questionId: true,
          selectedOptions: { select: { optionId: true } },
        },
      });
      return {
        questions,
        attemptCount: attempts.length,
        submittedCount: submitted.length,
        ranked,
        answers,
      };
    }, snapshot);

  const maxScore = questions.reduce(
    (s, q) => s + hundredths(q.points.toNumber()),
    0,
  );
  const scores = ranked.map((a) => a.score).sort((x, y) => x - y);
  const n = scores.length;
  const middle = Math.floor(n / 2);
  const median =
    n === 0
      ? null
      : n % 2
        ? scores[middle]! / 100
        : Math.round((scores[middle - 1]! + scores[middle]!) / 2) / 100;

  const distribution = Array.from({ length: 10 }, (_, i) => ({
    fromPercent: i * 10,
    toPercent: (i + 1) * 10,
    count: 0,
  }));
  // A full score belongs to the last range (90–100%).
  for (const score of scores) {
    const i =
      maxScore > 0 ? Math.min(9, Math.floor((score * 10) / maxScore)) : 0;
    distribution[i]!.count++;
  }

  // Same rule as grading: a question is correct only when fully correct.
  const answered = new Map<string, number>();
  const correct = new Map<string, number>();
  const answersOf = new Map<string, Map<string, string[]>>();
  for (const x of answers) {
    const own = answersOf.get(x.attemptId) ?? new Map<string, string[]>();
    own.set(
      x.questionId,
      x.selectedOptions.map((s) => s.optionId),
    );
    answersOf.set(x.attemptId, own);
  }
  for (const a of ranked) {
    const selected = answersOf.get(a.id) ?? new Map<string, string[]>();
    const graded = gradeAttempt(
      questions.map((q) => ({
        questionId: q.question.id,
        points: q.points.toNumber(),
        correctOptionIds: q.question.options.map((o) => o.id),
        selectedOptionIds: selected.get(q.question.id) ?? [],
      })),
    );
    for (const g of graded.questions) {
      if (selected.has(g.questionId)) {
        answered.set(g.questionId, (answered.get(g.questionId) ?? 0) + 1);
      }
      if (g.earnedPoints > 0) {
        correct.set(g.questionId, (correct.get(g.questionId) ?? 0) + 1);
      }
    }
  }

  return {
    attemptCount,
    submittedCount,
    studentCount: n,
    maxScore: maxScore / 100,
    average:
      n === 0 ? null : Math.round(scores.reduce((s, x) => s + x, 0) / n) / 100,
    median,
    highest: n === 0 ? null : scores[n - 1]! / 100,
    lowest: n === 0 ? null : scores[0]! / 100,
    distribution,
    questions: questions.map((q) => ({
      questionId: q.question.id,
      content: q.question.content,
      answeredCount: answered.get(q.question.id) ?? 0,
      correctRate: rate(correct.get(q.question.id) ?? 0, n),
    })),
    leaderboard: ranked.slice(0, 10).map((a, i) => ({
      rank: i + 1,
      userId: a.userId,
      name: a.user.name,
      score: a.score / 100,
      durationSec: Math.round(a.durationMs / 1000),
    })),
  };
}
