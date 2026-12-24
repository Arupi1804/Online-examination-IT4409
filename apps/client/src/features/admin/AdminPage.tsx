import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  KeyRound,
  LockKeyhole,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  BookOpen,
  X,
} from 'lucide-react';
import { useAuth } from '@/features/auth/useAuth';
import type { AuthUser } from '@/features/auth/auth-model';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/services/api';
import { AdminDialog, type Action } from './AdminDialog';
import { listUsers, adminError, type Filter } from './admin-service';

const roles = {
  ALL: { label: 'Tất cả', Icon: Users, color: 'bg-blue-50 text-blue-700' },
  TEACHER: {
    label: 'Giáo viên',
    Icon: BookOpen,
    color: 'bg-emerald-50 text-emerald-700',
  },
  STUDENT: {
    label: 'Thí sinh',
    Icon: GraduationCap,
    color: 'bg-sky-50 text-sky-700',
  },
  ADMIN: {
    label: 'Quản trị viên',
    Icon: ShieldCheck,
    color: 'bg-violet-50 text-violet-700',
  },
};
const date = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export default function AdminPage() {
  const { checking, sessionError, retrySession, user } = useAuth();
  if (checking)
    return <p className="p-8 text-center">Đang kiểm tra phiên đăng nhập…</p>;
  if (sessionError)
    return (
      <div className="space-y-4 p-8 text-center">
        <p role="alert">{sessionError}</p>
        <Button onClick={retrySession}>Thử lại</Button>
      </div>
    );
  if (user?.role !== 'ADMIN') return <Navigate to="/login" replace />;
  return <Dashboard admin={user} />;
}

function Dashboard({ admin }: { admin: AuthUser }) {
  const { logout, retrySession } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState('');
  const [logoutError, setLogoutError] = useState('');
  useEffect(() => {
    document.title = 'Quản lý tài khoản | Examflow';
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, error, refetch, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['admin', admin.id, q, role, page],
    queryFn: ({ signal }) => listUsers(q, role, page, signal),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
  });
  useEffect(() => {
    if (error instanceof ApiError && [401, 403].includes(error.status))
      retrySession();
  }, [error, retrySession]);
  const meta = data?.meta;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.pageSize)) : 1;
  useEffect(() => {
    if (meta && !isPlaceholderData && page > pages) setPage(pages);
  }, [meta, isPlaceholderData, page, pages]);

  function complete(message: string) {
    setAction(null);
    if (action?.kind === 'password') {
      retrySession();
      navigate('/login', { replace: true, state: { passwordChanged: true } });
      return;
    }
    setNotice(message);
    if (action?.kind === 'create') {
      setRole('ALL');
      setQ('');
      setSearch('');
      setPage(1);
    }
    void refetch();
  }
  return (
    <div className="min-h-svh">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-primary text-white">
              <GraduationCap />
            </div>
            <div>
              <b className="block">Examflow</b>
              <p className="text-xs text-muted-foreground">Quản trị hệ thống</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="mr-2 hidden max-w-56 truncate text-sm text-muted-foreground md:block">
              {admin.email}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAction({ kind: 'password' })}
            >
              <KeyRound />
              Đổi mật khẩu
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Đăng xuất"
              aria-label="Đăng xuất"
              onClick={() =>
                void logout().catch(() =>
                  setLogoutError('Đăng xuất thất bại. Hãy thử lại.'),
                )
              }
            >
              <LogOut />
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-7 sm:px-8 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Quản lý tài khoản
          </h1>
          <Button onClick={() => setAction({ kind: 'create' })}>
            <UserPlus />
            Tạo giáo viên
          </Button>
        </div>
        {logoutError && (
          <p role="alert" className="text-destructive">
            {logoutError}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(Object.keys(roles) as Filter[]).map((key) => {
            const { Icon, label, color } = roles[key];
            const count = meta
              ? key === 'ALL'
                ? Object.values(meta.counts).reduce((a, b) => a + b, 0)
                : meta.counts[key]
              : '–';
            return (
              <button
                key={key}
                aria-pressed={role === key}
                onClick={() => {
                  setPage(1);
                  setRole(key);
                }}
                className="flex items-center justify-between gap-1 rounded-2xl border bg-card p-3 text-left shadow-sm transition hover:border-primary/50 aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary sm:p-5"
              >
                <span>
                  <span className="block text-sm font-medium text-muted-foreground">
                    {label}
                  </span>
                  <b className="mt-1 block text-2xl tabular-nums">{count}</b>
                </span>
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-xl sm:size-11 ${color}`}
                >
                  <Icon size={20} />
                </span>
              </button>
            );
          })}
        </div>
        {notice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg bg-emerald-50 px-4 py-2 text-sm text-success"
          >
            <CheckCircle2 className="size-5 shrink-0" />
            <span className="break-all">{notice}</span>
            <Button
              className="ml-auto"
              variant="ghost"
              size="icon-sm"
              aria-label="Đóng thông báo"
              onClick={() => setNotice('')}
            >
              <X />
            </Button>
          </div>
        )}
        <section
          className="overflow-hidden rounded-2xl border bg-card shadow-sm"
          aria-label="Danh sách tài khoản"
        >
          <div className="flex items-center justify-between gap-3 p-4 sm:px-6">
            <div className="relative w-full max-w-md">
              <Search className="absolute left-3 top-3 size-5 text-muted-foreground" />
              <Input
                type="search"
                className="pl-10"
                aria-label="Tìm theo tên hoặc email"
                placeholder="Tìm theo tên hoặc email"
                value={search}
                maxLength={254}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Button
              variant="outline"
              size="icon"
              aria-label="Làm mới danh sách"
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              <RefreshCw className={isFetching ? 'animate-spin' : ''} />
            </Button>
          </div>
          {error ? (
            <div className="space-y-3 p-8 text-center">
              <p role="alert">{adminError(error)}</p>
              <Button variant="outline" onClick={() => void refetch()}>
                Thử lại
              </Button>
            </div>
          ) : !data ? (
            <p className="p-10 text-center">Đang tải tài khoản…</p>
          ) : !data.data.length ? (
            <div className="space-y-3 p-10 text-center">
              <p>Không tìm thấy tài khoản phù hợp.</p>
              <Button
                variant="link"
                onClick={() => {
                  setSearch('');
                  setRole('ALL');
                  setPage(1);
                }}
              >
                Xóa bộ lọc
              </Button>
            </div>
          ) : (
            <>
              <div className="hidden grid-cols-[2fr_1fr_1fr_1fr] gap-4 border-y bg-slate-50 px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground md:grid">
                <span>Tài khoản</span>
                <span>Vai trò</span>
                <span>Ngày tạo</span>
                <span className="text-right">Thao tác</span>
              </div>
              <ul className="divide-y" aria-busy={isFetching}>
                {data.data.map((user) => (
                  <li
                    key={user.id}
                    className="grid grid-cols-2 items-center gap-3 px-4 py-4 text-sm hover:bg-slate-50/70 md:grid-cols-[2fr_1fr_1fr_1fr] md:gap-4 md:px-6"
                  >
                    <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
                      <span
                        aria-hidden="true"
                        className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary font-semibold text-secondary-foreground"
                      >
                        {user.name.trim().slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <b className="font-semibold">{user.name}</b>
                        {user.id === admin.id && (
                          <span className="ml-2 text-xs text-primary">
                            (Bạn)
                          </span>
                        )}
                        <p className="text-muted-foreground">{user.email}</p>
                      </div>
                    </div>
                    <span
                      className={`w-fit rounded-full px-3 py-1 text-xs font-semibold ${roles[user.role].color}`}
                    >
                      {roles[user.role].label}
                    </span>
                    <time
                      className="text-right text-muted-foreground md:text-left"
                      dateTime={user.createdAt}
                    >
                      {date.format(new Date(user.createdAt))}
                    </time>
                    {user.role === 'ADMIN' ? (
                      <span className="col-span-2 flex items-center gap-2 text-xs text-muted-foreground md:col-span-1 md:justify-self-end">
                        <LockKeyhole size={14} />
                        Được bảo vệ
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        disabled={isPlaceholderData}
                        className="col-span-2 md:col-span-1 md:justify-self-end"
                        variant={
                          user.role === 'TEACHER' ? 'destructive' : 'secondary'
                        }
                        onClick={() => setAction({ kind: 'role', user })}
                      >
                        {user.role === 'TEACHER'
                          ? 'Thu hồi quyền'
                          : 'Cấp quyền giáo viên'}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {meta && !error && (
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground sm:px-6">
              <span>{meta.total} tài khoản</span>
              <div className="flex items-center gap-3">
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Trang trước"
                  disabled={page === 1 || isFetching}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft />
                </Button>
                Trang {page} / {pages}
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Trang sau"
                  disabled={page >= pages || isFetching}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronRight />
                </Button>
              </div>
            </footer>
          )}
        </section>
      </main>
      {action && (
        <AdminDialog
          action={action}
          cancel={() => setAction(null)}
          complete={complete}
          refreshSession={retrySession}
        />
      )}
    </div>
  );
}
