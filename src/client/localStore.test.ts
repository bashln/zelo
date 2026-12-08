import { describe, expect, it, vi } from 'vitest';
import {
  LocalZeloStore,
  type StorageAdapter,
} from './localStore.js';
import {
  buildNotificationPlan,
  cancelAllLocalNotifications,
  syncLocalNotifications,
  type NotificationDriver,
} from './notifications.js';

const TZ = 'America/Sao_Paulo';

function spDate(isoLocal: string): Date {
  return new Date(`${isoLocal}-03:00`);
}

function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('LocalZeloStore (100% offline)', () => {
  it('persists activities and settings locally and recalculates when DND changes', () => {
    const storage = createMemoryStorage();
    const store = new LocalZeloStore(storage, TZ);

    // Disable DND and create an activity at 00:00
    store.updateSettings(
      {
        timezone: TZ,
        quietWindow: { enabled: false, startMinute: 21 * 60, endMinute: 7 * 60 },
      },
      spDate('2026-12-01T19:00:00'),
    );

    const created = store.createActivity(
      {
        title: 'Remédio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-02T00:00:00').toISOString(),
      },
      spDate('2026-12-01T19:00:00'),
    );
    expect(created.nextDueAt).toBe(spDate('2026-12-02T00:00:00').toISOString());

    // Enable DND 21:00-07:00 -> shifts to 08:00 skipping 00:00 and 04:00
    store.updateSettings(
      {
        timezone: TZ,
        quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
      },
      spDate('2026-12-01T19:05:00'),
    );

    // Reload from same storage to verify persistence across app restarts
    const reloaded = new LocalZeloStore(storage, TZ);
    const list = reloaded.listActivities();
    expect(list).toHaveLength(1);
    expect(list[0]?.nextDueAt).toBe(spDate('2026-12-02T08:00:00').toISOString());
    expect(list[0]?.skippedInQuiet).toHaveLength(2);
  });

  it('handles done, snooze, and skip in fixed and relative modes', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    store.updateSettings({
      timezone: TZ,
      quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
    });

    const fixed = store.createActivity(
      {
        title: 'Antibiótico',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      spDate('2026-12-01T08:00:00'),
    );

    // Snooze 15 min when due -> now + 15 min
    const snoozed = store.snoozeActivity(fixed.id, 15, { now: spDate('2026-12-01T12:00:00') });
    expect(snoozed?.activity.snoozedUntil).toBe(spDate('2026-12-01T12:15:00').toISOString());

    // Snooze 15 min when upcoming (before due time) -> pushes due time forward, never pulls backward
    const future = store.createActivity(
      {
        title: 'Vitamina',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T16:00:00').toISOString(),
      },
      spDate('2026-12-01T10:00:00'),
    );
    const snoozedFuture = store.snoozeActivity(future.id, 15, { now: spDate('2026-12-01T11:00:00') });
    expect(snoozedFuture?.activity.snoozedUntil).toBe(spDate('2026-12-01T16:15:00').toISOString());

    // Done late at 13:00 -> fixed stays on 16:00
    const afterDone = store.completeOrSkipActivity(fixed.id, 'done', { now: spDate('2026-12-01T13:00:00') });
    expect(afterDone?.activity.snoozedUntil).toBeNull();
    expect(afterDone?.activity.nextDueAt).toBe(spDate('2026-12-01T16:00:00').toISOString());

    // Skip at 20:00 -> skips 00:00 & 04:00 -> next 08:00
    const afterSkip = store.completeOrSkipActivity(fixed.id, 'skipped', { now: spDate('2026-12-01T20:00:00') });
    expect(afterSkip?.activity.nextDueAt).toBe(spDate('2026-12-02T08:00:00').toISOString());
    expect(afterSkip?.activity.skippedInQuiet).toHaveLength(2);

    // Relative mode: done at 13:00 -> next 17:00
    const rel = store.createActivity(
      {
        title: 'Água',
        intervalMinutes: 240,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      spDate('2026-12-01T08:00:00'),
    );
    const relDone = store.completeOrSkipActivity(rel.id, 'done', { now: spDate('2026-12-01T13:00:00') });
    expect(relDone?.activity.nextDueAt).toBe(spDate('2026-12-01T17:00:00').toISOString());
  });

  it('defaults quietWindow to disabled and appearance to serif + system theme', () => {
    const storage = createMemoryStorage();
    const store = new LocalZeloStore(storage, TZ);

    const initial = store.getSettings();
    expect(initial.quietWindow.enabled).toBe(false);
    expect(initial.appearance).toEqual({ font: 'serif', theme: 'system' });

    store.updateSettings({
      ...initial,
      appearance: { font: 'sans', theme: 'dark' },
    });

    const reloaded = new LocalZeloStore(storage, TZ);
    expect(reloaded.getSettings().appearance).toEqual({ font: 'sans', theme: 'dark' });
  });

  it('calculates 8h medicine taken at 14:00 as 22:00 without DND, or 07:00 with wake DND', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T17:20:00');

    // Without DND configured: last taken 14:00 -> next 22:00 today
    const noDnd = store.createActivity(
      {
        title: 'Dipirona',
        intervalMinutes: 480,
        mode: 'fixed',
        lastDoneAt: spDate('2026-12-01T14:00:00').toISOString(),
      },
      now,
    );
    expect(noDnd.nextDueAt).toBe(spDate('2026-12-01T22:00:00').toISOString());

    // Enable DND 21:00-07:00 -> 8h activity defaults to wake mode -> moves to 07:00 tomorrow
    store.updateSettings(
      {
        timezone: TZ,
        quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
        appearance: { font: 'serif', theme: 'system' },
      },
      now,
    );
    expect(store.getActivity(noDnd.id)?.nextDueAt).toBe(
      spDate('2026-12-02T07:00:00').toISOString(),
    );
  });

  it('restores an activity snapshot cleanly for Undo', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    store.updateSettings({
      timezone: TZ,
      quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
      appearance: { font: 'serif', theme: 'system' },
    });

    const before = store.createActivity(
      {
        title: 'Tomar remédio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T20:00:00').toISOString(),
      },
      spDate('2026-12-01T19:00:00'),
    );

    const afterDone = store.completeOrSkipActivity(before.id, 'done', { now: spDate('2026-12-01T20:00:00') });
    expect(afterDone?.activity.nextDueAt).toBe(spDate('2026-12-02T08:00:00').toISOString());

    const restored = store.restoreActivity(before);
    expect(restored?.nextDueAt).toBe(spDate('2026-12-01T20:00:00').toISOString());
    expect(restored?.skippedInQuiet).toEqual([]);
    expect(restored?.lastCompletedAt).toBeNull();
  });

  it('restores a deleted activity snapshot cleanly for Undo', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const created = store.createActivity(
      {
        title: 'Colírio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T14:00:00').toISOString(),
      },
      spDate('2026-12-01T10:00:00'),
    );

    expect(store.deleteActivity(created.id)).toBe(true);
    expect(store.listActivities()).toHaveLength(0);

    const restored = store.restoreActivity(created);
    expect(restored).not.toBeNull();
    expect(restored?.id).toBe(created.id);
    expect(restored?.title).toBe('Colírio');
    expect(store.listActivities().map((a) => a.id)).toEqual([created.id]);
  });

  it('persists timesPerDay, derives intervalMinutes, and clears timesPerDay when switching back to interval', () => {
    const storage = createMemoryStorage();
    const store = new LocalZeloStore(storage, TZ);
    const now = spDate('2026-12-01T07:00:00');

    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 180,
        timesPerDay: 8,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T08:00:00').toISOString(),
      },
      now,
    );

    expect(water.timesPerDay).toBe(8);
    expect(water.intervalMinutes).toBe(180);
    expect(water.nextDueAt).toBe(spDate('2026-12-01T08:00:00').toISOString());

    // Notification body reflects daily frequency
    const plan = buildNotificationPlan([water], store.getSettings(), now, 2);
    expect(plan[0]?.body).toContain('8x ao dia (3h)');
    expect(plan.map((item) => item.at.toISOString())).toEqual([
      spDate('2026-12-01T08:00:00').toISOString(),
      spDate('2026-12-01T11:00:00').toISOString(),
    ]);

    // Pausing preserves timesPerDay
    const paused = store.updateActivity(water.id, { paused: true }, now);
    expect(paused?.timesPerDay).toBe(8);

    // Switching to interval mode clears timesPerDay
    const asInterval = store.updateActivity(
      water.id,
      { paused: false, intervalMinutes: 120, timesPerDay: null },
      now,
    );
    expect(asInterval?.timesPerDay).toBeUndefined();
    expect(asInterval?.intervalMinutes).toBe(120);
  });
});

describe('Android LocalNotifications planner', () => {
  it('builds exact multi-occurrence schedules skipping paused items and quiet hours', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    store.updateSettings({
      timezone: TZ,
      quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
      appearance: { font: 'serif', theme: 'system' },
    });
    const now = spDate('2026-12-01T15:00:00');

    const active = store.createActivity(
      {
        title: 'Remédio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T16:00:00').toISOString(),
      },
      now,
    );
    const paused = store.createActivity(
      {
        title: 'Pausada',
        intervalMinutes: 120,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T15:30:00').toISOString(),
      },
      now,
    );
    store.updateActivity(paused.id, { paused: true }, now);

    const plan = buildNotificationPlan(store.listActivities(), store.getSettings(), now, 4);
    expect(plan).toHaveLength(4);
    expect(plan.every((item) => item.activityId === active.id)).toBe(true);
    // 16:00, 20:00, skips 00:00 & 04:00 in quiet window -> 08:00, 12:00
    expect(plan.map((item) => item.at.toISOString())).toEqual([
      spDate('2026-12-01T16:00:00').toISOString(),
      spDate('2026-12-01T20:00:00').toISOString(),
      spDate('2026-12-02T08:00:00').toISOString(),
      spDate('2026-12-02T12:00:00').toISOString(),
    ]);
    // All scheduled notification IDs for the same activity must be unique
    expect(new Set(plan.map((item) => item.id)).size).toBe(4);
  });

  it('schedules only 1 pending occurrence for relative mode since next depends on completion', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T10:00:00');
    store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 120,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      now,
    );

    const plan = buildNotificationPlan(store.listActivities(), store.getSettings(), now, 4);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.at.toISOString()).toBe(spDate('2026-12-01T12:00:00').toISOString());
  });

  it('cancels stale pending notifications and schedules active ones via driver', async () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T10:00:00');
    store.createActivity(
      {
        title: 'Colírio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T14:00:00').toISOString(),
      },
      now,
    );

    const driver: NotificationDriver = {
      getPendingIds: vi.fn().mockResolvedValue([999]),
      cancel: vi.fn().mockResolvedValue(undefined),
      schedule: vi.fn().mockResolvedValue(undefined),
    };

    const count = await syncLocalNotifications(store.listActivities(), store.getSettings(), driver, now);
    expect(count).toBe(6);
    expect(driver.cancel).toHaveBeenCalledWith([999]);
    expect(driver.schedule).toHaveBeenCalledTimes(1);
  });

  it('prunes historical events when deleting an activity and wipes all local data on clearAllData', async () => {
    const storage = createMemoryStorage();
    const store = new LocalZeloStore(storage, TZ);
    const now = spDate('2026-12-01T10:00:00');

    const med = store.createActivity(
      {
        title: 'Antidepressivo 50mg',
        notes: 'Tomar com água',
        intervalMinutes: 480,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      now,
    );
    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 120,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      now,
    );

    store.completeOrSkipActivity(med.id, 'done', { now });
    store.completeOrSkipActivity(water.id, 'done', { now });
    expect(store.listRecentEvents()).toHaveLength(2);

    // Deleting med removes its historical events too
    expect(store.deleteActivity(med.id)).toBe(true);
    expect(store.listRecentEvents().map((e) => e.activityId)).toEqual([water.id]);

    // Clearing all data removes everything from storage and resets defaults
    store.updateSettings({
      ...store.getSettings(),
      privacy: { discreetNotifications: true },
    });
    store.clearAllData();
    expect(store.listActivities()).toHaveLength(0);
    expect(store.listRecentEvents()).toHaveLength(0);
    expect(store.getSettings().privacy?.discreetNotifications).toBe(false);
    expect(storage.getItem('zelo:state:v1')).toBeNull();

    const driver: NotificationDriver = {
      getPendingIds: vi.fn().mockResolvedValue([101, 102]),
      cancel: vi.fn().mockResolvedValue(undefined),
      schedule: vi.fn().mockResolvedValue(undefined),
    };
    await cancelAllLocalNotifications(driver);
    expect(driver.cancel).toHaveBeenCalledWith([101, 102]);
  });

  it('hides routine title and notes in scheduled notifications when discreetNotifications is enabled', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T10:00:00');
    const med = store.createActivity(
      {
        title: 'Insulina NPH',
        notes: '10 unidades antes do almoço',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      now,
    );

    store.updateSettings({
      ...store.getSettings(),
      privacy: { discreetNotifications: true },
    });

    const plan = buildNotificationPlan([med], store.getSettings(), now, 2);
    expect(plan).toHaveLength(2);
    for (const item of plan) {
      expect(item.title).toBe('Lembrete do Zelo');
      expect(item.body).not.toContain('Insulina');
      expect(item.body).not.toContain('10 unidades');
    }
  });
});

describe('Registro retroativo (backfill)', () => {
  it('counts a relative schedule from when it was actually done', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T09:12:00');
    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 180,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T07:00:00').toISOString(),
      },
      spDate('2026-12-01T02:00:00'),
    );

    const result = store.completeOrSkipActivity(water.id, 'done', {
      now,
      actedAt: spDate('2026-12-01T07:00:00'),
    });

    // Next alert is 10:00 (07:00 + 3h), not 12:12 (the tap + 3h).
    expect(result?.activity.nextDueAt).toBe(spDate('2026-12-01T10:00:00').toISOString());
    expect(result?.activity.lastCompletedAt).toBe(spDate('2026-12-01T07:00:00').toISOString());
    expect(result?.event).toMatchObject({
      action: 'done',
      scheduledFor: spDate('2026-12-01T07:00:00').toISOString(),
      actedAt: spDate('2026-12-01T07:00:00').toISOString(),
      recordedAt: now.toISOString(),
      source: 'backfill',
    });
  });

  it('shows the next slot as overdue when the interval already elapsed', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T09:12:00');
    const hourly = store.createActivity(
      {
        title: 'Gotas',
        intervalMinutes: 60,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T07:00:00').toISOString(),
      },
      spDate('2026-12-01T06:00:00'),
    );

    const result = store.completeOrSkipActivity(hourly.id, 'done', {
      now,
      actedAt: spDate('2026-12-01T07:00:00'),
    });

    // 08:00 is in the past, so the card keeps showing the missed instance.
    expect(result?.activity.nextDueAt).toBe(spDate('2026-12-01T08:00:00').toISOString());
  });

  it('keeps the fixed grid and still records the slot time', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T13:00:00');
    const med = store.createActivity(
      {
        title: 'Remédio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      spDate('2026-12-01T10:00:00'),
    );

    const result = store.completeOrSkipActivity(med.id, 'done', {
      now,
      actedAt: spDate('2026-12-01T12:00:00'),
    });

    expect(result?.activity.nextDueAt).toBe(spDate('2026-12-01T16:00:00').toISOString());
    expect(result?.event).toMatchObject({
      actedAt: spDate('2026-12-01T12:00:00').toISOString(),
      recordedAt: now.toISOString(),
      source: 'backfill',
    });
  });

  it('marks a confirmation made at the moment as live', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T09:12:00');
    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 180,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T07:00:00').toISOString(),
      },
      spDate('2026-12-01T02:00:00'),
    );

    const result = store.completeOrSkipActivity(water.id, 'done', { now });
    expect(result?.event.source).toBe('live');
    expect(result?.event.recordedAt).toBe(now.toISOString());
  });

  it('rejects an actedAt in the future', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T09:00:00');
    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 180,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T07:00:00').toISOString(),
      },
      spDate('2026-12-01T02:00:00'),
    );

    expect(() =>
      store.completeOrSkipActivity(water.id, 'done', {
        now,
        actedAt: spDate('2026-12-01T10:00:00'),
      }),
    ).toThrow(/actedAt must not be after now/);
  });

  it('removes the completion event when Undo restores the snapshot', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T09:12:00');
    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 180,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T07:00:00').toISOString(),
      },
      spDate('2026-12-01T02:00:00'),
    );
    const snapshot = structuredClone(store.getActivity(water.id)!);
    const result = store.completeOrSkipActivity(water.id, 'done', {
      now,
      actedAt: spDate('2026-12-01T07:00:00'),
    });
    expect(store.listRecentEvents()).toHaveLength(1);

    store.restoreActivity(snapshot, result?.event.id);

    expect(store.listRecentEvents()).toHaveLength(0);
    expect(store.getActivity(water.id)?.nextDueAt).toBe(snapshot.nextDueAt);
  });

  it('records "Já fiz às" from the edit sheet once, without duplicating on resave', () => {
    const store = new LocalZeloStore(createMemoryStorage(), TZ);
    const now = spDate('2026-12-01T09:12:00');
    const water = store.createActivity(
      {
        title: 'Beber água',
        intervalMinutes: 180,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      spDate('2026-12-01T02:00:00'),
    );

    const updated = store.updateActivity(
      water.id,
      { lastDoneAt: spDate('2026-12-01T07:00:00').toISOString() },
      now,
    );
    expect(updated?.lastCompletedAt).toBe(spDate('2026-12-01T07:00:00').toISOString());
    expect(store.listRecentEvents()).toHaveLength(1);
    expect(store.listRecentEvents()[0]).toMatchObject({
      action: 'done',
      actedAt: spDate('2026-12-01T07:00:00').toISOString(),
      source: 'backfill',
    });

    // Saving the same assertion again must not inflate the daily count.
    store.updateActivity(water.id, { lastDoneAt: spDate('2026-12-01T07:00:00').toISOString() }, now);
    expect(store.listRecentEvents()).toHaveLength(1);
  });

  it('normalizes events persisted before recordedAt and source existed', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'zelo:state:v1',
      JSON.stringify({
        version: 1,
        settings: {
          quietWindow: { enabled: false, startMinute: 21 * 60, endMinute: 7 * 60 },
          timezone: TZ,
        },
        activities: [],
        events: [
          {
            id: 'legacy-event',
            activityId: 'legacy-activity',
            action: 'done',
            scheduledFor: spDate('2026-12-01T07:00:00').toISOString(),
            actedAt: spDate('2026-12-01T09:12:00').toISOString(),
          },
        ],
      }),
    );

    const store = new LocalZeloStore(storage, TZ);
    expect(store.listRecentEvents()[0]).toMatchObject({
      id: 'legacy-event',
      recordedAt: spDate('2026-12-01T09:12:00').toISOString(),
      source: 'live',
    });
  });
});
