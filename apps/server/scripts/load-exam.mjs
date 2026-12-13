import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { config } from 'dotenv';
import { io } from 'socket.io-client';
import { ACCEPTED_GAP, findPassingInterval } from './load-exam-search.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
config({ path: resolve(root, '.env') });

/**
 * Đọc một tham số CLI dạng `--name=value` bắt buộc phải lớn hơn 0.
 * `fallback` được dùng khi không truyền cờ; giá trị sai định dạng hoặc không
 * dương sẽ làm dừng kịch bản trước khi tạo dữ liệu kiểm thử.
 */
function option(name, fallback) {
  const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  const value = flag ? Number(flag.slice(name.length + 3)) : fallback;
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`Invalid --${name}`);
  return value;
}

/**
 * Đọc tham số CLI cho phép giá trị 0, như thời gian giữ tải.
 * Cách xử lý giống `option` nhưng từ chối cả số âm để các ngưỡng đo luôn hợp lệ.
 */
function nonnegativeOption(name, fallback) {
  const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  const value = flag ? Number(flag.slice(name.length + 3)) : fallback;
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`Invalid --${name}`);
  return value;
}

/**
 * Đọc cờ chuỗi dạng `--name=value`. Trả về giá trị sau dấu `=` hoặc fallback;
 * từ chối chuỗi rỗng để các đường dẫn, URL và mã bài thi bắt buộc không bị
 * hiểu nhầm là đã được cung cấp.
 */
function stringOption(name, fallback) {
  const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  const value = flag ? flag.slice(name.length + 3) : fallback;
  if (!value) throw new Error(`Missing --${name}`);
  return value;
}

const mode = stringOption('mode', 'local');
if (!['local', 'external', 'managed'].includes(mode))
  throw new Error('--mode must be local, external or managed');
if (process.argv.some((arg) => arg.startsWith('--search=')))
  throw new Error(
    '--search is no longer needed; local/managed use binary search by default',
  );
const requestedStages = process.argv
  .find((arg) => arg.startsWith('--stages='))
  ?.slice('--stages='.length);
const search =
  mode === 'external' || requestedStages !== undefined ? 'staged' : 'binary';
if (
  search === 'staged' &&
  process.argv.some((arg) => arg.startsWith('--repeats='))
)
  throw new Error(
    '--repeats is only available for local/managed without --stages',
  );
const repeats = search === 'binary' ? option('repeats', 3) : 1;
if (!Number.isInteger(repeats) || repeats > 10)
  throw new Error('Use an integer --repeats=1..10');
let max = option('max', 400);
const ramp = option('ramp', 20);
const timeoutMs = option('timeout-ms', 10000);
const dwellSec = nonnegativeOption('dwell-sec', 35);
if (!Number.isInteger(max) || max > 5000)
  throw new Error('Use an integer --max=1..5000');

const api = new URL(
  stringOption(
    'base-url',
    mode !== 'local'
      ? undefined
      : process.env.LOAD_BASE_URL ||
          `http://127.0.0.1:${process.env.SERVER_PORT || 3000}`,
  ),
);
const socketBase = new URL(stringOption('socket-url', api.href));
const thresholdsPath = resolve(
  process.cwd(),
  stringOption(
    'thresholds',
    fileURLToPath(new URL('./load-exam.thresholds.json', import.meta.url)),
  ),
);
/**
 * Xác định một hostname có trỏ về máy đang chạy script hay không. Hàm này
 * dùng cho ràng buộc `local` và kiểm tra HTTPS ở chế độ truy cập từ xa.
 */
const local = (host) => ['localhost', '127.0.0.1', '::1'].includes(host);
if (
  !['http:', 'https:'].includes(api.protocol) ||
  !['http:', 'https:'].includes(socketBase.protocol)
)
  throw new Error('API and socket URLs must use HTTP(S)');
if (
  mode === 'external' &&
  !process.argv.includes('--allow-http') &&
  ((!local(api.hostname) && api.protocol !== 'https:') ||
    (!local(socketBase.hostname) && socketBase.protocol !== 'https:'))
)
  throw new Error(
    'Remote URLs require HTTPS; use --allow-http only on a trusted local network',
  );
if (mode === 'local') {
  const database = new URL(process.env.DATABASE_URL || '');
  const redisUrl = new URL(process.env.REDIS_URL || '');
  if (
    (process.env.APP_ENV || 'dev') !== 'dev' ||
    !local(api.hostname) ||
    !local(socketBase.hostname) ||
    !local(database.hostname) ||
    !local(redisUrl.hostname)
  )
    throw new Error(
      'Local mode requires APP_ENV=dev and loopback API, PostgreSQL and Redis',
    );
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
    throw new Error('SESSION_SECRET must match the running server');
}
if (mode === 'managed') {
  if (process.env.APP_ENV !== 'prod')
    throw new Error('Managed mode requires APP_ENV=prod');
  if (
    !process.env.DATABASE_URL ||
    !process.env.REDIS_URL ||
    !process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32 ||
    process.env.COOKIE_SECURE !== 'true'
  )
    throw new Error(
      'Managed mode requires production DATABASE_URL, REDIS_URL, SESSION_SECRET and COOKIE_SECURE=true',
    );
  if (
    (!local(api.hostname) && api.protocol !== 'https:') ||
    (!local(socketBase.hostname) && socketBase.protocol !== 'https:')
  )
    throw new Error('Managed mode requires HTTPS for remote API and Socket.IO');
}

const stages =
  requestedStages !== undefined ? requestedStages.split(',').map(Number) : [];
if (requestedStages !== undefined) {
  if (
    stages.some(
      (n, index) =>
        !Number.isInteger(n) ||
        n < 1 ||
        n > 5000 ||
        (index > 0 && n <= stages[index - 1]),
    )
  )
    throw new Error('--stages must be increasing integers from 1 to 5000');
  max = stages.at(-1);
} else {
  for (let n = 25; n < max; n *= 2) stages.push(n);
  stages.push(max);
}
const runId = randomUUID();
const prefix = `load-${runId}`;
const keyPrefix = `oe:${process.env.APP_ENV || 'dev'}:v1`;
const prisma =
  mode !== 'external' && search !== 'binary'
    ? new (await import('@prisma/client')).PrismaClient()
    : null;
const redis =
  mode !== 'external' && search !== 'binary'
    ? (await import('redis')).createClient({ url: process.env.REDIS_URL })
    : null;
const sockets = [];
const sessions = [];
let examId;
let roomCode;
let questionId;
let teacherId;
let students = [];
let thresholds;
let interrupted = false;

/**
 * Ghi trạng thái đang chạy ra stderr để người vận hành theo dõi trực tiếp.
 * Giữ stdout dành riêng cho một số nguyên là mốc cao nhất đạt ngưỡng, kể cả
 * khi script được gọi từ shell hoặc chương trình tự động khác.
 */
function logProgress(message) {
  process.stderr.write(`[load-exam] ${message}\n`);
}

/**
 * Đo một mốc trong tiến trình Node riêng để mỗi lần thử có bài thi, học sinh,
 * session và kết nối mới. Chuyển tiếp log của tiến trình con ra stderr hiện
 * tại; chỉ đọc số nguyên trên stdout sau khi con đã dọn dữ liệu và thoát 0.
 * Mọi lỗi chạy hoặc dọn dữ liệu khiến phép tìm kiếm dừng thay vì coi là mốc
 * không đạt ngưỡng.
 */
async function runCandidate(candidate) {
  const args = process.argv
    .slice(2)
    .filter((arg) => !/^--(?:repeats|max|stages)=/.test(arg));
  args.push(`--max=${candidate}`, `--stages=${candidate}`);
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), ...args],
    {
      cwd: process.cwd(),
      env: { ...process.env, LOAD_EXAM_TRIAL: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
  });
  const exitCode = await new Promise((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('close', resolveExit);
  });
  if (interrupted) throw new Error('Load test interrupted');
  if (exitCode !== 0)
    throw new Error(
      `Trial with ${candidate} students exited with code ${exitCode}`,
    );
  const result = output.trim();
  if (result !== '0' && result !== String(candidate))
    throw new Error(
      `Invalid trial result for ${candidate} students: ${result}`,
    );
  return result === String(candidate);
}

/**
 * Tìm cận dưới đã đo đạt bằng các mốc nhị phân độc lập từ 1 đến `max`.
 * Mỗi mốc phải đạt đủ `repeats` lần trên dữ liệu thử mới; một lần không đạt
 * đóng cận trên. Khi hai cận cách nhau tối đa 20 học sinh, ghi khoảng còn
 * chưa chắc chắn ra stderr và chỉ trả mốc đạt để in trên stdout.
 */
async function searchBinary() {
  await loadThresholds();
  logProgress(
    `Tìm kiếm nhị phân trong 1..${max} học sinh; mỗi mốc cần đạt ${repeats} lần; độ rộng khoảng chấp nhận ${ACCEPTED_GAP}.`,
  );
  const { passing, failing } = await findPassingInterval(
    max,
    async (candidate) => {
      for (let trial = 1; trial <= repeats; trial++) {
        if (interrupted) throw new Error('Load test interrupted');
        logProgress(`Đang đo mốc ${candidate}: lần ${trial}/${repeats}.`);
        if (!(await runCandidate(candidate))) {
          logProgress(`Mốc ${candidate} KHÔNG ĐẠT ở lần ${trial}/${repeats}.`);
          return false;
        }
      }
      logProgress(`Mốc ${candidate} ĐẠT đủ ${repeats}/${repeats} lần.`);
      return true;
    },
  );
  if (passing === max) logProgress(`Đã thử và đạt mốc tối đa ${max} học sinh.`);
  else if (passing === 0)
    logProgress('Mốc 1 không đạt; chưa có mốc học sinh nào đạt ngưỡng.');
  else
    logProgress(
      `Khoảng kết thúc: ${passing} học sinh đạt, ${failing} không đạt; chênh ${failing - passing} học sinh.`,
    );
  return passing;
}

// Giữ tiến trình sống đủ lâu để dọn tài khoản/session khi người chạy dừng
// bằng Ctrl+C hoặc khi hệ điều hành gửi SIGTERM.
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    interrupted = true;
  });

/**
 * Đọc và kiểm tra file định nghĩa tiêu chí ổn định. Các giá trị tỉ lệ nằm
 * trong [0, 1], còn p95 của từng thao tác phải là số ms dương. Thiếu bất kỳ
 * thao tác nào sẽ làm dừng trước khi phát sinh tải.
 */
async function loadThresholds() {
  const data = JSON.parse(await readFile(thresholdsPath, 'utf8'));
  const ratioKeys = ['maxErrorRate', 'minActiveRatio', 'minConnectedRatio'];
  const operations = [
    'socketConnect',
    'roomJoin',
    'attemptStart',
    'answerSave',
    'heartbeat',
  ];
  if (
    !data ||
    typeof data !== 'object' ||
    ratioKeys.some(
      (key) =>
        typeof data[key] !== 'number' ||
        !Number.isFinite(data[key]) ||
        data[key] < 0 ||
        data[key] > 1,
    ) ||
    !data.p95Ms ||
    typeof data.p95Ms !== 'object' ||
    operations.some(
      (key) =>
        typeof data.p95Ms[key] !== 'number' ||
        !Number.isFinite(data.p95Ms[key]) ||
        data.p95Ms[key] <= 0,
    )
  )
    throw new Error(`Invalid stability thresholds: ${thresholdsPath}`);
  return data;
}

/**
 * Gọi endpoint health với timeout 3 giây trước khi cấp tài khoản hoặc phát
 * tải. Chỉ xác nhận HTTP liveness; nếu HTTP không trả 2xx thì dừng sớm.
 */
async function checkHealth() {
  const response = await fetch(new URL('/api/v1/health', api), {
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`API health returned ${response.status}`);
}

/**
 * Nạp cookie của các học sinh thử đã đăng nhập và bài thi RUNNING có sẵn.
 * Chế độ này chỉ gọi API/Socket.IO nên chạy được từ máy phát tải khác, không
 * yêu cầu mật khẩu DB, Redis hay SESSION_SECRET của máy chủ production.
 * Kiểm tra số lượng/cookie trùng và xác thực học sinh đầu tiên qua `/auth/me`;
 * quyền truy cập của từng học sinh còn lại được đo ở mốc tải tương ứng.
 */
async function prepareExternal() {
  logProgress(`Đang đọc danh sách ${max} học sinh thử từ file...`);
  const path = resolve(process.cwd(), stringOption('participants-file'));
  examId = stringOption('exam-id');
  roomCode = stringOption('room-code');
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      examId,
    ) ||
    !/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode)
  )
    throw new Error('Invalid --exam-id or --room-code');
  const entries = JSON.parse(await readFile(path, 'utf8'));
  if (!Array.isArray(entries) || entries.length < max)
    throw new Error(`Participants file must contain at least ${max} students`);
  const cookies = entries.slice(0, max).map((item) => item?.cookie);
  if (
    cookies.some(
      (value) =>
        typeof value !== 'string' ||
        !/(^|;\s*)connect\.sid=/.test(value) ||
        /[\r\n]/.test(value),
    ) ||
    new Set(cookies).size !== cookies.length
  )
    throw new Error('Participants need distinct valid Cookie headers');
  students = cookies.map((value) => ({ cookie: value }));
  logProgress('Đang kiểm tra API và xác thực học sinh đầu tiên...');
  await checkHealth();
  const profile = await request('/api/v1/auth/me', 'GET', students[0]);
  if (profile.role !== 'STUDENT')
    throw new Error('First participant is not an authenticated student');
  logProgress(`Đã chuẩn bị ${students.length} học sinh thử.`);
}

/**
 * Ký session ID bằng cùng `SESSION_SECRET` và định dạng cookie của Express.
 * Cookie trả về được gắn vào HTTP request và Socket.IO handshake của từng
 * học sinh; session tương ứng được `prepare` ghi trực tiếp vào Redis.
 */
function cookie(sid) {
  const signature = createHmac('sha256', process.env.SESSION_SECRET)
    .update(sid)
    .digest('base64')
    .replace(/=+$/, '');
  return `connect.sid=${encodeURIComponent(`s:${sid}.${signature}`)}`;
}

/**
 * Đo thời gian chạy của một thao tác bất đồng bộ bằng đồng hồ đơn điệu.
 * Trả về mẫu có nhãn, độ trễ tính bằng ms và kết quả; lỗi được chuyển thành
 * mẫu `ok: false` để một học sinh lỗi không làm ngắt cả đợt đo.
 */
async function timed(label, fn) {
  const start = performance.now();
  try {
    const value = await fn();
    return { label, ms: performance.now() - start, ok: true, value };
  } catch (error) {
    return {
      label,
      ms: performance.now() - start,
      ok: false,
      error: String(error),
    };
  }
}

/**
 * Gửi một request REST với cookie riêng của học sinh và timeout chung.
 * `body` được mã hóa JSON khi có giá trị; kết quả trả về là trường `data`.
 * Với phản hồi JSON, mã HTTP khác 2xx trở thành lỗi chứa status và mã lỗi API.
 * Lỗi mạng, timeout hoặc JSON sai cũng được chuyển cho `timed` ghi mẫu lỗi.
 */
async function request(path, method, student, body) {
  const response = await fetch(new URL(path, api), {
    method,
    headers: {
      Cookie: student.cookie,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(`${response.status} ${data?.error?.code || 'HTTP_ERROR'}`);
  return data.data;
}

/**
 * Mở một kết nối WebSocket mới tới namespace `/exam` cho một học sinh.
 * Tắt reconnect để lỗi kết nối được đo đúng tại mốc hiện tại; lưu socket vào
 * học sinh và danh sách chung để `cleanup` đóng được cả kết nối thất bại dở.
 */
function connect(student) {
  return new Promise((accept, reject) => {
    const socket = io(new URL('/exam', socketBase).href, {
      transports: ['websocket'],
      autoConnect: false,
      reconnection: false,
      timeout: timeoutMs,
      extraHeaders: { Cookie: student.cookie },
    });
    student.socket = socket;
    sockets.push(socket);
    socket.once('connect', () => accept(socket));
    socket.once('connect_error', reject);
    socket.connect();
  });
}

/**
 * Gửi một sự kiện Socket.IO và chờ ACK tối đa `timeoutMs`.
 * Từ chối socket đã ngắt hoặc ACK báo `ok: false`; trả về phần `data` khi
 * thành công, để `timed` ghi lại cả độ trễ lẫn mã lỗi của thao tác realtime.
 */
async function ack(student, event, payload) {
  if (!student.socket?.connected) throw new Error('SOCKET_DISCONNECTED');
  const result = await student.socket
    .timeout(timeoutMs)
    .emitWithAck(event, payload);
  if (!result?.ok) throw new Error(result?.error?.code || 'BAD_ACK');
  return result.data;
}

/**
 * Tính phân vị của các độ trễ thành công theo nearest-rank.
 * `fraction` nằm trong (0, 1]; trả về ms làm tròn hoặc `null` khi không có
 * mẫu, nhờ đó mốc thiếu toàn bộ phản hồi thành công không thể bị coi là đạt.
 */
function percentile(samples, fraction) {
  if (!samples.length) return null;
  const values = samples.toSorted((a, b) => a - b);
  return Math.round(values[Math.ceil(values.length * fraction) - 1]);
}

/**
 * Gộp các mẫu `timed` theo tên thao tác để xét ngưỡng của một mốc tải.
 * Đếm cả mẫu lỗi để tính errorRate, nhưng p50/p95 chỉ dùng độ trễ thành công;
 * các chuỗi lỗi được đếm nội bộ. Hàm trả số liệu cho `stage` xét ngưỡng;
 * script chỉ in mốc học sinh đạt, không in từng mẫu ra stdout.
 */
function summarize(items) {
  const byOperation = {};
  for (const item of items) {
    const group = (byOperation[item.label] ||= {
      count: 0,
      failed: 0,
      latencies: [],
      errors: {},
    });
    group.count++;
    if (item.ok) group.latencies.push(item.ms);
    else {
      group.failed++;
      group.errors[item.error] = (group.errors[item.error] || 0) + 1;
    }
  }
  return Object.fromEntries(
    Object.entries(byOperation).map(([name, group]) => [
      name,
      {
        count: group.count,
        failed: group.failed,
        errorRate: group.failed / group.count,
        p50Ms: percentile(group.latencies, 0.5),
        p95Ms: percentile(group.latencies, 0.95),
        errors: group.errors,
      },
    ]),
  );
}

/**
 * Chuẩn bị duy nhất một bài thi RUNNING và `max` học sinh độc lập cho lần chạy
 * local hoặc managed.
 * Kiểm tra API trước, tạo giáo viên/câu hỏi/bài thi và học sinh trên PostgreSQL,
 * rồi cấp session hợp lệ trên Redis theo lô 200. Tiền tố `runId` tách dữ liệu
 * của lần chạy này để `cleanup` chỉ xóa những bản ghi do kịch bản tạo.
 * Tạo trực tiếp trong kho dữ liệu để bước đăng ký/đăng nhập và giới hạn IP
 * không làm sai lệch số đo tham gia bài thi.
 */
async function prepare() {
  logProgress('Đang kiểm tra API và kết nối PostgreSQL/Redis...');
  await checkHealth();
  await prisma.$connect();
  await redis.connect();
  logProgress(`Đang tạo bài thi và ${max} học sinh thử...`);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  roomCode = Array.from(
    { length: 6 },
    () => alphabet[randomInt(alphabet.length)],
  ).join('');
  const owner = await prisma.user.create({
    data: {
      email: `${prefix}-teacher@example.test`,
      name: `${prefix} teacher`,
      role: 'TEACHER',
      passwordHash: 'load-test-no-login',
    },
  });
  teacherId = owner.id;
  const question = await prisma.question.create({
    data: {
      ownerId: teacherId,
      type: 'SINGLE',
      content: `${prefix} question`,
      options: {
        create: [
          { content: 'A', isCorrect: true, orderIndex: 0 },
          { content: 'B', isCorrect: false, orderIndex: 1 },
        ],
      },
    },
  });
  questionId = question.id;
  const now = Date.now();
  const exam = await prisma.exam.create({
    data: {
      ownerId: teacherId,
      title: `${prefix} exam`,
      roomCode,
      durationSec: 3600,
      status: 'RUNNING',
      startTime: new Date(now),
      endTime: new Date(now + 3600_000),
      maxAttempts: 1,
      questions: { create: [{ questionId, orderIndex: 0, points: 1 }] },
    },
  });
  examId = exam.id;
  const records = Array.from({ length: max }, (_, index) => ({
    email: `${prefix}-${index}@example.test`,
    name: `${prefix} student ${index}`,
    role: 'STUDENT',
    passwordHash: 'load-test-no-login',
  }));
  for (let i = 0; i < records.length; i += 200) {
    await prisma.user.createMany({ data: records.slice(i, i + 200) });
    const created = Math.min(i + 200, max);
    if (created % 1000 === 0 || created === max)
      logProgress(`Đã tạo ${created}/${max} tài khoản học sinh.`);
  }
  students = (
    await prisma.user.findMany({
      where: { email: { in: records.map((record) => record.email) } },
      orderBy: { email: 'asc' },
      select: { id: true },
    })
  ).map((user) => ({ ...user }));
  const expires = Date.now() + 28_800_000;
  for (const student of students) {
    const sid = randomBytes(24).toString('base64url');
    student.cookie = cookie(sid);
    sessions.push({ sid, userId: student.id });
  }
  for (let i = 0; i < sessions.length; i += 200) {
    const batch = redis.multi();
    for (const { sid, userId } of sessions.slice(i, i + 200)) {
      batch.set(
        `${keyPrefix}:sess:${sid}`,
        JSON.stringify({
          cookie: {
            originalMaxAge: 28_800_000,
            expires: new Date(expires).toISOString(),
            httpOnly: true,
            path: '/',
            sameSite: 'lax',
            secure: process.env.COOKIE_SECURE === 'true',
          },
          userId,
          role: 'STUDENT',
        }),
        { PXAT: expires },
      );
      batch.set(`${keyPrefix}:auth:user:${userId}:active_session`, sid, {
        PXAT: expires,
      });
    }
    await batch.exec();
  }
  logProgress(`Đã chuẩn bị ${students.length} học sinh thử và session.`);
}

/**
 * Cho một học sinh mới vào cùng phòng và bắt đầu bài làm theo đúng thứ tự.
 * Đo riêng kết nối, `room:join` bằng roomCode và REST tạo attempt; dừng ở
 * bước lỗi đầu tiên để các thao tác sau không tạo lỗi dây chuyền giả.
 * Lưu đề nhận được vào `student.paper` cho giai đoạn lưu đáp án/heartbeat.
 */
async function enter(student) {
  const steps = [];
  const connected = await timed('socketConnect', () => connect(student));
  steps.push(connected);
  if (!connected.ok) return steps;
  const joined = await timed('roomJoin', () =>
    ack(student, 'room:join', { roomCode }),
  );
  steps.push(joined);
  if (!joined.ok) return steps;
  if (joined.value?.examId !== examId) {
    steps.push({
      label: 'attemptStart',
      ms: 0,
      ok: false,
      error: 'EXAM_ID_MISMATCH',
    });
    return steps;
  }
  const started = await timed('attemptStart', () =>
    request(`/api/v1/exams/${examId}/attempts`, 'POST', student),
  );
  steps.push(started);
  if (started.ok) student.paper = started.value;
  return steps;
}

/**
 * Đo một mốc có tổng `target` học sinh, bổ sung các em từ mốc `previous`.
 * Rải lượt vào theo `ramp` học sinh/giây, giữ mọi socket đã vào phòng, sau đó
 * cho toàn bộ attempt đang hoạt động lưu một đáp án và gửi heartbeat định kỳ
 * trong `dwellSec`. Mốc đạt khi không vượt ngưỡng lỗi/p95 và đủ socket lẫn
 * attempt; trả về số học sinh hoạt động, kết nối, kết luận và lý do không đạt.
 */
async function stage(target, previous) {
  const startedAt = Date.now();
  const arrivals = students
    .slice(previous, target)
    .map((student, index) =>
      new Promise((resolveArrival) =>
        setTimeout(resolveArrival, (index * 1000) / ramp),
      ).then(() => enter(student)),
    );
  const samples = (await Promise.all(arrivals)).flat();
  if (interrupted) throw new Error('Load test interrupted');
  const active = students.slice(0, target).filter((student) => student.paper);
  logProgress(
    `Mốc ${target}: ${active.length}/${target} học sinh đã vào bài; đang lưu đáp án và gửi heartbeat...`,
  );
  const work = await Promise.all(
    active.flatMap((student) => {
      const question = student.paper.questions[0];
      return [
        timed('answerSave', () =>
          request(
            `/api/v1/attempts/${student.paper.attemptId}/answers/${question.questionId}`,
            'PUT',
            student,
            { selectedOptionIds: [question.options[0].id] },
          ),
        ),
        timed('heartbeat', () =>
          ack(student, 'proctor:heartbeat', {
            attemptId: student.paper.attemptId,
          }),
        ),
      ];
    }),
  );
  samples.push(...work);
  if (dwellSec > 0)
    logProgress(`Mốc ${target}: đang giữ tải trong ${dwellSec} giây...`);
  for (let second = 10; second <= dwellSec; second += 10) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 10_000));
    if (interrupted) throw new Error('Load test interrupted');
    samples.push(
      ...(await Promise.all(
        active.map((student) =>
          timed('heartbeat', () =>
            ack(student, 'proctor:heartbeat', {
              attemptId: student.paper.attemptId,
            }),
          ),
        ),
      )),
    );
    logProgress(`Mốc ${target}: đã giữ tải ${second}/${dwellSec} giây.`);
  }
  if (dwellSec % 10) {
    await new Promise((resolveWait) =>
      setTimeout(resolveWait, (dwellSec % 10) * 1000),
    );
  }
  if (interrupted) throw new Error('Load test interrupted');
  const metrics = summarize(samples);
  const violations = [];
  for (const [name, metric] of Object.entries(metrics)) {
    if (metric.errorRate > thresholds.maxErrorRate)
      violations.push(`${name}: lỗi ${(metric.errorRate * 100).toFixed(1)}%`);
    if (metric.p95Ms === null || metric.p95Ms > thresholds.p95Ms[name])
      violations.push(`${name}: p95 ${metric.p95Ms ?? 'không có'} ms`);
  }
  const connected = students
    .slice(0, target)
    .filter((student) => student.socket?.connected).length;
  if (active.length / target < thresholds.minActiveRatio)
    violations.push(`đã vào bài ${active.length}/${target}`);
  if (connected / target < thresholds.minConnectedRatio)
    violations.push(`socket còn kết nối ${connected}/${target}`);
  const row = {
    students: target,
    active: active.length,
    connected,
    elapsedMs: Date.now() - startedAt,
    passed: violations.length === 0,
    violations,
  };
  return row;
}

/**
 * Thu hồi kết nối; ở chế độ local/managed còn dọn session và dữ liệu đã tạo.
 * Xóa khóa Redis và bản ghi PostgreSQL theo đúng thứ tự khóa ngoại, chỉ dùng
 * ID bài thi hoặc tiền tố email của `runId` để tránh ảnh hưởng dữ liệu khác.
 * External chỉ đóng socket và giữ lại attempt trên server đích. Các chế độ
 * tự tạo dữ liệu luôn đóng Redis/Prisma trong `finally`, kể cả khi dọn lỗi.
 */
async function cleanup() {
  for (const socket of sockets) socket.disconnect();
  if (mode === 'external') return;
  try {
    if (redis.isOpen) {
      for (let i = 0; i < sessions.length; i += 200) {
        const keys = sessions
          .slice(i, i + 200)
          .flatMap(({ sid, userId }) => [
            `${keyPrefix}:sess:${sid}`,
            `${keyPrefix}:auth:user:${userId}:active_session`,
            `${keyPrefix}:rl:ws:${userId}:room_join`,
            `${keyPrefix}:rl:ws:${userId}:proctor_heartbeat`,
          ]);
        if (keys.length) await redis.del(keys);
      }
      if (examId)
        await redis.del([
          `${keyPrefix}:exam:${examId}:runtime`,
          `${keyPrefix}:exam:${examId}:presence`,
          `${keyPrefix}:exam:${examId}:offline_notified`,
        ]);
    }
    if (examId) {
      await prisma.proctorLog.deleteMany({ where: { attempt: { examId } } });
      await prisma.answerSelectedOption.deleteMany({
        where: { answer: { examId } },
      });
      await prisma.answer.deleteMany({ where: { examId } });
      await prisma.attempt.deleteMany({ where: { examId } });
      await prisma.exam.delete({ where: { id: examId } });
    }
    if (questionId) await prisma.question.delete({ where: { id: questionId } });
    await prisma.user.deleteMany({
      where: { email: { startsWith: `${prefix}-` } },
    });
    if (teacherId) await prisma.user.deleteMany({ where: { id: teacherId } });
  } finally {
    if (redis.isOpen) await redis.quit();
    await prisma.$disconnect();
  }
}

// Điều phối một lần chạy: đọc ngưỡng, chuẩn bị dữ liệu, tăng mốc đến lần đầu
// không đạt và luôn dọn tài nguyên trước khi in duy nhất kết quả ra stdout.
let failed = false;
let highestPassing = 0;
try {
  if (search === 'binary') {
    highestPassing = await searchBinary();
  } else {
    logProgress(
      `Bắt đầu chế độ ${mode}; tối đa ${max} học sinh; ${stages.length} mốc.`,
    );
    thresholds = await loadThresholds();
    logProgress('Đã đọc ngưỡng ổn định.');
    if (mode === 'external') await prepareExternal();
    else await prepare();
    if (interrupted) throw new Error('Load test interrupted');
    let previous = 0;
    for (const [index, target] of stages.entries()) {
      logProgress(
        `Bắt đầu mốc ${index + 1}/${stages.length}: ${target} học sinh (thêm ${target - previous}).`,
      );
      const row = await stage(target, previous);
      logProgress(
        `Mốc ${target} ${row.passed ? 'ĐẠT' : 'KHÔNG ĐẠT'} sau ${(row.elapsedMs / 1000).toFixed(1)} giây; đã vào bài ${row.active}/${target}, socket còn kết nối ${row.connected}/${target}${row.violations.length ? `; lý do: ${row.violations.join('; ')}` : ''}.`,
      );
      if (!row.passed) break;
      highestPassing = target;
      previous = target;
    }
  }
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  if (search !== 'binary') {
    try {
      logProgress('Đang đóng kết nối và dọn dữ liệu thử (nếu có)...');
      await cleanup();
      logProgress('Đã hoàn tất dọn dẹp.');
    } catch (error) {
      failed = true;
      console.error(
        'Cleanup failed:',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
if (failed) process.exitCode = 1;
else {
  if (process.env.LOAD_EXAM_TRIAL !== '1')
    logProgress(
      `Hoàn tất; mốc cao nhất đạt ngưỡng: ${highestPassing} học sinh.`,
    );
  process.stdout.write(`${highestPassing}\n`);
}
