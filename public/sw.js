/* Zelo Service Worker — handles Web Push & quick notification actions */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data = {
    activityId: '',
    title: 'Zelo',
    body: 'Hora da sua rotina.',
    tag: 'zelo-reminder',
  };

  try {
    data = { ...data, ...event.data.json() };
  } catch {
    data.body = event.data.text();
  }

  const actions =
    data.activityId && data.activityId !== 'test'
      ? [
          { action: 'done', title: 'Feito' },
          { action: 'snooze_15', title: 'Adiar 15m' },
        ]
      : [];

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: data.tag,
      renotify: true,
      data: { activityId: data.activityId },
      actions,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  const activityId = event.notification.data?.activityId;
  const action = event.action;
  event.notification.close();

  const notifyClients = () => {
    try {
      const channel = new BroadcastChannel('zelo-sync');
      channel.postMessage({ type: 'refresh' });
      channel.close();
    } catch {
      // BroadcastChannel may not be available in all contexts
    }
  };

  if (activityId && activityId !== 'test' && action === 'done') {
    event.waitUntil(
      fetch(`/api/activities/${encodeURIComponent(activityId)}/done`, { method: 'POST' })
        .then(notifyClients)
        .catch(() => undefined),
    );
    return;
  }

  if (activityId && activityId !== 'test' && action === 'snooze_15') {
    event.waitUntil(
      fetch(`/api/activities/${encodeURIComponent(activityId)}/snooze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minutes: 15 }),
      })
        .then(notifyClients)
        .catch(() => undefined),
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow('/');
    }),
  );
});
