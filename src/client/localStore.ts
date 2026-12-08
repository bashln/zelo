import {
  computeNextOccurrence,
  intervalMinutesFromTimesPerDay,
  isDailyFrequency,
  isInQuietWindow,
} from '../shared/scheduler.js';
import type {
  Activity,
  ActivityAction,
  ActivityEvent,
  ActivityEventSource,
  AppearanceSettings,
  CreateActivityInput,
  PrivacySettings,
  Settings,
  UpdateActivityInput,
} from '../shared/types.js';

const DEFAULT_APPEARANCE: AppearanceSettings = {
  font: 'serif',
  theme: 'system',
};

const DEFAULT_PRIVACY: PrivacySettings = {
  discreetNotifications: false,
};

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

interface PersistedState {
  version: 1;
  settings: Settings;
  activities: Activity[];
  events: ActivityEvent[];
}

interface LegacyActivityEvent {
  id: string;
  activityId: string;
  action: ActivityAction;
  scheduledFor: string;
  actedAt: string;
  recordedAt?: string;
  source?: ActivityEventSource;
}

export interface CompleteActivityOptions {
  /** Device clock when the action was confirmed. Defaults to now. */
  now?: Date;
  /**
   * When the action actually happened. Defaults to `now`.
   * A past value is a backfill; a future value is rejected.
   */
  actedAt?: Date;
}

export interface ActivityActionResult {
  activity: Activity;
  event: ActivityEvent;
}

const STORAGE_KEY = 'zelo:state:v1';
const DEFAULT_DND_START = 21 * 60;
const DEFAULT_DND_END = 7 * 60;
const MAX_EVENTS = 100;

function normalizeEvent(event: LegacyActivityEvent): ActivityEvent {
  const actedAt = typeof event.actedAt === 'string' ? event.actedAt : new Date(0).toISOString();
  return {
    ...event,
    actedAt,
    recordedAt: typeof event.recordedAt === 'string' ? event.recordedAt : actedAt,
    source: event.source === 'backfill' ? 'backfill' : 'live',
  };
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `zelo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function defaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

export class LocalZeloStore {
  private state: PersistedState;

  constructor(
    private readonly storage: StorageAdapter,
    timezone = defaultTimezone(),
  ) {
    this.state = this.load(timezone);
  }

  private load(timezone: string): PersistedState {
    const raw = this.storage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as PersistedState;
        if (parsed && parsed.version === 1 && parsed.settings && Array.isArray(parsed.activities)) {
          return {
            version: 1,
            settings: {
              ...parsed.settings,
              appearance: {
                ...DEFAULT_APPEARANCE,
                ...(parsed.settings.appearance ?? {}),
              },
              privacy: {
                ...DEFAULT_PRIVACY,
                ...(parsed.settings.privacy ?? {}),
              },
            },
            activities: parsed.activities,
            events: Array.isArray(parsed.events)
              ? (parsed.events as LegacyActivityEvent[]).map(normalizeEvent)
              : [],
          };
        }
      } catch {
        // Corrupt local storage falls back to clean defaults
      }
    }

    const initial: PersistedState = {
      version: 1,
      settings: {
        quietWindow: {
          enabled: false,
          startMinute: DEFAULT_DND_START,
          endMinute: DEFAULT_DND_END,
        },
        timezone,
        appearance: { ...DEFAULT_APPEARANCE },
        privacy: { ...DEFAULT_PRIVACY },
      },
      activities: [],
      events: [],
    };
    this.save(initial);
    return initial;
  }

  private save(nextState = this.state): void {
    this.state = nextState;
    this.storage.setItem(STORAGE_KEY, JSON.stringify(nextState));
  }

  getSettings(): Settings {
    return structuredClone(this.state.settings);
  }

  updateSettings(next: Settings, now = new Date()): Settings {
    const updatedActivities = this.state.activities.map((activity) => {
      if (activity.paused || activity.quietBehavior === 'ignore') return activity;
      const dueDate = new Date(activity.nextDueAt);
      if (!isInQuietWindow(dueDate, next.quietWindow, next.timezone)) {
        return activity;
      }

      const res = computeNextOccurrence({
        from: new Date(dueDate.getTime() - 1000),
        anchor: new Date(activity.anchorAt),
        intervalMinutes: activity.intervalMinutes,
        mode: activity.mode,
        quietBehavior: activity.quietBehavior ?? 'skip',
        quietWindow: next.quietWindow,
        timezone: next.timezone,
      });

      return {
        ...activity,
        anchorAt:
          activity.quietBehavior === 'wake' && res.skippedInQuiet.length > 0
            ? res.nextAt.toISOString()
            : activity.anchorAt,
        nextDueAt: res.nextAt.toISOString(),
        skippedInQuiet: res.skippedInQuiet.map((d) => d.toISOString()),
        updatedAt: now.toISOString(),
      };
    });

    this.save({
      ...this.state,
      settings: structuredClone({
        ...next,
        appearance: {
          ...DEFAULT_APPEARANCE,
          ...(this.state.settings.appearance ?? {}),
          ...(next.appearance ?? {}),
        },
        privacy: {
          ...DEFAULT_PRIVACY,
          ...(this.state.settings.privacy ?? {}),
          ...(next.privacy ?? {}),
        },
      }),
      activities: updatedActivities,
    });

    return this.getSettings();
  }

  listActivities(): Activity[] {
    return [...this.state.activities].sort((a, b) => {
      if (a.paused !== b.paused) return a.paused ? 1 : -1;
      const aTime = new Date(a.snoozedUntil ?? a.nextDueAt).getTime();
      const bTime = new Date(b.snoozedUntil ?? b.nextDueAt).getTime();
      return aTime - bTime;
    });
  }

  getActivity(id: string): Activity | null {
    return this.state.activities.find((a) => a.id === id) ?? null;
  }

  createActivity(input: CreateActivityInput, now = new Date()): Activity {
    const { quietWindow, timezone } = this.state.settings;
    const nowIso = now.toISOString();
    const timesPerDay = isDailyFrequency(input.timesPerDay) ? input.timesPerDay : undefined;
    const intervalMinutes = timesPerDay
      ? intervalMinutesFromTimesPerDay(timesPerDay)
      : Math.round(input.intervalMinutes);
    const quietBehavior = input.quietBehavior ?? (intervalMinutes >= 480 ? 'wake' : 'skip');

    let anchor: Date;
    let nextAt: Date;
    let skippedInQuiet: Date[] = [];

    if (input.lastDoneAt) {
      const lastDone = new Date(input.lastDoneAt);
      const res = computeNextOccurrence({
        from: lastDone,
        anchor: lastDone,
        intervalMinutes,
        mode: input.mode,
        quietBehavior,
        quietWindow,
        timezone,
      });
      nextAt = res.nextAt;
      skippedInQuiet = res.skippedInQuiet;
      anchor = quietBehavior === 'wake' && skippedInQuiet.length > 0 ? nextAt : lastDone;
    } else if (input.firstDueAt) {
      const requested = new Date(input.firstDueAt);
      anchor = requested;
      if (isInQuietWindow(requested, quietWindow, timezone)) {
        const res = computeNextOccurrence({
          from: new Date(requested.getTime() - 1000),
          anchor: requested,
          intervalMinutes,
          mode: input.mode,
          quietBehavior,
          quietWindow,
          timezone,
        });
        nextAt = res.nextAt;
        skippedInQuiet = res.skippedInQuiet;
        if (quietBehavior === 'wake' && skippedInQuiet.length > 0) {
          anchor = nextAt;
        }
      } else {
        nextAt = requested;
      }
    } else {
      anchor = now;
      const res = computeNextOccurrence({
        from: now,
        anchor: now,
        intervalMinutes,
        mode: input.mode,
        quietBehavior,
        quietWindow,
        timezone,
      });
      nextAt = res.nextAt;
      skippedInQuiet = res.skippedInQuiet;
      if (quietBehavior === 'wake' && skippedInQuiet.length > 0) {
        anchor = nextAt;
      }
    }

    const created: Activity = {
      id: makeId(),
      title: input.title.trim(),
      notes: (input.notes ?? '').trim(),
      intervalMinutes,
      ...(timesPerDay ? { timesPerDay } : {}),
      mode: input.mode,
      quietBehavior,
      anchorAt: anchor.toISOString(),
      nextDueAt: nextAt.toISOString(),
      snoozedUntil: null,
      paused: false,
      skippedInQuiet: skippedInQuiet.map((d) => d.toISOString()),
      lastCompletedAt: input.lastDoneAt ? new Date(input.lastDoneAt).toISOString() : null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.save({
      ...this.state,
      activities: [...this.state.activities, created],
    });

    return created;
  }

  updateActivity(id: string, input: UpdateActivityInput, now = new Date()): Activity | null {
    const existing = this.getActivity(id);
    if (!existing) return null;

    const { quietWindow, timezone } = this.state.settings;
    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const notes = input.notes !== undefined ? input.notes.trim() : existing.notes;
    const nextTimesPerDay =
      input.timesPerDay === null
        ? undefined
        : isDailyFrequency(input.timesPerDay)
          ? input.timesPerDay
          : input.intervalMinutes !== undefined &&
              existing.timesPerDay !== undefined &&
              input.intervalMinutes !== intervalMinutesFromTimesPerDay(existing.timesPerDay)
            ? undefined
            : existing.timesPerDay;
    const intervalMinutes =
      isDailyFrequency(input.timesPerDay)
        ? intervalMinutesFromTimesPerDay(input.timesPerDay)
        : (input.intervalMinutes ?? existing.intervalMinutes);
    const mode = input.mode ?? existing.mode;
    const quietBehavior = input.quietBehavior ?? existing.quietBehavior ?? 'skip';
    const paused = input.paused !== undefined ? input.paused : existing.paused;

    let anchorAt = existing.anchorAt;
    let nextDueAt = existing.nextDueAt;
    let skippedInQuiet = existing.skippedInQuiet;
    let snoozedUntil = existing.snoozedUntil;
    let lastCompletedAt = existing.lastCompletedAt;
    let recordedEvent: ActivityEvent | null = null;

    if (input.lastDoneAt) {
      const lastDone = new Date(input.lastDoneAt);
      if (lastDone.getTime() > now.getTime()) {
        throw new Error('lastDoneAt must not be after now');
      }
      const res = computeNextOccurrence({
        from: lastDone,
        anchor: lastDone,
        intervalMinutes,
        mode,
        quietBehavior,
        quietWindow,
        timezone,
      });
      nextDueAt = res.nextAt.toISOString();
      skippedInQuiet = res.skippedInQuiet.map((d) => d.toISOString());
      anchorAt =
        quietBehavior === 'wake' && res.skippedInQuiet.length > 0
          ? nextDueAt
          : lastDone.toISOString();
      snoozedUntil = null;
      // "Já fiz às" is a completion assertion, so it belongs in the history too.
      lastCompletedAt = lastDone.toISOString();
      recordedEvent = this.buildEvent(id, 'done', lastDone.toISOString(), lastDone, now);
    } else if (input.firstDueAt) {
      const requested = new Date(input.firstDueAt);
      anchorAt = requested.toISOString();
      snoozedUntil = null;
      if (isInQuietWindow(requested, quietWindow, timezone)) {
        const res = computeNextOccurrence({
          from: new Date(requested.getTime() - 1000),
          anchor: requested,
          intervalMinutes,
          mode,
          quietBehavior,
          quietWindow,
          timezone,
        });
        nextDueAt = res.nextAt.toISOString();
        skippedInQuiet = res.skippedInQuiet.map((d) => d.toISOString());
        if (quietBehavior === 'wake' && res.skippedInQuiet.length > 0) {
          anchorAt = nextDueAt;
        }
      } else {
        nextDueAt = requested.toISOString();
        skippedInQuiet = [];
      }
    } else if (
      input.intervalMinutes !== undefined ||
      input.timesPerDay !== undefined ||
      input.mode !== undefined ||
      input.quietBehavior !== undefined
    ) {
      const res = computeNextOccurrence({
        from: now,
        anchor: new Date(anchorAt),
        intervalMinutes,
        mode,
        quietBehavior,
        quietWindow,
        timezone,
      });
      nextDueAt = res.nextAt.toISOString();
      skippedInQuiet = res.skippedInQuiet.map((d) => d.toISOString());
      snoozedUntil = null;
    }

    const { timesPerDay: _prevTimesPerDay, ...existingBase } = existing;
    const updated: Activity = {
      ...existingBase,
      title,
      notes,
      intervalMinutes,
      ...(nextTimesPerDay ? { timesPerDay: nextTimesPerDay } : {}),
      mode,
      quietBehavior,
      anchorAt,
      nextDueAt,
      snoozedUntil,
      paused,
      skippedInQuiet,
      lastCompletedAt,
      updatedAt: now.toISOString(),
    };

    this.save({
      ...this.state,
      activities: this.state.activities.map((a) => (a.id === id ? updated : a)),
      events: recordedEvent
        ? this.appendEvent(this.state.events, recordedEvent)
        : this.state.events,
    });

    return updated;
  }

  deleteActivity(id: string): boolean {
    const nextList = this.state.activities.filter((a) => a.id !== id);
    if (nextList.length === this.state.activities.length) return false;
    this.save({
      ...this.state,
      activities: nextList,
      events: this.state.events.filter((e) => e.activityId !== id),
    });
    return true;
  }

  clearAllData(): void {
    const timezone = this.state.settings.timezone || defaultTimezone();
    this.state = {
      version: 1,
      settings: {
        quietWindow: {
          enabled: false,
          startMinute: DEFAULT_DND_START,
          endMinute: DEFAULT_DND_END,
        },
        timezone,
        appearance: { ...DEFAULT_APPEARANCE },
        privacy: { ...DEFAULT_PRIVACY },
      },
      activities: [],
      events: [],
    };
    if (typeof this.storage.removeItem === 'function') {
      this.storage.removeItem(STORAGE_KEY);
    } else {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    }
  }

  private buildEvent(
    activityId: string,
    action: ActivityAction,
    scheduledFor: string,
    actedAt: Date,
    now: Date,
  ): ActivityEvent {
    return {
      id: makeId(),
      activityId,
      action,
      scheduledFor,
      actedAt: actedAt.toISOString(),
      recordedAt: now.toISOString(),
      source: actedAt.getTime() < now.getTime() ? 'backfill' : 'live',
    };
  }

  /**
   * Prepends the event, dropping an earlier `done` for the same instance so a
   * repeated edit of "Já fiz às" cannot count the same instance twice.
   */
  private appendEvent(events: ActivityEvent[], event: ActivityEvent): ActivityEvent[] {
    const withoutSameInstance = events.filter(
      (existing) =>
        !(
          existing.activityId === event.activityId &&
          existing.action === event.action &&
          existing.actedAt === event.actedAt &&
          existing.scheduledFor === event.scheduledFor
        ),
    );
    return [event, ...withoutSameInstance].slice(0, MAX_EVENTS);
  }

  completeOrSkipActivity(
    id: string,
    action: 'done' | 'skipped',
    options: CompleteActivityOptions = {},
  ): ActivityActionResult | null {
    const existing = this.getActivity(id);
    if (!existing) return null;

    const now = options.now ?? new Date();
    const actedAt = options.actedAt ?? now;
    if (actedAt.getTime() > now.getTime()) {
      throw new Error('actedAt must not be after now');
    }

    const { quietWindow, timezone } = this.state.settings;
    const scheduledFor = existing.snoozedUntil ?? existing.nextDueAt;
    const nowIso = now.toISOString();
    const actedIso = actedAt.toISOString();

    const quietBehavior = existing.quietBehavior ?? 'skip';
    // A relative schedule counts from when the routine was actually done, not
    // from the tap. A backfill therefore keeps the intended times.
    const res = computeNextOccurrence({
      from: existing.mode === 'relative' ? actedAt : now,
      anchor: new Date(existing.anchorAt),
      intervalMinutes: existing.intervalMinutes,
      mode: existing.mode,
      quietBehavior,
      quietWindow,
      timezone,
    });

    const updated: Activity = {
      ...existing,
      anchorAt:
        existing.mode === 'relative'
          ? actedIso
          : quietBehavior === 'wake' && res.skippedInQuiet.length > 0
            ? res.nextAt.toISOString()
            : existing.anchorAt,
      nextDueAt: res.nextAt.toISOString(),
      snoozedUntil: null,
      skippedInQuiet: res.skippedInQuiet.map((d) => d.toISOString()),
      lastCompletedAt: action === 'done' ? actedIso : existing.lastCompletedAt,
      updatedAt: nowIso,
    };

    const event = this.buildEvent(id, action, scheduledFor, actedAt, now);

    this.save({
      ...this.state,
      activities: this.state.activities.map((a) => (a.id === id ? updated : a)),
      events: this.appendEvent(this.state.events, event),
    });

    return { activity: updated, event };
  }

  snoozeActivity(
    id: string,
    minutes: number,
    options: CompleteActivityOptions = {},
  ): ActivityActionResult | null {
    const existing = this.getActivity(id);
    if (!existing) return null;

    const now = options.now ?? new Date();
    const scheduledFor = existing.snoozedUntil ?? existing.nextDueAt;
    const scheduledMs = new Date(scheduledFor).getTime();
    const baseMs = Number.isFinite(scheduledMs) ? Math.max(now.getTime(), scheduledMs) : now.getTime();
    const snoozedUntil = new Date(baseMs + minutes * 60_000).toISOString();
    const nowIso = now.toISOString();

    const updated: Activity = {
      ...existing,
      snoozedUntil,
      updatedAt: nowIso,
    };

    const event = this.buildEvent(id, 'snoozed', scheduledFor, now, now);

    this.save({
      ...this.state,
      activities: this.state.activities.map((a) => (a.id === id ? updated : a)),
      events: this.appendEvent(this.state.events, event),
    });

    return { activity: updated, event };
  }

  restoreActivity(snapshot: Activity, eventId?: string): Activity {
    const exists = this.state.activities.some((a) => a.id === snapshot.id);
    const restored = structuredClone(snapshot);
    this.save({
      ...this.state,
      activities: exists
        ? this.state.activities.map((a) => (a.id === snapshot.id ? restored : a))
        : [...this.state.activities, restored],
      events: eventId
        ? this.state.events.filter((event) => event.id !== eventId)
        : this.state.events,
    });
    return restored;
  }

  listRecentEvents(limit = 30): ActivityEvent[] {
    return this.state.events.slice(0, limit);
  }
}

export function createBrowserStore(): LocalZeloStore {
  return new LocalZeloStore(window.localStorage);
}
