import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from '../../src/app.js';
import {
  bootstrapAdmin,
  createAdminRouter,
} from '../../src/modules/admin/index.js';
import {
  AuthSessions,
  AuthSessionStore,
  PrismaAuthRepository,
} from '../../src/modules/auth/index.js';
import { bcryptPasswords } from '../../src/modules/auth/services/password.js';
import type { AuthRedis } from '../../src/modules/auth/services/session-store.js';
import type { Role } from '@online-exam/shared';

describe.skipIf(!process.env.AUTH_DATABASE_URL)('Admin with PostgreSQL', () => {
  const schema = 'admin_test_' + randomUUID().replaceAll('-', '');
  const email = 'admin@example.org';
  const password = 'test-initial-password';
  const teacher = {
    email: 'teacher@example.org',
    name: 'Giáo viên',
    password: 'teacher-password',
  };
  let db: PrismaClient;
  let root: PrismaClient;
  let adminId: string;
  const sessions = new AuthSessions({
    store: new AuthSessionStore({} as AuthRedis, 'test'),
    secret: randomUUID(),
    clientOrigin: 'https://example.org',
    secureCookie: true,
  });
  const revoke = vi.spyOn(sessions, 'revokeUser').mockResolvedValue(undefined);
  const logout = vi.spyOn(sessions, 'logout').mockResolvedValue(undefined);
  vi.spyOn(sessions.sessionStore, 'consumeLimit').mockResolvedValue(undefined);
  const passwords = bcryptPasswords(4);
  function api(role?: Role) {
    const router = Router();
    router.use('/admin', createAdminRouter(db, sessions));
    return request(
      createApp('https://example.org', {
        apiRouter: router,
        sessionMiddleware: (req, _res, next) => {
          if (role)
            req.principal = { id: adminId, userId: adminId, role, sid: 'test' };
          next();
        },
      }),
    );
  }
  beforeAll(async () => {
    const url = new URL(process.env.AUTH_DATABASE_URL!);
    root = new PrismaClient({ datasources: { db: { url: url.href } } });
    const src = (url.searchParams.get('schema') ?? 'public').replaceAll(
      '"',
      '""',
    );
    await root.$executeRawUnsafe('CREATE SCHEMA ' + schema);
    for (const table of ['users', 'exams', 'attempts']) {
      await root.$executeRawUnsafe(
        `CREATE TABLE ${schema}.${table} (LIKE "${src}".${table} INCLUDING ALL)`,
      );
    }
    url.searchParams.set('schema', schema);
    db = new PrismaClient({ datasources: { db: { url: url.href } } });
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await db.attempt.deleteMany();
    await db.user.deleteMany();
    const admin = await db.user.create({
      data: {
        email,
        role: 'ADMIN',
        name: 'Admin',
        passwordHash: await passwords.hash(password),
      },
    });
    adminId = admin.id;
  });
  afterAll(async () => {
    await db?.$disconnect();
    if (root) {
      await root.$executeRawUnsafe(
        'DROP SCHEMA IF EXISTS ' + schema + ' CASCADE',
      );
      await root.$disconnect();
    }
  });

  it('only bootstraps once, never promotes a public account or resets a password', async () => {
    await db.user.deleteMany();
    await bootstrapAdmin(db);
    expect(await db.user.count()).toBe(0);
    await db.user.create({
      data: {
        email,
        role: 'STUDENT',
        name: 'Existing',
        passwordHash: 'original',
      },
    });
    await bootstrapAdmin(db, email, password);
    expect(await db.user.findFirst()).toMatchObject({
      role: 'STUDENT',
      passwordHash: 'original',
    });
    await bootstrapAdmin(db, 'Root@Example.org', password);
    await bootstrapAdmin(db, 'root@example.org', 'unexpected-password');
    await bootstrapAdmin(db, 'next@example.org', 'unexpected-password');
    const admins = await db.user.findMany({ where: { role: 'ADMIN' } });
    expect(admins).toHaveLength(1);
    expect(admins[0]?.email).toBe('root@example.org');
    expect(await passwords.verify(password, admins[0]!.passwordHash)).toBe(
      true,
    );
  });
  it.each([undefined, 'TEACHER', 'STUDENT'] as const)(
    'blocks %s on every endpoint',
    async (role) => {
      const client = api(role);
      const status = role ? 403 : 401;
      await client.get('/api/v1/admin/users').expect(status);
      await client.post('/api/v1/admin/users').send(teacher).expect(status);
      await client
        .patch('/api/v1/admin/users/' + adminId + '/role')
        .send({ role: 'TEACHER' })
        .expect(status);
      await client.patch('/api/v1/admin/password').send({}).expect(status);
    },
  );
  it('creates only teachers, filters by name and role and never leaks credentials', async () => {
    const client = api('ADMIN');
    await client
      .post('/api/v1/admin/users')
      .send({ ...teacher, role: 'ADMIN' })
      .expect(400);
    const created = await client
      .post('/api/v1/admin/users')
      .send(teacher)
      .expect(201);
    expect(created.body.data.role).toBe('TEACHER');
    expect(created.body.data).not.toHaveProperty('passwordHash');
    await client
      .post('/api/v1/admin/users')
      .send({ ...teacher, email: teacher.email.toUpperCase() })
      .expect(409);
    const account = await db.user.findUniqueOrThrow({
      where: { email: teacher.email },
    });
    expect(await passwords.verify(teacher.password, account.passwordHash)).toBe(
      true,
    );
    const res = await client
      .get('/api/v1/admin/users')
      .query({ q: 'viên', role: 'TEACHER' })
      .expect(200);
    expect(res.body.data).toEqual([created.body.data]);
    expect(res.body.meta).toMatchObject({
      total: 1,
      counts: { TEACHER: 1, STUDENT: 0, ADMIN: 1 },
    });
    await client.get('/api/v1/admin/users?page=0').expect(400);
  });
  it('protects admins, revokes sessions, blocks stale login and rolls back if revocation fails', async () => {
    const client = api('ADMIN');
    const change = (id: string, role: Role) =>
      client.patch('/api/v1/admin/users/' + id + '/role').send({ role });
    await change(adminId, 'STUDENT').expect(403);
    const repo = new PrismaAuthRepository(db);
    const student = await repo.createStudent({
      name: teacher.name,
      email: teacher.email,
      passwordHash: 'original',
    });
    const stale = await repo.findByEmail(student.email);
    await change(student.id, 'ADMIN').expect(400);
    await change(student.id, 'TEACHER').expect(200);
    expect(revoke).toHaveBeenCalledWith(student.id);
    await expect(
      repo.withCurrentCredentials(stale!, async () => {}),
    ).rejects.toMatchObject({ status: 401 });
    revoke.mockRejectedValueOnce(new Error('Redis unavailable'));
    await change(student.id, 'STUDENT').expect(500);
    expect((await repo.findById(student.id))?.role).toBe('TEACHER');
    await change(student.id, 'STUDENT').expect(200);
    await db.attempt.create({
      data: { userId: student.id, examId: randomUUID() },
    });
    await change(student.id, 'TEACHER').expect(409);
  });
  it('verifies the current password, replaces its hash and signs out', async () => {
    const client = api('ADMIN');
    const newPassword = 'new-test-password';
    const change = (currentPassword: string) =>
      client
        .patch('/api/v1/admin/password')
        .send({ currentPassword, newPassword });
    await change('wrong').expect(400);
    expect(revoke).not.toHaveBeenCalled();
    await change(password).expect(204);
    const user = await db.user.findUniqueOrThrow({ where: { id: adminId } });
    expect(await passwords.verify(newPassword, user.passwordHash)).toBe(true);
    expect(await passwords.verify(password, user.passwordHash)).toBe(false);
    expect(revoke).toHaveBeenCalledWith(adminId);
    expect(logout).toHaveBeenCalled();
  });
});
