import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('admin login, accounts, filters, role confirmation and password change', async ({
  page,
}) => {
  const admin = {
    id: randomUUID(),
    role: 'ADMIN',
    name: 'Quản trị viên',
    email: 'admin@example.org',
    createdAt: new Date().toISOString(),
  };
  const student = {
    ...admin,
    id: randomUUID(),
    role: 'STUDENT',
    name: 'Nguyễn Minh',
    email: 'minh@example.org',
  };
  const users = [admin, student];
  let signedIn = false;
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    if (pathname.endsWith('/login')) signedIn = true;
    if (!signedIn)
      return route.fulfill({
        status: 401,
        json: { error: { code: 'AUTH_SESSION_EXPIRED' } },
      });
    if (pathname.includes('/auth/'))
      return route.fulfill({ json: { data: admin } });
    if (pathname.endsWith('/password')) {
      expect(req.postDataJSON()).toEqual({
        currentPassword: 'test-password',
        newPassword: 'new-password',
      });
      signedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (req.method() === 'POST') {
      const { email, name } = req.postDataJSON();
      const created = {
        ...admin,
        id: randomUUID(),
        name,
        email,
        role: 'TEACHER',
      };
      users.unshift(created);
      return route.fulfill({ status: 201, json: { data: created } });
    }
    if (req.method() === 'PATCH') {
      expect(pathname).toBe('/api/v1/admin/users/' + student.id + '/role');
      student.role = req.postDataJSON().role;
      return route.fulfill({ json: { data: student } });
    }
    const role = searchParams.get('role');
    const q = searchParams.get('q') ?? '';
    const data = users.filter(
      (u) => (!role || u.role === role) && u.email.includes(q),
    );
    const counts = Object.fromEntries(
      ['STUDENT', 'TEACHER', 'ADMIN'].map((r) => [
        r,
        users.filter((u) => u.role === r).length,
      ]),
    );
    return route.fulfill({
      json: {
        data,
        meta: { counts, total: data.length, page: 1, pageSize: 15 },
      },
    });
  });
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (label: string) => page.getByLabel(label, { exact: true });
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/login$/);
  await field('Email').fill(admin.email);
  await field('Mật khẩu').fill('test-password');
  await button('Đăng nhập').click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText('Được bảo vệ')).toBeVisible();
  await button('Cấp quyền giáo viên').click();
  await button('Xác nhận').click();
  await button('Thu hồi quyền').click();
  await button('Xác nhận').click();
  await expect(button('Cấp quyền giáo viên')).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await button('Tạo giáo viên').click();
  await field('Họ và tên').fill('Trần An');
  await field('Email').fill('an@example.org');
  await field('Mật khẩu').fill('teacher-password');
  await field('Xác nhận mật khẩu').fill('teacher-password');
  await button('Tạo tài khoản').click();
  await expect(page.getByText('Trần An')).toBeVisible();
  await page.getByRole('button', { name: /Giáo viên 1/i }).click();
  await expect(page.getByText('Nguyễn Minh')).toHaveCount(0);
  await field('Tìm theo tên hoặc email').fill('nobody');
  await expect(
    page.getByText('Không tìm thấy tài khoản phù hợp.'),
  ).toBeVisible();
  await button('Xóa bộ lọc').click();
  await expect(page.getByText('Nguyễn Minh')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await button('Đổi mật khẩu').click();
  await field('Mật khẩu hiện tại').fill('test-password');
  await field('Mật khẩu mới').fill('new-password');
  await field('Xác nhận mật khẩu').fill('new-password');
  await button('Lưu mật khẩu').click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText(/Đã đổi mật khẩu/)).toBeVisible();
});
