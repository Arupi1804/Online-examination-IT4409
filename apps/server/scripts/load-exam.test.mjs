import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { findPassingInterval } from './load-exam-search.mjs';
import { cleanupLoadExam } from './load-exam-cleanup.mjs';

const script = fileURLToPath(new URL('./load-exam.mjs', import.meta.url));
const root = resolve(dirname(script), '../../..');
const examId = randomUUID();

/**
 * Kiểm tra phép chia đôi dừng khi hai cận cách nhau tối đa 20 học sinh.
 * Ở hai biên, vẫn phải thử max nếu mọi mốc trước đạt và thử mốc 1 nếu chưa
 * tìm thấy mốc đạt; mốc nhỏ hơn 20 vẫn phải được đo thật.
 */
test('binary search returns a measured interval within 20 students', async () => {
  const candidates = [];
  const found = await findPassingInterval(400, async (count) => {
    candidates.push(count);
    return count <= 320;
  });
  assert.deepEqual(found, { passing: 312, failing: 325 });
  assert.deepEqual(candidates, [200, 300, 350, 325, 312]);

  const allCandidates = [];
  assert.deepEqual(
    await findPassingInterval(400, async (count) => {
      allCandidates.push(count);
      return true;
    }),
    { passing: 400, failing: 401 },
  );
  assert.ok(allCandidates.includes(400));

  const noPassingCandidates = [];
  assert.deepEqual(
    await findPassingInterval(400, async (count) => {
      noPassingCandidates.push(count);
      return false;
    }),
    { passing: 0, failing: 1 },
  );
  assert.ok(noPassingCandidates.includes(1));
  assert.deepEqual(await findPassingInterval(2, async () => true), {
    passing: 2,
    failing: 3,
  });
});

/**
 * Chạy script tải trong một tiến trình Node riêng với tham số và môi trường
 * được truyền vào. Thu cả stdout/stderr và mã thoát để test chính xác giao
 * diện dòng lệnh; timeout ngăn test treo khi script không kết thúc.
 */
function run(args, env = process.env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: root,
      timeout: 15_000,
      env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.once('error', reject);
    child.once('close', (code) => resolveRun({ code, stdout, stderr }));
  });
}

/**
 * Xác nhận managed từ chối môi trường dev ngay ở bước kiểm tra cấu hình,
 * trước khi có cơ hội tạo tài khoản hoặc kết nối kho dữ liệu production.
 */
test('managed mode rejects a non-production environment before provisioning', async () => {
  const result = await run(
    ['--mode=managed', '--base-url=https://exam.example.edu'],
    { ...process.env, APP_ENV: 'dev' },
  );
  assert.equal(result.stdout, '');
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Managed mode requires APP_ENV=prod/);
});

/**
 * Local mặc định dùng tìm kiếm nhị phân nên đọc và kiểm tra `--repeats`
 * ngay trước khi tạo dữ liệu thử hoặc kết nối API.
 */
test('local mode uses binary search by default', async () => {
  const result = await run(['--mode=local', '--repeats=11']);
  assert.equal(result.stdout, '');
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Use an integer --repeats=1\.\.10/);
});

/**
 * External chỉ có dữ liệu lượt thi chuẩn bị sẵn và chạy theo mốc chỉ định;
 * từ chối số lần lặp để người chạy không hiểu nhầm là đã đo độc lập nhiều lần.
 */
test('external mode rejects repeated binary trials', async () => {
  const result = await run(['--mode=external', '--repeats=3']);
  assert.equal(result.stdout, '');
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /--repeats is only available/);
});

for (const failingStore of ['Redis', 'PostgreSQL']) {
  test(`cleanup still processes both stores when ${failingStore} fails`, async () => {
    const calls = [];
    const redis = {
      isOpen: true,
      async del() {
        calls.push('Redis delete');
        if (failingStore === 'Redis') throw new Error('fixture error');
      },
      async quit() {
        calls.push('Redis disconnect');
      },
    };
    const deleteMany = async () => {};
    const prisma = {
      proctorLog: { deleteMany },
      answerSelectedOption: { deleteMany },
      answer: { deleteMany },
      attempt: { deleteMany },
      exam: {
        async delete() {
          calls.push('PostgreSQL delete');
          if (failingStore === 'PostgreSQL') throw new Error('fixture error');
        },
      },
      user: { deleteMany },
      async $disconnect() {
        calls.push('PostgreSQL disconnect');
      },
    };
    await assert.rejects(
      cleanupLoadExam({
        redis,
        prisma,
        sessions: [],
        keyPrefix: 'load-test',
        examId,
        prefix: 'load-fixture',
      }),
      new RegExp(`${failingStore} delete: fixture error`),
    );
    assert.deepEqual(calls.sort(), [
      'PostgreSQL delete',
      'PostgreSQL disconnect',
      'Redis delete',
      'Redis disconnect',
    ]);
  });
}

/**
 * Dựng HTTP và Socket.IO giả để kiểm tra kết quả đo, lỗi lưu đáp án, p95
 * và trường hợp danh sách có session hoặc lượt làm bài trùng.
 */
test('external mode prints only the highest passing student count', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'load-exam-test-'));
  const participants = join(directory, 'students.json');
  const thresholds = join(directory, 'thresholds.json');
  const defaults = JSON.parse(
    await readFile(
      new URL('./load-exam.thresholds.json', import.meta.url),
      'utf8',
    ),
  );
  const distinctParticipants = [
    { cookie: 'connect.sid=student1' },
    { cookie: 'connect.sid=student2' },
  ];
  await writeFile(participants, JSON.stringify(distinctParticipants));
  await writeFile(thresholds, JSON.stringify({ ...defaults, maxErrorRate: 0 }));

  let failSecondSave = false;
  let slowAnswerSave = false;
  let sharedAttemptId;
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    const path = request.url;
    if (path === '/api/v1/health') response.end('{"data":{"status":"ok"}}');
    else if (path === '/api/v1/auth/me')
      response.end('{"data":{"role":"STUDENT"}}');
    else if (path === `/api/v1/exams/${examId}/attempts`)
      response.end(
        JSON.stringify({
          data: {
            attemptId: sharedAttemptId ?? randomUUID(),
            questions: [
              { questionId: randomUUID(), options: [{ id: randomUUID() }] },
            ],
          },
        }),
      );
    else if (path?.includes('/answers/')) {
      if (failSecondSave && request.headers.cookie === 'connect.sid=student2') {
        response.statusCode = 500;
        response.end('{"error":{"code":"INTERNAL_ERROR"}}');
      } else if (slowAnswerSave) {
        setTimeout(() => response.end('{"data":{}}'), 30);
      } else response.end('{"data":{}}');
    } else {
      response.statusCode = 404;
      response.end('{"error":{"code":"NOT_FOUND"}}');
    }
  });
  const io = new Server(server);
  io.of('/exam').on('connection', (socket) => {
    socket.on('room:join', (_payload, ack) =>
      ack({ ok: true, data: { examId } }),
    );
    socket.on('proctor:heartbeat', (_payload, ack) =>
      ack({ ok: true, data: {} }),
    );
  });
  try {
    await new Promise((resolveListen) =>
      server.listen(0, '127.0.0.1', resolveListen),
    );
    const base = `http://127.0.0.1:${server.address().port}`;
    const common = [
      '--mode=external',
      `--base-url=${base}`,
      `--exam-id=${examId}`,
      '--room-code=ABC234',
      `--participants-file=${participants}`,
      `--thresholds=${thresholds}`,
      '--max=2',
      '--stages=1,2',
      '--ramp=100',
      '--dwell-sec=0',
    ];
    const passing = await run(common);
    assert.equal(passing.code, 0);
    assert.equal(passing.stdout, '2\n');
    assert.match(passing.stderr, /Bắt đầu mốc 1\/2: 1 học sinh/);
    assert.match(passing.stderr, /Mốc 2 ĐẠT/);
    failSecondSave = true;
    const saveFailure = await run(common);
    assert.equal(saveFailure.code, 0);
    assert.equal(saveFailure.stdout, '1\n');
    assert.match(saveFailure.stderr, /Mốc 2 KHÔNG ĐẠT/);
    assert.match(saveFailure.stderr, /answerSave: lỗi/);
    failSecondSave = false;

    await writeFile(
      thresholds,
      JSON.stringify({ ...defaults, minActiveRatio: 0.5 }),
    );
    sharedAttemptId = randomUUID();
    const duplicateAttempt = await run(common);
    assert.equal(duplicateAttempt.code, 0);
    assert.equal(duplicateAttempt.stdout, '1\n');
    assert.match(duplicateAttempt.stderr, /lượt làm bài trùng: 1/);
    sharedAttemptId = undefined;

    await writeFile(
      participants,
      JSON.stringify([
        distinctParticipants[0],
        { cookie: 'connect.sid=student1; preference=fixture' },
      ]),
    );
    const duplicateSession = await run(common);
    assert.equal(duplicateSession.code, 1);
    assert.equal(duplicateSession.stdout, '');
    assert.match(
      duplicateSession.stderr,
      /Participants need distinct valid connect\.sid cookies/,
    );
    await writeFile(participants, JSON.stringify(distinctParticipants));

    slowAnswerSave = true;
    await writeFile(
      thresholds,
      JSON.stringify({
        ...defaults,
        p95Ms: { ...defaults.p95Ms, answerSave: 10 },
      }),
    );
    const slowSave = await run(common);
    assert.equal(slowSave.code, 0);
    assert.equal(slowSave.stdout, '0\n');
    assert.match(slowSave.stderr, /Mốc 1 KHÔNG ĐẠT/);
    assert.match(slowSave.stderr, /answerSave: p95/);
  } finally {
    await new Promise((resolveClose) => io.close(resolveClose));
    await rm(directory, { recursive: true, force: true });
  }
});
