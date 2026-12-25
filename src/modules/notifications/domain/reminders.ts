export type ReminderTarget = {
  readonly procurementId: string;
  readonly title: string;
  readonly deadline: Date;
};

export type Reminder = {
  readonly procurementId: string;
  readonly title: string;
  readonly deadline: Date;
  readonly offsetHours: number;
  readonly idempotencyKey: string;
};

export type ReminderPlan = {
  readonly send: readonly Reminder[];
  readonly superseded: readonly string[];
};

const hourMs = 3_600_000;

export const reminderKey = (
  recipientId: string,
  { procurementId, deadline }: ReminderTarget,
  offsetHours: number,
): string => `reminder:${recipientId}:${procurementId}:${deadline.toISOString()}:${offsetHours}h`;

const dueOffsets = (
  target: ReminderTarget,
  offsetsHours: readonly number[],
  now: Date,
): readonly number[] => {
  const remaining = target.deadline.getTime() - now.getTime();
  if (remaining <= 0) {
    return [];
  }
  return offsetsHours
    .filter((offset) => remaining <= offset * hourMs)
    .sort((left, right) => left - right);
};

export const planReminders = (
  recipientId: string,
  targets: readonly ReminderTarget[],
  offsetsHours: readonly number[],
  alreadySent: ReadonlySet<string>,
  now: Date,
): ReminderPlan => {
  const send: Reminder[] = [];
  const superseded: string[] = [];
  for (const target of targets) {
    const pending = dueOffsets(target, offsetsHours, now)
      .map((offsetHours) => ({
        offsetHours,
        key: reminderKey(recipientId, target, offsetHours),
      }))
      .filter((entry) => !alreadySent.has(entry.key));
    const [closest, ...older] = pending;
    if (closest !== undefined) {
      send.push({ ...target, offsetHours: closest.offsetHours, idempotencyKey: closest.key });
      superseded.push(...older.map((entry) => entry.key));
    }
  }
  return { send, superseded };
};
