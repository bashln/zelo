export type ScheduleMode = 'fixed' | 'relative';
export type QuietBehavior = 'skip' | 'wake' | 'ignore';

export const DAILY_FREQUENCY_PRESETS = [2, 4, 6, 8] as const;
export type DailyFrequency = (typeof DAILY_FREQUENCY_PRESETS)[number];

export function isDailyFrequency(value: unknown): value is DailyFrequency {
  return (
    typeof value === 'number' &&
    (DAILY_FREQUENCY_PRESETS as readonly number[]).includes(value)
  );
}

export function intervalMinutesFromTimesPerDay(timesPerDay: DailyFrequency): number {
  return 1440 / timesPerDay;
}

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
  quietBehavior?: QuietBehavior;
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

function nextQuietEndAfter(date: Date, quietWindow: QuietWindow, timezone: string): Date {
  const endMinute = ((quietWindow.endMinute % 1440) + 1440) % 1440;
  const currentMinute = getMinutesOfDayInTimezone(date, timezone);
  let deltaMinutes = endMinute - currentMinute;
  if (deltaMinutes <= 0) {
    deltaMinutes += 1440;
  }
  // Align to whole minute at quiet window end
  const baseMs = Math.floor(date.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE;
  let candidate = new Date(baseMs + deltaMinutes * MS_PER_MINUTE);

  // Guard against DST transitions shifting the wall-clock minute by +-60m
  for (let i = 0; i < 3; i++) {
    const actual = getMinutesOfDayInTimezone(candidate, timezone);
    if (actual === endMinute) break;
    let fix = endMinute - actual;
    if (fix > 720) fix -= 1440;
    if (fix < -720) fix += 1440;
    candidate = new Date(candidate.getTime() + fix * MS_PER_MINUTE);
  }
  return candidate;
}

export function computeNextOccurrence(input: ComputeNextInput): ComputeNextResult {
  if (!Number.isFinite(input.intervalMinutes) || input.intervalMinutes < 1) {
    throw new Error('intervalMinutes must be at least 1');
  }

  const quietBehavior: QuietBehavior = input.quietBehavior ?? 'skip';
  const stepMs = input.intervalMinutes * MS_PER_MINUTE;
  let candidate = firstCandidateAfter(input.from, input.anchor, input.intervalMinutes, input.mode);
  const skippedInQuiet: Date[] = [];

  if (quietBehavior === 'ignore') {
    return { nextAt: candidate, skippedInQuiet };
  }

  if (quietBehavior === 'wake' && isInQuietWindow(candidate, input.quietWindow, input.timezone)) {
    skippedInQuiet.push(candidate);
    const wakeAt = nextQuietEndAfter(candidate, input.quietWindow, input.timezone);
    return { nextAt: wakeAt, skippedInQuiet };
  }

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
    if (input.mode === 'relative' || (input.quietBehavior === 'wake' && result.skippedInQuiet.length > 0)) {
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

export function formatFrequency(intervalMinutes: number, timesPerDay?: DailyFrequency): string {
  if (timesPerDay) {
    return `${timesPerDay}x ao dia (${formatInterval(intervalMinutes)})`;
  }
  return `A cada ${formatInterval(intervalMinutes)}`;
}

export function resolveStartTimeDate(
  hhmm: string,
  mode: ScheduleMode,
  intervalMinutes: number,
  now: Date,
): Date {
  const targetMinutes = parseTimeToMinutes(hhmm);
  const candidate = new Date(now.getTime());
  candidate.setHours(Math.floor(targetMinutes / 60), targetMinutes % 60, 0, 0);

  if (candidate.getTime() > now.getTime()) {
    return candidate;
  }

  if (mode === 'fixed') {
    const stepMs = intervalMinutes * MS_PER_MINUTE;
    const steps = Math.floor((now.getTime() - candidate.getTime()) / stepMs) + 1;
    return new Date(candidate.getTime() + steps * stepMs);
  }

  const tomorrow = new Date(candidate.getTime());
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow;
}

export function resolveLastDoneTimeDate(hhmm: string, now: Date): Date {
  const targetMinutes = parseTimeToMinutes(hhmm);
  const candidate = new Date(now.getTime());
  candidate.setHours(Math.floor(targetMinutes / 60), targetMinutes % 60, 0, 0);

  if (candidate.getTime() <= now.getTime()) {
    return candidate;
  }

  const yesterday = new Date(candidate.getTime());
  yesterday.setDate(yesterday.getDate() - 1);
  return yesterday;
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
