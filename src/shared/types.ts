import type { DailyFrequency, QuietBehavior, QuietWindow, ScheduleMode } from './scheduler.js';

export type ActivityAction = 'done' | 'skipped' | 'snoozed';
export type FontPreference = 'serif' | 'sans';
export type ThemePreference = 'system' | 'light' | 'dark';

export interface AppearanceSettings {
  font: FontPreference;
  theme: ThemePreference;
}

export interface PrivacySettings {
  /** When true, notifications hide routine titles/notes and display generic text */
  discreetNotifications: boolean;
}

export interface Settings {
  quietWindow: QuietWindow;
  timezone: string;
  appearance?: AppearanceSettings;
  privacy?: PrivacySettings;
}

export interface Activity {
  id: string;
  title: string;
  notes: string;
  intervalMinutes: number;
  timesPerDay?: DailyFrequency;
  mode: ScheduleMode;
  quietBehavior?: QuietBehavior;
  anchorAt: string;
  nextDueAt: string;
  snoozedUntil: string | null;
  paused: boolean;
  skippedInQuiet: string[];
  lastCompletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * `live` means the user confirmed at the moment it happened.
 * `backfill` means the user told the app later that it happened at `actedAt`.
 */
export type ActivityEventSource = 'live' | 'backfill';

export interface ActivityEvent {
  id: string;
  activityId: string;
  action: ActivityAction;
  /** The reminder instance this action resolves. */
  scheduledFor: string;
  /** When the action actually happened, as asserted by the user. */
  actedAt: string;
  /** When the app was told about it. */
  recordedAt: string;
  source: ActivityEventSource;
}

export interface CreateActivityInput {
  title: string;
  notes?: string;
  intervalMinutes: number;
  timesPerDay?: DailyFrequency;
  mode: ScheduleMode;
  quietBehavior?: QuietBehavior;
  firstDueAt?: string;
  lastDoneAt?: string;
}

export interface UpdateActivityInput {
  title?: string;
  notes?: string;
  intervalMinutes?: number;
  timesPerDay?: DailyFrequency | null;
  mode?: ScheduleMode;
  quietBehavior?: QuietBehavior;
  firstDueAt?: string;
  lastDoneAt?: string;
  paused?: boolean;
}
