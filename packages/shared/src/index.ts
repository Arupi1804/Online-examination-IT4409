import { z } from 'zod';
import { AuthRole } from './auth.js';
export * from './auth.js';

export const Role = AuthRole;
export type Role = z.infer<typeof Role>;
export const QuestionType = z.enum(['SINGLE', 'MULTIPLE', 'TRUE_FALSE']);
export type QuestionType = z.infer<typeof QuestionType>;
export const QuestionInput = z
  .object({
    type: QuestionType,
    content: z.string().trim().min(1).max(5000),
    explanation: z.string().trim().max(5000).nullish(),
    options: z
      .array(
        z.object({
          content: z.string().trim().min(1).max(1000),
          isCorrect: z.boolean(),
        }),
      )
      .min(2)
      .max(6),
  })
  .superRefine((q, ctx) => {
    const correct = q.options.filter((o) => o.isCorrect).length;
    const valid =
      q.type === 'SINGLE'
        ? correct === 1
        : q.type === 'MULTIPLE'
          ? correct >= 1
          : q.options.length === 2 && correct === 1;
    if (!valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: `Invalid correct options for ${q.type}`,
      });
    }
  });
export type QuestionInput = z.infer<typeof QuestionInput>;
export const ExamStatus = z.enum(['DRAFT', 'SCHEDULED', 'RUNNING', 'ENDED']);
export const AttemptStatus = z.enum([
  'IN_PROGRESS',
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCE_SUBMITTED',
]);
export const RoomCode = z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/);
// Points are stored as NUMERIC(10, 2): reject more than two decimals.
const Points = z
  .number()
  .min(0.01, 'Points must be at least 0.01')
  .max(100)
  .refine((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-9, {
    message: 'At most two decimal places',
  });
export const ExamInput = z.object({
  title: z.string().trim().min(1).max(200),
  durationSec: z.number().int().min(60).max(14_400),
  shuffleQuestions: z.boolean().default(false),
  shuffleOptions: z.boolean().default(false),
  maxAttempts: z.number().int().min(1).max(10).default(1),
  questions: z
    .array(
      z.object({
        questionId: z
          .string()
          .uuid()
          .transform((id) => id.toLowerCase()),
        points: Points,
      }),
    )
    .max(200)
    .refine((qs) => new Set(qs.map((q) => q.questionId)).size === qs.length, {
      message: 'A question can appear only once',
    }),
});
export type ExamInput = z.infer<typeof ExamInput>;
// Lowercased before the duplicate check: UUIDs are case-insensitive.
export const SaveAnswerInput = z.object({
  selectedOptionIds: z
    .array(
      z
        .string()
        .uuid()
        .transform((id) => id.toLowerCase()),
    )
    .max(10)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'An option can be selected only once',
    }),
});
export type SaveAnswerInput = z.infer<typeof SaveAnswerInput>;
// Codes are shown uppercase; accept what a student types in either case.
export const JoinExamInput = z.object({
  roomCode: z
    .string()
    .trim()
    .transform((code) => code.toUpperCase())
    .pipe(RoomCode),
});
export const ViolationType = z.enum([
  'TAB_BLUR',
  'FULLSCREEN_EXIT',
  'COPY_PASTE',
  'DISCONNECT',
]);
export const ProctorViolationPayload = z.object({
  attemptId: z.string().uuid(),
  type: ViolationType,
  at: z.string().datetime(),
});
export type ProctorViolationPayload = z.infer<typeof ProctorViolationPayload>;
export const WS_NAMESPACE = '/exam';
export const WS = {
  ROOM_JOIN: 'room:join',
  ROOM_STATE: 'room:state',
  PARTICIPANT_JOINED: 'participant:joined',
  PARTICIPANT_LEFT: 'participant:left',
  EXAM_START: 'exam:start',
  EXAM_STARTED: 'exam:started',
  EXAM_END: 'exam:end',
  EXAM_EXTEND: 'exam:extend',
  EXAM_EXTENDED: 'exam:extended',
  EXAM_ENDED: 'exam:ended',
  TIMER_SYNC: 'timer:sync',
  ATTEMPT_REJOIN: 'attempt:rejoin',
  ATTEMPT_STATE: 'attempt:state',
  ATTEMPT_FORCE_SUBMIT: 'attempt:force_submit',
  ATTEMPT_SUBMITTED: 'attempt:submitted',
  PROCTOR_HEARTBEAT: 'proctor:heartbeat',
  PROCTOR_VIOLATION: 'proctor:violation',
  MONITOR_STUDENT_UPDATE: 'monitor:student_update',
  SESSION_REPLACED: 'session:replaced',
} as const;
export const ERROR_CODES = {
  AUTH_INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  AUTH_SESSION_EXPIRED: 'AUTH_SESSION_EXPIRED',
  AUTH_SESSION_REPLACED: 'AUTH_SESSION_REPLACED',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  FORBIDDEN: 'FORBIDDEN',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  QUESTION_IN_USE: 'QUESTION_IN_USE',
  EXAM_NOT_EDITABLE: 'EXAM_NOT_EDITABLE',
  EXAM_NOT_STARTED: 'EXAM_NOT_STARTED',
  EXAM_ENDED: 'EXAM_ENDED',
  ATTEMPT_NOT_SUBMITTED: 'ATTEMPT_NOT_SUBMITTED',
  ATTEMPT_ALREADY_SUBMITTED: 'ATTEMPT_ALREADY_SUBMITTED',
  ATTEMPT_LIMIT_REACHED: 'ATTEMPT_LIMIT_REACHED',
  SUBMIT_TOO_LATE: 'SUBMIT_TOO_LATE',
  NOT_FOUND: 'NOT_FOUND',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export interface ApiError {
  code: string;
  message: string;
  details?: { field: string; issue: string }[];
}
export interface ApiResponse<T> {
  data: T;
  meta?: { page: number; pageSize: number; total: number };
}
export type SocketAck<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };
