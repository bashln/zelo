import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { computeNextOccurrence, formatFrequency } from '../shared/scheduler.js';
import type { Activity, Settings } from '../shared/types.js';

export const LEGACY_REMINDER_CHANNEL_ID = 'zelo-reminders';
export const REMINDER_CHANNEL_ID = 'zelo-reminders-v2';
export const REMINDER_ACTION_TYPE_ID = 'ZELO_REMINDER';
const TEST_NOTIFICATION_ID = 777001;
const DEFAULT_FIXED_LOOKAHEAD = 6;
const DISCREET_NOTIFICATION_TITLE = 'Lembrete do Zelo';
const DISCREET_NOTIFICATION_BODY = 'Você tem uma rotina agendada agora.';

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

/** Stable positive 31-bit integer ID from activity UUID + slot index for Android NotificationManager */
export function notificationIdForActivity(activityId: string, slotIndex = 0): number {
  let hash = 0;
  for (let i = 0; i < activityId.length; i++) {
    hash = (hash * 31 + activityId.charCodeAt(i)) | 0;
  }
  const base = (Math.abs(hash) % 100_000_000) * 16 + 100;
  return base + slotIndex;
}

export function buildNotificationPlan(
  activities: Activity[],
  settings: Settings,
  now = new Date(),
  fixedLookahead = DEFAULT_FIXED_LOOKAHEAD,
): ScheduledItem[] {
  const nowMs = now.getTime();
  const items: ScheduledItem[] = [];
  const discreet = Boolean(settings.privacy?.discreetNotifications);

  for (const activity of activities) {
    if (activity.paused) continue;
    const freqLabel = formatFrequency(activity.intervalMinutes, activity.timesPerDay);
    const title = discreet ? DISCREET_NOTIFICATION_TITLE : activity.title;
    const body = discreet
      ? DISCREET_NOTIFICATION_BODY
      : activity.notes
        ? `${activity.notes} · ${freqLabel}`
        : `Hora da sua rotina (${freqLabel.toLowerCase()})`;

    const firstIso = activity.snoozedUntil ?? activity.nextDueAt;
    const firstDate = new Date(firstIso);
    let slotIndex = 0;

    if (!Number.isNaN(firstDate.getTime()) && firstDate.getTime() > nowMs) {
      items.push({
        id: notificationIdForActivity(activity.id, slotIndex++),
        activityId: activity.id,
        title,
        body,
        at: firstDate,
      });
    }

    // Relative mode depends on when the user actually taps "Já fiz", so only 1 alert is scheduled
    if (activity.mode !== 'fixed') continue;

    let cursorFrom =
      !Number.isNaN(firstDate.getTime()) && firstDate.getTime() > nowMs ? firstDate : now;
    let anchor = new Date(activity.anchorAt);
    const quietBehavior = activity.quietBehavior ?? 'skip';

    while (slotIndex < fixedLookahead) {
      const next = computeNextOccurrence({
        from: cursorFrom,
        anchor,
        intervalMinutes: activity.intervalMinutes,
        mode: 'fixed',
        quietBehavior,
        quietWindow: settings.quietWindow,
        timezone: settings.timezone,
      });
      if (next.nextAt.getTime() <= nowMs) break;
      items.push({
        id: notificationIdForActivity(activity.id, slotIndex++),
        activityId: activity.id,
        title,
        body,
        at: next.nextAt,
      });
      cursorFrom = next.nextAt;
      if (quietBehavior === 'wake' && next.skippedInQuiet.length > 0) {
        anchor = next.nextAt;
      }
    }
  }

  return items;
}

export async function syncLocalNotifications(
  activities: Activity[],
  settings: Settings,
  driver: NotificationDriver,
  now = new Date(),
): Promise<number> {
  const pendingIds = await driver.getPendingIds();
  const idsToCancel = pendingIds.filter((id) => id !== TEST_NOTIFICATION_ID);
  if (idsToCancel.length > 0) {
    await driver.cancel(idsToCancel);
  }

  const plan = buildNotificationPlan(activities, settings, now);
  if (plan.length > 0) {
    await driver.schedule(plan);
  }
  return plan.length;
}

export async function cancelAllLocalNotifications(
  driver: NotificationDriver = capacitorNotificationDriver,
): Promise<void> {
  const pendingIds = await driver.getPendingIds();
  if (pendingIds.length > 0) {
    await driver.cancel(pendingIds);
  }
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
export type ExactAlarmStatus = 'web-preview' | 'granted' | 'denied';

export interface InitNativeNotificationsResult {
  status: NativeNotificationStatus;
  exactAlarm: ExactAlarmStatus;
  dispose: () => void;
}

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform();
}

export async function checkNativeExactAlarmStatus(): Promise<ExactAlarmStatus> {
  if (!isNativeAndroid()) return 'web-preview';
  try {
    const res = await LocalNotifications.checkExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'granted';
  }
}

export async function openNativeExactAlarmSettings(): Promise<ExactAlarmStatus> {
  if (!isNativeAndroid()) return 'web-preview';
  try {
    const res = await LocalNotifications.changeExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return checkNativeExactAlarmStatus();
  }
}

export async function initNativeNotifications(
  onAction: (activityId: string, actionId: 'done' | 'snooze_15') => void,
): Promise<InitNativeNotificationsResult> {
  if (!isNativeAndroid()) {
    return {
      status: 'web-preview',
      exactAlarm: 'web-preview',
      dispose: () => {},
    };
  }

  // Migrate away from legacy VISIBILITY_PUBLIC channel so lockscreen respects private visibility
  await LocalNotifications.deleteChannel({ id: LEGACY_REMINDER_CHANNEL_ID }).catch(() => {});

  await LocalNotifications.createChannel({
    id: REMINDER_CHANNEL_ID,
    name: 'Lembretes do Zelo',
    description: 'Alertas privados das suas rotinas por intervalo',
    importance: 4,
    // 0 = NotificationCompat.VISIBILITY_PRIVATE (hides sensitive details on locked screen)
    visibility: 0,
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

  const handle: PluginListenerHandle = await LocalNotifications.addListener(
    'localNotificationActionPerformed',
    (event) => {
      const activityId = event.notification.extra?.activityId as string | undefined;
      if (!activityId) return;
      if (event.actionId === 'done' || event.actionId === 'snooze_15') {
        onAction(activityId, event.actionId);
      }
    },
  );

  const [perm, exactAlarm] = await Promise.all([
    LocalNotifications.checkPermissions(),
    checkNativeExactAlarmStatus(),
  ]);

  let status: NativeNotificationStatus = 'prompt';
  if (perm.display === 'granted') status = 'granted';
  else if (perm.display === 'denied') status = 'denied';

  return {
    status,
    exactAlarm,
    dispose: () => {
      void handle.remove();
    },
  };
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
