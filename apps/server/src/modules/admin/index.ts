import { Router } from 'express';
import type { Prisma, PrismaClient } from '@prisma/client';
import { AuthRole, RegisterRequest } from '@online-exam/shared';
import { z } from 'zod';
import { HttpError } from '../../core/errors/http-error.js';
import { handle } from '../../core/http/error-handler.js';
import type { AuthSessions } from '../auth/session.js';
import { bcryptPasswords } from '../auth/services/password.js';

const passwords = bcryptPasswords();
const profile = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
} as const;
const account = RegisterRequest.extend({
  name: z.string().trim().min(1).max(100),
  password: RegisterRequest.shape.password.refine((value) => !!value.trim()),
}).strict();
const filters = z.object({
  q: z.string().trim().max(254).default(''),
  role: AuthRole.optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});
const changeRole = z.object({ role: z.enum(['STUDENT', 'TEACHER']) }).strict();
const changePassword = z
  .object({
    currentPassword: z.string().min(1).max(144),
    newPassword: account.shape.password,
  })
  .strict();
const pageSize = 15;

// Only the first admin is provisioned through environment variables.
// Never replace a password or promote an existing public registration.
export async function bootstrapAdmin(
  prisma: PrismaClient,
  email?: string,
  password?: string,
) {
  if (!email && !password) return;
  const existing = await prisma.user.findFirst({
    where: { role: 'ADMIN' },
    select: { id: true },
  });
  if (existing) return;
  const input = account.safeParse({
    email: email?.trim(),
    password,
    name: 'Quản trị viên',
  });
  if (!input.success) {
    console.error(
      'Admin not created. Check ADMIN_EMAIL and ADMIN_PASSWORD (8-72 characters).',
    );
    return;
  }
  const { name, email: address } = input.data;
  const result = await prisma.user.createMany({
    data: [
      {
        name,
        email: address,
        passwordHash: await passwords.hash(input.data.password),
        role: 'ADMIN',
      },
    ],
    skipDuplicates: true,
  });
  if (!result.count)
    console.error('Admin not created. ADMIN_EMAIL already in use.');
  else
    console.info(
      'Initial admin created. Remove ADMIN_EMAIL and ADMIN_PASSWORD.',
    );
}

export function createAdminRouter(
  prisma: PrismaClient,
  sessions: AuthSessions,
) {
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  }, sessions.requireRoles('ADMIN'));

  router.get(
    '/users',
    handle(async (req, res) => {
      const { q, role, page } = filters.parse(req.query);
      const where: Prisma.UserWhereInput = { role };
      if (q) {
        const contains = q.replace(/[\\%_]/g, '\\$&');
        where.OR = [
          { name: { contains, mode: 'insensitive' } },
          { email: { contains, mode: 'insensitive' } },
        ];
      }
      const totals = prisma.user.groupBy({ by: ['role'], _count: true });
      const [data, total, groups] = await prisma.$transaction([
        prisma.user.findMany({
          where,
          select: profile,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.user.count({ where }),
        totals,
      ]);
      const counts = { ADMIN: 0, TEACHER: 0, STUDENT: 0 };
      for (const group of groups)
        counts[AuthRole.parse(group.role)] = group._count;
      res.json({ data, meta: { page, pageSize, total, counts } });
    }),
  );

  router.post(
    '/users',
    handle(async (req, res) => {
      const { name, email, password } = account.parse(req.body);
      const passwordHash = await passwords.hash(password);
      const [user] = await prisma.user.createManyAndReturn({
        data: [{ name, email, passwordHash, role: 'TEACHER' }],
        skipDuplicates: true,
        select: profile,
      });
      if (!user)
        throw new HttpError(409, 'EMAIL_TAKEN', 'Email already registered');
      res.status(201).json({ data: user });
    }),
  );

  router.patch(
    '/users/:id/role',
    handle(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const { role } = changeRole.parse(req.body);
      const user = await prisma.$transaction(async (tx) => {
        const current = await tx.user.findUnique({
          where: { id },
          select: { role: true },
        });
        if (!current) throw new HttpError(404, 'NOT_FOUND', 'User not found');
        if (current.role === 'ADMIN')
          throw new HttpError(403, 'FORBIDDEN', 'Admin roles are protected');
        const result = await tx.user.updateMany({
          where: {
            id,
            role: role === 'STUDENT' ? 'TEACHER' : 'STUDENT',
            attempts: { none: { status: 'IN_PROGRESS' } },
            exams: { none: { status: 'RUNNING' } },
          },
          data: { role },
        });
        if (!result.count)
          throw new HttpError(
            409,
            'ROLE_CONFLICT',
            'Role already changed or exam in progress',
          );
        // Fail closed: roll back the role change if the old session cannot be removed.
        await sessions.revokeUser(id);
        return tx.user.findUniqueOrThrow({ where: { id }, select: profile });
      });
      res.json({ data: user });
    }),
  );

  router.patch(
    '/password',
    handle(async (req, res) => {
      const { currentPassword, newPassword } = changePassword.parse(req.body);
      const id = req.principal!.userId;
      const store = sessions.sessionStore;
      await store.consumeLimit(
        [`${store.keyPrefix}:rl:admin-password:${id}`],
        [5],
      );
      const admin = await prisma.user.findFirst({
        where: { id, role: 'ADMIN' },
        select: { passwordHash: true },
      });
      if (
        !admin ||
        !(await passwords.verify(currentPassword, admin.passwordHash))
      )
        throw new HttpError(400, 'WRONG_PASSWORD', 'Incorrect password');
      if (newPassword === currentPassword)
        throw new HttpError(400, 'PASSWORD_UNCHANGED', 'Choose a new password');
      const passwordHash = await passwords.hash(newPassword);
      await prisma.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({
          where: { id, role: 'ADMIN', passwordHash: admin.passwordHash },
          data: { passwordHash },
        });
        if (!updated.count)
          throw new HttpError(
            409,
            'PASSWORD_CHANGED',
            'Password already changed',
          );
        await sessions.revokeUser(id);
      });
      await sessions.logout(req, res);
      res.status(204).end();
    }),
  );
  return router;
}
