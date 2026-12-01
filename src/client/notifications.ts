import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { formatInterval } from '../shared/scheduler.js';
import type { Activity } from '../shared/types.js';

export const REMINDER_CHANNEL_ID = 'zelo-reminders';
export const REMINDER_ACTION_TYPE_ID = 'ZELO_REMINDER';
const TEST_NOTIFICATION_ID = 777001;

export interface ScheduledItem {
  id: number;
  activityId: string;
  title: string;
  body: string;
  at: Date;
}

export interface NotificationDriver {
  getPendingIds(): Promise<number[]>;
  cancel(ids: number[]): Promise<void>;
  schedule(items: ScheduledItem[]): Promise<void>;
}

/** Stable positive 31-bit integer ID from activity UUID for Android NotificationManager */
export function notificationIdForActivity(activityId: string): number {
  let hash = 0;
  for (let i = 0; i < activityId.length; i++) {
    hash = (hash * 31 + activityId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 2_000_000_000 || 1;
}

export function buildNotificationPlan(activities: Activity[], now = new Date()): ScheduledItem[] {
  const nowMs = now.getTime();
  const items: ScheduledItem[] = [];

  for (const activity of activities) {
    if (activity.paused) continue;
    const dueIso = activity.snoozedUntil ?? activity.nextDueAt;
    const at = new Date(dueIso);
    if (Number.isNaN(at.getTime()) || at.getTime() <= nowMs) continue;

    items.push({
      id: notificationIdForActivity(activity.id),
      activityId: activity.id,
      title: activity.title,
      body: activity.notes
        ? `${activity.notes} · A cada ${formatInterval(activity.intervalMinutes)}`
        : `Hora da sua rotina (a cada ${formatInterval(activity.intervalMinutes)})`,
      at,
    });
  }

  return items;
}

export async function syncLocalNotifications(
  activities: Activity[],
  driver: NotificationDriver,
  now = new Date(),
): Promise<number> {
  const pendingIds = await driver.getPendingIds();
  const idsToCancel = pendingIds.filter((id) => id !== TEST_NOTIFICATION_ID);
  if (idsToCancel.length > 0) {
    await driver.cancel(idsToCancel);
  }

  const plan = buildNotificationPlan(activities, now);
  if (plan.length > 0) {
    await driver.schedule(plan);
  }
  return plan.length;
}

export const capacitorNotificationDriver: NotificationDriver = {
  async getPendingIds() {
    const { notifications } = await LocalNotifications.getPending();
    return notifications.map((n) => n.id);
  },
  async cancel(ids) {
    await LocalNotifications.cancel({
      notifications: ids.map((id) => ({ id })),
    });
  },
  async schedule(items) {
    await LocalNotifications.schedule({
      notifications: items.map((item) => ({
        id: item.id,
        title: item.title,
        body: item.body,
        channelId: REMINDER_CHANNEL_ID,
        actionTypeId: REMINDER_ACTION_TYPE_ID,
        schedule: {
          at: item.at,
          allowWhileIdle: true,
        },
        extra: {
          activityId: item.activityId,
        },
      })),
    });
  },
};

export type NativeNotificationStatus = 'web-preview' | 'prompt' | 'granted' | 'denied';

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform();
}

export async function initNativeNotifications(
  onAction: (activityId: string, actionId: 'done' | 'snooze_15') => void,
): Promise<NativeNotificationStatus> {
  if (!isNativeAndroid()) {
    return 'web-preview';
  }

  await LocalNotifications.createChannel({
    id: REMINDER_CHANNEL_ID,
    name: 'Lembretes do Zelo',
    description: 'Alertas das suas rotinas por intervalo',
    importance: 4,
    visibility: 1,
    vibration: true,
  });

  await LocalNotifications.registerActionTypes({
    types: [
      {
        id: REMINDER_ACTION_TYPE_ID,
        actions: [
          { id: 'done', title: 'Feito' },
          { id: 'snooze_15', title: 'Adiar 15m' },
        ],
      },
    ],
  });

  await LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const activityId = event.notification.extra?.activityId as string | undefined;
    if (!activityId) return;
    if (event.actionId === 'done' || event.actionId === 'snooze_15') {
      onAction(activityId, event.actionId);
    }
  });

  const perm = await LocalNotifications.checkPermissions();
  if (perm.display === 'granted') return 'granted';
  if (perm.display === 'denied') return 'denied';
  return 'prompt';
}

export async function requestNativeNotificationPermission(): Promise<NativeNotificationStatus> {
  if (!isNativeAndroid()) return 'web-preview';
  const perm = await LocalNotifications.requestPermissions();
  if (perm.display === 'granted') return 'granted';
  return 'denied';
}

export async function scheduleTestLocalNotification(): Promise<void> {
  if (!isNativeAndroid()) return;
  await LocalNotifications.schedule({
    notifications: [
      {
        id: TEST_NOTIFICATION_ID,
        title: 'Zelo está pronto',
        body: 'Notificação local offline funcionando no seu Android!',
        channelId: REMINDER_CHANNEL_ID,
        schedule: {
          at: new Date(Date.now() + 5000),
          allowWhileIdle: true,
        },
      },
    ],
  });
}
