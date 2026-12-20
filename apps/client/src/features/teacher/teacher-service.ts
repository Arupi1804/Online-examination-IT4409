import { apiFetch } from '@/services/api';

export type QuestionType = 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE';
export type ExamStatus = 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'ENDED';
export interface Option {
  id: string;
  content: string;
  isCorrect: boolean;
}
export interface Question {
  id: string;
  type: QuestionType;
  content: string;
  explanation: string | null;
  options: Option[];
  inUse: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface QuestionInput {
  type: QuestionType;
  content: string;
  explanation?: string | null;
  options: { content: string; isCorrect: boolean }[];
}
export interface Exam {
  id: string;
  title: string;
  roomCode: string;
  durationSec: number;
  status: ExamStatus;
  startTime: string | null;
  endTime: string | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  maxAttempts: number;
  questionCount: number;
  totalPoints: number;
  createdAt: string;
  updatedAt: string;
}
export interface ExamInput {
  title: string;
  durationSec: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  maxAttempts: number;
  questions: { questionId: string; points: number }[];
}
export interface StudentUpdate {
  examId: string;
  attemptId: string;
  userId: string;
  name?: string;
  email?: string;
  online: boolean;
  lastHeartbeat: string | null;
  answeredCount: number;
  violationCount: number;
  lastViolation: string | null;
  status: string;
}
export interface AttemptSummary {
  attemptId: string;
  examId: string;
  user: { id: string; name: string; email: string };
  status: string;
  startedAt: string;
  submittedAt: string | null;
  score: number | null;
  maxScore: number | null;
  answeredCount: number;
  violationCount: number;
}
export interface ExamStats {
  attemptCount: number;
  submittedCount: number;
  studentCount: number;
  maxScore: number;
  average: number | null;
  median: number | null;
  highest: number | null;
  lowest: number | null;
  distribution: { fromPercent: number; toPercent: number; count: number }[];
  questions: {
    questionId: string;
    content: string;
    answeredCount: number;
    correctRate: number;
  }[];
  leaderboard: AttemptSummary[];
}
const mock =
  import.meta.env.DEV && import.meta.env.VITE_TEACHER_DATA_MODE === 'mock';
const DB = 'oe:teacher:mock:v1';
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const seed: {
  questions: Question[];
  exams: Exam[];
  selected: Record<string, { questionId: string; points: number }[]>;
} = {
  questions: [
    {
      id: 'q-1',
      type: 'SINGLE',
      content: 'HTML là viết tắt của cụm từ nào?',
      explanation: 'HyperText Markup Language.',
      inUse: false,
      createdAt: now(),
      updatedAt: now(),
      options: [
        { id: 'o-1', content: 'HyperText Markup Language', isCorrect: true },
        { id: 'o-2', content: 'HighText Machine Language', isCorrect: false },
        { id: 'o-3', content: 'HyperTool Multi Language', isCorrect: false },
        { id: 'o-4', content: 'HomeText Markup Language', isCorrect: false },
      ],
    },
    {
      id: 'q-2',
      type: 'MULTIPLE',
      content: 'Chọn các phương thức HTTP thường dùng để đọc dữ liệu.',
      explanation: null,
      inUse: false,
      createdAt: now(),
      updatedAt: now(),
      options: [
        { id: 'o-5', content: 'GET', isCorrect: true },
        { id: 'o-6', content: 'POST', isCorrect: false },
        { id: 'o-7', content: 'HEAD', isCorrect: true },
      ],
    },
    {
      id: 'q-3',
      type: 'TRUE_FALSE',
      content: 'CSS có thể được dùng để tạo bố cục responsive.',
      explanation: null,
      inUse: false,
      createdAt: now(),
      updatedAt: now(),
      options: [
        { id: 'o-8', content: 'Đúng', isCorrect: true },
        { id: 'o-9', content: 'Sai', isCorrect: false },
      ],
    },
  ],
  exams: [
    {
      id: 'e-1',
      title: 'Kiểm tra giữa kỳ · Web cơ bản',
      roomCode: 'WEB482',
      durationSec: 3600,
      status: 'RUNNING',
      startTime: now(),
      endTime: new Date(Date.now() + 1800000).toISOString(),
      shuffleQuestions: true,
      shuffleOptions: false,
      maxAttempts: 1,
      questionCount: 12,
      totalPoints: 10,
      createdAt: now(),
      updatedAt: now(),
    },
    {
      id: 'e-2',
      title: 'Ôn tập HTML & CSS',
      roomCode: 'HTML26',
      durationSec: 2700,
      status: 'SCHEDULED',
      startTime: null,
      endTime: null,
      shuffleQuestions: false,
      shuffleOptions: true,
      maxAttempts: 2,
      questionCount: 8,
      totalPoints: 10,
      createdAt: now(),
      updatedAt: now(),
    },
    {
      id: 'e-3',
      title: 'Quiz JavaScript tuần 4',
      roomCode: 'JS4409',
      durationSec: 1800,
      status: 'ENDED',
      startTime: now(),
      endTime: now(),
      shuffleQuestions: true,
      shuffleOptions: true,
      maxAttempts: 1,
      questionCount: 10,
      totalPoints: 10,
      createdAt: now(),
      updatedAt: now(),
    },
  ],
  selected: { 'e-1': [], 'e-2': [], 'e-3': [] },
};
function db() {
  try {
    const value = localStorage.getItem(DB);
    return value ? (JSON.parse(value) as typeof seed) : seed;
  } catch {
    return seed;
  }
}
function save(value: typeof seed) {
  localStorage.setItem(DB, JSON.stringify(value));
}
const wait = () => new Promise((resolve) => setTimeout(resolve, 220));
export const teacherService = {
  get isMock() {
    return mock;
  },
  async questions(q = '', type = ''): Promise<Question[]> {
    if (!mock)
      return (
        await apiFetch<{ data: Question[] }>(
          '/api/v1/questions?' +
            new URLSearchParams({
              page: '1',
              pageSize: '50',
              ...(q ? { q } : {}),
              ...(type ? { type } : {}),
            }),
        )
      ).data;
    await wait();
    return db().questions.filter(
      (x) =>
        (!q || x.content.toLowerCase().includes(q.toLowerCase())) &&
        (!type || x.type === type),
    );
  },
  async saveQuestion(input: QuestionInput, id?: string) {
    if (!mock)
      return apiFetch(`/api/v1/questions${id ? `/${id}` : ''}`, {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(input),
      });
    const state = db();
    const stamp = now();
    const item: Question = {
      ...input,
      id: id || uid(),
      options: input.options.map((x) => ({ ...x, id: uid() })),
      explanation: input.explanation || null,
      inUse: false,
      createdAt: id
        ? state.questions.find((x) => x.id === id)?.createdAt || stamp
        : stamp,
      updatedAt: stamp,
    };
    state.questions = id
      ? state.questions.map((x) => (x.id === id ? item : x))
      : [item, ...state.questions];
    save(state);
    return item;
  },
  async deleteQuestion(id: string) {
    if (!mock) return apiFetch(`/api/v1/questions/${id}`, { method: 'DELETE' });
    const state = db();
    state.questions = state.questions.filter((x) => x.id !== id);
    save(state);
  },
  async importQuestions(file: File) {
    if (!mock) {
      const form = new FormData();
      form.set('file', file);
      return apiFetch<{ data: { createdCount: number } }>(
        '/api/v1/questions/import',
        { method: 'POST', body: form },
      );
    }
    await wait();
    const text = await file.text();
    const lines = text.trim().split(/\r?\n/);
    const headers = (lines.shift() || '').split(',').map((x) => x.trim());
    const at = (row: string[], name: string) =>
      row[headers.indexOf(name)] || '';
    let count = 0;
    const state = db();
    for (const line of lines) {
      const row = line.split(',');
      const type = at(row, 'type') as QuestionType;
      const options = ['A', 'B', 'C', 'D', 'E', 'F']
        .map((letter) => ({
          content: at(row, `option${letter}`),
          isCorrect: at(row, 'correct')
            .split(/[;,]/)
            .map((x) => x.trim())
            .includes(letter),
        }))
        .filter((x) => x.content);
      if (
        at(row, 'content') &&
        options.length >= 2 &&
        ['SINGLE', 'MULTIPLE', 'TRUE_FALSE'].includes(type)
      ) {
        state.questions.unshift({
          id: uid(),
          type,
          content: at(row, 'content'),
          explanation: at(row, 'explanation') || null,
          options: options.map((x) => ({ ...x, id: uid() })),
          inUse: false,
          createdAt: now(),
          updatedAt: now(),
        });
        count++;
      }
    }
    save(state);
    return { data: { createdCount: count } };
  },
  async exams(status = ''): Promise<Exam[]> {
    if (!mock)
      return (
        await apiFetch<{ data: Exam[] }>(
          '/api/v1/exams?' +
            new URLSearchParams({
              page: '1',
              pageSize: '50',
              ...(status ? { status } : {}),
            }),
        )
      ).data;
    await wait();
    return db().exams.filter((x) => !status || x.status === status);
  },
  async saveExam(input: ExamInput, id?: string) {
    if (!mock)
      return apiFetch(`/api/v1/exams${id ? `/${id}` : ''}`, {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(input),
      });
    const state = db();
    const old = state.exams.find((x) => x.id === id);
    const stamp = now();
    const item: Exam = {
      id: id || uid(),
      title: input.title,
      roomCode:
        old?.roomCode || Math.random().toString(36).slice(2, 8).toUpperCase(),
      durationSec: input.durationSec,
      status: 'DRAFT',
      startTime: null,
      endTime: null,
      shuffleQuestions: input.shuffleQuestions,
      shuffleOptions: input.shuffleOptions,
      maxAttempts: input.maxAttempts,
      questionCount: input.questions.length,
      totalPoints: Number(
        input.questions.reduce((a, b) => a + b.points, 0).toFixed(2),
      ),
      createdAt: old?.createdAt || stamp,
      updatedAt: stamp,
    };
    state.exams = id
      ? state.exams.map((x) => (x.id === id ? item : x))
      : [item, ...state.exams];
    state.selected[item.id] = input.questions;
    save(state);
    return item;
  },
  mockStartExam(id: string, endTime: string) {
    if (!mock) return;
    const state = db();
    state.exams = state.exams.map((x) =>
      x.id === id
        ? { ...x, status: 'RUNNING' as const, startTime: now(), endTime }
        : x,
    );
    save(state);
  },
  mockEndExam(id: string) {
    if (!mock) return;
    const state = db();
    state.exams = state.exams.map((x) =>
      x.id === id ? { ...x, status: 'ENDED' as const, endTime: now() } : x,
    );
    save(state);
  },
  mockExtendExam(id: string, endTime: string) {
    if (!mock) return;
    const state = db();
    state.exams = state.exams.map((x) => (x.id === id ? { ...x, endTime } : x));
    save(state);
  },
  async publish(id: string) {
    if (!mock)
      return apiFetch(`/api/v1/exams/${id}/publish`, { method: 'POST' });
    const state = db();
    state.exams = state.exams.map((x) =>
      x.id === id ? { ...x, status: 'SCHEDULED' as const } : x,
    );
    save(state);
  },
  async deleteExam(id: string, confirmEnded = false) {
    if (!mock)
      return apiFetch(
        `/api/v1/exams/${id}${confirmEnded ? '?confirmEnded=true' : ''}`,
        { method: 'DELETE' },
      );
    const state = db();
    if (
      state.exams.find((x) => x.id === id)?.status !==
      (confirmEnded ? 'ENDED' : 'DRAFT')
    )
      throw new Error('Trạng thái kỳ thi đã thay đổi. Hãy tải lại danh sách.');
    state.exams = state.exams.filter((x) => x.id !== id);
    delete state.selected[id];
    save(state);
  },
  async examQuestions(id: string) {
    if (mock) return db().selected[id] || [];
    const result = await apiFetch<{
      data: {
        questions: {
          points: number;
          question: { id: string };
        }[];
      };
    }>(`/api/v1/exams/${id}`);
    return result.data.questions.map(({ question, points }) => ({
      questionId: question.id,
      points,
    }));
  },
  async results(id: string): Promise<AttemptSummary[]> {
    if (!mock)
      return (
        await apiFetch<{ data: AttemptSummary[] }>(
          `/api/v1/exams/${id}/results?page=1&pageSize=50&sort=score:desc`,
        )
      ).data;
    return id === 'e-3'
      ? [
          {
            attemptId: 'a1',
            examId: id,
            user: {
              id: 'u1',
              name: 'Nguyễn Minh Anh',
              email: 'minhanh@example.edu',
            },
            status: 'SUBMITTED',
            startedAt: now(),
            submittedAt: now(),
            score: 9,
            maxScore: 10,
            answeredCount: 10,
            violationCount: 0,
          },
          {
            attemptId: 'a2',
            examId: id,
            user: {
              id: 'u2',
              name: 'Trần Gia Bảo',
              email: 'giabao@example.edu',
            },
            status: 'SUBMITTED',
            startedAt: now(),
            submittedAt: now(),
            score: 7.5,
            maxScore: 10,
            answeredCount: 9,
            violationCount: 1,
          },
          {
            attemptId: 'a3',
            examId: id,
            user: {
              id: 'u3',
              name: 'Lê Khánh Linh',
              email: 'khanhlinh@example.edu',
            },
            status: 'SUBMITTED',
            startedAt: now(),
            submittedAt: now(),
            score: 8,
            maxScore: 10,
            answeredCount: 10,
            violationCount: 0,
          },
        ]
      : [];
  },
  async stats(id: string): Promise<ExamStats> {
    if (!mock)
      return (await apiFetch<{ data: ExamStats }>(`/api/v1/exams/${id}/stats`))
        .data;
    const rows = await this.results(id);
    const scores = rows.map((x) => x.score || 0);
    const avg = scores.length
      ? scores.reduce((a, b) => a + b, 0) / scores.length
      : null;
    return {
      attemptCount: rows.length,
      submittedCount: rows.length,
      studentCount: rows.length,
      maxScore: 10,
      average: avg,
      median: avg,
      highest: scores.length ? Math.max(...scores) : null,
      lowest: scores.length ? Math.min(...scores) : null,
      distribution: Array.from({ length: 10 }, (_, i) => ({
        fromPercent: i * 10,
        toPercent: (i + 1) * 10,
        count: scores.filter((s) => s >= i && s < i + 1).length,
      })),
      questions: [],
      leaderboard: rows,
    };
  },
  async export(id: string, format: 'xlsx' | 'pdf') {
    if (!mock) {
      const base = import.meta.env.VITE_API_URL || '';
      const res = await fetch(
        `${base}/api/v1/exams/${id}/export?format=${format}`,
        { credentials: 'include' },
      );
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      return res.blob();
    }
    const rows = await this.results(id);
    return new Blob(
      [
        [
          'Tên,Email,Trạng thái,Điểm',
          '',
          ...rows.map(
            (x) =>
              `${x.user.name},${x.user.email},${x.status},${x.score ?? ''}`,
          ),
        ].join('\n'),
      ],
      { type: 'text/csv' },
    );
  },
};
