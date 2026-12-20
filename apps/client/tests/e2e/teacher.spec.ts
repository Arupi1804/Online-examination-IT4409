import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { WS_NAMESPACE } from '@online-exam/shared';

const teacher = {
  id: '96ed2849-40c0-4e85-85d4-a85f3aff1f02',
  email: 'teacher@example.test',
  name: 'Teacher Fixture',
  role: 'TEACHER',
};
const question = {
  id: 'c9ec68a2-0000-4000-8000-000000000011',
  type: 'SINGLE',
  content: 'What does HTML stand for?',
  explanation: null,
  options: [
    {
      id: 'c9ec68a2-0000-4000-8000-000000000021',
      content: 'HyperText Markup Language',
      isCorrect: true,
    },
    {
      id: 'c9ec68a2-0000-4000-8000-000000000022',
      content: 'HighText Machine Language',
      isCorrect: false,
    },
  ],
  inUse: false,
  createdAt: '2026-11-30T09:00:00.000Z',
  updatedAt: '2026-11-30T09:00:00.000Z',
};
const draftExam = {
  id: 'c9ec68a2-0000-4000-8000-000000000041',
  title: 'Original exam title',
  roomCode: 'ROOM41',
  durationSec: 1800,
  status: 'DRAFT',
  startTime: null,
  endTime: null,
  shuffleQuestions: false,
  shuffleOptions: false,
  maxAttempts: 1,
  questionCount: 1,
  totalPoints: 2.5,
  createdAt: '2026-11-30T09:00:00.000Z',
  updatedAt: '2026-11-30T09:00:00.000Z',
};

test.beforeEach(async ({ page }) => {
  let questions = [question];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/me') {
      await route.fulfill({ json: { data: teacher } });
      return;
    }
    if (path === '/api/v1/questions' && request.method() === 'GET') {
      await route.fulfill({ json: { data: questions, meta: {} } });
      return;
    }
    if (path === '/api/v1/questions' && request.method() === 'POST') {
      const body = request.postDataJSON();
      questions = [
        {
          ...question,
          ...body,
          id: 'c9ec68a2-0000-4000-8000-000000000012',
        },
        ...questions,
      ];
      await route.fulfill({ status: 201, json: { data: questions[0] } });
      return;
    }
    if (path === '/api/v1/exams' && request.method() === 'GET') {
      await route.fulfill({ json: { data: [], meta: {} } });
      return;
    }
    if (path === '/api/v1/exams' && request.method() === 'POST') {
      await route.fulfill({
        status: 201,
        json: {
          data: {
            id: 'c9ec68a2-0000-4000-8000-000000000031',
            title: request.postDataJSON().title,
          },
        },
      });
      return;
    }
    await route.abort();
  });
});

test('deleting an ended exam requires confirmation and refreshes the list', async ({
  page,
}) => {
  const exam = {
    ...draftExam,
    status: 'ENDED',
    endTime: new Date().toISOString(),
  };
  let deleted = false;
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/exams'),
    async (route) => {
      const req = route.request();
      if (req.method() === 'DELETE') {
        const url = new URL(req.url());
        expect(url.pathname).toBe('/api/v1/exams/' + exam.id);
        expect(url.searchParams.get('confirmEnded')).toBe('true');
        deleted = true;
        await route.fulfill({ status: 204 });
      } else
        await route.fulfill({
          json: { data: deleted ? [] : [exam], meta: {} },
        });
    },
  );
  await page.goto('/teacher/exams');
  const remove = page.getByRole('button', { name: 'Xóa kỳ thi' });
  await remove.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(exam.title);
  await expect(dialog).toContainText('Không thể khôi phục');
  await dialog.getByRole('button', { name: 'Hủy' }).click();
  await expect(dialog).not.toBeVisible();
  expect(deleted).toBe(false);
  await remove.click();
  await dialog.getByRole('button', { name: 'Xóa vĩnh viễn' }).click();
  await expect(page.getByText('Đã xóa kỳ thi.')).toBeVisible();
  await expect(remove).toHaveCount(0);
  expect(deleted).toBe(true);
});

test('save question submits the form and sends the create request', async ({
  page,
}) => {
  await page.goto('/teacher/questions');
  await page
    .getByRole('button', { name: /T\u1ea1o c\u00e2u h\u1ecfi/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('textarea').first().fill('What is CSS?');
  await dialog
    .locator('input[placeholder]')
    .nth(0)
    .fill('Cascading Style Sheets');
  await dialog
    .locator('input[placeholder]')
    .nth(1)
    .fill('Computer Style System');

  const requestPromise = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/v1/questions') &&
      request.method() === 'POST',
  );
  await dialog.locator('button[type="submit"]').click();
  const request = await requestPromise;
  expect(request.postDataJSON()).toMatchObject({
    type: 'SINGLE',
    content: 'What is CSS?',
    options: [
      { content: 'Cascading Style Sheets', isCorrect: true },
      { content: 'Computer Style System', isCorrect: false },
    ],
  });
  await expect(dialog).toHaveCount(0);
});

test('save draft submits the form and sends the create request', async ({
  page,
}) => {
  await page.goto('/teacher/exams');
  await page
    .getByRole('button', { name: /T\u1ea1o k\u1ef3 thi/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox').first().fill('HTML basics quiz');
  const questionCheckbox = dialog
    .locator('div.max-h-72 input[type="checkbox"]')
    .first();
  await questionCheckbox.check();
  await expect(questionCheckbox).toBeChecked();
  const requestPromise = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/v1/exams') && request.method() === 'POST',
    { timeout: 5000 },
  );
  await dialog.locator('button[type="submit"]').click({ timeout: 3000 });
  const request = await requestPromise;
  expect(request.postDataJSON()).toMatchObject({
    title: 'HTML basics quiz',
    durationSec: 1800,
    questions: [{ questionId: question.id, points: 1 }],
  });
  await expect(dialog).toHaveCount(0);
});

test('renaming a draft keeps its selected questions and points', async ({
  page,
}) => {
  const exam = draftExam;
  const examId = exam.id;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/exams' && request.method() === 'GET') {
      await route.fulfill({ json: { data: [exam], meta: {} } });
      return;
    }
    if (path === `/api/v1/exams/${examId}` && request.method() === 'GET') {
      await route.fulfill({
        json: {
          data: {
            ...exam,
            questions: [{ points: 2.5, question }],
          },
        },
      });
      return;
    }
    if (path === `/api/v1/exams/${examId}` && request.method() === 'PUT') {
      await route.fulfill({ status: 200, json: { data: exam } });
      return;
    }
    await route.fallback();
  });

  await page.goto('/teacher/exams');
  const card = page.getByText('Original exam title').locator('xpath=../../..');
  await expect(card).toBeVisible();
  await expect(card.locator('button')).toHaveCount(3);
  const detailsResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/exams/${examId}`) &&
      response.request().method() === 'GET',
  );
  await card.getByRole('button').first().click();
  await detailsResponse;

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox').first().fill('Renamed exam');
  await expect(
    dialog.locator('div.max-h-72 input[type="checkbox"]'),
  ).toBeChecked();
  await expect(dialog.locator('input[type="number"]').nth(1)).toHaveValue(
    '2.5',
  );

  const requestPromise = page.waitForRequest(
    (request) =>
      request.url().endsWith(`/api/v1/exams/${examId}`) &&
      request.method() === 'PUT',
  );
  await dialog.locator('button[type="submit"]').click();
  const request = await requestPromise;
  expect(request.postDataJSON()).toMatchObject({
    title: 'Renamed exam',
    questions: [{ questionId: question.id, points: 2.5 }],
  });
});

test('teacher data is reloaded and kept private when switching accounts in one tab', async ({
  page,
}) => {
  const first = { user: teacher, question, exam: draftExam };
  const second = {
    user: {
      ...teacher,
      id: '96ed2849-40c0-4e85-85d4-a85f3aff1f03',
      email: 'other-teacher@example.test',
      name: 'Other Teacher Fixture',
    },
    question: {
      ...question,
      id: 'c9ec68a2-0000-4000-8000-000000000013',
      content: 'What does CSS stand for?',
    },
    exam: {
      ...draftExam,
      id: 'c9ec68a2-0000-4000-8000-000000000042',
      title: 'Other teacher exam',
      roomCode: 'ROOM42',
    },
  };
  let current = first;
  let listsReady = Promise.resolve();
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/login') {
      current =
        request.postDataJSON().email === first.user.email ? first : second;
      await route.fulfill({ json: { data: current.user } });
      return;
    }
    if (path === '/api/v1/auth/logout') {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === '/api/v1/questions' || path === '/api/v1/exams') {
      const data =
        path === '/api/v1/questions' ? current.question : current.exam;
      await listsReady;
      await route.fulfill({ json: { data: [data], meta: {} } });
      return;
    }
    await route.fallback();
  });

  const questionBank = page.getByRole('link', { name: 'Ngân hàng câu hỏi' });
  const overview = page.getByRole('link', { name: 'Tổng quan' });

  async function switchTo(next: typeof first) {
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);

    let releaseLists!: () => void;
    listsReady = new Promise<void>((resolve) => {
      releaseLists = resolve;
    });
    try {
      await page.getByLabel('Email', { exact: true }).fill(next.user.email);
      await page.getByLabel('Mật khẩu', { exact: true }).fill('Test@1234');
      await page
        .getByRole('button', { name: 'Đăng nhập', exact: true })
        .click();
      await expect(page).toHaveURL(/\/teacher$/);
      for (const account of [first, second]) {
        await expect(
          page.getByText(account.exam.title, { exact: true }),
        ).toHaveCount(0);
      }
      await expect(page.getByText('Đang tải kỳ thi…')).toBeVisible();
      await questionBank.click();
      for (const account of [first, second]) {
        await expect(
          page.getByText(account.question.content, { exact: true }),
        ).toHaveCount(0);
      }
      await expect(page.getByText('Đang tải câu hỏi…')).toBeVisible();
    } finally {
      releaseLists();
    }
    await expect(
      page.getByText(next.question.content, { exact: true }),
    ).toBeVisible();
    await overview.click();
    await expect(
      page.getByText(next.exam.title, { exact: true }),
    ).toBeVisible();
  }

  await page.goto('/teacher');
  await expect(page.getByText(first.exam.title, { exact: true })).toBeVisible();
  await questionBank.click();
  await expect(
    page.getByText(first.question.content, { exact: true }),
  ).toBeVisible();
  await switchTo(second);
  await switchTo(first);
});

for (const ending of ['live event', 'reconnect', 'teacher'] as const) {
  test(`teacher can still see the final roster after exam ends via ${ending}`, async ({
    page,
  }) => {
    const exam = {
      ...draftExam,
      startTime: new Date().toISOString(),
      endTime: new Date(Date.now() + 1800_000).toISOString(),
    };
    const student = {
      examId: exam.id,
      attemptId: 'attempt-final-roster',
      userId: 'student-final-roster',
      name: 'Final Roster Student',
      online: false,
      lastHeartbeat: null,
      answeredCount: 2,
      violationCount: 1,
      lastViolation: null,
    };
    let status: 'RUNNING' | 'ENDED' = 'RUNNING';
    let joins = 0;
    const http = createServer();
    const io = new Server(http, {
      cors: { origin: 'http://localhost:5174', credentials: true },
    });
    const room = io.of(WS_NAMESPACE);
    const clock = () => ({
      examId: exam.id,
      status,
      startTime: exam.startTime,
      endTime: exam.endTime,
      serverTime: new Date().toISOString(),
    });
    const finalStatus =
      ending === 'teacher' ? 'FORCE_SUBMITTED' : 'AUTO_SUBMITTED';
    const studentUpdate = () => ({
      ...student,
      status: status === 'ENDED' ? finalStatus : 'IN_PROGRESS',
    });
    room.on('connection', (socket) => {
      socket.on('exam:end', (payload, ack) => {
        expect(payload).toEqual({
          examId: exam.id,
          forceSubmitRemaining: true,
        });
        status = 'ENDED';
        room.emit('exam:ended', clock());
        room.emit('monitor:student_update', studentUpdate());
        ack({ ok: true, data: clock() });
      });
      socket.on('room:join', (payload, ack) => {
        expect(payload).toEqual({ examId: exam.id });
        joins++;
        const data = {
          ...clock(),
          roomCode: exam.roomCode,
          participantCount: 1,
          monitor: [studentUpdate()],
        };
        socket.emit('room:state', data);
        ack({ ok: true, data });
      });
    });

    try {
      await new Promise<void>((resolve, reject) => {
        http.once('error', reject);
        http.listen(5190, 'localhost', resolve);
      });
      await page.route('**/api/v1/**', async (route) => {
        if (new URL(route.request().url()).pathname === '/api/v1/exams') {
          await route.fulfill({
            json: {
              data: [
                {
                  ...exam,
                  status,
                  title: status === 'ENDED' ? 'Final exam report' : exam.title,
                },
              ],
              meta: {},
            },
          });
        } else await route.fallback();
      });
      await page.goto(`/teacher/room?exam=${exam.id}`);
      const row = page.getByRole('row').filter({ hasText: student.name });
      await expect(row.getByText('IN_PROGRESS', { exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Buộc nộp' })).toBeEnabled();

      if (ending === 'teacher') {
        const button = page.getByRole('button', { name: 'Kết thúc kỳ thi' });
        page.once('dialog', (dialog) => dialog.dismiss());
        await button.click();
        await expect(button).toBeEnabled();
        page.once('dialog', (dialog) => dialog.accept());
        await button.click();
        await expect(button).toHaveCount(0);
      } else {
        status = 'ENDED';
        if (ending === 'live event') {
          room.emit('monitor:student_update', studentUpdate());
          room.emit('exam:ended', clock());
        } else {
          for (const socket of room.sockets.values()) socket.conn.close();
        }
      }
      await expect(
        page.getByRole('heading', { name: 'Final exam report' }),
      ).toBeVisible();
      await expect(row.getByText(finalStatus, { exact: true })).toBeVisible();
      await expect(row.getByText('2 câu đã trả lời')).toBeVisible();
      await expect(
        row.getByRole('button', { name: 'Buộc nộp' }),
      ).toBeDisabled();
      await expect(page.getByText('00:00:00', { exact: true })).toBeVisible();
      expect(joins).toBe(ending === 'reconnect' ? 2 : 1);

      await page.reload();
      await expect(row.getByText(finalStatus, { exact: true })).toBeVisible();
    } finally {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    }
  });
}
