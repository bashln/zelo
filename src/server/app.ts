import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import type { ZeloStore } from './db.js';
import type { PushSender } from './worker.js';
import { createWebPushSender } from './push.js';
import type { ScheduleMode } from '../shared/scheduler.js';

export interface AppOptions {
  now?: () => Date;
  pushSender?: PushSender;
  clientDistDir?: string;
}

function isValidMode(value: unknown): value is ScheduleMode {
  return value === 'fixed' || value === 'relative';
}

export function createApp(store: ZeloStore, options: AppOptions = {}): Hono {
  const app = new Hono();
  const getNow = options.now ?? (() => new Date());
  const pushSender = options.pushSender ?? createWebPushSender(store.getVapidKeys());

  app.get('/api/health', (c) => {
    return c.json({ ok: true, now: getNow().toISOString() });
  });

  app.get('/api/settings', (c) => {
    return c.json(store.getSettings());
  });

  app.put('/api/settings', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Corpo JSON inválido.' }, 400);
    }

    const qw = body.quietWindow;
    if (
      !qw ||
      typeof qw.enabled !== 'boolean' ||
      typeof qw.startMinute !== 'number' ||
      typeof qw.endMinute !== 'number' ||
      qw.startMinute < 0 ||
      qw.startMinute >= 1440 ||
      qw.endMinute < 0 ||
      qw.endMinute >= 1440
    ) {
      return c.json({ error: 'Janela de Não Perturbe inválida.' }, 400);
    }

    const timezone = typeof body.timezone === 'string' && body.timezone.trim()
      ? body.timezone.trim()
      : 'America/Sao_Paulo';

    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
    } catch {
      return c.json({ error: `Fuso horário inválido: ${timezone}` }, 400);
    }

    const updated = store.updateSettings(
      {
        quietWindow: {
          enabled: qw.enabled,
          startMinute: Math.floor(qw.startMinute),
          endMinute: Math.floor(qw.endMinute),
        },
        timezone,
      },
      getNow(),
    );

    return c.json(updated);
  });

  app.get('/api/activities', (c) => {
    return c.json(store.listActivities());
  });

  app.post('/api/activities', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Corpo JSON inválido.' }, 400);
    }

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      return c.json({ error: 'Informe um nome para a atividade.' }, 400);
    }

    const intervalMinutes = Number(body.intervalMinutes);
    if (!Number.isFinite(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 10080) {
      return c.json({ error: 'Intervalo deve ser entre 5 minutos e 7 dias.' }, 400);
    }

    const mode: ScheduleMode = isValidMode(body.mode) ? body.mode : 'fixed';
    const notes = typeof body.notes === 'string' ? body.notes : '';
    const firstDueAt =
      typeof body.firstDueAt === 'string' && !Number.isNaN(Date.parse(body.firstDueAt))
        ? body.firstDueAt
        : undefined;

    const created = store.createActivity(
      {
        title,
        notes,
        intervalMinutes: Math.round(intervalMinutes),
        mode,
        firstDueAt,
      },
      getNow(),
    );

    return c.json(created, 201);
  });

  app.patch('/api/activities/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Corpo JSON inválido.' }, 400);
    }

    const patch: Record<string, unknown> = {};
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return c.json({ error: 'Nome da atividade não pode ser vazio.' }, 400);
      }
      patch.title = body.title.trim();
    }
    if (body.notes !== undefined && typeof body.notes === 'string') {
      patch.notes = body.notes;
    }
    if (body.intervalMinutes !== undefined) {
      const iv = Number(body.intervalMinutes);
      if (!Number.isFinite(iv) || iv < 5 || iv > 10080) {
        return c.json({ error: 'Intervalo deve ser entre 5 minutos e 7 dias.' }, 400);
      }
      patch.intervalMinutes = Math.round(iv);
    }
    if (body.mode !== undefined) {
      if (!isValidMode(body.mode)) {
        return c.json({ error: 'Modo inválido (use fixed ou relative).' }, 400);
      }
      patch.mode = body.mode;
    }
    if (body.paused !== undefined && typeof body.paused === 'boolean') {
      patch.paused = body.paused;
    }
    if (body.firstDueAt !== undefined && typeof body.firstDueAt === 'string') {
      if (Number.isNaN(Date.parse(body.firstDueAt))) {
        return c.json({ error: 'Horário inicial inválido.' }, 400);
      }
      patch.firstDueAt = body.firstDueAt;
    }

    const updated = store.updateActivity(id, patch, getNow());
    if (!updated) {
      return c.json({ error: 'Atividade não encontrada.' }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/activities/:id', (c) => {
    const ok = store.deleteActivity(c.req.param('id'));
    if (!ok) {
      return c.json({ error: 'Atividade não encontrada.' }, 404);
    }
    return c.json({ ok: true });
  });

  app.post('/api/activities/:id/done', (c) => {
    const updated = store.completeOrSkipActivity(c.req.param('id'), 'done', getNow());
    if (!updated) {
      return c.json({ error: 'Atividade não encontrada.' }, 404);
    }
    return c.json(updated);
  });

  app.post('/api/activities/:id/skip', (c) => {
    const updated = store.completeOrSkipActivity(c.req.param('id'), 'skipped', getNow());
    if (!updated) {
      return c.json({ error: 'Atividade não encontrada.' }, 404);
    }
    return c.json(updated);
  });

  app.post('/api/activities/:id/snooze', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const minutes = Number(body?.minutes ?? 15);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 480) {
      return c.json({ error: 'Snooze deve ser entre 1 e 480 minutos.' }, 400);
    }
    const updated = store.snoozeActivity(c.req.param('id'), Math.round(minutes), getNow());
    if (!updated) {
      return c.json({ error: 'Atividade não encontrada.' }, 404);
    }
    return c.json(updated);
  });

  app.get('/api/events', (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? 30) || 30, 100);
    return c.json(store.listRecentEvents(limit));
  });

  app.get('/api/push/public-key', (c) => {
    return c.json({
      publicKey: store.getVapidKeys().publicKey,
      subscriptionCount: store.listPushSubscriptions().length,
    });
  });

  app.post('/api/push/subscribe', async (c) => {
    const body = await c.req.json().catch(() => null);
    const endpoint = body?.endpoint;
    const p256dh = body?.keys?.p256dh;
    const auth = body?.keys?.auth;
    if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string') {
      return c.json({ error: 'Assinatura Web Push inválida.' }, 400);
    }

    store.savePushSubscription(
      {
        endpoint,
        p256dh,
        auth,
        userAgent: c.req.header('user-agent') ?? '',
      },
      getNow(),
    );

    return c.json({ ok: true, subscriptionCount: store.listPushSubscriptions().length });
  });

  app.post('/api/push/unsubscribe', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.endpoint === 'string') {
      store.removePushSubscription(body.endpoint);
    }
    return c.json({ ok: true, subscriptionCount: store.listPushSubscriptions().length });
  });

  app.post('/api/push/test', async (c) => {
    const subs = store.listPushSubscriptions();
    if (subs.length === 0) {
      return c.json({ error: 'Nenhum dispositivo inscrito para notificações.' }, 400);
    }

    let delivered = 0;
    for (const sub of subs) {
      const res = await pushSender.send(sub, {
        activityId: 'test',
        title: 'Zelo está pronto',
        body: 'Suas notificações estão funcionando normalmente.',
        dueAt: getNow().toISOString(),
        tag: 'zelo-test',
      });
      if (res.ok) delivered += 1;
      else if (res.expired) store.removePushSubscription(sub.endpoint);
    }

    return c.json({ ok: delivered > 0, delivered });
  });

  const distDir = options.clientDistDir ?? resolve(process.cwd(), 'dist/client');
  if (existsSync(distDir)) {
    app.use('/*', serveStatic({ root: distDir }));
    app.get('*', (c) => {
      const indexPath = join(distDir, 'index.html');
      if (existsSync(indexPath)) {
        return c.html(readFileSync(indexPath, 'utf-8'));
      }
      return c.text('Zelo UI não encontrada. Rode npm run build.', 404);
    });
  }

  return app;
}
