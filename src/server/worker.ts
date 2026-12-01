import { formatInterval, isInQuietWindow } from '../shared/scheduler.js';
import type { PushSubscriptionRecord, ZeloStore } from './db.js';

export interface PushPayload {
  activityId: string;
  title: string;
  body: string;
  dueAt: string;
  tag: string;
}

export interface PushSender {
  send(
    subscription: PushSubscriptionRecord,
    payload: PushPayload,
  ): Promise<{ ok: boolean; expired?: boolean; error?: string }>;
}

export async function processDueNotifications(
  store: ZeloStore,
  sender: PushSender,
  now = new Date(),
): Promise<{ sent: number }> {
  const settings = store.getSettings();
  const subscriptions = store.listPushSubscriptions();
  if (subscriptions.length === 0) {
    return { sent: 0 };
  }

  // Never disturb during quiet hours
  if (isInQuietWindow(now, settings.quietWindow, settings.timezone)) {
    return { sent: 0 };
  }

  const activities = store.listActivities();
  let sent = 0;

  for (const activity of activities) {
    if (activity.paused) continue;
    const dueAt = activity.snoozedUntil ?? activity.nextDueAt;
    const dueMs = new Date(dueAt).getTime();
    if (dueMs > now.getTime()) continue;

    if (store.wasNotificationSent(activity.id, dueAt)) continue;

    const payload: PushPayload = {
      activityId: activity.id,
      title: activity.title,
      body: activity.notes
        ? `${activity.notes} · A cada ${formatInterval(activity.intervalMinutes)}`
        : `Hora da sua rotina (a cada ${formatInterval(activity.intervalMinutes)})`,
      dueAt,
      tag: `zelo-${activity.id}`,
    };

    let deliveredToAny = false;
    for (const sub of subscriptions) {
      const result = await sender.send(sub, payload);
      if (result.ok) {
        deliveredToAny = true;
      } else if (result.expired) {
        store.removePushSubscription(sub.endpoint);
      }
    }

    if (deliveredToAny) {
      store.markNotificationSent(activity.id, dueAt, now);
      sent += 1;
    }
  }

  return { sent };
}

export function startNotificationWorker(
  store: ZeloStore,
  sender: PushSender,
  intervalMs = 15_000,
): () => void {
  const timer = setInterval(() => {
    void processDueNotifications(store, sender).catch((err) => {
      console.error('[zelo:worker] error checking due notifications:', err);
    });
  }, intervalMs);

  timer.unref?.();
  return () => clearInterval(timer);
}
