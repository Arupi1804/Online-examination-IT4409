import { z } from 'zod';
import { apiFetch, ApiError } from '@/services/api';
import { authProfileSchema } from '@/features/auth/auth-schema';
import type { AuthUser, RegisterInput } from '@/features/auth/auth-model';

const usersSchema = z.object({
  data: z.array(authProfileSchema.extend({ createdAt: z.string().datetime() })),
  meta: z.object({
    total: z.number(),
    page: z.number(),
    pageSize: z.number(),
    counts: z.object({
      TEACHER: z.number(),
      STUDENT: z.number(),
      ADMIN: z.number(),
    }),
  }),
});
export type Filter = AuthUser['role'] | 'ALL';
const base = '/api/v1/admin';

export async function listUsers(
  q: string,
  role: Filter,
  page: number,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ q, page: String(page) });
  if (role !== 'ALL') query.set('role', role);
  return usersSchema.parse(
    await apiFetch(base + '/users?' + query, { signal }),
  );
}

export function createTeacher(input: RegisterInput) {
  return apiFetch(base + '/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function setRole(id: string, role: 'STUDENT' | 'TEACHER') {
  return apiFetch(base + '/users/' + id + '/role', {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export function changePassword(currentPassword: string, newPassword: string) {
  return apiFetch<void>(base + '/password', {
    method: 'PATCH',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

const messages: Record<string, string> = {
  EMAIL_TAKEN: 'Email đã có tài khoản. Hãy tìm tài khoản đó để cấp quyền.',
  WRONG_PASSWORD: 'Mật khẩu hiện tại chưa đúng.',
  PASSWORD_UNCHANGED: 'Hãy chọn mật khẩu khác mật khẩu hiện tại.',
  PASSWORD_CHANGED: 'Mật khẩu đã thay đổi. Vui lòng đăng nhập lại.',
  ROLE_CONFLICT:
    'Vai trò đã thay đổi hoặc tài khoản đang tham gia kỳ thi. Hãy kiểm tra lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy tài khoản.',
  VALIDATION_FAILED: 'Thông tin chưa hợp lệ. Hãy kiểm tra lại các trường.',
  RATE_LIMITED: 'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau 15 phút.',
};

export function adminError(error: unknown) {
  if (error instanceof ApiError && error.code && messages[error.code])
    return messages[error.code]!;
  return 'Không thể hoàn tất yêu cầu. Hãy kiểm tra kết nối và thử lại.';
}
