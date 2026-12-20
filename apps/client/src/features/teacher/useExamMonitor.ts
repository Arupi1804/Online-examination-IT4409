import { useEffect, useReducer, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { examSocketUrl } from '@/socket/namespace';
import {
  teacherService,
  type Exam,
  type StudentUpdate,
} from './teacher-service';
import { initialMonitorState, monitorReducer } from './monitor-state';
export function serverRemainingMs(
  endTime: string | null,
  offset: number,
  now = performance.now(),
) {
  return endTime ? Math.max(0, Date.parse(endTime) - (now + offset)) : 0;
}
export function useExamMonitor(exam: Exam | null) {
  const [state, dispatch] = useReducer(monitorReducer, initialMonitorState);
  const socketRef = useRef<Socket | null>(null);
  const roomId = exam?.id ?? null;
  const examStatus = exam?.status;
  const endTime = exam?.endTime ?? null;
  const canMonitor = examStatus !== undefined && examStatus !== 'DRAFT';
  useEffect(() => {
    dispatch({
      type: 'room:select',
      roomId,
      endTime,
      ended: examStatus === 'ENDED',
    });
  }, [roomId, endTime, examStatus]);

  useEffect(() => {
    if (
      !roomId ||
      !teacherService.isMock ||
      (examStatus !== 'SCHEDULED' && examStatus !== 'RUNNING')
    )
      return;
    const serverTime = new Date().toISOString();
    const sample: StudentUpdate[] = [
      {
        examId: roomId,
        attemptId: 'mock-attempt-01',
        userId: 'mock-student-01',
        name: 'Nguyễn Minh Anh',
        email: 'minhanh@example.edu',
        online: true,
        lastHeartbeat: serverTime,
        answeredCount: 6,
        violationCount: 1,
        lastViolation: 'TAB_BLUR',
        status: examStatus === 'RUNNING' ? 'IN_PROGRESS' : 'WAITING',
      },
      {
        examId: roomId,
        attemptId: 'mock-attempt-02',
        userId: 'mock-student-02',
        name: 'Trần Gia Bảo',
        email: 'giabao@example.edu',
        online: true,
        lastHeartbeat: serverTime,
        answeredCount: 4,
        violationCount: 0,
        lastViolation: null,
        status: examStatus === 'RUNNING' ? 'IN_PROGRESS' : 'WAITING',
      },
      {
        examId: roomId,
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
    dispatch({ type: 'connection', roomId, value: 'connected' });
    dispatch({
      type: 'state',
      roomId,
      students: sample,
      endTime,
      serverTime,
    });
    const timer = setInterval(() => {
      const at = new Date().toISOString();
      for (const s of sample)
        if (s.online && s.status === 'IN_PROGRESS')
          dispatch({
            type: 'student',
            roomId,
            value: {
              ...s,
              lastHeartbeat: at,
              answeredCount: Math.min(12, s.answeredCount + 1),
            },
          });
    }, 12000);
    return () => clearInterval(timer);
  }, [roomId, endTime, examStatus]);

  useEffect(() => {
    if (!roomId || !canMonitor || teacherService.isMock) return;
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
      dispatch({ type: 'connection', roomId, value: 'connecting' });
      socket
        .timeout(8000)
        .emit(
          'room:join',
          { examId: roomId },
          (err: Error | null, response: unknown) => {
            if (socketRef.current !== socket) return;
            if (err) {
              dispatch({
                type: 'error',
                roomId,
                value: 'Không thể đồng bộ phòng thi. Đang thử kết nối lại…',
              });
              return;
            }
            const ack = response as {
              ok?: boolean;
              error?: { code?: string };
              data?: {
                monitor?: StudentUpdate[];
                status?: string;
                endTime?: string | null;
                serverTime?: string;
              };
            };
            if (!ack?.ok) {
              dispatch({
                type: 'error',
                roomId,
                value: ack?.error?.code || 'Không thể vào phòng thi',
              });
              return;
            }
            dispatch({
              type: 'connection',
              roomId,
              value: 'connected',
            });
            dispatch({
              type: 'state',
              roomId,
              students: ack.data?.monitor || [],
              endTime: ack.data?.endTime ?? null,
              ended: ack.data?.status === 'ENDED',
              serverTime: ack.data?.serverTime,
            });
          },
        );
    };
    socket.on('connect', join);
    socket.on('disconnect', () =>
      dispatch({ type: 'connection', roomId, value: 'reconnecting' }),
    );
    socket.on('connect_error', () =>
      dispatch({ type: 'connection', roomId, value: 'reconnecting' }),
    );
    socket.on(
      'room:state',
      (p: {
        monitor?: StudentUpdate[];
        status?: string;
        endTime?: string | null;
        serverTime?: string;
      }) =>
        dispatch({
          type: 'state',
          roomId,
          students: p.monitor || [],
          endTime: p.endTime ?? null,
          ended: p.status === 'ENDED',
          serverTime: p.serverTime,
        }),
    );
    socket.on('monitor:student_update', (p: StudentUpdate) =>
      dispatch({ type: 'student', roomId, value: p }),
    );
    for (const event of ['timer:sync', 'exam:started', 'exam:extended'])
      socket.on(event, (p: { endTime?: string | null; serverTime?: string }) =>
        dispatch({
          type: 'clock',
          roomId,
          endTime: p.endTime || null,
          serverTime: p.serverTime,
        }),
      );
    socket.on(
      'exam:ended',
      (p: { endTime?: string | null; serverTime?: string }) => {
        dispatch({ type: 'ended', roomId });
        dispatch({
          type: 'clock',
          roomId,
          endTime: p.endTime || null,
          serverTime: p.serverTime,
        });
      },
    );
    socket.connect();
    return () => {
      socketRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [roomId, canMonitor]);
  function action(event: string, payload: object) {
    return new Promise<void>((resolve, reject) => {
      const socket = socketRef.current;
      if (!socket?.connected) {
        reject(new Error('Mất kết nối tới phòng thi'));
        return;
      }
      socket
        .timeout(event === 'exam:end' ? 155000 : 8000)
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
  const current = state.roomId === roomId ? state : initialMonitorState;
  return {
    ...current,
    synced: current.synchronized && current.connection === 'connected',
    students:
      current.synchronized || current.ended
        ? Object.values(current.students)
        : [],
    start: (examId: string) => {
      if (teacherService.isMock) {
        const endTime = new Date(
          Date.now() + (exam?.durationSec || 0) * 1000,
        ).toISOString();
        teacherService.mockStartExam(examId, endTime);
        dispatch({
          type: 'clock',
          roomId: exam!.id,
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
          roomId: exam!.id,
          endTime,
          serverTime: new Date().toISOString(),
        });
        return Promise.resolve();
      }
      return action('exam:extend', { examId, additionalSec });
    },
    end: async (examId: string, forceSubmitRemaining: boolean) => {
      if (teacherService.isMock) {
        teacherService.mockEndExam(examId);
        for (const student of Object.values(current.students)) {
          if (student.status === 'IN_PROGRESS')
            dispatch({
              type: 'student',
              roomId: examId,
              value: { ...student, status: 'FORCE_SUBMITTED' },
            });
        }
      } else {
        await action('exam:end', { examId, forceSubmitRemaining });
      }
      dispatch({ type: 'ended', roomId: examId });
    },
    forceSubmit: (attemptId: string) => {
      if (teacherService.isMock) {
        const student = state.students[attemptId];
        if (student)
          dispatch({
            type: 'student',
            roomId: exam!.id,
            value: { ...student, status: 'SUBMITTED' },
          });
        return Promise.resolve();
      }
      return action('attempt:force_submit', { attemptId });
    },
  };
}
