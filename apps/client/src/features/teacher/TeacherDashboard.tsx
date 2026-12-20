import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
} from 'react-router-dom';
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  Check,
  CircleAlert,
  Clock3,
  FileSpreadsheet,
  Plus,
  Radio,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/services/api';
import {
  teacherService,
  type Exam,
  type ExamInput,
  type Question,
  type QuestionInput,
  type QuestionType,
} from './teacher-service';
import { teacherQueryKey } from './teacher-query-key';
import { serverRemainingMs, useExamMonitor } from './useExamMonitor';

const typeName: Record<QuestionType, string> = {
  SINGLE: 'Một đáp án',
  MULTIPLE: 'Nhiều đáp án',
  TRUE_FALSE: 'Đúng / Sai',
};
const statusName: Record<string, string> = {
  DRAFT: 'Bản nháp',
  SCHEDULED: 'Sẵn sàng',
  RUNNING: 'Đang diễn ra',
  ENDED: 'Đã kết thúc',
};
const statusClass: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-600',
  SCHEDULED: 'bg-blue-50 text-blue-700',
  RUNNING: 'bg-emerald-50 text-emerald-700',
  ENDED: 'bg-violet-50 text-violet-700',
};
function getTeacherError(error: unknown) {
  if (error instanceof ApiError) {
    const code = error.code;
    return code
      ? {
          VALIDATION_FAILED:
            'Dữ liệu chưa hợp lệ. Hãy kiểm tra các trường đã nhập.',
          QUESTION_IN_USE: 'Không thể sửa hoặc xóa câu hỏi đang được sử dụng.',
          EXAM_NOT_EDITABLE:
            'Kỳ thi này không còn ở trạng thái có thể chỉnh sửa.',
          FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
          NOT_FOUND: 'Không tìm thấy dữ liệu yêu cầu.',
        }[code] || `Thao tác chưa hoàn tất (${code}).`
      : 'Không thể kết nối tới máy chủ.';
  }
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi. Hãy thử lại.';
}
function Heading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[.15em] text-blue-600">
          Khu vực giáo viên
        </p>
        <h1 className="text-2xl font-bold tracking-tight md:text-[28px]">
          {title}
        </h1>
        <p className="mt-2 text-sm text-slate-500">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}
function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'blue',
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: typeof Users;
  tone?: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-slate-500">{label}</p>
          <p className="mt-3 text-3xl font-bold tracking-tight">{value}</p>
        </div>
        <span
          className={`grid size-10 place-items-center rounded-xl ${tone === 'green' ? 'bg-emerald-50 text-emerald-600' : tone === 'amber' ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'}`}
        >
          <Icon size={20} />
        </span>
      </div>
      <p className="mt-3 text-xs text-slate-500">{detail}</p>
    </div>
  );
}
function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-64 place-items-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <div>
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-slate-100 text-slate-500">
          <BookOpen />
        </div>
        <h3 className="font-semibold">{title}</h3>
        <p className="mt-1 text-sm text-slate-500">{description}</p>
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}
function QuestionForm({
  item,
  onClose,
  onSave,
}: {
  item?: Question;
  onClose: () => void;
  onSave: (input: QuestionInput) => void;
}) {
  const [type, setType] = useState<QuestionType>(item?.type || 'SINGLE');
  const [content, setContent] = useState(item?.content || '');
  const [explanation, setExplanation] = useState(item?.explanation || '');
  const [options, setOptions] = useState(
    item?.options.map((x) => ({ ...x })) || [
      { content: '', isCorrect: true },
      { content: '', isCorrect: false },
    ],
  );
  const [error, setError] = useState('');
  function changeType(next: QuestionType) {
    setType(next);
    if (next === 'TRUE_FALSE')
      setOptions([
        { content: 'Đúng', isCorrect: true },
        { content: 'Sai', isCorrect: false },
      ]);
    else if (type === 'TRUE_FALSE')
      setOptions([
        { content: '', isCorrect: true },
        { content: '', isCorrect: false },
      ]);
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const valid = options.filter((x) => x.content.trim());
    const correct = valid.filter((x) => x.isCorrect).length;
    if (
      !content.trim() ||
      content.length > 5000 ||
      valid.length < 2 ||
      valid.length > 6 ||
      correct === 0 ||
      (type === 'SINGLE' && correct !== 1) ||
      (type === 'TRUE_FALSE' && (valid.length !== 2 || correct !== 1))
    ) {
      setError(
        'Kiểm tra nội dung và đáp án: cần 2–6 đáp án, ít nhất một đáp án đúng; dạng một đáp án/đúng-sai chỉ có một đáp án đúng.',
      );
      return;
    }
    onSave({
      type,
      content: content.trim(),
      explanation: explanation.trim() || null,
      options: valid.map(({ content: c, isCorrect }) => ({
        content: c.trim(),
        isCorrect,
      })),
    });
  }
  return (
    <div
      className="fixed inset-0 z-30 grid place-items-center bg-slate-950/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={submit}
        className="max-h-[92svh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="mb-6 flex justify-between">
          <div>
            <h2 className="text-xl font-bold">
              {item ? 'Sửa câu hỏi' : 'Tạo câu hỏi mới'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Nhập nội dung và đánh dấu đáp án đúng.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng">
            <X />
          </button>
        </div>
        <label className="mb-2 block text-sm font-medium">Loại câu hỏi</label>
        <div className="mb-5 grid grid-cols-3 gap-2">
          {(['SINGLE', 'MULTIPLE', 'TRUE_FALSE'] as QuestionType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => changeType(t)}
              className={`rounded-xl border px-2 py-2.5 text-xs font-medium sm:text-sm ${type === t ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200'}`}
            >
              {typeName[t]}
            </button>
          ))}
        </div>
        <label className="mb-2 block text-sm font-medium">
          Nội dung câu hỏi
        </label>
        <textarea
          required
          maxLength={5000}
          rows={3}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className="mb-4 w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          placeholder="Nhập câu hỏi…"
        />
        <div className="mb-2 flex items-center justify-between">
          <label className="text-sm font-medium">Các phương án</label>
          <small className="text-slate-500">
            Chọn ô tròn bên cạnh đáp án đúng
          </small>
        </div>
        <div className="space-y-2">
          {options.map((option, i) => (
            <div key={i} className="flex items-center gap-2">
              <button
                type="button"
                disabled={type === 'TRUE_FALSE'}
                onClick={() =>
                  setOptions((o) =>
                    o.map((x, j) => ({
                      ...x,
                      isCorrect:
                        type === 'SINGLE'
                          ? i === j
                          : j === i
                            ? !x.isCorrect
                            : x.isCorrect,
                    })),
                  )
                }
                className={`grid size-5 shrink-0 place-items-center rounded-full border ${option.isCorrect ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300'}`}
                aria-label={`Đánh dấu phương án ${i + 1} đúng`}
              >
                {option.isCorrect && <Check size={12} />}
              </button>
              <input
                required
                disabled={type === 'TRUE_FALSE'}
                value={option.content}
                onChange={(e) =>
                  setOptions((o) =>
                    o.map((x, j) =>
                      j === i ? { ...x, content: e.target.value } : x,
                    ),
                  )
                }
                className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                placeholder={`Phương án ${i + 1}`}
              />
              {type !== 'TRUE_FALSE' && options.length > 2 && (
                <button
                  type="button"
                  onClick={() => setOptions((o) => o.filter((_, j) => i !== j))}
                  aria-label="Xóa phương án"
                >
                  <X size={17} />
                </button>
              )}
            </div>
          ))}
        </div>
        {type !== 'TRUE_FALSE' && options.length < 6 && (
          <button
            type="button"
            onClick={() =>
              setOptions((o) => [...o, { content: '', isCorrect: false }])
            }
            className="mt-2 text-sm font-medium text-blue-700"
          >
            + Thêm phương án
          </button>
        )}
        <label className="mb-2 mt-5 block text-sm font-medium">
          Giải thích{' '}
          <span className="font-normal text-slate-400">(không bắt buộc)</span>
        </label>
        <textarea
          rows={2}
          maxLength={5000}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          className="w-full rounded-xl border border-slate-200 p-3 text-sm"
          placeholder="Giải thích đáp án…"
        />
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit">Lưu câu hỏi</Button>
        </div>
      </form>
    </div>
  );
}

export default function TeacherDashboard() {
  const location = useLocation();
  const path = location.pathname;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const teacherId = useOutletContext<string>();
  const teacherKey = teacherQueryKey(teacherId);
  const questionsKey = [...teacherKey, 'questions'] as const;
  const examsKey = [...teacherKey, 'exams'] as const;
  const questionsQ = useQuery({
    queryKey: questionsKey,
    queryFn: () => teacherService.questions(),
  });
  const examsQ = useQuery({
    queryKey: examsKey,
    queryFn: () => teacherService.exams(),
  });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [modal, setModal] = useState<'question' | 'exam' | null>(null);
  const [editQ, setEditQ] = useState<Question | undefined>();
  const [editExam, setEditExam] = useState<
    (Exam & { selected: { questionId: string; points: number }[] }) | undefined
  >();
  const [ending, setEnding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Exam | null>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState('');
  const [selectedExamId, setSelectedExamId] = useState(
    () => new URLSearchParams(location.search).get('exam') || '',
  );
  const questions = useMemo(() => questionsQ.data ?? [], [questionsQ.data]);
  const exams = examsQ.data || [];
  const selectedExam = exams.find((x) => x.id === selectedExamId) || null;
  const monitor = useExamMonitor(path.includes('/room') ? selectedExam : null);
  const ended = monitor.ended || selectedExam?.status === 'ENDED';
  useEffect(() => {
    if (monitor.ended && selectedExam?.status !== 'ENDED')
      void qc.invalidateQueries({ queryKey: teacherQueryKey(teacherId) });
  }, [monitor.ended, qc, selectedExam?.status, teacherId]);
  const resultsQ = useQuery({
    queryKey: [...teacherKey, 'results', selectedExam?.id],
    queryFn: () => teacherService.results(selectedExam!.id),
    enabled: path.includes('/results') && !!selectedExam,
  });
  const statsQ = useQuery({
    queryKey: [...teacherKey, 'stats', selectedExam?.id],
    queryFn: () => teacherService.stats(selectedExam!.id),
    enabled: path.includes('/results') && !!selectedExam,
  });
  const mutation = useMutation({
    mutationFn: async (v: {
      kind: string;
      id?: string;
      data?: unknown;
      confirmEnded?: boolean;
    }) => {
      if (v.kind === 'question')
        return teacherService.saveQuestion(v.data as QuestionInput, v.id);
      if (v.kind === 'delete-question')
        return teacherService.deleteQuestion(v.id!);
      if (v.kind === 'exam')
        return teacherService.saveExam(v.data as ExamInput, v.id);
      if (v.kind === 'publish') return teacherService.publish(v.id!);
      if (v.kind === 'delete-exam')
        return teacherService.deleteExam(v.id!, v.confirmEnded);
    },
    onSuccess: async (_, v) => {
      if (v.kind === 'delete-exam') {
        if (selectedExamId === v.id) setSelectedExamId('');
        for (const key of ['results', 'stats'])
          qc.removeQueries({ queryKey: [...teacherKey, key, v.id] });
      }
      await qc.invalidateQueries({ queryKey: teacherKey });
      setModal(null);
      setEditQ(undefined);
      setNotice(
        v.kind === 'delete-exam' ? 'Đã xóa kỳ thi.' : 'Đã lưu thay đổi.',
      );
      setTimeout(() => setNotice(''), 3000);
    },
    onError: (error, v) => {
      if (
        v.kind === 'delete-exam' &&
        error instanceof ApiError &&
        error.code === 'EXAM_NOT_EDITABLE'
      ) {
        setNotice(
          'Không thể xóa. Trạng thái kỳ thi đã thay đổi hoặc còn bài chưa được xử lý.',
        );
        void qc.invalidateQueries({ queryKey: examsKey });
      } else setNotice(getTeacherError(error));
    },
  });
  const filteredQuestions = useMemo(
    () =>
      questions.filter(
        (x) =>
          (filter === 'ALL' || x.type === filter) &&
          x.content.toLowerCase().includes(search.toLowerCase()),
      ),
    [questions, filter, search],
  );
  const activeExams = exams.filter((x) => x.status === 'RUNNING').length;
  const students = monitor.students;
  const violationCount = students.reduce((n, s) => n + s.violationCount, 0);
  const [tick, setTick] = useState(performance.now());
  useEffect(() => {
    if (ended) return;
    const timer = setInterval(() => setTick(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [ended]);
  const activeCount = monitor.students.filter(
    (s) => s.status === 'IN_PROGRESS',
  ).length;
  async function endExam(exam: Exam) {
    const warning = activeCount
      ? 'Còn ' +
        activeCount +
        ' lượt đang làm. Tất cả bài đang làm sẽ bị buộc nộp và chỉ các đáp án đã lưu được chấm điểm.'
      : 'Hiện không còn lượt thi đang làm.';
    if (
      !confirm(
        'Kết thúc sớm kỳ thi “' +
          exam.title +
          '”?\n\n' +
          warning +
          '\nThí sinh không thể vào thi hoặc thi lại và có thể xem đáp án. Không thể hoàn tác.',
      )
    )
      return;
    setEnding(true);
    setNotice('');
    try {
      await monitor.end(exam.id, activeCount > 0);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      setNotice(
        code === 'ACTIVE_ATTEMPTS'
          ? 'Có thí sinh vừa vào thi. Hãy kiểm tra danh sách và xác nhận lại.'
          : code === 'INVALID_STATE'
            ? 'Kỳ thi đã hết giờ hoặc không còn diễn ra.'
            : code === 'FORBIDDEN'
              ? 'Bạn không có quyền kết thúc kỳ thi này.'
              : 'Chưa xác nhận được kết quả. Hãy tải lại phòng thi để kiểm tra.',
      );
      await qc.invalidateQueries({ queryKey: examsKey });
    } finally {
      setEnding(false);
    }
  }
  const remaining = ended
    ? 0
    : serverRemainingMs(
        monitor.endTime || selectedExam?.endTime || null,
        monitor.offset,
        tick,
      );
  const fmt = (ms: number) =>
    `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  const upload = async (file?: File) => {
    if (!file) return;
    try {
      const result = await teacherService.importQuestions(file);
      await qc.invalidateQueries({ queryKey: questionsKey });
      setNotice(`Đã nhập ${result.data.createdCount} câu hỏi.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Không thể nhập file.');
    }
  };
  const pageError =
    questionsQ.isError || examsQ.isError
      ? 'Failed to load data. Please retry.'
      : null;
  if (path === '/teacher/questions')
    return (
      <>
        <Heading
          title="Ngân hàng câu hỏi"
          subtitle="Tạo, tìm kiếm và quản lý câu hỏi cho các kỳ thi."
          action={
            <Button
              onClick={() => {
                setEditQ(undefined);
                setModal('question');
              }}
            >
              <Plus />
              Tạo câu hỏi
            </Button>
          }
        />
        {notice && (
          <div
            role="status"
            className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"
          >
            {notice}
          </div>
        )}
        {pageError && (
          <p role="alert" className="mb-3 text-sm text-red-600">
            {pageError}
          </p>
        )}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap gap-3 border-b p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search
                className="absolute left-3 top-2.5 text-slate-400"
                size={17}
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm"
                placeholder="Tìm nội dung câu hỏi…"
              />
            </div>
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-10 rounded-lg border border-slate-200 px-3 text-sm"
            >
              <option value="ALL">Tất cả loại</option>
              {Object.entries(typeName).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium hover:bg-slate-50">
              <FileSpreadsheet size={16} />
              Import Excel
              <input
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                onChange={(e) => void upload(e.target.files?.[0])}
              />
            </label>
          </div>
          {questionsQ.isLoading ? (
            <p className="p-10 text-center text-sm text-slate-500">
              Đang tải câu hỏi…
            </p>
          ) : filteredQuestions.length === 0 ? (
            <div className="p-4">
              <Empty
                title="Chưa có câu hỏi phù hợp"
                description="Thử đổi từ khóa hoặc tạo câu hỏi mới."
                action={
                  <Button onClick={() => setModal('question')}>
                    <Plus />
                    Tạo câu hỏi
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Nội dung</th>
                    <th className="px-4 py-3">Loại</th>
                    <th className="px-4 py-3">Đáp án</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3">Cập nhật</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredQuestions.map((q) => (
                    <tr key={q.id} className="hover:bg-slate-50/70">
                      <td className="max-w-md px-5 py-4 font-medium">
                        {q.content}
                      </td>
                      <td className="px-4 py-4">
                        <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-700">
                          {typeName[q.type]}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-slate-500">
                        {q.options.filter((x) => x.isCorrect).length} đúng /{' '}
                        {q.options.length} lựa chọn
                      </td>
                      <td className="px-4 py-4">
                        {q.inUse ? (
                          <span className="text-amber-700">
                            Đang được sử dụng
                          </span>
                        ) : (
                          <span className="text-emerald-700">Sẵn sàng</span>
                        )}
                      </td>
                      <td className="px-4 py-4 text-slate-500">
                        {new Intl.DateTimeFormat('vi-VN', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        }).format(new Date(q.updatedAt))}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex gap-2">
                          <button
                            disabled={q.inUse}
                            onClick={() => {
                              setEditQ(q);
                              setModal('question');
                            }}
                            className="text-blue-700 disabled:opacity-40"
                          >
                            Sửa
                          </button>
                          <button
                            disabled={q.inUse}
                            onClick={() => {
                              if (confirm('Xóa câu hỏi này?'))
                                mutation.mutate({
                                  kind: 'delete-question',
                                  id: q.id,
                                });
                            }}
                            className="text-red-600 disabled:opacity-40"
                          >
                            Xóa
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {modal === 'question' && (
          <QuestionForm
            item={editQ}
            onClose={() => setModal(null)}
            onSave={(data) =>
              mutation.mutate({ kind: 'question', id: editQ?.id, data })
            }
          />
        )}
      </>
    );
  if (path === '/teacher/exams' || modal === 'exam')
    return (
      <>
        <Heading
          title="Kỳ thi"
          subtitle="Tạo đề, mở phòng chờ và theo dõi trạng thái các kỳ thi."
          action={
            <Button onClick={() => setModal('exam')}>
              <Plus />
              Tạo kỳ thi
            </Button>
          }
        />
        {notice && (
          <p
            role="status"
            className={
              mutation.isError
                ? 'mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800'
                : 'mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800'
            }
          >
            {notice}
          </p>
        )}
        <dialog
          ref={deleteDialog}
          aria-labelledby="delete-exam-heading"
          onClose={() => setDeleteTarget(null)}
          className="m-auto w-full max-w-md rounded-2xl p-6 shadow-xl backdrop:bg-slate-950/50"
        >
          <h2 id="delete-exam-heading" className="text-lg font-semibold">
            Xóa vĩnh viễn kỳ thi?
          </h2>
          <p className="mt-3 break-words font-medium">
            {deleteTarget?.title} · {deleteTarget?.roomCode}
          </p>
          <p className="mt-3 text-sm text-slate-700">
            Toàn bộ bài làm, câu trả lời, điểm và nhật ký giám sát của kỳ thi sẽ
            bị xóa. Không thể khôi phục. Câu hỏi và đáp án gốc vẫn còn trong
            ngân hàng.
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => {
              if (!deleteTarget) return;
              deleteDialog.current?.close();
              setSelectedExamId(deleteTarget.id);
              navigate('/teacher/results?exam=' + deleteTarget.id);
            }}
          >
            Xem và xuất kết quả trước khi xóa
          </Button>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => deleteDialog.current?.close()}
            >
              Hủy
            </Button>
            <Button
              variant="destructive"
              disabled={mutation.isPending || !deleteTarget}
              onClick={() => {
                if (!deleteTarget) return;
                deleteDialog.current?.close();
                mutation.mutate({
                  kind: 'delete-exam',
                  id: deleteTarget.id,
                  confirmEnded: true,
                });
              }}
            >
              Xóa vĩnh viễn
            </Button>
          </div>
        </dialog>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {(['ALL', 'DRAFT', 'SCHEDULED', 'RUNNING'] as const).map((s, i) => (
            <Metric
              key={s}
              label={
                ['Tổng kỳ thi', 'Bản nháp', 'Sẵn sàng', 'Đang diễn ra'][i]!
              }
              value={
                s === 'ALL'
                  ? exams.length
                  : exams.filter((x) => x.status === s).length
              }
              detail={
                s === 'RUNNING'
                  ? 'Cần giám sát trực tiếp'
                  : 'Trong không gian của bạn'
              }
              icon={[ClipboardIcon, BookOpen, Clock3, Radio][i]!}
              tone={s === 'RUNNING' ? 'green' : 'blue'}
            />
          ))}
        </div>
        <div className="mt-6 space-y-3">
          {examsQ.isLoading ? (
            <p className="p-10 text-center text-sm text-slate-500">
              Đang tải kỳ thi…
            </p>
          ) : exams.length === 0 ? (
            <Empty
              title="Chưa có kỳ thi"
              description="Tạo kỳ thi đầu tiên từ ngân hàng câu hỏi."
              action={
                <Button onClick={() => setModal('exam')}>
                  <Plus />
                  Tạo kỳ thi
                </Button>
              }
            />
          ) : (
            exams.map((exam) => (
              <div
                key={exam.id}
                className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5"
              >
                <div className="grid size-11 place-items-center rounded-xl bg-blue-50 text-blue-700">
                  <ClipboardIcon />
                </div>
                <div className="min-w-[230px] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{exam.title}</h3>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusClass[exam.status]}`}
                    >
                      {statusName[exam.status]}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {exam.questionCount} câu <span className="mx-1.5">·</span>
                    {Math.round(exam.durationSec / 60)} phút{' '}
                    <span className="mx-1.5">·</span>Điểm tối đa{' '}
                    {exam.totalPoints}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-center">
                  <small className="block text-[10px] uppercase tracking-wider text-slate-500">
                    Mã phòng
                  </small>
                  <b className="font-mono tracking-widest">{exam.roomCode}</b>
                </div>
                <div className="flex gap-2">
                  {exam.status === 'DRAFT' && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            const selected = await teacherService.examQuestions(
                              exam.id,
                            );
                            setEditExam({ ...exam, selected });
                            setModal('exam');
                          } catch {
                            setNotice('Could not load exam details.');
                          }
                        }}
                      >
                        Sửa
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          mutation.mutate({ kind: 'publish', id: exam.id })
                        }
                      >
                        Công bố
                      </Button>
                    </>
                  )}
                  {exam.status === 'SCHEDULED' && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setSelectedExamId(exam.id);
                        navigate('/teacher/room?exam=' + exam.id);
                      }}
                    >
                      Mở phòng
                    </Button>
                  )}
                  {exam.status === 'RUNNING' && (
                    <Link to="/teacher/room">
                      <Button
                        size="sm"
                        onClick={() => setSelectedExamId(exam.id)}
                      >
                        <Radio />
                        Giám sát
                      </Button>
                    </Link>
                  )}
                  {exam.status === 'ENDED' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSelectedExamId(exam.id);
                        navigate('/teacher/results?exam=' + exam.id);
                      }}
                    >
                      Kết quả
                    </Button>
                  )}
                  {exam.status === 'ENDED' && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={mutation.isPending}
                      onClick={() => {
                        setDeleteTarget(exam);
                        deleteDialog.current?.showModal();
                      }}
                    >
                      Xóa kỳ thi
                    </Button>
                  )}
                  {exam.status === 'DRAFT' && (
                    <button
                      disabled={mutation.isPending}
                      onClick={() => {
                        if (confirm('Xóa bản nháp này?'))
                          mutation.mutate({ kind: 'delete-exam', id: exam.id });
                      }}
                      className="px-2 text-red-600"
                    >
                      Xóa
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
        {modal === 'exam' && (
          <ExamForm
            questions={questions}
            initial={editExam}
            onClose={() => {
              setModal(null);
              setEditExam(undefined);
            }}
            onSave={(data) =>
              mutation.mutate({ kind: 'exam', id: editExam?.id, data })
            }
          />
        )}
      </>
    );
  if (path === '/teacher/room')
    return (
      <>
        <Heading
          title="Phòng thi trực tiếp"
          subtitle="Theo dõi kết nối, tiến độ làm bài và các cảnh báo theo thời gian thực."
          action={
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                navigate(path + '?exam=' + e.target.value);
              }}
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="">Chọn kỳ thi</option>
              {exams.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          }
        />
        {!selectedExam ? (
          <Empty
            title="Chọn kỳ thi để giám sát"
            description="Phòng thi sẽ tự đồng bộ danh sách thí sinh khi kết nối."
          />
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold">{selectedExam.title}</h2>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs ${statusClass[ended ? 'ENDED' : selectedExam.status]}`}
                  >
                    {statusName[ended ? 'ENDED' : selectedExam.status]}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  Mã phòng{' '}
                  <b className="font-mono tracking-widest text-slate-800">
                    {selectedExam.roomCode}
                  </b>
                  {ended ? (
                    <> · Kỳ thi đã kết thúc</>
                  ) : (
                    <>
                      {' · '}
                      {monitor.connection === 'connected'
                        ? 'Đã đồng bộ trực tiếp'
                        : monitor.connection === 'reconnecting'
                          ? 'Đang kết nối lại…'
                          : monitor.connection === 'error'
                            ? 'Cần kiểm tra kết nối'
                            : 'Đang kết nối…'}
                    </>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="text-right">
                  <small className="block text-xs text-slate-500">
                    Thời gian còn lại
                  </small>
                  <b className="font-mono text-2xl">{fmt(remaining)}</b>
                </div>
                {!ended && selectedExam.status === 'SCHEDULED' && (
                  <Button
                    disabled={!monitor.synced}
                    onClick={() =>
                      monitor
                        .start(selectedExam.id)
                        .then(() =>
                          qc.invalidateQueries({
                            queryKey: examsKey,
                          }),
                        )
                        .catch((e) => setNotice(e.message))
                    }
                  >
                    Bắt đầu kỳ thi
                  </Button>
                )}
                {!ended && selectedExam.status === 'RUNNING' && (
                  <>
                    <Button
                      variant="outline"
                      disabled={!monitor.synced || ending}
                      onClick={() =>
                        monitor
                          .extend(selectedExam.id, 300)
                          .then(() => setNotice('Đã gia hạn thêm 5 phút.'))
                          .catch((e) => setNotice(e.message))
                      }
                    >
                      Gia hạn 5 phút
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={!monitor.synced || ending || remaining <= 0}
                      onClick={() => void endExam(selectedExam)}
                    >
                      {ending ? 'Đang kết thúc…' : 'Kết thúc kỳ thi'}
                    </Button>
                  </>
                )}
              </div>
            </div>
            {!ended &&
              monitor.synced &&
              selectedExam.status === 'RUNNING' &&
              activeCount === 0 && (
                <p className="mb-4 text-sm text-slate-600">
                  Không còn thí sinh đang làm bài. Bạn có thể kết thúc kỳ thi
                  sớm hoặc chờ thí sinh vào muộn hay thi lại.
                </p>
              )}
            {(monitor.error || notice) && (
              <div
                role="alert"
                className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800"
              >
                {monitor.error || notice}
              </div>
            )}
            <div className="mb-5 grid gap-4 sm:grid-cols-3">
              <Metric
                label="Thí sinh trong phòng"
                value={students.length}
                detail={
                  ended
                    ? 'Kỳ thi đã kết thúc'
                    : monitor.synchronized
                      ? 'Được đồng bộ qua room:state'
                      : 'Đang chờ room:state'
                }
                icon={Users}
              />
              <Metric
                label="Đang trực tuyến"
                value={students.filter((s) => s.online).length}
                detail="Cập nhật theo heartbeat"
                icon={Activity}
                tone="green"
              />
              <Metric
                label="Cảnh báo vi phạm"
                value={violationCount}
                detail="Tổng lượt được ghi nhận"
                icon={ShieldAlert}
                tone="amber"
              />
            </div>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="border-b p-5">
                <h3 className="font-semibold">Danh sách thí sinh</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Thông tin tên hiển thị khi server gửi trong event.
                </p>
              </div>
              {students.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  {ended
                    ? 'Kỳ thi đã kết thúc.'
                    : monitor.connection === 'connected'
                      ? 'Chưa có dữ liệu thí sinh trong phòng.'
                      : 'Đang chờ danh sách…'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-5 py-3">Thí sinh</th>
                        <th className="px-4 py-3">Kết nối</th>
                        <th className="px-4 py-3">Tiến độ</th>
                        <th className="px-4 py-3">Vi phạm</th>
                        <th className="px-4 py-3">Trạng thái</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {students.map((s) => (
                        <tr key={s.attemptId}>
                          <td className="px-5 py-4">
                            <b>
                              {s.name || `Thí sinh ${s.userId.slice(0, 8)}`}
                            </b>
                            <small className="block text-slate-500">
                              {s.email || s.userId}
                            </small>
                          </td>
                          <td className="px-4 py-4">
                            {s.online ? (
                              <span className="text-emerald-700">
                                ● Trực tuyến
                              </span>
                            ) : (
                              <span className="text-slate-500">
                                ○ Ngoại tuyến
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-4">
                            {s.answeredCount} câu đã trả lời
                          </td>
                          <td className="px-4 py-4">
                            {s.violationCount ? (
                              <span className="font-medium text-amber-700">
                                {s.violationCount} lần
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-4">{s.status}</td>
                          <td className="px-4 py-4">
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={
                                ended ||
                                !monitor.synced ||
                                ending ||
                                s.status !== 'IN_PROGRESS'
                              }
                              onClick={() => {
                                if (confirm('Buộc nộp bài cho thí sinh này?'))
                                  monitor
                                    .forceSubmit(s.attemptId)
                                    .then(() =>
                                      setNotice('Đã gửi yêu cầu buộc nộp bài.'),
                                    )
                                    .catch((e) => setNotice(e.message));
                              }}
                            >
                              Buộc nộp
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </>
    );
  if (path === '/teacher/results')
    return (
      <>
        <Heading
          title="Kết quả và thống kê"
          subtitle="Xem bảng điểm, phân bố điểm số và xuất báo cáo."
          action={
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                navigate(path + '?exam=' + e.target.value);
              }}
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="">Chọn kỳ thi</option>
              {exams
                .filter((e) => e.status === 'ENDED')
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
            </select>
          }
        />
        {!selectedExam ? (
          <Empty
            title="Chọn kỳ thi đã kết thúc"
            description="Chọn kỳ thi để xem thống kê và kết quả."
          />
        ) : statsQ.isLoading ? (
          <p>Đang tải thống kê…</p>
        ) : (
          statsQ.data && (
            <>
              <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Metric
                  label="Bài đã nộp"
                  value={statsQ.data.submittedCount}
                  detail={`${statsQ.data.studentCount} thí sinh`}
                  icon={Users}
                />
                <Metric
                  label="Điểm trung bình"
                  value={statsQ.data.average?.toFixed(2) ?? '—'}
                  detail={`Trên ${statsQ.data.maxScore} điểm`}
                  icon={ChartIcon}
                />
                <Metric
                  label="Điểm cao nhất"
                  value={statsQ.data.highest?.toFixed(2) ?? '—'}
                  detail={`Trung vị ${statsQ.data.median?.toFixed(2) ?? '—'}`}
                  icon={Check}
                  tone="green"
                />
                <Metric
                  label="Cần xem lại"
                  value={
                    statsQ.data.questions.filter((q) => q.correctRate < 0.4)
                      .length
                  }
                  detail="Câu có tỷ lệ đúng dưới 40%"
                  icon={CircleAlert}
                  tone="amber"
                />
              </div>
              <div className="mb-5 grid gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border bg-white p-5">
                  <h3 className="font-semibold">Phân bố điểm</h3>
                  <p className="mb-5 mt-1 text-sm text-slate-500">
                    Số bài nộp theo từng khoảng điểm
                  </p>
                  <div className="flex h-44 items-end gap-2">
                    {statsQ.data.distribution.map((bin, i) => (
                      <div
                        key={bin.fromPercent}
                        className="flex h-full flex-1 flex-col justify-end"
                      >
                        <small className="mb-1 text-center text-[10px] text-slate-500">
                          {bin.count || ''}
                        </small>
                        <div
                          className="mx-auto w-full max-w-10 rounded-t-md bg-blue-500"
                          style={{
                            height: `${Math.max(4, (bin.count / Math.max(1, ...statsQ.data!.distribution.map((x) => x.count))) * 100)}%`,
                          }}
                        />
                        <small className="mt-2 text-center text-[9px] text-slate-500">
                          {i}
                        </small>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-2xl border bg-white p-5">
                  <h3 className="font-semibold">Câu hỏi khó</h3>
                  <p className="mb-4 mt-1 text-sm text-slate-500">
                    Tỷ lệ trả lời đúng thấp nhất
                  </p>
                  {statsQ.data.questions.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-400">
                      Chưa có dữ liệu thống kê câu hỏi.
                    </p>
                  ) : (
                    statsQ.data.questions
                      .slice()
                      .sort((a, b) => a.correctRate - b.correctRate)
                      .slice(0, 5)
                      .map((q, i) => (
                        <div key={q.questionId} className="mb-4">
                          <div className="mb-1 flex justify-between gap-3 text-sm">
                            <span className="truncate">
                              {i + 1}. {q.content}
                            </span>
                            <b className="shrink-0">
                              {Math.round(q.correctRate * 100)}%
                            </b>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-amber-500"
                              style={{ width: `${q.correctRate * 100}%` }}
                            />
                          </div>
                        </div>
                      ))
                  )}
                </div>
              </div>
              <div className="overflow-hidden rounded-2xl border bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
                  <div>
                    <h3 className="font-semibold">
                      Bảng điểm · {selectedExam.title}
                    </h3>
                    <p className="mt-1 text-sm text-slate-500">
                      {resultsQ.data?.length || 0} bài làm
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {(['xlsx', 'pdf'] as const).map((format) => (
                      <Button
                        key={format}
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          teacherService
                            .export(selectedExam.id, format)
                            .then((blob) => {
                              const a = document.createElement('a');
                              a.href = URL.createObjectURL(blob);
                              a.download = `ket-qua-${selectedExam.roomCode}.${format}`;
                              a.click();
                              URL.revokeObjectURL(a.href);
                            })
                            .catch((e) => setNotice(e.message))
                        }
                      >
                        <ArrowDownToLine />
                        {format.toUpperCase()}
                      </Button>
                    ))}
                  </div>
                </div>
                {resultsQ.isLoading ? (
                  <p className="p-8 text-center">Đang tải bảng điểm…</p>
                ) : !resultsQ.data?.length ? (
                  <p className="p-8 text-center text-sm text-slate-500">
                    Chưa có bài nộp.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[650px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-5 py-3">Thí sinh</th>
                          <th className="px-4 py-3">Trạng thái</th>
                          <th className="px-4 py-3">Tiến độ</th>
                          <th className="px-4 py-3">Vi phạm</th>
                          <th className="px-4 py-3">Điểm</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {resultsQ.data.map((r) => (
                          <tr key={r.attemptId}>
                            <td className="px-5 py-4">
                              <b>{r.user.name}</b>
                              <small className="block text-slate-500">
                                {r.user.email}
                              </small>
                            </td>
                            <td className="px-4 py-4">{r.status}</td>
                            <td className="px-4 py-4">{r.answeredCount}</td>
                            <td className="px-4 py-4">{r.violationCount}</td>
                            <td className="px-4 py-4 font-semibold">
                              {r.score?.toFixed(2) ?? '—'} / {r.maxScore ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )
        )}
      </>
    );
  if (path === '/teacher/settings')
    return <Heading title="Cài đặt" subtitle="Cài đặt không gian giáo viên." />;
  return (
    <>
      <Heading
        title={`Chào ${new Intl.DateTimeFormat('vi-VN', { hour: '2-digit' }).format(new Date()).includes('PM') ? 'buổi chiều' : 'buổi sáng'}, ${'giáo viên'} 👋`}
        subtitle="Đây là tình hình lớp học và kỳ thi của bạn hôm nay."
        action={
          <Link to="/teacher/exams">
            <Button>
              <Plus />
              Tạo kỳ thi
            </Button>
          </Link>
        }
      />
      {notice && (
        <p role="status" className="mb-4 text-sm text-emerald-700">
          {notice}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Tổng kỳ thi"
          value={exams.length}
          detail="Trong không gian của bạn"
          icon={ClipboardIcon}
        />
        <Metric
          label="Đang diễn ra"
          value={activeExams}
          detail="Phòng thi cần giám sát"
          icon={Radio}
          tone="green"
        />
        <Metric
          label="Câu hỏi"
          value={questions.length}
          detail="Trong ngân hàng câu hỏi"
          icon={BookOpen}
        />
        <Metric
          label="Cảnh báo cần xem"
          value={violationCount}
          detail="Từ các phòng thi đang mở"
          icon={ShieldAlert}
          tone="amber"
        />
      </div>
      <div className="mt-8 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <section className="rounded-2xl border bg-white p-5">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h2 className="font-semibold">Kỳ thi gần đây</h2>
              <p className="mt-1 text-sm text-slate-500">
                Trạng thái hoạt động mới nhất
              </p>
            </div>
            <Link
              to="/teacher/exams"
              className="flex items-center gap-1 text-sm font-medium text-blue-700"
            >
              Tất cả <ArrowRight size={15} />
            </Link>
          </div>
          {examsQ.isLoading ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Đang tải kỳ thi…
            </p>
          ) : exams.length === 0 ? (
            <Empty
              title="Chưa có kỳ thi"
              description="Tạo kỳ thi đầu tiên để bắt đầu."
              action={
                <Link to="/teacher/exams">
                  <Button>
                    <Plus />
                    Tạo kỳ thi
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-3">
              {exams.slice(0, 4).map((e) => (
                <div
                  key={e.id}
                  className="flex items-center gap-3 rounded-xl border border-slate-100 p-3"
                >
                  <div className="grid size-10 place-items-center rounded-xl bg-blue-50 text-blue-700">
                    <ClipboardIcon />
                  </div>
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-sm">{e.title}</b>
                    <small className="text-slate-500">
                      {e.questionCount} câu · {Math.round(e.durationSec / 60)}{' '}
                      phút
                    </small>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs ${statusClass[e.status]}`}
                  >
                    {statusName[e.status]}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="rounded-2xl border bg-white p-5">
          <div className="mb-5">
            <h2 className="font-semibold">Lối tắt</h2>
            <p className="mt-1 text-sm text-slate-500">Tác vụ thường dùng</p>
          </div>
          <div className="space-y-3">
            <Link
              to="/teacher/questions"
              className="flex items-center gap-3 rounded-xl border p-4 hover:border-blue-200 hover:bg-blue-50/50"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-violet-50 text-violet-700">
                <BookOpen />
              </span>
              <span className="flex-1">
                <b className="block text-sm">Quản lý câu hỏi</b>
                <small className="text-slate-500">
                  Tạo, tìm và nhập file Excel
                </small>
              </span>
              <ArrowRight size={17} className="text-slate-400" />
            </Link>
            <Link
              to="/teacher/room"
              className="flex items-center gap-3 rounded-xl border p-4 hover:border-blue-200 hover:bg-blue-50/50"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                <Radio />
              </span>
              <span className="flex-1">
                <b className="block text-sm">Phòng thi trực tiếp</b>
                <small className="text-slate-500">
                  Theo dõi thí sinh theo thời gian thực
                </small>
              </span>
              <ArrowRight size={17} className="text-slate-400" />
            </Link>
            <Link
              to="/teacher/results"
              className="flex items-center gap-3 rounded-xl border p-4 hover:border-blue-200 hover:bg-blue-50/50"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-700">
                <ChartIcon />
              </span>
              <span className="flex-1">
                <b className="block text-sm">Kết quả & thống kê</b>
                <small className="text-slate-500">
                  Bảng điểm, phân bố, xuất báo cáo
                </small>
              </span>
              <ArrowRight size={17} className="text-slate-400" />
            </Link>
          </div>
        </section>
      </div>
    </>
  );
}
import {
  ClipboardList as ClipboardIcon,
  ChartNoAxesCombined as ChartIcon,
} from 'lucide-react';
function ExamForm({
  questions,
  initial,
  onClose,
  onSave,
}: {
  questions: Question[];
  initial?: Exam & { selected: { questionId: string; points: number }[] };
  onClose: () => void;
  onSave: (input: ExamInput) => void;
}) {
  const [title, setTitle] = useState(initial?.title || '');
  const [minutes, setMinutes] = useState(
    initial ? initial.durationSec / 60 : 30,
  );
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (initial?.selected || []).map((x) => [x.questionId, String(x.points)]),
    ),
  );
  const [shuffleQuestions, setShuffleQuestions] = useState(
    initial?.shuffleQuestions || false,
  );
  const [shuffleOptions, setShuffleOptions] = useState(
    initial?.shuffleOptions || false,
  );
  const [maxAttempts, setMaxAttempts] = useState(initial?.maxAttempts || 1);
  const [error, setError] = useState('');
  const total = Object.values(selected).reduce((a, b) => a + Number(b || 0), 0);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (
      !title.trim() ||
      minutes < 1 ||
      Object.keys(selected).length === 0 ||
      Number(total.toFixed(2)) < 0.01
    ) {
      setError(
        'Nhập tên kỳ thi, thời lượng và chọn ít nhất một câu có điểm hợp lệ.',
      );
      return;
    }
    onSave({
      title: title.trim(),
      durationSec: minutes * 60,
      shuffleQuestions,
      shuffleOptions,
      maxAttempts,
      questions: Object.entries(selected).map(([questionId, points]) => ({
        questionId,
        points: Number(Number(points).toFixed(2)),
      })),
    });
  }
  return (
    <div
      className="fixed inset-0 z-30 grid place-items-center bg-slate-950/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={submit}
        className="max-h-[92svh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="mb-5 flex justify-between">
          <div>
            <h2 className="text-xl font-bold">Tạo kỳ thi</h2>
            <p className="mt-1 text-sm text-slate-500">
              Chọn câu hỏi, sắp xếp thứ tự và phân bổ điểm.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng">
            <X />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
          <label className="text-sm font-medium">
            Tên kỳ thi
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
              className="mt-2 h-11 w-full rounded-lg border px-3 font-normal"
              placeholder="Ví dụ: Kiểm tra cuối chương"
            />
          </label>
          <label className="text-sm font-medium">
            Thời lượng (phút)
            <input
              type="number"
              min={1}
              max={240}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              required
              className="mt-2 h-11 w-full rounded-lg border px-3 font-normal"
            />
          </label>
        </div>
        <div className="my-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={shuffleQuestions}
              onChange={(e) => setShuffleQuestions(e.target.checked)}
            />
            Xáo trộn câu hỏi
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={shuffleOptions}
              onChange={(e) => setShuffleOptions(e.target.checked)}
            />
            Xáo trộn đáp án
          </label>
          <label className="flex items-center gap-2">
            Số lần làm{' '}
            <select
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              className="rounded border px-2 py-1"
            >
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i + 1}>{i + 1}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="mb-2 flex justify-between">
          <h3 className="text-sm font-semibold">
            Ngân hàng câu hỏi ({questions.length})
          </h3>
          <b className="text-sm">Tổng điểm: {total.toFixed(2)}</b>
        </div>
        <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl border p-2">
          {questions.map((q, i) => (
            <div
              key={q.id}
              className="flex items-center gap-3 rounded-lg p-2 hover:bg-slate-50"
            >
              <input
                aria-label={`Chọn câu ${i + 1}`}
                type="checkbox"
                checked={q.id in selected}
                onChange={(e) =>
                  setSelected((s) => {
                    const next = { ...s };
                    if (e.target.checked) next[q.id] = '1';
                    else delete next[q.id];
                    return next;
                  })
                }
              />
              <span className="grid size-7 place-items-center rounded-md bg-slate-100 text-xs font-semibold">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <b className="block truncate text-sm">{q.content}</b>
                <small className="text-slate-500">{typeName[q.type]}</small>
              </div>
              {q.id in selected && (
                <input
                  aria-label="Điểm câu hỏi"
                  type="number"
                  min="0.01"
                  max="100"
                  step="0.01"
                  value={selected[q.id]}
                  onChange={(e) =>
                    setSelected((s) => ({ ...s, [q.id]: e.target.value }))
                  }
                  className="w-24 rounded border px-2 py-1.5 text-sm"
                />
              )}
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" type="button" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit">Lưu bản nháp</Button>
        </div>
      </form>
    </div>
  );
}
