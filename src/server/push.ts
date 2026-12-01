import webpush from 'web-push';
import type { PushSubscriptionRecord, VapidKeys } from './db.js';
import type { PushPayload, PushSender } from './worker.js';

export function createWebPushSender(vapidKeys: VapidKeys, contactEmail = 'mailto:zelo@localhost'): PushSender {
  webpush.setVapidDetails(contactEmail, vapidKeys.publicKey, vapidKeys.privateKey);

  return {
    async send(subscription: PushSubscriptionRecord, payload: PushPayload) {
      try {
        await webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: {
              p256dh: subscription.p256dh,
              auth: subscription.auth,
            },
          },
          JSON.stringify(payload),
        );
        return { ok: true };
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : undefined;
        return {
          ok: false,
          expired: statusCode === 404 || statusCode === 410,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}
