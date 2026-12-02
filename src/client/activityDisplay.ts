import type { PreviewSlot } from '../shared/scheduler.js';
import type { Activity, ActivityEvent } from '../shared/types.js';

const OVERDUE_THRESHOLD_MINUTES = 30;

export type DueState =
  | {
      kind: 'due-now';
      clock: string;
      dayLabel: string | null;
      relativeText: string;
    }
  | {
      kind: 'overdue';
      clock: string;
      dayLabel: string | null;
      relativeText: string;
      overdueMinutes: number;
    }
  | {
      kind: 'upcoming';
      clock: string;
      dayLabel: string | null;
      relativeText: string;
    };

export interface PreviewDayGroup {
  dayLabel: string;
  slots: Array<{
    iso: string;
    clock: string;
    silenced: boolean;
  }>;
}

export function formatClock(dateOrIso: Date | string, timezone: string): string {
  const date = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

function getCalendarDayKey(date: Date, timezone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  let year = 0;
  let month = 1;
  let day = 1;
  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    if (part.type === 'month') month = Number(part.value);
    if (part.type === 'day') day = Number(part.value);
  }
  return { year, month, day };
}

export function calendarDayDiff(target: Date, now: Date, timezone: string): number {
  const a = getCalendarDayKey(target, timezone);
  const b = getCalendarDayKey(now, timezone);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcA - utcB) / 86_400_000);
}

/**
 * Returns a human day label relative to `now` in `timezone`.
 * When `omitToday` is true, returns `null` for the same calendar day.
 */
export function formatDayLabel(
  target: Date,
  now: Date,
  timezone: string,
  omitToday = true,
): string | null {
  const diff = calendarDayDiff(target, now, timezone);
  if (diff === 0) return omitToday ? null : 'Hoje';
  if (diff === -1) return 'Ontem';
  if (diff === 1) return 'Amanhã';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
  }).format(target);
}

function formatDurationCompact(totalMinutes: number): string {
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function describeDueState(
  dueIso: string,
  nowMs: number,
  timezone: string,
): DueState {
  const dueDate = new Date(dueIso);
  const nowDate = new Date(nowMs);
  const clock = formatClock(dueDate, timezone);
  const dayLabel = formatDayLabel(dueDate, nowDate, timezone, true);
  const diffMin = Math.round((dueDate.getTime() - nowMs) / 60_000);

  if (diffMin <= 0) {
    const overdueMinutes = Math.abs(diffMin);
    const relativeText =
      overdueMinutes < 1 ? 'Na hora' : `Há ${formatDurationCompact(overdueMinutes)}`;

    if (overdueMinutes >= OVERDUE_THRESHOLD_MINUTES) {
      return {
        kind: 'overdue',
        clock,
        dayLabel,
        relativeText,
        overdueMinutes,
      };
    }

    return {
      kind: 'due-now',
      clock,
      dayLabel,
      relativeText,
    };
  }

  return {
    kind: 'upcoming',
    clock,
    dayLabel,
    relativeText: `em ${formatDurationCompact(diffMin)}`,
  };
}

export function formatActivityMemory(
  activity: Pick<Activity, 'id' | 'lastCompletedAt'>,
  events: readonly ActivityEvent[],
  nowMs: number,
  timezone: string,
): string | null {
  const nowDate = new Date(nowMs);
  const doneEvents = events.filter(
    (event) => event.activityId === activity.id && event.action === 'done',
  );

  let todayCount = 0;
  let latestDoneDate: Date | null = activity.lastCompletedAt
    ? new Date(activity.lastCompletedAt)
    : null;

  for (const event of doneEvents) {
    const acted = new Date(event.actedAt);
    if (Number.isNaN(acted.getTime())) continue;
    if (calendarDayDiff(acted, nowDate, timezone) === 0) {
      todayCount += 1;
    }
    if (!latestDoneDate || acted.getTime() > latestDoneDate.getTime()) {
      latestDoneDate = acted;
    }
  }

  if (!latestDoneDate || Number.isNaN(latestDoneDate.getTime())) {
    return null;
  }

  const clock = formatClock(latestDoneDate, timezone);
  const dayDiff = calendarDayDiff(latestDoneDate, nowDate, timezone);

  if (todayCount >= 2) {
    return `Feito ${todayCount}x hoje · última às ${clock}`;
  }
  if (dayDiff === 0) {
    return `Feito hoje às ${clock}`;
  }
  if (dayDiff === -1) {
    return `Última vez ontem às ${clock}`;
  }
  const dateStr = formatDayLabel(latestDoneDate, nowDate, timezone, false);
  return `Última vez ${dateStr} às ${clock}`;
}

export function formatHomeSummary(params: {
  dueList: readonly Activity[];
  upcomingList: readonly Activity[];
  nowMs: number;
  timezone: string;
}): string {
  const { dueList, upcomingList, nowMs, timezone } = params;
  const activeCount = dueList.length + upcomingList.length;
  if (activeCount === 0) {
    return '100% offline · No seu ritmo';
  }

  if (dueList.length > 0) {
    return dueList.length === 1
      ? '1 rotina para agora'
      : `${dueList.length} rotinas para agora`;
  }

  const next = upcomingList[0];
  if (!next) {
    return 'Tudo em dia';
  }

  const dueIso = next.snoozedUntil ?? next.nextDueAt;
  const dueDate = new Date(dueIso);
  const dayLabel = formatDayLabel(dueDate, new Date(nowMs), timezone, true);
  const clock = formatClock(dueDate, timezone);
  if (dayLabel) {
    return `Tudo em dia · ${dayLabel.toLowerCase()} às ${clock}`;
  }
  return `Tudo em dia · próxima às ${clock}`;
}

export function groupPreviewSlotsByDay(
  slots: readonly PreviewSlot[],
  now: Date,
  timezone: string,
): PreviewDayGroup[] {
  const groups: PreviewDayGroup[] = [];

  for (const slot of slots) {
    const dayLabel = formatDayLabel(slot.at, now, timezone, false) ?? 'Hoje';
    const entry = {
      iso: slot.at.toISOString(),
      clock: formatClock(slot.at, timezone),
      silenced: slot.silenced,
    };

    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.dayLabel === dayLabel) {
      lastGroup.slots.push(entry);
    } else {
      groups.push({ dayLabel, slots: [entry] });
    }
  }

  return groups;
}

export function formatCompactQuietRange(startMinute: number, endMinute: number): string {
  const fmt = (total: number) => {
    const normalized = ((total % 1440) + 1440) % 1440;
    const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
    const mm = normalized % 60;
    return mm === 0 ? `${hh}h` : `${hh}:${String(mm).padStart(2, '0')}`;
  };
  return `${fmt(startMinute)}–${fmt(endMinute)}`;
}

export function formatFixedModeExample(intervalMinutes: number): string {
  const safeInterval = Math.max(5, Math.round(intervalMinutes));
  const startMinute = 8 * 60;
  const samples: string[] = [];

  for (let i = 0; i < 4; i++) {
    const total = (startMinute + i * safeInterval) % 1440;
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = total % 60;
    samples.push(mm === 0 ? `${hh}h` : `${hh}:${String(mm).padStart(2, '0')}`);
  }

  return `ex: ${samples.join(', ')}`;
}

export function formatAdvancedOptionsSummary(params: {
  mode: 'fixed' | 'relative';
  quietEnabled: boolean;
  quietBehavior: 'skip' | 'wake' | 'ignore';
  wakeTimeLabel: string;
  startMode: 'default' | 'start_time' | 'last_done';
  startTimeLocal: string;
  lastDoneTimeLocal: string;
  isEditing: boolean;
  hasNotes: boolean;
}): string {
  const parts: string[] = [];

  if (params.hasNotes) {
    parts.push('Com detalhe');
  }

  parts.push(params.mode === 'fixed' ? 'Mesmos horários' : 'Após fazer');

  if (params.quietEnabled) {
    if (params.quietBehavior === 'skip') parts.push('Pular no descanso');
    else if (params.quietBehavior === 'wake') parts.push(`Descanso → ${params.wakeTimeLabel}`);
    else parts.push('Sempre avisar');
  }

  if (params.startMode === 'start_time') {
    parts.push(`Início ${params.startTimeLocal}`);
  } else if (params.startMode === 'last_done') {
    parts.push(`Última às ${params.lastDoneTimeLocal}`);
  } else if (!params.isEditing) {
    parts.push('Começa agora');
  }

  return parts.join(' · ');
}
