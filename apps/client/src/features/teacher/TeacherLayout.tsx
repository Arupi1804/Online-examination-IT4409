import { useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  BookOpen,
  ChartNoAxesCombined,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  Radio,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/useAuth';
import { getAuthErrorMessage } from '@/features/auth/auth-errors';
import { isAuthMock } from '@/features/auth/auth-service';

const nav = [
  { to: '/teacher', label: 'Tổng quan', icon: LayoutDashboard },
  { to: '/teacher/questions', label: 'Ngân hàng câu hỏi', icon: BookOpen },
  { to: '/teacher/exams', label: 'Kỳ thi', icon: ClipboardList },
  { to: '/teacher/room', label: 'Giám sát trực tiếp', icon: Radio },
  {
    to: '/teacher/results',
    label: 'Kết quả & thống kê',
    icon: ChartNoAxesCombined,
  },
];
export default function TeacherLayout() {
  const { user, checking, sessionError, retrySession, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const location = useLocation();
  if (checking)
    return (
      <div className="grid min-h-svh place-items-center text-sm text-slate-500">
        Đang kiểm tra phiên đăng nhập…
      </div>
    );
  if (sessionError)
    return (
      <div className="grid min-h-svh place-items-center p-6">
        <div className="space-y-4 rounded-2xl border bg-white p-7">
          <p role="alert">{sessionError}</p>
          <Button onClick={retrySession}>Thử lại</Button>
        </div>
      </div>
    );
  if (!user || user.role !== 'TEACHER') return <Navigate to="/login" replace />;
  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await logout();
    } catch (e) {
      setError(getAuthErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-h-svh bg-[#f5f7fb] text-slate-900">
      {isAuthMock && (
        <div className="bg-amber-50 px-4 py-1.5 text-center text-xs text-amber-800">
          Chế độ xem thử · Dữ liệu giáo viên mô phỏng
        </div>
      )}
      <div className="flex min-h-[calc(100svh-28px)]">
        <aside
          className={`${open ? 'fixed inset-0 z-20 flex w-72' : 'hidden'} flex-col border-r border-slate-200 bg-white p-5 md:sticky md:top-0 md:flex md:h-svh md:w-64 md:shrink-0`}
        >
          <div className="mb-10 flex items-center justify-between">
            <Link to="/teacher" className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-blue-600 text-white">
                <GraduationCap size={23} />
              </span>
              <span>
                <b className="block text-sm">Examflow</b>
                <small className="text-slate-500">Không gian giảng dạy</small>
              </span>
            </Link>
            <button
              className="md:hidden"
              onClick={() => setOpen(false)}
              aria-label="Đóng menu"
            >
              <X />
            </button>
          </div>
          <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-widest text-slate-400">
            Không gian làm việc
          </p>
          <nav className="space-y-1">
            {nav.map((item) => {
              const active =
                item.to === '/teacher'
                  ? location.pathname === '/teacher'
                  : location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setOpen(false)}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}
                >
                  <item.icon size={18} />
                  {item.label}
                  {item.to === '/teacher/room' && (
                    <i className="ml-auto size-2 rounded-full bg-emerald-500" />
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="mt-auto rounded-2xl bg-slate-50 p-4">
            <div className="flex items-center gap-3">
              <div className="grid size-9 place-items-center rounded-full bg-blue-100 text-sm font-semibold text-blue-700">
                {user.name.slice(0, 1)}
              </div>
              <div className="min-w-0">
                <b className="block truncate text-sm">{user.name}</b>
                <small className="text-slate-500">Giáo viên</small>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-4 w-full"
              onClick={signOut}
              disabled={busy}
            >
              <LogOut size={15} />
              {busy ? 'Đang đăng xuất…' : 'Đăng xuất'}
            </Button>
            {error && (
              <p role="alert" className="mt-2 text-xs text-red-600">
                {error}
              </p>
            )}
          </div>
        </aside>
        <main className="min-w-0 flex-1">
          <header className="sticky top-0 z-10 flex h-[68px] items-center justify-between border-b border-slate-200 bg-white/90 px-5 backdrop-blur md:px-9">
            <button
              className="rounded-lg p-2 hover:bg-slate-100 md:hidden"
              onClick={() => setOpen(true)}
              aria-label="Mở menu"
            >
              <Menu />
            </button>
            <div className="hidden text-sm text-slate-500 md:block">
              Thứ Hai,{' '}
              {new Intl.DateTimeFormat('vi-VN', {
                day: '2-digit',
                month: 'long',
                year: 'numeric',
              }).format(new Date())}
            </div>
            <div className="ml-auto flex items-center gap-3">
              <span className="relative size-2 rounded-full bg-emerald-500">
                <i className="absolute inset-0 animate-ping rounded-full bg-emerald-500 opacity-40" />
              </span>
              <span className="text-xs font-medium text-slate-600">
                Hệ thống hoạt động
              </span>
              <div className="grid size-9 place-items-center rounded-full bg-blue-100 text-sm font-semibold text-blue-700 md:ml-3">
                {user.name.slice(0, 1)}
              </div>
            </div>
          </header>
          <div className="mx-auto max-w-[1440px] p-5 md:p-9">
            <Outlet key={user.id} context={user.id} />
          </div>
        </main>
      </div>
    </div>
  );
}
