import { describe, expect, it } from 'vitest';
import {
  describeDueState,
  formatActivityMemory,
  formatAdvancedOptionsSummary,
  formatCompactQuietRange,
  formatFixedModeExample,
  formatHomeSummary,
  groupPreviewSlotsByDay,
} from './activityDisplay.js';
import type { Activity, ActivityEvent } from '../shared/types.js';

const TZ = 'America/Sao_Paulo';

function spDate(isoLocal: string): Date {
  return new Date(`${isoLocal}-03:00`);
}

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 'act-1',
    title: 'Tomar remédio',
    notes: '',
    intervalMinutes: 240,
    mode: 'fixed',
    quietBehavior: 'skip',
    anchorAt: spDate('2026-12-01T19:23:00').toISOString(),
    nextDueAt: spDate('2026-12-01T19:23:00').toISOString(),
    snoozedUntil: null,
    paused: false,
    skippedInQuiet: [],
    lastCompletedAt: null,
    createdAt: spDate('2026-12-01T10:00:00').toISOString(),
    updatedAt: spDate('2026-12-01T10:00:00').toISOString(),
    ...overrides,
  };
}

describe('activityDisplay temporal semantics', () => {
  it('distinguishes due-now (<30m), overdue (>=30m with day label), and upcoming', () => {
    const now = spDate('2026-12-02T10:39:00').getTime();

    const onTime = describeDueState(spDate('2026-12-02T10:39:00').toISOString(), now, TZ);
    expect(onTime).toEqual({
      kind: 'due-now',
      clock: '10:39',
      dayLabel: null,
      relativeText: 'Na hora',
    });

    const recentDue = describeDueState(spDate('2026-12-02T10:20:00').toISOString(), now, TZ);
    expect(recentDue.kind).toBe('due-now');
    expect(recentDue.relativeText).toBe('Há 19 min');

    // Matches the real Galaxy A32 capture: 19:23 yesterday when now is 10:39 today
    const overdue = describeDueState(spDate('2026-12-01T19:23:00').toISOString(), now, TZ);
    expect(overdue).toEqual({
      kind: 'overdue',
      clock: '19:23',
      dayLabel: 'Ontem',
      relativeText: 'Há 15h 16m',
      overdueMinutes: 916,
    });

    const tomorrow = describeDueState(spDate('2026-12-03T07:00:00').toISOString(), now, TZ);
    expect(tomorrow).toEqual({
      kind: 'upcoming',
      clock: '07:00',
      dayLabel: 'Amanhã',
      relativeText: 'em 20h 21m',
    });
  });

  it('summarizes daily completion memory from persisted events and lastCompletedAt', () => {
    const now = spDate('2026-12-02T16:00:00').getTime();
    const activity = makeActivity({
      lastCompletedAt: spDate('2026-12-02T14:10:00').toISOString(),
    });

    const twoToday: ActivityEvent[] = [
      {
        id: 'e2',
        activityId: 'act-1',
        action: 'done',
        scheduledFor: spDate('2026-12-02T14:00:00').toISOString(),
        actedAt: spDate('2026-12-02T14:10:00').toISOString(),
        recordedAt: spDate('2026-12-02T14:10:00').toISOString(),
        source: 'live',
      },
      {
        id: 'e1',
        activityId: 'act-1',
        action: 'done',
        scheduledFor: spDate('2026-12-02T08:00:00').toISOString(),
        actedAt: spDate('2026-12-02T08:05:00').toISOString(),
        recordedAt: spDate('2026-12-02T08:05:00').toISOString(),
        source: 'live',
      },
      {
        id: 'e0',
        activityId: 'act-1',
        action: 'skipped',
        scheduledFor: spDate('2026-12-02T12:00:00').toISOString(),
        actedAt: spDate('2026-12-02T12:00:00').toISOString(),
        recordedAt: spDate('2026-12-02T12:00:00').toISOString(),
        source: 'live',
      },
    ];
    expect(formatActivityMemory(activity, twoToday, now, TZ)).toBe(
      'Feito 2x hoje · última às 14:10',
    );

    const onceToday = twoToday.slice(0, 1);
    expect(formatActivityMemory(activity, onceToday, now, TZ)).toBe('Feito hoje às 14:10');

    const yesterday = makeActivity({
      lastCompletedAt: spDate('2026-12-01T19:23:00').toISOString(),
    });
    expect(formatActivityMemory(yesterday, [], now, TZ)).toBe('Última vez ontem às 19:23');

    const neverDone = makeActivity({ lastCompletedAt: null });
    expect(formatActivityMemory(neverDone, [], now, TZ)).toBeNull();
  });

  it('produces actionable Home header summaries based on live routine state', () => {
    const now = spDate('2026-12-02T10:39:00').getTime();

    expect(
      formatHomeSummary({ dueList: [], upcomingList: [], nowMs: now, timezone: TZ }),
    ).toBe('100% offline · No seu ritmo');

    expect(
      formatHomeSummary({
        dueList: [makeActivity()],
        upcomingList: [],
        nowMs: now,
        timezone: TZ,
      }),
    ).toBe('1 rotina para agora');

    expect(
      formatHomeSummary({
        dueList: [],
        upcomingList: [
          makeActivity({ nextDueAt: spDate('2026-12-02T14:00:00').toISOString() }),
        ],
        nowMs: now,
        timezone: TZ,
      }),
    ).toBe('Tudo em dia · próxima às 14:00');

    expect(
      formatHomeSummary({
        dueList: [],
        upcomingList: [
          makeActivity({ nextDueAt: spDate('2026-12-03T07:00:00').toISOString() }),
        ],
        nowMs: now,
        timezone: TZ,
      }),
    ).toBe('Tudo em dia · amanhã às 07:00');
  });

  it('groups preview slots by calendar day so repeated hours are unambiguous', () => {
    const now = spDate('2026-12-02T10:39:00');
    const grouped = groupPreviewSlotsByDay(
      [
        { at: spDate('2026-12-02T16:25:00'), silenced: false },
        { at: spDate('2026-12-02T22:25:00'), silenced: true },
        { at: spDate('2026-12-03T04:25:00'), silenced: true },
        { at: spDate('2026-12-03T10:25:00'), silenced: false },
        { at: spDate('2026-12-03T16:25:00'), silenced: false },
      ],
      now,
      TZ,
    );

    expect(grouped.map((g) => g.dayLabel)).toEqual(['Hoje', 'Amanhã']);
    expect(grouped[0]?.slots.map((s) => s.clock)).toEqual(['16:25', '22:25']);
    expect(grouped[1]?.slots.map((s) => s.clock)).toEqual(['04:25', '10:25', '16:25']);
  });

  it('computes dynamic fixed-mode schedule examples matching the selected interval', () => {
    expect(formatFixedModeExample(360)).toBe('ex: 08h, 14h, 20h, 02h');
    expect(formatFixedModeExample(240)).toBe('ex: 08h, 12h, 16h, 20h');
    expect(formatFixedModeExample(90)).toBe('ex: 08h, 09:30, 11h, 12:30');
  });

  it('formats compact quiet ranges cleanly for the header chip', () => {
    expect(formatCompactQuietRange(21 * 60, 7 * 60)).toBe('21h–07h');
    expect(formatCompactQuietRange(22 * 60 + 30, 6 * 60 + 45)).toBe('22:30–06:45');
  });

  it('builds a concise live summary for collapsed advanced options', () => {
    expect(
      formatAdvancedOptionsSummary({
        mode: 'fixed',
        quietEnabled: true,
        quietBehavior: 'skip',
        wakeTimeLabel: '07:00',
        startMode: 'default',
        startTimeLocal: '08:00',
        lastDoneTimeLocal: '10:00',
        isEditing: false,
        hasNotes: false,
      }),
    ).toBe('Mesmos horários · Pular no descanso · Começa agora');

    expect(
      formatAdvancedOptionsSummary({
        mode: 'relative',
        quietEnabled: true,
        quietBehavior: 'ignore',
        wakeTimeLabel: '07:00',
        startMode: 'last_done',
        startTimeLocal: '08:00',
        lastDoneTimeLocal: '14:30',
        isEditing: true,
        hasNotes: true,
      }),
    ).toBe('Com detalhe · Após fazer · Sempre avisar · Última às 14:30');
  });
});
