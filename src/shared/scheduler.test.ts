import { describe, expect, it } from 'vitest';
import {
  computeNextOccurrence,
  formatInterval,
  formatMinutesOfDay,
  isInQuietWindow,
  previewSchedule,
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
  });
});
