import type { DeadlineKind } from '../../../modules/analysis/index.ts';
import type { WorkspaceEntry } from '../../feed/feed.ts';
import { deadlineKindLabels } from '../../presentation/labels.ts';

type Moment = { readonly kind: DeadlineKind; readonly at: Date };
type CalendarEvent = Moment & { readonly entry: WorkspaceEntry };

const pastDaysShown = 7;
const maxEvents = 500;
const dayMs = 24 * 3_600_000;

const momentsOf = ({ analysis, tender }: WorkspaceEntry): readonly Moment[] => {
  const verifiedDeadlines = analysis?.report.analysis.deadlines ?? [];
  if (verifiedDeadlines.length > 0) {
    return verifiedDeadlines.map((deadline) => ({ kind: deadline.kind, at: deadline.at }));
  }
  const fromNotice = tender.applicationDeadline;
  return fromNotice === undefined ? [] : [{ kind: 'application_end', at: fromNotice }];
};

const eventDto = ({ entry, kind, at }: CalendarEvent, now: Date) => ({
  tenderId: entry.id,
  title: entry.tender.title,
  customer: entry.tender.customer.name,
  kind,
  label: deadlineKindLabels[kind],
  at: at.toISOString(),
  past: at.getTime() <= now.getTime(),
  readiness: entry.readiness.state,
});

export const calendarDto = (relevant: readonly WorkspaceEntry[], now: Date) => {
  const since = now.getTime() - pastDaysShown * dayMs;
  const events = relevant
    .flatMap((entry) => momentsOf(entry).map((moment): CalendarEvent => ({ ...moment, entry })))
    .filter((event) => event.at.getTime() >= since)
    .sort((left, right) => left.at.getTime() - right.at.getTime());
  return {
    total: events.length,
    events: events.slice(0, maxEvents).map((event) => eventDto(event, now)),
  };
};
