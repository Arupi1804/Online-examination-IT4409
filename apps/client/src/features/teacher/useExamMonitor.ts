import { useEffect, useReducer, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { examSocketUrl } from '@/socket/namespace';
import {
  teacherService,
  type Exam,
  type StudentUpdate,
} from './teacher-service';

type State = {
  connection: 'connecting' | 'connected' | 'reconnecting' | 'error';
  students: Record<string, StudentUpdate>;
  endTime: string | null;
  offset: number;
  error: string;
};
type Action =
  | { type: 'connection'; value: State['connection'] }
  | {
      type: 'state';
      students: StudentUpdate[];
      endTime: string | null;
      serverTime?: string;
    }
  | { type: 'student'; value: StudentUpdate }
  | { type: 'clock'; endTime: string | null; serverTime?: string }
  | { type: 'error'; value: string };
const initial: State = {
  connection: 'connecting',
  students: {},
  endTime: null,
  offset: 0,
  error: '',
};
function reducer(state: State, action: Action): State {
  if (action.type === 'connection')
    return { ...state, connection: action.value };
  if (action.type === 'error')
    return { ...state, error: action.value, connection: 'error' };
  if (action.type === 'state') {
    const students = { ...state.students };
    for (const s of action.students) students[s.attemptId] = s;
    return {
      ...state,
      students,
      endTime: action.endTime,
      offset: action.serverTime
        ? Date.parse(action.serverTime) - performance.now()
        : state.offset,
    };
  }
  if (action.type === 'student')
    return {
      ...state,
      students: { ...state.students, [action.value.attemptId]: action.value },
    };
  return {
    ...state,
    endTime: action.endTime,
    offset: action.serverTime
      ? Date.parse(action.serverTime) - performance.now()
      : state.offset,
  };
}
export function serverRemainingMs(
  endTime: string | null,
  offset: number,
  now = performance.now(),
) {
  return endTime ? Math.max(0, Date.parse(endTime) - (now + offset)) : 0;
}
export function useExamMonitor(exam: Exam | null) {
  const [state, dispatch] = useReducer(reducer, initial);
  const socketRef = useRef<Socket | null>(null);
  useEffect(() => {
    if (!exam || !['SCHEDULED', 'RUNNING'].includes(exam.status)) return;
    if (teacherService.isMock) {
      const serverTime = new Date().toISOString();
      const sample: StudentUpdate[] = [
        {
          examId: exam.id,
          attemptId: 'mock-attempt-01',
          userId: 'mock-student-01',
          name: 'Nguyễn Minh Anh',
          email: 'minhanh@example.edu',
          online: true,
          lastHeartbeat: serverTime,
          answeredCount: 6,
          violationCount: 1,
          lastViolation: 'TAB_BLUR',
          status: exam.status === 'RUNNING' ? 'IN_PROGRESS' : 'WAITING',
        },
        {
          examId: exam.id,
          attemptId: 'mock-attempt-02',
          userId: 'mock-student-02',
          name: 'Trần Gia Bảo',
          email: 'giabao@example.edu',
          online: true,
          lastHeartbeat: serverTime,
          answeredCount: 4,
          violationCount: 0,
          lastViolation: null,
          status: exam.status === 'RUNNING' ? 'IN_PROGRESS' : 'WAITING',
        },
        {
          examId: exam.id,
          attemptId: 'mock-attempt-03',
          userId: 'mock-student-03',
          name: 'Lê Khánh Linh',
          email: 'khanhlinh@example.edu',
          online: false,
          lastHeartbeat: serverTime,
          answeredCount: 8,
          violationCount: 2,
          lastViolation: 'FULLSCREEN_EXIT',
          status: 'IN_PROGRESS',
        },
      ];
      dispatch({ type: 'connection', value: 'connected' });
      dispatch({
        type: 'state',
        students: sample,
        endTime: exam.endTime,
        serverTime,
      });
      const timer = setInterval(() => {
        const at = new Date().toISOString();
        for (const s of sample)
          if (s.online && s.status === 'IN_PROGRESS')
            dispatch({
              type: 'student',
              value: {
                ...s,
                lastHeartbeat: at,
                answeredCount: Math.min(12, s.answeredCount + 1),
              },
            });
      }, 12000);
      return () => clearInterval(timer);
    }
    const socket = io(
      examSocketUrl(
        import.meta.env.VITE_REALTIME_URL ||
          import.meta.env.VITE_API_URL ||
          undefined,
      ),
      {
        autoConnect: false,
        withCredentials: true,
        forceNew: true,
        reconnectionDelayMax: 5000,
      },
    );
    socketRef.current = socket;
    const join = () => {
      dispatch({ type: 'connection', value: 'connecting' });
      socket
        .timeout(8000)
        .emit(
          'room:join',
          { examId: exam.id },
          (err: Error | null, response: unknown) => {
            if (err) {
              dispatch({
                type: 'error',
                value: 'Không thể đồng bộ phòng thi. Đang thử kết nối lại…',
              });
              return;
            }
            const ack = response as {
              ok?: boolean;
              error?: { code?: string };
              data?: {
                monitor?: StudentUpdate[];
                endTime?: string | null;
                serverTime?: string;
              };
            };
            if (!ack?.ok) {
              dispatch({
                type: 'error',
                value: ack?.error?.code || 'Không thể vào phòng thi',
              });
              return;
            }
            dispatch({ type: 'connection', value: 'connected' });
            dispatch({
              type: 'state',
              students: ack.data?.monitor || [],
              endTime: ack.data?.endTime || exam.endTime,
              serverTime: ack.data?.serverTime,
            });
          },
        );
    };
    socket.on('connect', join);
    socket.on('disconnect', () =>
      dispatch({ type: 'connection', value: 'reconnecting' }),
    );
    socket.on('connect_error', () =>
      dispatch({ type: 'connection', value: 'reconnecting' }),
    );
    socket.on(
      'room:state',
      (p: {
        monitor?: StudentUpdate[];
        endTime?: string | null;
        serverTime?: string;
      }) =>
        dispatch({
          type: 'state',
          students: p.monitor || [],
          endTime: p.endTime || exam.endTime,
          serverTime: p.serverTime,
        }),
    );
    socket.on('monitor:student_update', (p: StudentUpdate) =>
      dispatch({ type: 'student', value: p }),
    );
    for (const event of [
      'timer:sync',
      'exam:started',
      'exam:extended',
      'exam:ended',
    ])
      socket.on(event, (p: { endTime?: string | null; serverTime?: string }) =>
        dispatch({
          type: 'clock',
          endTime: p.endTime || null,
          serverTime: p.serverTime,
        }),
      );
    socket.connect();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [exam]);
  function action(event: string, payload: object) {
    return new Promise<void>((resolve, reject) => {
      const socket = socketRef.current;
      if (!socket?.connected) {
        reject(new Error('Mất kết nối tới phòng thi'));
        return;
      }
      socket
        .timeout(8000)
        .emit(event, payload, (err: Error | null, response: unknown) => {
          if (err) {
            reject(new Error('Máy chủ không phản hồi'));
            return;
          }
          const ack = response as { ok?: boolean; error?: { code?: string } };
          if (!ack?.ok) {
            reject(new Error(ack?.error?.code || 'Yêu cầu không thành công'));
            return;
          }
          resolve();
        });
    });
  }
  return {
    ...state,
    students: Object.values(state.students),
    start: (examId: string) => {
      if (teacherService.isMock) {
        const endTime = new Date(
          Date.now() + (exam?.durationSec || 0) * 1000,
        ).toISOString();
        teacherService.mockStartExam(examId, endTime);
        dispatch({
          type: 'clock',
          endTime,
          serverTime: new Date().toISOString(),
        });
        return Promise.resolve();
      }
      return action('exam:start', { examId });
    },
    extend: (examId: string, additionalSec: number) => {
      if (teacherService.isMock) {
        const endTime = new Date(
          (state.endTime ? Date.parse(state.endTime) : Date.now()) +
            additionalSec * 1000,
        ).toISOString();
        teacherService.mockExtendExam(examId, endTime);
        dispatch({
          type: 'clock',
          endTime,
          serverTime: new Date().toISOString(),
        });
        return Promise.resolve();
      }
      return action('exam:extend', { examId, additionalSec });
    },
    forceSubmit: (attemptId: string) => {
      if (teacherService.isMock) {
        const student = state.students[attemptId];
        if (student)
          dispatch({
            type: 'student',
            value: { ...student, status: 'SUBMITTED' },
          });
        return Promise.resolve();
      }
      return action('attempt:force_submit', { attemptId });
    },
  };
}
