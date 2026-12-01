export type ScheduleMode = 'fixed' | 'relative';

export interface QuietWindow {
  enabled: boolean;
  /** Minutes from 00:00 (0..1439) */
  startMinute: number;
  /** Minutes from 00:00 (0..1439) */
  endMinute: number;
}

export interface ComputeNextInput {
  from: Date;
  anchor: Date;
  intervalMinutes: number;
  mode: ScheduleMode;
  quietWindow: QuietWindow;
  timezone: string;
}

export interface ComputeNextResult {
  nextAt: Date;
  skippedInQuiet: Date[];
}

export interface PreviewSlot {
  at: Date;
  silenced: boolean;
}

const MS_PER_MINUTE = 60_000;
const MAX_SKIP_ITERATIONS = 5000;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getTimeFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timezone, formatter);
  }
  return formatter;
}

export function getMinutesOfDayInTimezone(date: Date, timezone: string): number {
  const parts = getTimeFormatter(timezone).formatToParts(date);
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === 'hour') hour = Number(part.value);
    if (part.type === 'minute') minute = Number(part.value);
  }
  return (hour % 24) * 60 + minute;
}

export function isInQuietWindow(date: Date, quietWindow: QuietWindow, timezone: string): boolean {
  if (!quietWindow.enabled) return false;
  const start = ((quietWindow.startMinute % 1440) + 1440) % 1440;
  const end = ((quietWindow.endMinute % 1440) + 1440) % 1440;
  if (start === end) return false;

  const current = getMinutesOfDayInTimezone(date, timezone);
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight window (e.g. 21:00 -> 07:00)
  return current >= start || current < end;
}

function firstCandidateAfter(from: Date, anchor: Date, intervalMinutes: number, mode: ScheduleMode): Date {
  const stepMs = intervalMinutes * MS_PER_MINUTE;
  if (mode === 'relative') {
    return new Date(from.getTime() + stepMs);
  }

  const diffMs = from.getTime() - anchor.getTime();
  if (diffMs < 0) {
    return new Date(anchor.getTime());
  }
  const steps = Math.floor(diffMs / stepMs) + 1;
  return new Date(anchor.getTime() + steps * stepMs);
}

export function computeNextOccurrence(input: ComputeNextInput): ComputeNextResult {
  if (!Number.isFinite(input.intervalMinutes) || input.intervalMinutes < 1) {
    throw new Error('intervalMinutes must be at least 1');
  }

  const stepMs = input.intervalMinutes * MS_PER_MINUTE;
  let candidate = firstCandidateAfter(input.from, input.anchor, input.intervalMinutes, input.mode);
  const skippedInQuiet: Date[] = [];

  for (let i = 0; i < MAX_SKIP_ITERATIONS; i++) {
    if (!isInQuietWindow(candidate, input.quietWindow, input.timezone)) {
      return { nextAt: candidate, skippedInQuiet };
    }
    skippedInQuiet.push(candidate);
    candidate = new Date(candidate.getTime() + stepMs);
  }

  return { nextAt: candidate, skippedInQuiet };
}

export function previewSchedule(
  input: ComputeNextInput & { activeCount: number },
): PreviewSlot[] {
  const slots: PreviewSlot[] = [];
  let cursorFrom = input.from;
  let cursorAnchor = input.anchor;

  for (let i = 0; i < input.activeCount; i++) {
    const result = computeNextOccurrence({
      ...input,
      from: cursorFrom,
      anchor: cursorAnchor,
    });
    for (const skipped of result.skippedInQuiet) {
      slots.push({ at: skipped, silenced: true });
    }
    slots.push({ at: result.nextAt, silenced: false });
    cursorFrom = result.nextAt;
    if (input.mode === 'relative') {
      cursorAnchor = result.nextAt;
    }
  }

  return slots;
}

export function formatInterval(intervalMinutes: number): string {
  const hours = Math.floor(intervalMinutes / 60);
  const minutes = intervalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}min`;
}

export function formatMinutesOfDay(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) {
    throw new Error(`Invalid time string: ${hhmm}`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Out of range time string: ${hhmm}`);
  }
  return hours * 60 + minutes;
}
