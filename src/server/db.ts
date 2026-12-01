import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import webpush from 'web-push';
import {
  computeNextOccurrence,
  isInQuietWindow,
  type QuietWindow,
  type ScheduleMode,
} from '../shared/scheduler.js';
import type {
  Activity,
  ActivityAction,
  ActivityEvent,
  CreateActivityInput,
  Settings,
  UpdateActivityInput,
} from '../shared/types.js';

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

interface ActivityRow {
  id: string;
  title: string;
  notes: string;
  interval_minutes: number;
  mode: ScheduleMode;
  anchor_at: string;
  next_due_at: string;
  snoozed_until: string | null;
  paused: number;
  skipped_in_quiet: string;
  last_completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SettingsRow {
  dnd_enabled: number;
  dnd_start_min: number;
  dnd_end_min: number;
  timezone: string;
  vapid_public_key: string;
  vapid_private_key: string;
}

interface EventRow {
  id: string;
  activity_id: string;
  action: ActivityAction;
  scheduled_for: string;
  acted_at: string;
}

interface SubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string;
}

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const DEFAULT_DND_START = 21 * 60; // 21:00
const DEFAULT_DND_END = 7 * 60; // 07:00

function mapActivity(row: ActivityRow): Activity {
  let skipped: string[] = [];
  try {
    const parsed = JSON.parse(row.skipped_in_quiet);
    if (Array.isArray(parsed)) skipped = parsed;
  } catch {
    skipped = [];
  }

  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    intervalMinutes: row.interval_minutes,
    mode: row.mode,
    anchorAt: row.anchor_at,
    nextDueAt: row.next_due_at,
    snoozedUntil: row.snoozed_until,
    paused: row.paused === 1,
    skippedInQuiet: skipped,
    lastCompletedAt: row.last_completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ZeloStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        dnd_enabled INTEGER NOT NULL DEFAULT 1,
        dnd_start_min INTEGER NOT NULL DEFAULT ${DEFAULT_DND_START},
        dnd_end_min INTEGER NOT NULL DEFAULT ${DEFAULT_DND_END},
        timezone TEXT NOT NULL DEFAULT '${DEFAULT_TIMEZONE}',
        vapid_public_key TEXT NOT NULL,
        vapid_private_key TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        interval_minutes INTEGER NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('fixed', 'relative')),
        anchor_at TEXT NOT NULL,
        next_due_at TEXT NOT NULL,
        snoozed_until TEXT,
        paused INTEGER NOT NULL DEFAULT 0,
        skipped_in_quiet TEXT NOT NULL DEFAULT '[]',
        last_completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activity_events (
        id TEXT PRIMARY KEY,
        activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK (action IN ('done', 'skipped', 'snoozed')),
        scheduled_for TEXT NOT NULL,
        acted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notification_log (
        activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
        due_at TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (activity_id, due_at)
      );
    `);

    const existing = this.db.prepare('SELECT id FROM settings WHERE id = 1').get();
    if (!existing) {
      const vapid = webpush.generateVAPIDKeys();
      this.db
        .prepare(
          `INSERT INTO settings (id, dnd_enabled, dnd_start_min, dnd_end_min, timezone, vapid_public_key, vapid_private_key)
           VALUES (1, 1, ?, ?, ?, ?, ?)`,
        )
        .run(
          DEFAULT_DND_START,
          DEFAULT_DND_END,
          DEFAULT_TIMEZONE,
          vapid.publicKey,
          vapid.privateKey,
        );
    }
  }

  close(): void {
    this.db.close();
  }

  getSettings(): Settings {
    const row = this.db
      .prepare('SELECT dnd_enabled, dnd_start_min, dnd_end_min, timezone FROM settings WHERE id = 1')
      .get() as unknown as SettingsRow;

    return {
      quietWindow: {
        enabled: row.dnd_enabled === 1,
        startMinute: row.dnd_start_min,
        endMinute: row.dnd_end_min,
      },
      timezone: row.timezone,
    };
  }

  getVapidKeys(): VapidKeys {
    const row = this.db
      .prepare('SELECT vapid_public_key, vapid_private_key FROM settings WHERE id = 1')
      .get() as unknown as SettingsRow;

    return {
      publicKey: row.vapid_public_key,
      privateKey: row.vapid_private_key,
    };
  }

  updateSettings(next: Settings, now = new Date()): Settings {
    this.db
      .prepare(
        `UPDATE settings
         SET dnd_enabled = ?, dnd_start_min = ?, dnd_end_min = ?, timezone = ?
         WHERE id = 1`,
      )
      .run(
        next.quietWindow.enabled ? 1 : 0,
        next.quietWindow.startMinute,
        next.quietWindow.endMinute,
        next.timezone,
      );

    // Recalculate active activities whose scheduled nextDueAt now falls inside the updated quiet window
    const activities = this.listActivities();
    for (const activity of activities) {
      if (activity.paused) continue;
      const dueDate = new Date(activity.nextDueAt);
      if (isInQuietWindow(dueDate, next.quietWindow, next.timezone)) {
        const res = computeNextOccurrence({
          from: new Date(dueDate.getTime() - 1000),
          anchor: new Date(activity.anchorAt),
          intervalMinutes: activity.intervalMinutes,
          mode: activity.mode,
          quietWindow: next.quietWindow,
          timezone: next.timezone,
        });
        this.db
          .prepare(
            `UPDATE activities
             SET next_due_at = ?, skipped_in_quiet = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            res.nextAt.toISOString(),
            JSON.stringify(res.skippedInQuiet.map((d) => d.toISOString())),
            now.toISOString(),
            activity.id,
          );
      }
    }

    return this.getSettings();
  }

  listActivities(): Activity[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM activities
         ORDER BY paused ASC, COALESCE(snoozed_until, next_due_at) ASC`,
      )
      .all() as unknown as ActivityRow[];
    return rows.map(mapActivity);
  }

  getActivity(id: string): Activity | null {
    const row = this.db
      .prepare('SELECT * FROM activities WHERE id = ?')
      .get(id) as unknown as ActivityRow | undefined;
    return row ? mapActivity(row) : null;
  }

  createActivity(input: CreateActivityInput, now = new Date()): Activity {
    const settings = this.getSettings();
    const id = randomUUID();
    const nowIso = now.toISOString();

    let anchor: Date;
    let nextAt: Date;
    let skippedInQuiet: Date[] = [];

    if (input.firstDueAt) {
      const requested = new Date(input.firstDueAt);
      anchor = requested;
      if (isInQuietWindow(requested, settings.quietWindow, settings.timezone)) {
        const res = computeNextOccurrence({
          from: new Date(requested.getTime() - 1000),
          anchor: requested,
          intervalMinutes: input.intervalMinutes,
          mode: input.mode,
          quietWindow: settings.quietWindow,
          timezone: settings.timezone,
        });
        nextAt = res.nextAt;
        skippedInQuiet = res.skippedInQuiet;
      } else {
        nextAt = requested;
      }
    } else {
      anchor = now;
      const res = computeNextOccurrence({
        from: now,
        anchor: now,
        intervalMinutes: input.intervalMinutes,
        mode: input.mode,
        quietWindow: settings.quietWindow,
        timezone: settings.timezone,
      });
      nextAt = res.nextAt;
      skippedInQuiet = res.skippedInQuiet;
    }

    this.db
      .prepare(
        `INSERT INTO activities (
          id, title, notes, interval_minutes, mode, anchor_at, next_due_at,
          snoozed_until, paused, skipped_in_quiet, last_completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.title.trim(),
        (input.notes ?? '').trim(),
        input.intervalMinutes,
        input.mode,
        anchor.toISOString(),
        nextAt.toISOString(),
        JSON.stringify(skippedInQuiet.map((d) => d.toISOString())),
        nowIso,
        nowIso,
      );

    return this.getActivity(id)!;
  }

  updateActivity(id: string, input: UpdateActivityInput, now = new Date()): Activity | null {
    const existing = this.getActivity(id);
    if (!existing) return null;

    const settings = this.getSettings();
    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const notes = input.notes !== undefined ? input.notes.trim() : existing.notes;
    const intervalMinutes = input.intervalMinutes ?? existing.intervalMinutes;
    const mode = input.mode ?? existing.mode;
    const paused = input.paused !== undefined ? input.paused : existing.paused;

    let anchorAt = existing.anchorAt;
    let nextDueAt = existing.nextDueAt;
    let skippedInQuiet = existing.skippedInQuiet;
    let snoozedUntil = existing.snoozedUntil;

    if (input.firstDueAt) {
      const requested = new Date(input.firstDueAt);
      anchorAt = requested.toISOString();
      snoozedUntil = null;
      if (isInQuietWindow(requested, settings.quietWindow, settings.timezone)) {
        const res = computeNextOccurrence({
          from: new Date(requested.getTime() - 1000),
          anchor: requested,
          intervalMinutes,
          mode,
          quietWindow: settings.quietWindow,
          timezone: settings.timezone,
        });
        nextDueAt = res.nextAt.toISOString();
        skippedInQuiet = res.skippedInQuiet.map((d) => d.toISOString());
      } else {
        nextDueAt = requested.toISOString();
        skippedInQuiet = [];
      }
    } else if (
      input.intervalMinutes !== undefined ||
      input.mode !== undefined
    ) {
      const res = computeNextOccurrence({
        from: now,
        anchor: new Date(anchorAt),
        intervalMinutes,
        mode,
        quietWindow: settings.quietWindow,
        timezone: settings.timezone,
      });
      nextDueAt = res.nextAt.toISOString();
      skippedInQuiet = res.skippedInQuiet.map((d) => d.toISOString());
      snoozedUntil = null;
    }

    this.db
      .prepare(
        `UPDATE activities
         SET title = ?, notes = ?, interval_minutes = ?, mode = ?, anchor_at = ?,
             next_due_at = ?, snoozed_until = ?, paused = ?, skipped_in_quiet = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        title,
        notes,
        intervalMinutes,
        mode,
        anchorAt,
        nextDueAt,
        snoozedUntil,
        paused ? 1 : 0,
        JSON.stringify(skippedInQuiet),
        now.toISOString(),
        id,
      );

    return this.getActivity(id);
  }

  deleteActivity(id: string): boolean {
    const res = this.db.prepare('DELETE FROM activities WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  completeOrSkipActivity(id: string, action: 'done' | 'skipped', now = new Date()): Activity | null {
    const existing = this.getActivity(id);
    if (!existing) return null;

    const settings = this.getSettings();
    const scheduledFor = existing.snoozedUntil ?? existing.nextDueAt;
    const nowIso = now.toISOString();

    const res = computeNextOccurrence({
      from: now,
      anchor: new Date(existing.anchorAt),
      intervalMinutes: existing.intervalMinutes,
      mode: existing.mode,
      quietWindow: settings.quietWindow,
      timezone: settings.timezone,
    });

    const nextAnchor = existing.mode === 'relative' ? nowIso : existing.anchorAt;
    const lastCompletedAt = action === 'done' ? nowIso : existing.lastCompletedAt;

    this.db
      .prepare(
        `UPDATE activities
         SET anchor_at = ?, next_due_at = ?, snoozed_until = NULL,
             skipped_in_quiet = ?, last_completed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextAnchor,
        res.nextAt.toISOString(),
        JSON.stringify(res.skippedInQuiet.map((d) => d.toISOString())),
        lastCompletedAt,
        nowIso,
        id,
      );

    this.db
      .prepare(
        `INSERT INTO activity_events (id, activity_id, action, scheduled_for, acted_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(randomUUID(), id, action, scheduledFor, nowIso);

    return this.getActivity(id);
  }

  snoozeActivity(id: string, minutes: number, now = new Date()): Activity | null {
    const existing = this.getActivity(id);
    if (!existing) return null;

    const scheduledFor = existing.snoozedUntil ?? existing.nextDueAt;
    const snoozedUntil = new Date(now.getTime() + minutes * 60_000).toISOString();
    const nowIso = now.toISOString();

    this.db
      .prepare(
        `UPDATE activities
         SET snoozed_until = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(snoozedUntil, nowIso, id);

    this.db
      .prepare(
        `INSERT INTO activity_events (id, activity_id, action, scheduled_for, acted_at)
         VALUES (?, ?, 'snoozed', ?, ?)`,
      )
      .run(randomUUID(), id, scheduledFor, nowIso);

    return this.getActivity(id);
  }

  listRecentEvents(limit = 30): ActivityEvent[] {
    const rows = this.db
      .prepare(
        `SELECT id, activity_id, action, scheduled_for, acted_at
         FROM activity_events
         ORDER BY acted_at DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as EventRow[];

    return rows.map((r) => ({
      id: r.id,
      activityId: r.activity_id,
      action: r.action,
      scheduledFor: r.scheduled_for,
      actedAt: r.acted_at,
    }));
  }

  savePushSubscription(sub: PushSubscriptionRecord, now = new Date()): void {
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           user_agent = excluded.user_agent`,
      )
      .run(sub.endpoint, sub.p256dh, sub.auth, sub.userAgent, now.toISOString());
  }

  removePushSubscription(endpoint: string): void {
    this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
  }

  listPushSubscriptions(): PushSubscriptionRecord[] {
    const rows = this.db
      .prepare('SELECT endpoint, p256dh, auth, user_agent FROM push_subscriptions')
      .all() as unknown as SubscriptionRow[];
    return rows.map((r) => ({
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
      userAgent: r.user_agent,
    }));
  }

  wasNotificationSent(activityId: string, dueAt: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM notification_log WHERE activity_id = ? AND due_at = ?')
      .get(activityId, dueAt);
    return Boolean(row);
  }

  markNotificationSent(activityId: string, dueAt: string, now = new Date()): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO notification_log (activity_id, due_at, sent_at)
         VALUES (?, ?, ?)`,
      )
      .run(activityId, dueAt, now.toISOString());
  }
}
