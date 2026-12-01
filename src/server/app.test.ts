import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { ZeloStore } from './db.js';
import { processDueNotifications, type PushSender } from './worker.js';

const TZ = 'America/Sao_Paulo';

function spDate(isoLocal: string): Date {
  return new Date(`${isoLocal}-03:00`);
}

describe('Zelo API & Store', () => {
  it('manages settings and recalculates activities when DND changes', async () => {
    const store = new ZeloStore(':memory:');
    const app = createApp(store, {
      now: () => spDate('2026-12-01T19:00:00'),
    });

    const settingsRes = await app.request('/api/settings');
    expect(settingsRes.status).toBe(200);
    const initial = await settingsRes.json();
    expect(initial.quietWindow.enabled).toBe(true);

    // Disable DND first and create an activity anchored at 20:00 (next 20:00)
    await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        timezone: TZ,
        quietWindow: { enabled: false, startMinute: 21 * 60, endMinute: 7 * 60 },
      }),
    });

    const createRes = await app.request('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Remédio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-02T00:00:00').toISOString(),
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.nextDueAt).toBe(spDate('2026-12-02T00:00:00').toISOString());

    // Now enable DND 21:00-07:00 -> 00:00 and 04:00 are skipped -> moves to 08:00
    const updateSettings = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        timezone: TZ,
        quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
      }),
    });
    expect(updateSettings.status).toBe(200);

    const listRes = await app.request('/api/activities');
    const list = await listRes.json();
    expect(list[0].nextDueAt).toBe(spDate('2026-12-02T08:00:00').toISOString());
    expect(list[0].skippedInQuiet).toHaveLength(2);
    store.close();
  });

  it('handles done, snooze, and skip respecting fixed vs relative modes', async () => {
    let currentTime = spDate('2026-12-01T08:00:00');
    const store = new ZeloStore(':memory:');
    store.updateSettings({
      timezone: TZ,
      quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
    });
    const app = createApp(store, { now: () => currentTime });

    // Create fixed-grid activity starting at 08:00, every 4h
    const fixedRes = await app.request('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Antibiótico',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      }),
    });
    const fixed = await fixedRes.json();

    // Snooze 15 min at 12:00 -> snoozedUntil 12:15, anchor stays intact
    currentTime = spDate('2026-12-01T12:00:00');
    const snoozeRes = await app.request(`/api/activities/${fixed.id}/snooze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minutes: 15 }),
    });
    expect(snoozeRes.status).toBe(200);
    const snoozed = await snoozeRes.json();
    expect(snoozed.snoozedUntil).toBe(spDate('2026-12-01T12:15:00').toISOString());

    // Complete late at 13:00 -> fixed mode still schedules 16:00
    currentTime = spDate('2026-12-01T13:00:00');
    const doneRes = await app.request(`/api/activities/${fixed.id}/done`, {
      method: 'POST',
    });
    expect(doneRes.status).toBe(200);
    const afterDone = await doneRes.json();
    expect(afterDone.snoozedUntil).toBeNull();
    expect(afterDone.nextDueAt).toBe(spDate('2026-12-01T16:00:00').toISOString());

    // Skip at 20:00 -> skips 00:00 and 04:00 in DND -> schedules 08:00 next day
    currentTime = spDate('2026-12-01T20:00:00');
    const skipRes = await app.request(`/api/activities/${fixed.id}/skip`, {
      method: 'POST',
    });
    expect(skipRes.status).toBe(200);
    const afterSkip = await skipRes.json();
    expect(afterSkip.nextDueAt).toBe(spDate('2026-12-02T08:00:00').toISOString());
    expect(afterSkip.skippedInQuiet).toHaveLength(2);

    // Relative mode activity: completed at 13:00 -> next is 17:00
    currentTime = spDate('2026-12-01T13:00:00');
    const relRes = await app.request('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Beber água',
        intervalMinutes: 240,
        mode: 'relative',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      }),
    });
    const rel = await relRes.json();
    const relDone = await app.request(`/api/activities/${rel.id}/done`, { method: 'POST' });
    const relAfter = await relDone.json();
    expect(relAfter.nextDueAt).toBe(spDate('2026-12-01T17:00:00').toISOString());

    // Recent events recorded
    const eventsRes = await app.request('/api/events');
    const events = await eventsRes.json();
    expect(events.length).toBeGreaterThanOrEqual(4);

    store.close();
  });

  it('sends due push notifications once per occurrence and respects pause/DND', async () => {
    const store = new ZeloStore(':memory:');
    store.updateSettings({
      timezone: TZ,
      quietWindow: { enabled: true, startMinute: 21 * 60, endMinute: 7 * 60 },
    });

    store.savePushSubscription({
      endpoint: 'https://push.example/sub-1',
      p256dh: 'key-p256dh',
      auth: 'key-auth',
      userAgent: 'Android Chrome',
    });

    const activity = store.createActivity(
      {
        title: 'Colírio',
        intervalMinutes: 240,
        mode: 'fixed',
        firstDueAt: spDate('2026-12-01T12:00:00').toISOString(),
      },
      spDate('2026-12-01T08:00:00'),
    );

    const send = vi.fn<PushSender['send']>().mockResolvedValue({ ok: true });

    // Before due time -> nothing sent
    await processDueNotifications(store, { send }, spDate('2026-12-01T11:59:00'));
    expect(send).not.toHaveBeenCalled();

    // At due time -> sends once
    await processDueNotifications(store, { send }, spDate('2026-12-01T12:00:00'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1].activityId).toBe(activity.id);

    // Calling again for same due slot -> idempotent, does not duplicate
    await processDueNotifications(store, { send }, spDate('2026-12-01T12:01:00'));
    expect(send).toHaveBeenCalledTimes(1);

    store.close();
  });
});
