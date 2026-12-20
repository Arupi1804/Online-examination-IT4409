import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from 'dotenv';
import { PrismaClient, type Prisma } from '@prisma/client';
import { bcryptPasswords } from '../src/modules/auth/services/password.js';
import { DEMO_QUESTIONS } from './demo-questions.js';

export const DEMO_PASSWORD = 'Test@1234';
export const DEMO_ACCOUNTS = [
  { email: 'teacher@test.com', name: 'Giáo viên demo', role: 'TEACHER' },
  { email: 'student1@test.com', name: 'Thí sinh demo', role: 'STUDENT' },
] as const;

class SeedError extends Error {}

async function seedAccount(
  tx: Prisma.TransactionClient,
  account: (typeof DEMO_ACCOUNTS)[number],
  passwordHash: string,
) {
  const user = await tx.user.upsert({
    where: { email: account.email },
    update: {},
    create: { ...account, passwordHash },
    select: { id: true, email: true, role: true },
  });
  if (user.role !== account.role) {
    throw new SeedError(
      `Tài khoản ${account.email} đã tồn tại với role khác; không thay đổi tài khoản nào.`,
    );
  }
  return user;
}

export async function seedDevelopmentData(
  prisma: PrismaClient,
  environment: string | undefined,
) {
  if (environment !== 'dev') {
    throw new SeedError('Seed demo yêu cầu APP_ENV=dev.');
  }

  const passwordHash = await bcryptPasswords().hash(DEMO_PASSWORD);
  return prisma.$transaction(async (tx) => {
    const [teacherAccount, studentAccount] = DEMO_ACCOUNTS;
    const teacher = await seedAccount(tx, teacherAccount, passwordHash);
    const student = await seedAccount(tx, studentAccount, passwordHash);

    const created = await tx.question.createManyAndReturn({
      data: DEMO_QUESTIONS.map(({ id, type, content, explanation }) => ({
        id,
        ownerId: teacher.id,
        type,
        content,
        explanation,
      })),
      skipDuplicates: true,
      select: { id: true },
    });
    if (created.length > 0) {
      const createdIds = new Set(created.map(({ id }) => id));
      await tx.option.createMany({
        data: DEMO_QUESTIONS.filter(({ id }) => createdIds.has(id)).flatMap(
          ({ id, options }) =>
            options.map((option, orderIndex) => ({
              ...option,
              questionId: id,
              orderIndex,
            })),
        ),
      });
    }
    return { users: [teacher, student], questionsCreated: created.length };
  });
}

async function main() {
  config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
  const prisma = new PrismaClient();
  try {
    const { users, questionsCreated } = await seedDevelopmentData(
      prisma,
      process.env.APP_ENV,
    );
    console.table(users);
    console.log(
      'Seed hoàn tất. Tài khoản đã có được giữ nguyên, kể cả mật khẩu.',
    );
    console.log(`Số câu hỏi mẫu mới tạo: ${questionsCreated}.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  void main().catch((error: unknown) => {
    console.error(
      error instanceof SeedError
        ? error.message
        : 'Seed thất bại. Kiểm tra DATABASE_URL, kết nối PostgreSQL và các file SQL init.',
    );
    process.exitCode = 1;
  });
}
