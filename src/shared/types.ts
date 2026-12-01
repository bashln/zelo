import type { QuietWindow, ScheduleMode } from './scheduler.js';

export type ActivityAction = 'done' | 'skipped' | 'snoozed';

export interface Settings {
  quietWindow: QuietWindow;
  timezone: string;
}

export interface Activity {
  id: string;
  title: string;
  notes: string;
  intervalMinutes: number;
  mode: ScheduleMode;
  anchorAt: string;
  nextDueAt: string;
  snoozedUntil: string | null;
  paused: boolean;
  skippedInQuiet: string[];
  lastCompletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  activityId: string;
  action: ActivityAction;
  scheduledFor: string;
  actedAt: string;
}

export interface CreateActivityInput {
  title: string;
  notes?: string;
  intervalMinutes: number;
  mode: ScheduleMode;
  firstDueAt?: string;
}

export interface UpdateActivityInput {
  title?: string;
  notes?: string;
  intervalMinutes?: number;
  mode?: ScheduleMode;
  firstDueAt?: string;
  paused?: boolean;
}
