import { z } from 'zod';
import { AttemptStatus } from '@online-exam/shared';

export const ListResultsQuery = z.object({
  // Upper bound keeps (page - 1) * pageSize inside Prisma's Int for `skip`.
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z
    .enum(['score:desc', 'score:asc', 'submittedAt:asc', 'name:asc'])
    .default('score:desc'),
  status: AttemptStatus.optional(),
});
export type ListResultsQuery = z.infer<typeof ListResultsQuery>;

export const ExportQuery = z.object({ format: z.enum(['xlsx', 'pdf']) });
