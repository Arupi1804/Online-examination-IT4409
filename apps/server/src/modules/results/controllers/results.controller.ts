import { Router, type Request, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { ERROR_CODES } from '@online-exam/shared';
import { handle } from '../../../core/http/error-handler.js';
import { HttpError } from '../../../core/errors/http-error.js';
import { ExportQuery, ListResultsQuery } from '../dto/results.dto.js';
import { toPdf, toXlsx } from '../services/results-export.js';
import {
  getExamStats,
  listExamResults,
  loadExportRows,
} from '../services/results.service.js';

function examId(req: Request) {
  const id = z.string().uuid().safeParse(req.params.examId);
  if (!id.success) {
    throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Exam not found');
  }
  return id.data;
}

/**
 * Mounted on the API root (results, stats and export under /exams).
 * `requireTeacher` is `sessions.requireRoles('TEACHER')`; only the exam's
 * owner gets data.
 */
export function createResultsRouter(
  prisma: PrismaClient,
  requireTeacher: RequestHandler,
) {
  const router = Router();
  const ownerId = (req: Request) => req.principal!.id;

  router.get(
    '/exams/:examId/results',
    requireTeacher,
    handle(async (req, res) => {
      const id = examId(req);
      const query = ListResultsQuery.parse(req.query);
      res.json(await listExamResults(prisma, ownerId(req), id, query));
    }),
  );
  router.get(
    '/exams/:examId/stats',
    requireTeacher,
    handle(async (req, res) => {
      res.json({ data: await getExamStats(prisma, ownerId(req), examId(req)) });
    }),
  );
  router.get(
    '/exams/:examId/export',
    requireTeacher,
    handle(async (req, res) => {
      const id = examId(req);
      const { format } = ExportQuery.parse(req.query);
      const { exam, rows } = await loadExportRows(prisma, ownerId(req), id);
      const file =
        format === 'xlsx' ? await toXlsx(exam, rows) : await toPdf(exam, rows);
      // attachment() also sets Content-Type from the extension.
      res.attachment(`bang-diem-${exam.roomCode}.${format}`).send(file);
    }),
  );
  return router;
}
