import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RealtimeRepository } from '../../src/modules/realtime/services/repository.js';
import { waitForLockWait } from './lock-wait.js';

it('rejects a student before starting a transaction', async () => {
  const transaction = vi.fn();
  const repository = new RealtimeRepository({
    $transaction: transaction,
  } as unknown as PrismaClient);
  const student = {
    userId: randomUUID(),
    role: 'STUDENT' as const,
    sid: 'student',
  };
  await expect(repository.start(randomUUID(), student)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await expect(
    repository.extend(randomUUID(), 30, student),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(transaction).not.toHaveBeenCalled();
});

describe.skipIf(!process.env.AUTH_DATABASE_URL)(
  'Realtime exam clock after a row lock',
  () => {
    let prisma: PrismaClient;
    let repository: RealtimeRepository;
    const teacherId = randomUUID();
    const questionId = randomUUID();
    const examIds: string[] = [];
    const teacher = {
      userId: teacherId,
      role: 'TEACHER' as const,
      sid: 'teacher',
    };

    beforeAll(async () => {
      prisma = new PrismaClient({
        datasources: { db: { url: process.env.AUTH_DATABASE_URL! } },
      });
      repository = new RealtimeRepository(prisma);
      await prisma.user.create({
        data: {
          id: teacherId,
          email: `${teacherId}@example.test`,
          passwordHash: 'test',
          name: 'Teacher',
          role: 'TEACHER',
        },
      });
      await prisma.question.create({
        data: {
          id: questionId,
          ownerId: teacherId,
          type: 'SINGLE',
          content: 'Realtime deadline test',
        },
      });
    });

    afterAll(async () => {
      if (!prisma) return;
      await prisma.examQuestion.deleteMany({
        where: { examId: { in: examIds } },
      });
      await prisma.exam.deleteMany({ where: { id: { in: examIds } } });
      await prisma.question.delete({ where: { id: questionId } });
      await prisma.user.delete({ where: { id: teacherId } });
      await prisma.$disconnect();
    });

    async function createExam(status: 'SCHEDULED' | 'RUNNING') {
      const examId = randomUUID();
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const roomCode = [...randomBytes(6)]
        .map((byte) => alphabet[byte % alphabet.length])
        .join('');
      await prisma.exam.create({
        data: {
          id: examId,
          ownerId: teacherId,
          title: 'Realtime deadline test',
          roomCode,
          durationSec: 60,
          status,
          startTime:
            status === 'RUNNING' ? new Date(Date.now() - 60_000) : null,
          endTime: status === 'RUNNING' ? new Date(Date.now() + 10_000) : null,
          questions: {
            create: { questionId, orderIndex: 0, points: 1 },
          },
        },
      });
      examIds.push(examId);
      return examId;
    }

    async function whileExamLocked<T>(
      examId: string,
      run: () => Promise<T>,
      beforeUnlock: () => Promise<void>,
    ): Promise<T> {
      let unlock!: () => void;
      const unlocked = new Promise<void>((resolve) => (unlock = resolve));
      let locked!: () => void;
      const lockHeld = new Promise<void>((resolve) => (locked = resolve));
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM exams WHERE id = ${examId}::uuid FOR UPDATE`;
          locked();
          await unlocked;
        },
        { timeout: 15_000 },
      );
      await lockHeld;
      const pending = Promise.resolve().then(run);
      void pending.catch(() => undefined);
      try {
        await waitForLockWait(prisma, 'realtime exam lock');
        await beforeUnlock();
      } finally {
        unlock();
        await holder;
      }
      return pending;
    }

    it('starts the exam at the time after the lock is released', async () => {
      const examId = await createExam('SCHEDULED');
      let beforeUnlock!: Date;
      const started = await whileExamLocked(
        examId,
        () => repository.start(examId, teacher),
        async () => {
          const [row] = await prisma.$queryRaw<{ now: Date }[]>`
            SELECT clock_timestamp() AS now`;
          beforeUnlock = row!.now;
        },
      );
      expect(started.start_time!.getTime()).toBeGreaterThanOrEqual(
        beforeUnlock.getTime(),
      );
      expect(started.end_time!.getTime() - started.start_time!.getTime()).toBe(
        60_000,
      );
    }, 15_000);

    it('rejects extension after a lock wait crosses endTime', async () => {
      const examId = await createExam('RUNNING');
      await prisma.$executeRaw`
        UPDATE exams
        SET start_time = clock_timestamp() - interval '1 minute',
            end_time = clock_timestamp() + interval '1 second'
        WHERE id = ${examId}::uuid`;
      const originalEndTime = (
        await prisma.exam.findUniqueOrThrow({ where: { id: examId } })
      ).endTime;
      await expect(
        whileExamLocked(
          examId,
          () => repository.extend(examId, 30, teacher),
          () => new Promise((resolve) => setTimeout(resolve, 1_500)),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_STATE' });
      expect(
        (await prisma.exam.findUniqueOrThrow({ where: { id: examId } }))
          .endTime,
      ).toEqual(originalEndTime);
    }, 15_000);

    it.each(['SCHEDULED', 'RUNNING'] as const)(
      'does not wait for an exam lock held by another teacher during %s',
      async (status) => {
        const examId = await createExam(status);
        const otherTeacher = { ...teacher, userId: randomUUID() };
        let unlock!: () => void;
        const unlocked = new Promise<void>((resolve) => (unlock = resolve));
        let locked!: () => void;
        const lockHeld = new Promise<void>((resolve) => (locked = resolve));
        const holder = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM exams WHERE id = ${examId}::uuid FOR UPDATE`;
            locked();
            await unlocked;
          },
          { timeout: 15_000 },
        );
        await lockHeld;
        let timer!: ReturnType<typeof setTimeout>;
        try {
          const operation =
            status === 'SCHEDULED'
              ? repository.start(examId, otherTeacher)
              : repository.extend(examId, 30, otherTeacher);
          const outcome = await Promise.race([
            operation.then(
              () => null,
              (error: unknown) => error,
            ),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error('Non-owner waited for the exam lock')),
                2_000,
              );
            }),
          ]);
          expect(outcome).toMatchObject({ code: 'FORBIDDEN' });
        } finally {
          clearTimeout(timer);
          unlock();
          await holder;
        }
      },
      15_000,
    );
  },
);
