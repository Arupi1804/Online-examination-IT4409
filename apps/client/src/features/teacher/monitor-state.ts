import type { StudentUpdate } from './teacher-service';

export type MonitorState = {
  roomId: string | null;
  synchronized: boolean;
  connection: 'connecting' | 'connected' | 'reconnecting' | 'error';
  students: Record<string, StudentUpdate>;
  endTime: string | null;
  ended: boolean;
  offset: number;
  error: string;
};

export type MonitorAction =
  | {
      type: 'room:select';
      roomId: string | null;
      endTime: string | null;
      ended?: boolean;
    }
  | {
      type: 'connection';
      roomId: string;
      value: MonitorState['connection'];
    }
  | {
      type: 'state';
      roomId: string;
      students: StudentUpdate[];
      endTime: string | null;
      ended?: boolean;
      serverTime?: string;
    }
  | { type: 'student'; roomId: string; value: StudentUpdate }
  | { type: 'ended'; roomId: string }
  | {
      type: 'clock';
      roomId: string;
      endTime: string | null;
      serverTime?: string;
    }
  | { type: 'error'; roomId: string; value: string };

export const initialMonitorState: MonitorState = {
  roomId: null,
  synchronized: false,
  connection: 'connecting',
  students: {},
  endTime: null,
  ended: false,
  offset: Date.now() - performance.now(),
  error: '',
};

function laterEndTime(current: string | null, incoming: string | null) {
  if (!incoming) return current;
  return current && Date.parse(current) > Date.parse(incoming)
    ? current
    : incoming;
}

export function monitorReducer(
  state: MonitorState,
  action: MonitorAction,
): MonitorState {
  if (action.type === 'room:select') {
    if (action.roomId === state.roomId)
      return {
        ...state,
        endTime: laterEndTime(state.endTime, action.endTime),
        ended: state.ended || action.ended === true,
      };
    return {
      ...initialMonitorState,
      roomId: action.roomId,
      endTime: action.endTime,
      ended: action.ended === true,
      offset: Date.now() - performance.now(),
    };
  }

  if (action.roomId !== state.roomId) return state;

  if (action.type === 'connection')
    return {
      ...state,
      connection: action.value,
      synchronized: action.value === 'connected' && state.synchronized,
    };

  if (action.type === 'error')
    return {
      ...state,
      error: action.value,
      connection: 'error',
      synchronized: false,
    };

  if (action.type === 'state') {
    if (state.ended && action.ended === false) return state;
    return {
      ...state,
      synchronized: true,
      students: Object.fromEntries(
        action.students.map((student) => [student.attemptId, student]),
      ),
      endTime: laterEndTime(state.endTime, action.endTime),
      ended: state.ended || action.ended === true,
      offset: action.serverTime
        ? Date.parse(action.serverTime) - performance.now()
        : state.offset,
    };
  }

  if (action.type === 'student') {
    if (!state.synchronized || action.value.examId !== state.roomId)
      return state;
    return {
      ...state,
      students: {
        ...state.students,
        [action.value.attemptId]: action.value,
      },
    };
  }

  if (action.type === 'ended') return { ...state, ended: true };

  return {
    ...state,
    endTime: action.endTime,
    offset: action.serverTime
      ? Date.parse(action.serverTime) - performance.now()
      : state.offset,
  };
}
