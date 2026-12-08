import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import multer from 'multer';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { ERROR_CODES, QuestionInput } from '@online-exam/shared';
import { handle } from '../../../core/http/error-handler.js';
import { HttpError } from '../../../core/errors/http-error.js';
import { ListQuestionsQuery } from '../dto/question.dto.js';
import { parseQuestionSheet } from '../services/question-import.js';
import {
  createQuestion,
  createQuestions,
  deleteQuestion,
  getQuestion,
  listQuestions,
  updateQuestion,
} from '../services/question.service.js';

function questionId(req: Request) {
  const id = z.string().uuid().safeParse(req.params.questionId);
  if (!id.success) {
    throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Question not found');
  }
  return id.data;
}

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMPORT_BYTES, files: 1 },
}).single('file');

// Upload problems (too big, wrong field, broken multipart body) are the
// client's: 400, not 500.
function receiveFile(req: Request, res: Response, next: NextFunction) {
  upload(req, res, (error: unknown) => {
    if (!error) return next();
    const issue =
      error instanceof multer.MulterError
        ? error.code === 'LIMIT_FILE_SIZE'
          ? 'File must be at most 2 MB'
          : `Upload one file in the "file" field (${error.code})`
        : 'Malformed multipart body';
    next(
      new HttpError(400, ERROR_CODES.VALIDATION_FAILED, 'Invalid upload', [
        { field: 'file', issue },
      ]),
    );
  });
}

/** Mounted at /questions; `requireTeacher` is `sessions.requireRoles('TEACHER')`. */
export function createQuestionsRouter(
  prisma: PrismaClient,
  requireTeacher: RequestHandler,
) {
  const router = Router();
  router.use(requireTeacher);
  const ownerId = (req: Request) => req.principal!.id;

  router.get(
    '/',
    handle(async (req, res) => {
      const query = ListQuestionsQuery.parse(req.query);
      res.json(await listQuestions(prisma, ownerId(req), query));
    }),
  );
  router.post(
    '/',
    handle(async (req, res) => {
      const input = QuestionInput.parse(req.body);
      res
        .status(201)
        .json({ data: await createQuestion(prisma, ownerId(req), input) });
    }),
  );
  router.post(
    '/import',
    receiveFile,
    handle(async (req, res) => {
      if (!req.file) {
        throw new HttpError(400, ERROR_CODES.VALIDATION_FAILED, 'No file', [
          { field: 'file', issue: 'An .xlsx file is required' },
        ]);
      }
      const inputs = await parseQuestionSheet(req.file.buffer);
      const questionIds = await createQuestions(prisma, ownerId(req), inputs);
      res
        .status(201)
        .json({ data: { createdCount: questionIds.length, questionIds } });
    }),
  );
  router.get(
    '/:questionId',
    handle(async (req, res) => {
      res.json({
        data: await getQuestion(prisma, ownerId(req), questionId(req)),
      });
    }),
  );
  router.put(
    '/:questionId',
    handle(async (req, res) => {
      const id = questionId(req);
      const input = QuestionInput.parse(req.body);
      res.json({
        data: await updateQuestion(prisma, ownerId(req), id, input),
      });
    }),
  );
  router.delete(
    '/:questionId',
    handle(async (req, res) => {
      await deleteQuestion(prisma, ownerId(req), questionId(req));
      res.status(204).end();
    }),
  );
  return router;
}
