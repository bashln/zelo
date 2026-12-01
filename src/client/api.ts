import type {
  Activity,
  CreateActivityInput,
  Settings,
  UpdateActivityInput,
} from '../shared/types.js';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error ?? `Erro ${res.status}`);
  }
  return data as T;
}

export const api = {
  getSettings: () => requestJson<Settings>('/api/settings'),
  updateSettings: (settings: Settings) =>
    requestJson<Settings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  listActivities: () => requestJson<Activity[]>('/api/activities'),
  createActivity: (input: CreateActivityInput) =>
    requestJson<Activity>('/api/activities', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateActivity: (id: string, input: UpdateActivityInput) =>
    requestJson<Activity>(`/api/activities/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteActivity: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/activities/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  markDone: (id: string) =>
    requestJson<Activity>(`/api/activities/${encodeURIComponent(id)}/done`, {
      method: 'POST',
    }),
  skipActivity: (id: string) =>
    requestJson<Activity>(`/api/activities/${encodeURIComponent(id)}/skip`, {
      method: 'POST',
    }),
  snoozeActivity: (id: string, minutes: number) =>
    requestJson<Activity>(`/api/activities/${encodeURIComponent(id)}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ minutes }),
    }),
  getPushPublicKey: () =>
    requestJson<{ publicKey: string; subscriptionCount: number }>('/api/push/public-key'),
  subscribePush: (subscription: PushSubscriptionJSON) =>
    requestJson<{ ok: boolean; subscriptionCount: number }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(subscription),
    }),
  sendTestPush: () =>
    requestJson<{ ok: boolean; delivered: number }>('/api/push/test', {
      method: 'POST',
    }),
};

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export type PushSupportState =
  | 'unsupported'
  | 'insecure'
  | 'denied'
  | 'prompt'
  | 'subscribed';

export async function detectPushState(): Promise<PushSupportState> {
  if (typeof window === 'undefined') return 'unsupported';
  if (!window.isSecureContext) return 'insecure';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';

  const registration = await navigator.serviceWorker.getRegistration('/sw.js');
  if (registration) {
    const existing = await registration.pushManager.getSubscription();
    if (existing) return 'subscribed';
  }
  return 'prompt';
}

export async function enablePushNotifications(): Promise<void> {
  if (!window.isSecureContext) {
    throw new Error('Notificações no celular exigem HTTPS (ou localhost no PC).');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Permissão de notificação negada no navegador.');
  }

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  const { publicKey } = await api.getPushPublicKey();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  await api.subscribePush(subscription.toJSON());
}
