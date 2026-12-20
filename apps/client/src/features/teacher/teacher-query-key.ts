export function teacherQueryKey(teacherId: string) {
  return ['teacher', teacherId] as const;
}
