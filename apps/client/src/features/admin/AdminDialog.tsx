import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { PasswordField } from '@/features/auth/PasswordField';
import type { AuthUser } from '@/features/auth/auth-model';
import { ApiError } from '@/services/api';
import {
  adminError,
  changePassword,
  createTeacher,
  setRole,
} from './admin-service';

export type Action =
  | { kind: 'create' }
  | { kind: 'password' }
  | { kind: 'role'; user: AuthUser };

export function AdminDialog({
  action,
  cancel,
  complete,
  refreshSession,
}: {
  action: Action;
  cancel: () => void;
  complete: (message: string) => void;
  refreshSession: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const promote = action.kind === 'role' && action.user.role === 'STUDENT';
  const title =
    action.kind === 'create'
      ? 'Tạo tài khoản giáo viên'
      : action.kind === 'password'
        ? 'Đổi mật khẩu'
        : promote
          ? 'Cấp quyền giáo viên'
          : 'Thu hồi quyền giáo viên';
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    const password = field('password');
    if (action.kind !== 'role') {
      if (
        !password.trim() ||
        [...password].length < 8 ||
        [...password].length > 72
      )
        return setError(
          'Mật khẩu cần từ 8 đến 72 ký tự và không được chỉ chứa khoảng trắng.',
        );
      if (password !== field('confirm'))
        return setError('Mật khẩu xác nhận chưa khớp.');
    }
    setBusy(true);
    setError('');
    try {
      if (action.kind === 'password') {
        await changePassword(field('currentPassword'), password);
        complete('Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.');
      } else if (action.kind === 'create') {
        const email = field('email').trim();
        await createTeacher({ email, name: field('name').trim(), password });
        complete('Đã tạo tài khoản giáo viên cho ' + email + '.');
      } else {
        await setRole(action.user.id, promote ? 'TEACHER' : 'STUDENT');
        complete(
          (promote
            ? 'Đã cấp quyền giáo viên cho '
            : 'Đã thu hồi quyền giáo viên của ') +
            action.user.email +
            '.',
        );
      }
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) refreshSession();
      else setError(adminError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      aria-labelledby="admin-dialog-title"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-card p-6 text-foreground shadow-xl backdrop:bg-slate-950/45"
    >
      <div className="mb-5 flex items-center justify-between gap-2">
        <h2
          id="admin-dialog-title"
          className="text-xl font-semibold tracking-tight"
        >
          {title}
        </h2>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Đóng"
          onClick={cancel}
          disabled={busy}
        >
          <X />
        </Button>
      </div>
      <form onSubmit={submit} className="space-y-4">
        {action.kind === 'role' ? (
          <div className="space-y-4 text-sm leading-6">
            <div className="rounded-xl bg-muted p-4 [overflow-wrap:anywhere]">
              <b>{action.user.name}</b>
              <p>{action.user.email}</p>
            </div>
            <p>
              {promote
                ? 'Tài khoản sẽ chuyển từ thí sinh sang giáo viên và có thể tạo, quản lý kỳ thi.'
                : 'Tài khoản sẽ chuyển về thí sinh và mất quyền quản lý kỳ thi. Dữ liệu đã tạo vẫn được giữ lại.'}{' '}
              Người dùng cần đăng nhập lại.
            </p>
          </div>
        ) : (
          <>
            {action.kind === 'create' ? (
              <>
                <FormField
                  label="Họ và tên"
                  id="name"
                  name="name"
                  autoComplete="off"
                  required
                  maxLength={100}
                />
                <FormField
                  label="Email"
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="off"
                  required
                  maxLength={254}
                />
              </>
            ) : (
              <PasswordField
                label="Mật khẩu hiện tại"
                id="currentPassword"
                name="currentPassword"
                autoComplete="current-password"
                required
              />
            )}
            <PasswordField
              label={action.kind === 'create' ? 'Mật khẩu' : 'Mật khẩu mới'}
              id="password"
              name="password"
              hint="Từ 8 đến 72 ký tự."
              autoComplete="new-password"
              required
            />
            <PasswordField
              label="Xác nhận mật khẩu"
              id="confirm"
              name="confirm"
              autoComplete="new-password"
              required
            />
            {action.kind === 'password' && (
              <p className="text-sm text-muted-foreground">
                Bạn sẽ cần đăng nhập lại sau khi đổi mật khẩu.
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={cancel}
            disabled={busy}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            variant={
              action.kind === 'role' && !promote ? 'destructive' : 'default'
            }
            disabled={busy}
          >
            {busy
              ? 'Đang lưu…'
              : action.kind === 'create'
                ? 'Tạo tài khoản'
                : action.kind === 'role'
                  ? 'Xác nhận'
                  : 'Lưu mật khẩu'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
