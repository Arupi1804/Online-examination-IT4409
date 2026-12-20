import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { enterExamFullscreen } from '../../apps/client/tests/fixtures/fullscreen';

// No page.route, HTTP fixtures or Socket.IO test server: all traffic reaches
// the project's Express/Socket.IO server and real PostgreSQL/Redis.
const token = randomUUID();
const password = `Live@${token}`;
let serverRequire: ReturnType<typeof createRequire>;
function createPrisma() {
  const { PrismaClient } = serverRequire('@prisma/client');
  return new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
}
let prisma: ReturnType<typeof createPrisma>;
let studentId: string;
const teacherEmail = `teacher-live-${token}@example.test`;
const studentEmail = `student-live-${token}@example.test`;

test.beforeAll(async ({ browserName }, testInfo) => {
  const configFile = testInfo.config.configFile;
  if (!configFile) throw new Error(`Missing config for ${browserName}`);
  const root = dirname(configFile);
  serverRequire = createRequire(join(root, 'apps/server/package.json'));
  prisma = createPrisma();
  const hash = await serverRequire('bcryptjs').hash(password, 4);
  await prisma.user.create({
    data: {
      email: teacherEmail,
      passwordHash: hash,
      name: 'Giáo viên E2E',
      role: 'TEACHER',
    },
  });
  const student = await prisma.user.create({
    data: {
      email: studentEmail,
      passwordHash: hash,
      name: 'Thí sinh E2E',
      role: 'STUDENT',
    },
  });
  studentId = student.id;
});

test.afterAll(async () => {
  if (!prisma) return;
  try {
    // Every predicate is scoped to UUID test users; preserve existing data.
    const attempts = await prisma.attempt.findMany({
      where: { user: { email: studentEmail } },
      select: { id: true },
    });
    const ids = attempts.map((attempt: { id: string }) => attempt.id);
    await prisma.$transaction(async (tx: typeof prisma) => {
      await tx.proctorLog.deleteMany({ where: { attemptId: { in: ids } } });
      await tx.answer.deleteMany({ where: { attemptId: { in: ids } } });
      await tx.attempt.deleteMany({ where: { id: { in: ids } } });
      await tx.exam.deleteMany({ where: { owner: { email: teacherEmail } } });
      await tx.question.deleteMany({
        where: { owner: { email: teacherEmail } },
      });
      await tx.user.deleteMany({
        where: { email: { in: [teacherEmail, studentEmail] } },
      });
    });
  } finally {
    await prisma.$disconnect();
  }
});

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(
    email === teacherEmail ? /\/teacher$/ : /\/join$/,
  );
  await expect(
    page.getByText(/bản xem thử|chế độ xem thử|tài khoản dùng thử|mô phỏng/i),
  ).toHaveCount(0);
}

async function saveStatus(page: Page) {
  await expect(page.getByTestId('save-status')).toHaveText(
    'Mọi thay đổi đã được lưu',
  );
}

async function joinAndStart(
  teacher: Page,
  student: Page,
  examId: string,
  roomCode: string,
) {
  await teacher.goto(`/teacher/room?exam=${examId}`);
  await login(student, studentEmail);
  await student
    .getByLabel('Mã phòng thi', { exact: true })
    .fill(roomCode.toLowerCase());
  await student
    .getByRole('button', { name: 'Vào phòng thi', exact: true })
    .click();
  await expect(
    student.getByRole('heading', {
      name: 'Đã vào phòng, chờ giáo viên bắt đầu',
    }),
  ).toBeVisible();
  expect(
    await prisma.attempt.count({ where: { examId, userId: studentId } }),
  ).toBe(0);
  const start = teacher.getByRole('button', {
    name: 'Bắt đầu kỳ thi',
    exact: true,
  });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(student).toHaveURL(`/exam/${examId}/take`);
  await expect(
    student.getByRole('dialog', { name: 'Cần bật toàn màn hình' }),
  ).toBeVisible();
  await expect(
    student.getByRole('heading', { name: 'Bài thi của bạn', exact: true }),
  ).toHaveCount(0);
  expect(
    await prisma.attempt.count({ where: { examId, userId: studentId } }),
  ).toBe(0);
  await enterExamFullscreen(student);
  await expect(
    student.getByText('Đang đồng bộ thời gian', { exact: true }),
  ).toBeVisible();
  const attempt = await prisma.attempt.findFirstOrThrow({
    where: { examId, userId: studentId },
  });
  return attempt.id as string;
}

test('real teacher creates and publishes an exam; student completes all question types, reloads, recovers offline and submits', async ({
  page: teacher,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(120000);
  const studentContext = await browser.newContext({ baseURL });
  // Chromium can hide the student page while Playwright uses the teacher page.
  // Control visibility from the first navigation (including reloads) so only
  // the transition exercised below can contribute to the TAB_BLUR assertion.
  await studentContext.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });
  const student = await studentContext.newPage();
  const errors: string[] = [];
  teacher.on('pageerror', (error) => errors.push(error.message));
  student.on('pageerror', (error) => errors.push(error.message));
  let attemptId = '';
  try {
    await login(teacher, teacherEmail);
    await teacher.goto('/teacher/questions');
    for (const type of ['SINGLE', 'MULTIPLE', 'TRUE_FALSE']) {
      await teacher
        .getByRole('button', { name: 'Tạo câu hỏi', exact: true })
        .first()
        .click();
      const form = teacher.getByRole('dialog');
      await form
        .getByRole('button', {
          name: {
            SINGLE: 'Một đáp án',
            MULTIPLE: 'Nhiều đáp án',
            TRUE_FALSE: 'Đúng / Sai',
          }[type],
          exact: true,
        })
        .click();
      await form.locator('textarea').first().fill(`Câu ${type} ${token}`);
      if (type !== 'TRUE_FALSE') {
        await form.getByPlaceholder('Phương án 1').fill(`${type} A`);
        await form.getByPlaceholder('Phương án 2').fill(`${type} B`);
        if (type === 'MULTIPLE')
          await form
            .getByRole('button', { name: 'Đánh dấu phương án 2 đúng' })
            .click();
      }
      await form
        .getByPlaceholder('Giải thích đáp án…')
        .fill(`Lời giải ${type}`);
      await form
        .getByRole('button', { name: 'Lưu câu hỏi', exact: true })
        .click();
      await expect(form).toHaveCount(0);
    }
    await teacher.goto('/teacher/exams');
    await teacher
      .getByRole('button', { name: 'Tạo kỳ thi', exact: true })
      .first()
      .click();
    const form = teacher.getByRole('dialog');
    const title = `E2E toàn luồng ${token}`;
    await form.getByLabel('Tên kỳ thi').fill(title);
    await form.getByLabel('Thời lượng (phút)').fill('10');
    const questions = form.getByRole('checkbox', { name: /^Chọn câu/ });
    await expect(questions).toHaveCount(3);
    for (const checkbox of await questions.all()) await checkbox.check();
    const created = teacher.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/exams') &&
        response.request().method() === 'POST',
    );
    await form
      .getByRole('button', { name: 'Lưu bản nháp', exact: true })
      .click();
    const creation = await created;
    expect(creation.status()).toBe(201);
    const exam = (await creation.json()).data;
    await expect(form).toHaveCount(0);
    await teacher.getByRole('button', { name: 'Công bố', exact: true }).click();
    await expect(
      teacher.getByRole('button', { name: 'Mở phòng', exact: true }),
    ).toBeVisible();
    attemptId = await joinAndStart(teacher, student, exam.id, exam.roomCode);

    await student.evaluate(() => document.exitFullscreen());
    const gate = student.getByRole('dialog', { name: 'Cần bật toàn màn hình' });
    await expect(gate).toBeVisible();
    await student.keyboard.press('Escape');
    await expect(gate).toBeVisible();
    await student.screenshot({
      path: testInfo.outputPath('student-fullscreen-required.png'),
      fullPage: true,
    });
    await expect(
      student.locator('input[type="radio"], input[type="checkbox"]').first(),
    ).toBeDisabled();
    await expect
      .poll(() =>
        prisma.proctorLog.count({
          where: { attemptId, type: 'FULLSCREEN_EXIT' },
        }),
      )
      .toBe(1);
    await enterExamFullscreen(student);
    const paperResponse = await student.request.post(
      `/api/v1/exams/${exam.id}/attempts`,
      { headers: { Origin: baseURL! } },
    );
    expect(paperResponse.status()).toBe(200);
    const paper = (await paperResponse.json()).data;
    expect(JSON.stringify(paper)).not.toContain('isCorrect');
    for (let index = 0; index < paper.questions.length; index += 1) {
      await student
        .getByRole('navigation', { name: 'Điều hướng câu hỏi' })
        .getByRole('button')
        .nth(index)
        .click();
      if (paper.questions[index].type === 'MULTIPLE') {
        for (const checkbox of await student.getByRole('checkbox').all())
          await checkbox.check();
      } else await student.getByRole('radio').first().check();
      await saveStatus(student);
    }
    expect(await prisma.answer.count({ where: { attemptId } })).toBe(3);
    await student.reload();
    await enterExamFullscreen(student);
    await expect(
      student.getByText('Đang đồng bộ thời gian', { exact: true }),
    ).toBeVisible();
    await expect(student.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '3',
    );
    const singleIndex = paper.questions.findIndex(
      (question: { type: string }) => question.type === 'SINGLE',
    );
    await student
      .getByRole('navigation', { name: 'Điều hướng câu hỏi' })
      .getByRole('button')
      .nth(singleIndex)
      .click();
    await studentContext.setOffline(true);
    await expect(student.getByTestId('network-status')).toContainText(
      'mất kết nối',
    );
    await student.getByRole('radio', { name: 'SINGLE B', exact: true }).check();
    await expect(student.getByTestId('save-status')).toContainText(
      'đang chờ gửi',
    );
    await studentContext.setOffline(false);
    await expect(
      student.getByText('Đang đồng bộ thời gian', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await saveStatus(student);
    await student.getByRole('radio', { name: 'SINGLE A', exact: true }).check();
    await saveStatus(student);
    await expect
      .poll(() =>
        prisma.proctorLog.count({ where: { attemptId, type: 'DISCONNECT' } }),
      )
      .toBe(1);
    await student.evaluate(() => {
      const content = document.querySelector('[data-exam-content] p')!;
      const range = document.createRange();
      range.selectNodeContents(content);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      content.dispatchEvent(new Event('copy', { bubbles: true }));
    });
    await expect
      .poll(() =>
        prisma.proctorLog.count({ where: { attemptId, type: 'COPY_PASTE' } }),
      )
      .toBe(1);
    await student.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect
      .poll(() =>
        prisma.proctorLog.count({ where: { attemptId, type: 'TAB_BLUR' } }),
      )
      .toBe(1);
    await student.screenshot({
      path: testInfo.outputPath('student-live-exam.png'),
      fullPage: true,
    });
    await student.getByRole('button', { name: 'Nộp bài', exact: true }).click();
    await student
      .getByRole('button', { name: 'Xác nhận nộp bài', exact: true })
      .click();
    await expect(
      student.getByRole('heading', { name: 'Kết quả bài thi', exact: true }),
    ).toBeVisible();
    await expect(student.getByTestId('result-score')).toHaveText(/3\s*\/\s*3/);
    await expect(
      student.getByRole('heading', {
        name: 'Chi tiết đáp án chưa được công bố',
      }),
    ).toBeVisible();
    expect(
      (await prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .status,
    ).toBe('SUBMITTED');
    expect(
      await prisma.attempt.count({
        where: { examId: exam.id, userId: studentId },
      }),
    ).toBe(1);
    await teacher.goto(`/teacher/results?exam=${exam.id}`);
    await expect(
      teacher.getByRole('row').filter({ hasText: studentEmail }),
    ).toContainText('3');
    for (const format of ['xlsx', 'pdf']) {
      const exported = await teacher.request.get(
        `/api/v1/exams/${exam.id}/export?format=${format}`,
      );
      expect(exported.status()).toBe(200);
      expect((await exported.body()).length).toBeGreaterThan(100);
    }
    await student.reload();
    await expect(student.getByTestId('result-score')).toHaveText(/3\s*\/\s*3/);
    await student.screenshot({
      path: testInfo.outputPath('student-live-results.png'),
      fullPage: true,
    });
    expect(errors).toEqual([]);
  } finally {
    await studentContext.setOffline(false);
    await Promise.allSettled([
      studentContext.request.post('/api/v1/auth/logout', {
        headers: { Origin: baseURL! },
        timeout: 5000,
      }),
      teacher.request.post('/api/v1/auth/logout', {
        headers: { Origin: baseURL! },
        timeout: 5000,
      }),
    ]);
    await studentContext.close();
  }
});

for (const mode of ['force', 'deadline', 'early-end'] as const) {
  test(`real backend ${mode}: server closes the attempt and student opens the confirmed result`, async ({
    page: teacher,
    browser,
    baseURL,
  }) => {
    test.setTimeout(100000);
    const context = await browser.newContext({ baseURL });
    const student = await context.newPage();
    try {
      await login(teacher, teacherEmail);
      const headers = { Origin: baseURL! };
      const q = await teacher.request.post('/api/v1/questions', {
        headers,
        data: {
          type: 'SINGLE',
          content: `Clôture ${mode} ${token}`,
          explanation: 'Đáp án A đúng.',
          options: [
            { content: 'A', isCorrect: true },
            { content: 'B', isCorrect: false },
          ],
        },
      });
      expect(q.status()).toBe(201);
      const question = (await q.json()).data;
      const creation = await teacher.request.post('/api/v1/exams', {
        headers,
        data: {
          title: `Kết thúc ${mode} ${token}`,
          durationSec: mode === 'deadline' ? 60 : 600,
          questions: [{ questionId: question.id, points: 1 }],
        },
      });
      expect(creation.status()).toBe(201);
      const exam = (await creation.json()).data;
      expect(
        (
          await teacher.request.post(`/api/v1/exams/${exam.id}/publish`, {
            headers,
          })
        ).ok(),
      ).toBe(true);
      const attemptId = await joinAndStart(
        teacher,
        student,
        exam.id,
        exam.roomCode,
      );
      await student.getByRole('radio', { name: 'A', exact: true }).check();
      await saveStatus(student);
      if (mode !== 'deadline') {
        await expect(
          teacher.getByRole('button', { name: 'Buộc nộp', exact: true }),
        ).toBeEnabled();
        teacher.once('dialog', (dialog) => dialog.accept());
        await teacher
          .getByRole('button', {
            name: mode === 'force' ? 'Buộc nộp' : 'Kết thúc kỳ thi',
            exact: true,
          })
          .click();
      }
      await expect(
        student.getByRole('heading', { name: 'Kết quả bài thi', exact: true }),
      ).toBeVisible({ timeout: mode === 'deadline' ? 75000 : 15000 });
      await expect(student.getByTestId('result-score')).toHaveText(
        /1\s*\/\s*1/,
      );
      expect(
        (await prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } }))
          .status,
      ).toBe(mode === 'deadline' ? 'AUTO_SUBMITTED' : 'FORCE_SUBMITTED');
      if (mode !== 'force') {
        expect(
          (await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } }))
            .status,
        ).toBe('ENDED');
        await expect(
          student.getByRole('heading', { name: 'Xem lại từng câu' }),
        ).toBeVisible();
        await student.locator('summary').first().click();
        await expect(
          student.getByText('Đáp án A đúng.', { exact: true }),
        ).toBeVisible();
      }
      if (mode === 'early-end') {
        await teacher
          .getByRole('link', { name: 'Kỳ thi', exact: true })
          .click();
        const examHeading = teacher.getByRole('heading', {
          name: exam.title,
          exact: true,
        });
        await examHeading
          .locator('xpath=../../..')
          .getByRole('button', { name: 'Xóa kỳ thi', exact: true })
          .click();
        const confirmation = teacher.getByRole('dialog', {
          name: 'Xóa vĩnh viễn kỳ thi?',
        });
        const deletion = teacher.waitForResponse(
          (response) =>
            response.request().method() === 'DELETE' &&
            response
              .url()
              .endsWith(`/api/v1/exams/${exam.id}?confirmEnded=true`),
        );
        await confirmation
          .getByRole('button', { name: 'Xóa vĩnh viễn', exact: true })
          .click();
        expect((await deletion).status()).toBe(204);
        await expect(examHeading).toHaveCount(0);
        expect(
          await prisma.exam.findUnique({ where: { id: exam.id } }),
        ).toBeNull();
        expect(
          await prisma.attempt.findUnique({ where: { id: attemptId } }),
        ).toBeNull();
        expect(
          await prisma.question.findUnique({ where: { id: question.id } }),
        ).not.toBeNull();
      }
    } finally {
      await Promise.allSettled([
        context.request.post('/api/v1/auth/logout', {
          headers: { Origin: baseURL! },
          timeout: 5000,
        }),
        teacher.request.post('/api/v1/auth/logout', {
          headers: { Origin: baseURL! },
          timeout: 5000,
        }),
      ]);
      await context.close();
    }
  });
}
