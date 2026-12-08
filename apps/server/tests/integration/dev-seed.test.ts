import { randomUUID } from 'node:crypto';
import { QuestionInput } from '@online-exam/shared';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  seedDevelopmentData,
} from '../../prisma/seed.js';
import { bcryptPasswords } from '../../src/modules/auth/services/password.js';

describe.skipIf(!process.env.AUTH_DATABASE_URL)('development seed', () => {
  const schema = `seed_test_${randomUUID().replaceAll('-', '')}`;
  const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const passwords = bcryptPasswords();
  let admin: PrismaClient;
  let prisma: PrismaClient;

  beforeAll(async () => {
    const url = new URL(process.env.AUTH_DATABASE_URL!);
    const sourceSchema = url.searchParams.get('schema') ?? 'public';
    admin = new PrismaClient({ datasources: { db: { url: url.href } } });
    await admin.$executeRawUnsafe(`CREATE SCHEMA ${identifier(schema)}`);
    for (const table of ['users', 'questions', 'options']) {
      await admin.$executeRawUnsafe(
        `CREATE TABLE ${identifier(schema)}.${table} (LIKE ${identifier(sourceSchema)}.${table} INCLUDING ALL)`,
      );
    }
    url.searchParams.set('schema', schema);
    prisma = new PrismaClient({ datasources: { db: { url: url.href } } });
  });

  beforeEach(async () => {
    await prisma.option.deleteMany();
    await prisma.question.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(
        `DROP SCHEMA IF EXISTS ${identifier(schema)} CASCADE`,
      );
      await admin.$disconnect();
    }
  });

  it('creates a teacher and student with passwords accepted by Auth', async () => {
    const { users } = await seedDevelopmentData(prisma, 'dev');
    expect(users).toHaveLength(2);
    expect(users).toEqual(
      DEMO_ACCOUNTS.map(({ email, role }) => ({
        id: expect.any(String),
        email,
        role,
      })),
    );
    for (const account of DEMO_ACCOUNTS) {
      const stored = await prisma.user.findUniqueOrThrow({
        where: { email: account.email },
      });
      expect(stored.name).toBe(account.name);
      expect(stored.passwordHash).not.toBe(DEMO_PASSWORD);
      expect(await passwords.verify(DEMO_PASSWORD, stored.passwordHash)).toBe(
        true,
      );
    }
    expect(users[0]).not.toHaveProperty('passwordHash');
  });

  it('creates ten valid questions with ordered options for the demo teacher', async () => {
    const { users, questionsCreated } = await seedDevelopmentData(
      prisma,
      'dev',
    );
    expect(questionsCreated).toBe(10);
    const questions = await prisma.question.findMany({
      include: { options: { orderBy: { orderIndex: 'asc' } } },
    });
    expect(questions).toHaveLength(10);
    expect(questions.map(({ type }) => type).sort()).toEqual([
      'MULTIPLE',
      'MULTIPLE',
      'MULTIPLE',
      'SINGLE',
      'SINGLE',
      'SINGLE',
      'SINGLE',
      'TRUE_FALSE',
      'TRUE_FALSE',
      'TRUE_FALSE',
    ]);
    for (const question of questions) {
      expect(question.ownerId).toBe(users[0]!.id);
      expect(QuestionInput.safeParse(question).success).toBe(true);
      expect(question.options.map(({ orderIndex }) => orderIndex)).toEqual(
        question.options.map((_, index) => index),
      );
    }
  });

  it('preserves existing account and question edits when run again', async () => {
    await seedDevelopmentData(prisma, 'dev');
    await prisma.user.update({
      where: { email: DEMO_ACCOUNTS[0].email },
      data: {
        name: 'Tên đã đổi',
        passwordHash: await passwords.hash('Changed-password-2026'),
      },
    });
    const question = await prisma.question.findFirstOrThrow();
    await prisma.question.update({
      where: { id: question.id },
      data: { content: 'Câu hỏi mẫu đã đổi' },
    });
    const before = await prisma.user.findMany({ orderBy: { email: 'asc' } });
    const storedQuestions = () =>
      prisma.question.findMany({
        orderBy: { id: 'asc' },
        include: { options: { orderBy: { orderIndex: 'asc' } } },
      });
    const questionsBefore = await storedQuestions();
    const { questionsCreated } = await seedDevelopmentData(prisma, 'dev');
    expect(questionsCreated).toBe(0);
    expect(await storedQuestions()).toEqual(questionsBefore);
    expect(await prisma.user.findMany({ orderBy: { email: 'asc' } })).toEqual(
      before,
    );
    expect(await prisma.user.count()).toBe(2);
  });

  it('rolls back new accounts if an existing demo email has the wrong role', async () => {
    const existing = await prisma.user.create({
      data: {
        ...DEMO_ACCOUNTS[1],
        role: 'ADMIN',
        passwordHash: 'existing-hash',
      },
    });
    await expect(seedDevelopmentData(prisma, 'dev')).rejects.toThrow(
      'role khác',
    );
    expect(await prisma.user.findMany()).toEqual([existing]);
    expect(
      await prisma.user.findUnique({
        where: { email: DEMO_ACCOUNTS[0].email },
      }),
    ).toBeNull();
    expect(await prisma.question.count()).toBe(0);
  });

  it.each([undefined, 'staging', 'prod'])(
    'refuses APP_ENV=%s before writing',
    async (environment) => {
      await expect(seedDevelopmentData(prisma, environment)).rejects.toThrow(
        'APP_ENV=dev',
      );
      expect(await prisma.user.count()).toBe(0);
      expect(await prisma.question.count()).toBe(0);
    },
  );
});
