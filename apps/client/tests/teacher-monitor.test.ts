import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  initialMonitorState,
  monitorReducer,
} from '../src/features/teacher/monitor-state.ts';
import type { StudentUpdate } from '../src/features/teacher/teacher-service.ts';

const roomA = 'c9ec68a2-0000-4000-8000-000000000001';
const roomB = 'c9ec68a2-0000-4000-8000-000000000002';
const student: StudentUpdate = {
  examId: roomA,
  attemptId: 'attempt-a',
  userId: 'student-a',
  online: true,
  lastHeartbeat: '2026-11-30T09:00:00.000Z',
  answeredCount: 2,
  violationCount: 0,
  lastViolation: null,
  status: 'IN_PROGRESS',
};

test('switching from a populated room to an empty room clears its roster until the new snapshot arrives', () => {
  let state = monitorReducer(initialMonitorState, {
    type: 'room:select',
    roomId: roomA,
    endTime: '2026-11-30T11:00:00.000Z',
  });
  state = monitorReducer(state, {
    type: 'connection',
    roomId: roomA,
    value: 'connected',
  });
  state = monitorReducer(state, {
    type: 'state',
    roomId: roomA,
    students: [student],
    endTime: '2026-11-30T10:00:00.000Z',
  });
  assert.deepEqual(Object.values(state.students), [student]);
  assert.equal(state.synchronized, true);

  state = monitorReducer(state, {
    type: 'room:select',
    roomId: roomB,
    endTime: '2026-11-30T11:00:00.000Z',
  });
  assert.deepEqual(state.students, {});
  assert.equal(state.synchronized, false);

  state = monitorReducer(state, {
    type: 'connection',
    roomId: roomB,
    value: 'connected',
  });
  assert.equal(state.synchronized, false);

  state = monitorReducer(state, {
    type: 'state',
    roomId: roomB,
    students: [],
    endTime: '2026-11-30T11:00:00.000Z',
    ended: true,
  });
  assert.deepEqual(state.students, {});
  assert.equal(state.synchronized, true);
  assert.equal(state.connection, 'connected');
  assert.equal(state.ended, true);

  state = monitorReducer(state, {
    type: 'state',
    roomId: roomB,
    students: [],
    endTime: '2026-11-30T11:00:00.000Z',
    ended: false,
  });
  assert.equal(state.ended, true);
});

test('uses an epoch-based fallback clock before the server room state arrives', () => {
  const endTime = new Date(Date.now() + 60_000).toISOString();
  const state = monitorReducer(initialMonitorState, {
    type: 'room:select',
    roomId: roomA,
    endTime,
  });
  const remaining = Date.parse(endTime) - (performance.now() + state.offset);

  assert.ok(remaining > 59_000 && remaining <= 60_000);
});

test('restores an ended exam from the room snapshot after reconnect missed exam:ended', () => {
  const submitted = { ...student, status: 'AUTO_SUBMITTED' as const };
  let state = monitorReducer(initialMonitorState, {
    type: 'room:select',
    roomId: roomA,
    endTime: '2026-11-30T10:00:00.000Z',
  });
  state = monitorReducer(state, {
    type: 'connection',
    roomId: roomA,
    value: 'reconnecting',
  });
  state = monitorReducer(state, {
    type: 'connection',
    roomId: roomA,
    value: 'connected',
  });
  state = monitorReducer(state, {
    type: 'state',
    roomId: roomA,
    students: [submitted],
    endTime: '2026-11-30T11:00:00.000Z',
    ended: true,
    serverTime: '2026-11-30T10:05:00.000Z',
  });

  assert.equal(state.synchronized, true);
  assert.equal(state.ended, true);
  assert.equal(state.connection, 'connected');
  assert.deepEqual(Object.values(state.students), [submitted]);

  state = monitorReducer(state, {
    type: 'room:select',
    roomId: roomA,
    endTime: '2026-11-30T11:00:00.000Z',
    ended: true,
  });
  assert.deepEqual(Object.values(state.students), [submitted]);

  state = monitorReducer(state, {
    type: 'state',
    roomId: roomA,
    students: [student],
    endTime: '2026-11-30T11:00:00.000Z',
    ended: false,
  });
  assert.deepEqual(Object.values(state.students), [submitted]);
});

test('late room A updates cannot repopulate the room B snapshot', () => {
  const state = monitorReducer(
    {
      ...initialMonitorState,
      roomId: roomB,
      synchronized: true,
      connection: 'connected',
    },
    { type: 'student', roomId: roomA, value: student },
  );
  assert.deepEqual(state.students, {});
});
