import { describe, expect, it } from 'vitest';
import {
  computeNextOccurrence,
  DAILY_FREQUENCY_PRESETS,
  formatFrequency,
  formatInterval,
  formatMinutesOfDay,
  intervalMinutesFromTimesPerDay,
  isDailyFrequency,
  isInQuietWindow,
  previewSchedule,
  resolveLastDoneTimeDate,
  resolveStartTimeDate,
  type QuietWindow,
} from './scheduler.js';

const TZ = 'America/Sao_Paulo';

// Helper: creates a Date for a Sao Paulo local wall-clock time (UTC-3, no DST since 2019)
function spDate(isoLocal: string): Date {
  return new Date(`${isoLocal}-03:00`);
}

describe('scheduler', () => {
  describe('isInQuietWindow', () => {
    it('handles overnight quiet window (21:00 to 07:00)', () => {
      const quiet: QuietWindow = {
        enabled: true,
        startMinute: 21 * 60,
        endMinute: 7 * 60,
      };

      expect(isInQuietWindow(spDate('2026-12-01T20:59:00'), quiet, TZ)).toBe(false);
      expect(isInQuietWindow(spDate('2026-12-01T21:00:00'), quiet, TZ)).toBe(true);
      expect(isInQuietWindow(spDate('2026-12-02T00:00:00'), quiet, TZ)).toBe(true);
      expect(isInQuietWindow(spDate('2026-12-02T04:00:00'), quiet, TZ)).toBe(true);
      expect(isInQuietWindow(spDate('2026-12-02T06:59:00'), quiet, TZ)).toBe(true);
      expect(isInQuietWindow(spDate('2026-12-02T07:00:00'), quiet, TZ)).toBe(false);
    });

    it('handles same-day quiet window (13:00 to 17:00)', () => {
      const quiet: QuietWindow = {
        enabled: true,
        startMinute: 13 * 60,
        endMinute: 17 * 60,
      };

      expect(isInQuietWindow(spDate('2026-12-01T12:59:00'), quiet, TZ)).toBe(false);
      expect(isInQuietWindow(spDate('2026-12-01T13:00:00'), quiet, TZ)).toBe(true);
      expect(isInQuietWindow(spDate('2026-12-01T15:30:00'), quiet, TZ)).toBe(true);
      expect(isInQuietWindow(spDate('2026-12-01T17:00:00'), quiet, TZ)).toBe(false);
    });

    it('returns false when disabled or start equals end', () => {
      expect(
        isInQuietWindow(
          spDate('2026-12-01T23:00:00'),
          { enabled: false, startMinute: 21 * 60, endMinute: 7 * 60 },
          TZ,
        ),
      ).toBe(false);
      expect(
        isInQuietWindow(
          spDate('2026-12-01T23:00:00'),
          { enabled: true, startMinute: 21 * 60, endMinute: 21 * 60 },
          TZ,
        ),
      ).toBe(false);
    });
  });

  describe('computeNextOccurrence', () => {
    const overnightDnd: QuietWindow = {
      enabled: true,
      startMinute: 21 * 60,
      endMinute: 7 * 60,
    };

    it('keeps counting silently through overnight DND and notifies at next 4h slot (20:00 -> 08:00)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T20:00:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 240,
        mode: 'fixed',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-02T08:00:00').toISOString());
      expect(result.skippedInQuiet.map((d) => d.toISOString())).toEqual([
        spDate('2026-12-02T00:00:00').toISOString(),
        spDate('2026-12-02T04:00:00').toISOString(),
      ]);
    });

    it('keeps fixed grid when user completes late (12:00 done at 13:00 -> next is 16:00)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T13:00:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 240,
        mode: 'fixed',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-01T16:00:00').toISOString());
      expect(result.skippedInQuiet).toEqual([]);
    });

    it('shifts from completion time in relative mode (12:00 done at 13:00 -> next is 17:00)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T13:00:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 240,
        mode: 'relative',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-01T17:00:00').toISOString());
      expect(result.skippedInQuiet).toEqual([]);
    });

    it('in relative mode also skips quiet hours while keeping 4h rhythm (20:00 -> 08:00)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T20:00:00'),
        anchor: spDate('2026-12-01T20:00:00'),
        intervalMinutes: 240,
        mode: 'relative',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-02T08:00:00').toISOString());
      expect(result.skippedInQuiet).toHaveLength(2);
    });

    it('handles same-day quiet window (13:00-17:00, every 2h from 12:00 -> 18:00)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T12:00:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 120,
        mode: 'fixed',
        quietWindow: { enabled: true, startMinute: 13 * 60, endMinute: 17 * 60 },
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-01T18:00:00').toISOString());
      expect(result.skippedInQuiet.map((d) => d.toISOString())).toEqual([
        spDate('2026-12-01T14:00:00').toISOString(),
        spDate('2026-12-01T16:00:00').toISOString(),
      ]);
    });

    it('does not skip anything when DND is disabled', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T20:00:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 240,
        mode: 'fixed',
        quietWindow: { enabled: false, startMinute: 21 * 60, endMinute: 7 * 60 },
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-02T00:00:00').toISOString());
      expect(result.skippedInQuiet).toEqual([]);
    });

    it('skips past missed slots in fixed mode', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T16:30:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 240,
        mode: 'fixed',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-01T20:00:00').toISOString());
    });

    it('in wake mode reminds at quiet window end (07:00) for 8h medicine taken at 14:00', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T14:00:00'),
        anchor: spDate('2026-12-01T14:00:00'),
        intervalMinutes: 480,
        mode: 'fixed',
        quietBehavior: 'wake',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-02T07:00:00').toISOString());
      expect(result.skippedInQuiet.map((d) => d.toISOString())).toEqual([
        spDate('2026-12-01T22:00:00').toISOString(),
      ]);
    });

    it('in wake mode handles same-day quiet window (13:00-17:00 -> reminds at 17:00)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T10:00:00'),
        anchor: spDate('2026-12-01T10:00:00'),
        intervalMinutes: 240,
        mode: 'fixed',
        quietBehavior: 'wake',
        quietWindow: { enabled: true, startMinute: 13 * 60, endMinute: 17 * 60 },
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-01T17:00:00').toISOString());
      expect(result.skippedInQuiet.map((d) => d.toISOString())).toEqual([
        spDate('2026-12-01T14:00:00').toISOString(),
      ]);
    });

    it('in ignore mode never silences alerts even inside overnight DND (strict 24h medicine)', () => {
      const result = computeNextOccurrence({
        from: spDate('2026-12-01T14:00:00'),
        anchor: spDate('2026-12-01T14:00:00'),
        intervalMinutes: 480,
        mode: 'fixed',
        quietBehavior: 'ignore',
        quietWindow: overnightDnd,
        timezone: TZ,
      });

      expect(result.nextAt.toISOString()).toBe(spDate('2026-12-01T22:00:00').toISOString());
      expect(result.skippedInQuiet).toEqual([]);
    });
  });

  describe('previewSchedule', () => {
    it('returns upcoming active and quiet slots in chronological order', () => {
      const items = previewSchedule({
        from: spDate('2026-12-01T16:00:00'),
        anchor: spDate('2026-12-01T08:00:00'),
        intervalMinutes: 240,
        mode: 'fixed',
        quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
        timezone: TZ,
        activeCount: 3,
      });

      expect(items.map((item) => ({ at: item.at.toISOString(), quiet: item.silenced }))).toEqual([
        { at: spDate('2026-12-01T20:00:00').toISOString(), quiet: false },
        { at: spDate('2026-12-02T00:00:00').toISOString(), quiet: true },
        { at: spDate('2026-12-02T04:00:00').toISOString(), quiet: true },
        { at: spDate('2026-12-02T08:00:00').toISOString(), quiet: false },
        { at: spDate('2026-12-02T12:00:00').toISOString(), quiet: false },
      ]);
    });

    it('in wake mode continues 8h rhythm from wake-up time (14:00 -> 🌙22:00 -> 07:00 -> 15:00)', () => {
      const items = previewSchedule({
        from: spDate('2026-12-01T14:00:00'),
        anchor: spDate('2026-12-01T14:00:00'),
        intervalMinutes: 480,
        mode: 'fixed',
        quietBehavior: 'wake',
        quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
        timezone: TZ,
        activeCount: 3,
      });

      expect(items.map((item) => ({ at: item.at.toISOString(), quiet: item.silenced }))).toEqual([
        { at: spDate('2026-12-01T22:00:00').toISOString(), quiet: true },
        { at: spDate('2026-12-02T07:00:00').toISOString(), quiet: false },
        { at: spDate('2026-12-02T15:00:00').toISOString(), quiet: false },
        { at: spDate('2026-12-02T23:00:00').toISOString(), quiet: true },
        { at: spDate('2026-12-03T07:00:00').toISOString(), quiet: false },
      ]);
    });
  });

  describe('format helpers', () => {
    it('formats intervals cleanly', () => {
      expect(formatInterval(45)).toBe('45 min');
      expect(formatInterval(60)).toBe('1h');
      expect(formatInterval(240)).toBe('4h');
      expect(formatInterval(90)).toBe('1h 30min');
    });

    it('formats minutes of day as HH:MM', () => {
      expect(formatMinutesOfDay(0)).toBe('00:00');
      expect(formatMinutesOfDay(7 * 60)).toBe('07:00');
      expect(formatMinutesOfDay(21 * 60 + 30)).toBe('21:30');
    });

    it('converts even daily frequencies (2x, 4x, 6x, 8x) to exact whole-hour intervals', () => {
      expect(DAILY_FREQUENCY_PRESETS).toEqual([2, 4, 6, 8]);
      expect(intervalMinutesFromTimesPerDay(2)).toBe(720);
      expect(intervalMinutesFromTimesPerDay(4)).toBe(360);
      expect(intervalMinutesFromTimesPerDay(6)).toBe(240);
      expect(intervalMinutesFromTimesPerDay(8)).toBe(180);

      expect(isDailyFrequency(2)).toBe(true);
      expect(isDailyFrequency(8)).toBe(true);
      expect(isDailyFrequency(3)).toBe(false);
      expect(isDailyFrequency(5)).toBe(false);
      expect(isDailyFrequency('4')).toBe(false);

      expect(formatFrequency(360, 4)).toBe('4x ao dia (6h)');
      expect(formatFrequency(180, 8)).toBe('8x ao dia (3h)');
      expect(formatFrequency(240)).toBe('A cada 4h');
    });
  });

  describe('start time and last done time resolution', () => {
    it('keeps future start time today, and advances past start time on fixed grid or to tomorrow in relative mode', () => {
      const now = new Date(2026, 11, 2, 10, 0, 0, 0);

      const future = resolveStartTimeDate('14:00', 'fixed', 360, now);
      expect(future.getDate()).toBe(2);
      expect(future.getHours()).toBe(14);
      expect(future.getMinutes()).toBe(0);

      // 08:00 already passed at 10:00 -> fixed 6h grid lands on 14:00 today
      const pastFixed = resolveStartTimeDate('08:00', 'fixed', 360, now);
      expect(pastFixed.getDate()).toBe(2);
      expect(pastFixed.getHours()).toBe(14);
      expect(pastFixed.getMinutes()).toBe(0);

      // 08:00 already passed at 10:00 -> relative mode schedules tomorrow at 08:00
      const pastRelative = resolveStartTimeDate('08:00', 'relative', 360, now);
      expect(pastRelative.getDate()).toBe(3);
      expect(pastRelative.getHours()).toBe(8);
      expect(pastRelative.getMinutes()).toBe(0);
    });

    it('resolves last done time to today if in the past, or yesterday if later than now', () => {
      const now = new Date(2026, 11, 2, 10, 0, 0, 0);

      const earlierToday = resolveLastDoneTimeDate('08:30', now);
      expect(earlierToday.getDate()).toBe(2);
      expect(earlierToday.getHours()).toBe(8);
      expect(earlierToday.getMinutes()).toBe(30);

      const lastNight = resolveLastDoneTimeDate('22:00', now);
      expect(lastNight.getDate()).toBe(1);
      expect(lastNight.getHours()).toBe(22);
      expect(lastNight.getMinutes()).toBe(0);
    });
  });
});
