import type { DeadlineKind } from '../../../modules/analysis/index.ts';
import { deadlineKindLabels } from '../../presentation/labels.ts';
import type { WorkspaceEntry } from '../../workspace.ts';

type CalendarMoment = { readonly kind: DeadlineKind; readonly at: Date };

const momentsOf = (entry: WorkspaceEntry): readonly CalendarMoment[] => {
  const verifiedDeadlines = entry.report?.analysis.deadlines ?? [];
  if (verifiedDeadlines.length > 0) {
    return verifiedDeadlines.map((deadline) => ({ kind: deadline.kind, at: deadline.at }));
  }
  const fromNotice = entry.tender.applicationDeadline;
  return fromNotice === undefined ? [] : [{ kind: 'application_end', at: fromNotice }];
};

export const calendarDto = (entries: readonly WorkspaceEntry[], now: Date) => {
  const relevant = entries.filter((entry) => entry.verdict.kind === 'relevant');
  const events = relevant.flatMap((entry) =>
    momentsOf(entry).map((moment) => ({
      tenderId: entry.id,
      title: entry.tender.title,
      customer: entry.tender.customer.name,
      kind: moment.kind,
      label: deadlineKindLabels[moment.kind],
      at: moment.at.toISOString(),
      past: moment.at.getTime() <= now.getTime(),
      readiness: entry.readiness.state,
    })),
  );
  return { events: events.sort((left, right) => left.at.localeCompare(right.at)) };
};
