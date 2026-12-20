async function cleanStore(store, remove, disconnect) {
  const errors = [];
  for (const [step, run] of [
    ['delete', remove],
    ['disconnect', disconnect],
  ]) {
    try {
      await run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(new Error(`${store} ${step}: ${message}`, { cause: error }));
    }
  }
  return errors;
}

export async function cleanupLoadExam({
  redis,
  prisma,
  sessions,
  keyPrefix,
  examId,
  questionId,
  prefix,
  teacherId,
}) {
  const failures = await Promise.all([
    cleanStore(
      'Redis',
      async () => {
        if (!redis.isOpen) return;
        for (let i = 0; i < sessions.length; i += 200) {
          const keys = sessions
            .slice(i, i + 200)
            .flatMap(({ sid, userId }) => [
              `${keyPrefix}:sess:${sid}`,
              `${keyPrefix}:auth:user:${userId}:active_session`,
              `${keyPrefix}:rl:ws:${userId}:room_join`,
              `${keyPrefix}:rl:ws:${userId}:proctor_heartbeat`,
            ]);
          await redis.del(keys);
        }
        if (examId)
          await redis.del([
            `${keyPrefix}:exam:${examId}:runtime`,
            `${keyPrefix}:exam:${examId}:presence`,
            `${keyPrefix}:exam:${examId}:offline_notified`,
          ]);
      },
      async () => {
        if (redis.isOpen) await redis.quit();
      },
    ),
    cleanStore(
      'PostgreSQL',
      async () => {
        if (examId) {
          await prisma.proctorLog.deleteMany({
            where: { attempt: { examId } },
          });
          await prisma.answerSelectedOption.deleteMany({
            where: { answer: { examId } },
          });
          await prisma.answer.deleteMany({ where: { examId } });
          await prisma.attempt.deleteMany({ where: { examId } });
          await prisma.exam.delete({ where: { id: examId } });
        }
        if (questionId)
          await prisma.question.delete({ where: { id: questionId } });
        await prisma.user.deleteMany({
          where: { email: { startsWith: `${prefix}-` } },
        });
        if (teacherId)
          await prisma.user.deleteMany({ where: { id: teacherId } });
      },
      () => prisma.$disconnect(),
    ),
  ]);
  const errors = failures.flat();
  if (errors.length)
    throw new AggregateError(
      errors,
      errors.map((error) => error.message).join('\n'),
    );
}
