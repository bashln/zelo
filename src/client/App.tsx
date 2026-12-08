import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Clock,
  Moon,
  Play,
  Plus,
  Settings as SettingsIcon,
  Sparkles,
} from 'lucide-react';
import {
  formatFrequency,
  formatMinutesOfDay,
  isInQuietWindow,
} from '../shared/scheduler.js';
import type {
  Activity,
  ActivityEvent,
  CreateActivityInput,
  Settings,
  UpdateActivityInput,
} from '../shared/types.js';
import {
  describeDueState,
  formatActivityMemory,
  formatClock,
  formatCompactQuietRange,
  formatHomeSummary,
} from './activityDisplay.js';
import { createBrowserStore, type LocalZeloStore } from './localStore.js';
import {
  cancelAllLocalNotifications,
  capacitorNotificationDriver,
  checkNativeExactAlarmStatus,
  initNativeNotifications,
  isNativeAndroid,
  openNativeExactAlarmSettings,
  requestNativeNotificationPermission,
  scheduleTestLocalNotification,
  syncLocalNotifications,
  type ExactAlarmStatus,
  type NativeNotificationStatus,
} from './notifications.js';
import {
  registerNativeBackButton,
  syncNativeSystemBars,
} from './nativeBridge.js';
import {
  applyOtaUpdate,
  checkForOtaUpdate,
  notifyOtaAppReady,
  type OtaUpdateInfo,
} from './ota.js';
import { ActivitySheet } from './components/ActivitySheet.js';
import { SettingsSheet } from './components/SettingsSheet.js';
import { WhenSheet } from './components/WhenSheet.js';

interface ToastUndo {
  snapshot: Activity;
  eventId?: string;
}

interface ToastState {
  message: string;
  undo?: ToastUndo;
}

export function App() {
  const storeRef = useRef<LocalZeloStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = createBrowserStore();
  }
  const store = storeRef.current;

  const [settings, setSettings] = useState<Settings>(() => store.getSettings());
  const [activities, setActivities] = useState<Activity[]>(() => store.listActivities());
  const [events, setEvents] = useState<ActivityEvent[]>(() => store.listRecentEvents(100));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notifStatus, setNotifStatus] = useState<NativeNotificationStatus>(
    isNativeAndroid() ? 'prompt' : 'web-preview',
  );
  const [exactAlarmStatus, setExactAlarmStatus] = useState<ExactAlarmStatus>(
    isNativeAndroid() ? 'granted' : 'web-preview',
  );
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [editingActivity, setEditingActivity] = useState<Activity | null | undefined>(undefined);
  const [whenFor, setWhenFor] = useState<Activity | null>(null);
  const [otaUpdate, setOtaUpdate] = useState<OtaUpdateInfo | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [otaMessage, setOtaMessage] = useState<string | null>(null);

  // Sync font, theme, and Android system bars on <html>
  useEffect(() => {
    const font = settings.appearance?.font ?? 'serif';
    const theme = settings.appearance?.theme ?? 'system';
    document.documentElement.dataset.font = font;
    document.documentElement.dataset.theme = theme;

    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const syncBars = () => {
      void syncNativeSystemBars(theme, Boolean(media?.matches));
    };
    syncBars();

    media?.addEventListener?.('change', syncBars);
    return () => {
      media?.removeEventListener?.('change', syncBars);
    };
  }, [settings.appearance]);

  // Close open sheets via Android Back button or keyboard Escape
  const closeTopSheetRef = useRef<() => boolean>(() => false);
  closeTopSheetRef.current = () => {
    if (whenFor) {
      setWhenFor(null);
      return true;
    }
    if (editingActivity !== undefined) {
      setEditingActivity(undefined);
      return true;
    }
    if (showSettingsSheet) {
      setShowSettingsSheet(false);
      return true;
    }
    return false;
  };

  useEffect(() => {
    let cleanupNative: (() => void) | null = null;
    let active = true;

    void registerNativeBackButton(() => closeTopSheetRef.current()).then((dispose) => {
      if (!active) {
        dispose();
      } else {
        cleanupNative = dispose;
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeTopSheetRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      active = false;
      cleanupNative?.();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const showToast = useCallback((message: string, undo?: ToastUndo) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message, undo });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, undo ? 5200 : 3200);
  }, []);

  const refreshAndSync = useCallback(
    async (statusOverride?: NativeNotificationStatus) => {
      const nextSettings = store.getSettings();
      const nextList = store.listActivities();
      setSettings(nextSettings);
      setActivities(nextList);
      setEvents(store.listRecentEvents(100));

      const effectiveStatus = statusOverride ?? notifStatus;
      if (isNativeAndroid() && effectiveStatus === 'granted') {
        try {
          await syncLocalNotifications(nextList, nextSettings, capacitorNotificationDriver);
        } catch (err) {
          console.error('[zelo] failed to sync local notifications:', err);
        }
      }
    },
    [notifStatus, store],
  );

  const refreshAndSyncRef = useRef(refreshAndSync);
  refreshAndSyncRef.current = refreshAndSync;

  useEffect(() => {
    let active = true;
    let disposeNotifications: (() => void) | null = null;

    // Confirm local bundle health to CapacitorUpdater (zero network requests)
    void notifyOtaAppReady();

    void initNativeNotifications((activityId, actionId) => {
      if (actionId === 'done') {
        store.completeOrSkipActivity(activityId, 'done');
      } else if (actionId === 'snooze_15') {
        store.snoozeActivity(activityId, 15);
      }
      void refreshAndSyncRef.current('granted');
    }).then(({ status, exactAlarm, dispose }) => {
      if (!active) {
        dispose();
        return;
      }
      disposeNotifications = dispose;
      setNotifStatus(status);
      setExactAlarmStatus(exactAlarm);
      if (status === 'granted') {
        void syncLocalNotifications(
          store.listActivities(),
          store.getSettings(),
          capacitorNotificationDriver,
        );
      }
    });

    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onFocus = () => {
      setNowMs(Date.now());
      if (isNativeAndroid()) {
        void checkNativeExactAlarmStatus().then((nextExact) => {
          if (!active) return;
          setExactAlarmStatus(nextExact);
        });
      }
    };
    window.addEventListener('focus', onFocus);

    return () => {
      active = false;
      disposeNotifications?.();
      window.clearInterval(tick);
      window.removeEventListener('focus', onFocus);
    };
  }, [store]);

  const quietNow = useMemo(
    () => isInQuietWindow(new Date(nowMs), settings.quietWindow, settings.timezone),
    [nowMs, settings],
  );

  const { dueList, upcomingList, pausedList } = useMemo(() => {
    const due: Activity[] = [];
    const upcoming: Activity[] = [];
    const paused: Activity[] = [];
    for (const item of activities) {
      if (item.paused) {
        paused.push(item);
        continue;
      }
      const target = new Date(item.snoozedUntil ?? item.nextDueAt).getTime();
      if (target <= nowMs) due.push(item);
      else upcoming.push(item);
    }
    return { dueList: due, upcomingList: upcoming, pausedList: paused };
  }, [activities, nowMs]);

  async function handleSaveActivity(
    payload: CreateActivityInput | UpdateActivityInput,
    id?: string,
  ) {
    if (id) {
      store.updateActivity(id, payload as UpdateActivityInput);
      showToast('Rotina atualizada.');
    } else {
      store.createActivity(payload as CreateActivityInput);
      showToast('Rotina criada!');
    }
    await refreshAndSync();
  }

  async function handleDeleteActivity(id: string) {
    const existing = store.getActivity(id);
    const snapshot = existing ? structuredClone(existing) : undefined;
    store.deleteActivity(id);
    showToast(
      existing ? `"${existing.title}" removida.` : 'Rotina removida.',
      snapshot ? { snapshot } : undefined,
    );
    await refreshAndSync();
  }

  async function handleDone(activity: Activity, actedAt?: Date) {
    const snapshot = structuredClone(activity);
    const result = store.completeOrSkipActivity(
      activity.id,
      'done',
      actedAt ? { actedAt } : undefined,
    );
    if (result) {
      const { activity: updated, event } = result;
      const nextHour = formatClock(updated.nextDueAt, settings.timezone);
      const actedHour = formatClock(event.actedAt, settings.timezone);
      const head = event.source === 'backfill' ? `Feito às ${actedHour}` : 'Feito!';
      const nextIsOverdue = new Date(updated.nextDueAt).getTime() <= Date.now();
      const message = nextIsOverdue
        ? `${head} · próximo lembrete já está atrasado`
        : updated.skippedInQuiet.length > 0
          ? `${head} Você descansa — próximo às ${nextHour}`
          : `${head} · próximo às ${nextHour}`;
      showToast(message, { snapshot, eventId: event.id });
    }
    await refreshAndSync();
  }

  async function handleSkip(activity: Activity) {
    const snapshot = structuredClone(activity);
    const result = store.completeOrSkipActivity(activity.id, 'skipped');
    if (result) {
      showToast(`Pulado. Próximo às ${formatClock(result.activity.nextDueAt, settings.timezone)}`, {
        snapshot,
        eventId: result.event.id,
      });
    }
    await refreshAndSync();
  }

  async function handleSnooze(activity: Activity, minutes: number) {
    const snapshot = structuredClone(activity);
    const result = store.snoozeActivity(activity.id, minutes);
    showToast(`Adiado por ${minutes} min`, {
      snapshot,
      eventId: result?.event.id,
    });
    await refreshAndSync();
  }

  async function handleUndo() {
    if (!toast?.undo) return;
    store.restoreActivity(toast.undo.snapshot, toast.undo.eventId);
    setToast(null);
    await refreshAndSync();
    showToast('Ação desfeita.');
  }

  async function handleTogglePause(activity: Activity) {
    store.updateActivity(activity.id, { paused: !activity.paused });
    showToast(activity.paused ? 'Rotina retomada.' : 'Rotina pausada.');
    await refreshAndSync();
  }

  async function handleEnableNotifications() {
    const status = await requestNativeNotificationPermission();
    setNotifStatus(status);
    if (status === 'granted') {
      showToast('Alertas locais ativados!');
      await refreshAndSync('granted');
    } else if (status === 'denied') {
      showToast('Permissão negada. Libere em Configurações > Apps > Zelo.');
    }
  }

  async function handleTestNotification() {
    await scheduleTestLocalNotification();
    showToast('Alerta de teste agendado para daqui 5 segundos!');
  }

  async function handleCheckOta() {
    setOtaBusy(true);
    setOtaMessage('Verificando atualizações...');
    try {
      const res = await checkForOtaUpdate();
      if (res.status === 'update-available') {
        setOtaUpdate(res);
        setOtaMessage(`Nova versão v${res.version} verificada (SHA-256) e pronta.`);
      } else if (res.status === 'up-to-date') {
        setOtaUpdate(null);
        setOtaMessage('Você já está na versão mais recente.');
      } else {
        setOtaMessage(res.reason);
      }
    } finally {
      setOtaBusy(false);
    }
  }

  async function handleApplyOta() {
    if (!otaUpdate) return;
    if (!isNativeAndroid()) {
      showToast('Atualização OTA só é aplicada no app Android.');
      return;
    }
    setOtaBusy(true);
    setOtaMessage(`Baixando e validando v${otaUpdate.version}...`);
    try {
      await applyOtaUpdate(otaUpdate);
      showToast(`Zelo atualizado para v${otaUpdate.version}!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao baixar atualização.';
      setOtaMessage(msg);
      showToast(msg);
    } finally {
      setOtaBusy(false);
    }
  }

  async function handleOpenExactAlarmSettings() {
    const nextExact = await openNativeExactAlarmSettings();
    setExactAlarmStatus(nextExact);
    if (nextExact === 'granted') {
      await refreshAndSync();
      showToast('Alarmes exatos ativados!');
    }
  }

  async function handleClearAllData() {
    store.clearAllData();
    if (isNativeAndroid()) {
      try {
        await cancelAllLocalNotifications(capacitorNotificationDriver);
      } catch (err) {
        console.error('[zelo] failed to cancel local notifications on clear:', err);
      }
    }
    setSettings(store.getSettings());
    setActivities([]);
    setEvents([]);
    setShowSettingsSheet(false);
    showToast('Todos os dados foram apagados deste aparelho.');
  }

  async function handleQuickTemplate(
    title: string,
    intervalMinutes: number,
    mode: 'fixed' | 'relative',
  ) {
    store.createActivity({ title, intervalMinutes, mode });
    showToast(`"${title}" criada!`);
    await refreshAndSync();
  }

  const tz = settings.timezone;
  const homeSummary = useMemo(
    () => formatHomeSummary({ dueList, upcomingList, nowMs, timezone: tz }),
    [dueList, upcomingList, nowMs, tz],
  );

  function renderCard(activity: Activity) {
    const effectiveDue = activity.snoozedUntil ?? activity.nextDueAt;
    const dueState = describeDueState(effectiveDue, nowMs, tz);
    const skippedTimes = activity.skippedInQuiet.map((iso) => formatClock(iso, tz));
    const modeLabel = activity.mode === 'fixed' ? 'Mesmos horários' : 'Após fazer';
    const memoryLine = formatActivityMemory(activity, events, nowMs, tz);

    const cardStateClass = activity.paused
      ? 'is-paused'
      : dueState.kind === 'overdue'
        ? 'is-overdue'
        : dueState.kind === 'due-now'
          ? 'is-due'
          : 'is-upcoming';

    const showTimeline =
      !activity.paused &&
      (skippedTimes.length > 0 ||
        Boolean(activity.snoozedUntil) ||
        (settings.quietWindow.enabled && activity.quietBehavior === 'ignore'));

    return (
      <article key={activity.id} className={`activity-card ${cardStateClass}`}>
        <div className="card-top-wrap">
          <button
            type="button"
            className="card-tap-area"
            onClick={() => setEditingActivity(activity)}
            aria-label={`Editar rotina ${activity.title}`}
          >
            <div className="card-title-col">
              <div className="card-title-row">
                <h3 className="card-title">{activity.title}</h3>
                <ChevronRight size={16} className="card-chevron" aria-hidden="true" />
              </div>
              <p className="card-sub">
                {activity.notes ? `${activity.notes} · ` : ''}
                {formatFrequency(activity.intervalMinutes, activity.timesPerDay)} · {modeLabel}
              </p>
              {memoryLine && (
                <p className="card-memory">
                  <Clock size={12} aria-hidden="true" />
                  <span>{memoryLine}</span>
                </p>
              )}
            </div>

            {!activity.paused && (
              <div className="card-time-col">
                {dueState.dayLabel && (
                  <div className={`due-day ${dueState.kind === 'overdue' ? 'overdue' : ''}`}>
                    {dueState.dayLabel}
                  </div>
                )}
                <div className="due-time">{dueState.clock}</div>
                <div className={`due-relative ${dueState.kind}`}>{dueState.relativeText}</div>
              </div>
            )}
          </button>

          {activity.paused && (
            <button
              type="button"
              className="btn-tonal-sm card-resume-btn"
              onClick={() => void handleTogglePause(activity)}
            >
              <Play size={14} />
              Retomar
            </button>
          )}
        </div>

        {showTimeline && (
          <div className="card-timeline">
            {activity.snoozedUntil && <span className="timeline-pill snoozed">Adiado</span>}
            {settings.quietWindow.enabled && activity.quietBehavior === 'ignore' && (
              <span className="timeline-pill active">Sempre avisar</span>
            )}
            {skippedTimes.map((t, idx) => (
              <span key={`${t}-${idx}`} className="timeline-pill silenced">
                <Moon size={11} />
                {t}
              </span>
            ))}
            {skippedTimes.length > 0 && (
              <>
                <span className="timeline-arrow" aria-hidden="true">
                  →
                </span>
                <span className="timeline-pill active">{formatClock(effectiveDue, tz)}</span>
              </>
            )}
          </div>
        )}

        {!activity.paused && dueState.kind !== 'upcoming' && (
          <div className="card-actions">
            <button
              type="button"
              className="action-btn primary"
              onClick={() =>
                dueState.kind === 'overdue' ? setWhenFor(activity) : void handleDone(activity)
              }
            >
              <Check size={16} />
              Já fiz
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => void handleSnooze(activity, 15)}
              title="Adiar 15 minutos"
            >
              +15 min
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => void handleSkip(activity)}
              title="Pular esta vez"
            >
              Pular
            </button>
          </div>
        )}

        {!activity.paused && dueState.kind === 'upcoming' && (
          <div className="card-actions-upcoming">
            <button
              type="button"
              className="action-btn subtle"
              onClick={() => void handleDone(activity)}
            >
              <Check size={15} />
              Fiz antes
            </button>
            <button
              type="button"
              className="action-btn ghost"
              onClick={() => void handleSkip(activity)}
              title="Pular próxima instância"
            >
              Pular
            </button>
          </div>
        )}
      </article>
    );
  }

  return (
    <div className="app-shell">
      <header className="top-header">
        <div className="brand">
          <img src="/icon.svg" alt="" className="brand-mark" />
          <div className="brand-copy">
            <h1>Zelo</h1>
            <p>{homeSummary}</p>
          </div>
        </div>

        <div className="header-actions">
          {settings.quietWindow.enabled && !quietNow && (
            <button
              type="button"
              className="quiet-chip"
              onClick={() => setShowSettingsSheet(true)}
              aria-label={`Descanso configurado de ${formatMinutesOfDay(settings.quietWindow.startMinute)} até ${formatMinutesOfDay(settings.quietWindow.endMinute)}`}
            >
              <Moon size={13} />
              <span>
                {formatCompactQuietRange(
                  settings.quietWindow.startMinute,
                  settings.quietWindow.endMinute,
                )}
              </span>
            </button>
          )}
          <button
            type="button"
            className="header-icon-btn"
            onClick={() => setShowSettingsSheet(true)}
            aria-label="Abrir ajustes"
            title="Ajustes"
          >
            <SettingsIcon size={18} />
          </button>
        </div>
      </header>

      {settings.quietWindow.enabled && quietNow && (
        <div className="status-strip">
          <div className="status-strip-left">
            <Moon size={16} />
            <div>
              <strong>Em descanso agora</strong> · alertas retomam às{' '}
              {formatMinutesOfDay(settings.quietWindow.endMinute)}
            </div>
          </div>
          <button type="button" className="link-btn" onClick={() => setShowSettingsSheet(true)}>
            Editar
          </button>
        </div>
      )}

      {activities.length > 0 && notifStatus === 'granted' && exactAlarmStatus === 'denied' && (
        <div className="push-banner warn">
          <div>
            <strong>Alarmes exatos desativados</strong>
            <span>Sem esta permissão do Android, lembretes podem atrasar no modo economia.</span>
          </div>
          <button
            type="button"
            className="btn-tonal-sm"
            onClick={() => void handleOpenExactAlarmSettings()}
          >
            Ativar
          </button>
        </div>
      )}

      {notifStatus === 'prompt' && (
        <div className="push-banner">
          <div>
            <strong>Ative os alertas locais</strong>
            <span>O Zelo funciona 100% offline com notificações nativas do Android.</span>
          </div>
          <button
            type="button"
            className="btn-tonal-sm"
            onClick={() => void handleEnableNotifications()}
          >
            Permitir
          </button>
        </div>
      )}

      {notifStatus === 'denied' && (
        <div className="push-banner warn">
          <div>
            <strong>Notificações bloqueadas</strong>
            <span>Libere em Configurações do Android &gt; Apps &gt; Zelo &gt; Notificações.</span>
          </div>
        </div>
      )}

      {activities.length === 0 ? (
        <section className="empty-state">
          <Sparkles size={28} color="var(--primary)" />
          <h2>Comece sua primeira rotina</h2>
          <p>
            Configure atividades a cada X horas, 100% offline. Durante o descanso, o Zelo segue
            contando em silêncio e lembra só na próxima instância acordado.
          </p>
          <div className="template-row">
            <button
              type="button"
              className="template-chip"
              onClick={() => handleQuickTemplate('Tomar remédio', 240, 'fixed')}
            >
              + Remédio (4h)
            </button>
            <button
              type="button"
              className="template-chip"
              onClick={() => handleQuickTemplate('Beber água', 120, 'relative')}
            >
              + Beber água (2h)
            </button>
          </div>
          <button
            type="button"
            className="btn-primary-sm"
            style={{ minHeight: 44, padding: '0 20px' }}
            onClick={() => setEditingActivity(null)}
          >
            Criar rotina personalizada
          </button>
        </section>
      ) : (
        <>
          {dueList.length > 0 && (
            <>
              <div className="section-label">Agora</div>
              <div className="card-list">{dueList.map(renderCard)}</div>
            </>
          )}

          {upcomingList.length > 0 && (
            <>
              <div className="section-label">Próximas</div>
              <div className="card-list">{upcomingList.map(renderCard)}</div>
            </>
          )}

          {pausedList.length > 0 && (
            <>
              <div className="section-label">Pausadas</div>
              <div className="card-list">{pausedList.map(renderCard)}</div>
            </>
          )}
        </>
      )}

      <button type="button" className="fab" onClick={() => setEditingActivity(null)}>
        <Plus size={20} />
        Nova rotina
      </button>

      {whenFor && (
        <WhenSheet
          activity={whenFor}
          timezone={tz}
          nowMs={nowMs}
          onClose={() => setWhenFor(null)}
          onConfirm={async (actedAt) => {
            const target = whenFor;
            if (target) await handleDone(target, actedAt);
            setWhenFor(null);
          }}
        />
      )}

      {editingActivity !== undefined && (
        <ActivitySheet
          settings={settings}
          initial={editingActivity}
          onClose={() => setEditingActivity(undefined)}
          onSave={handleSaveActivity}
          onDelete={handleDeleteActivity}
          onTogglePause={handleTogglePause}
        />
      )}

      {showSettingsSheet && (
        <SettingsSheet
          settings={settings}
          notifStatus={notifStatus}
          exactAlarmStatus={exactAlarmStatus}
          activityCount={activities.length}
          otaUpdate={otaUpdate}
          otaBusy={otaBusy}
          otaMessage={otaMessage}
          onClose={() => setShowSettingsSheet(false)}
          onUpdateSettings={async (next) => {
            store.updateSettings(next);
            await refreshAndSync();
          }}
          onEnableNotifications={handleEnableNotifications}
          onOpenExactAlarmSettings={handleOpenExactAlarmSettings}
          onTestNotification={handleTestNotification}
          onCheckOta={handleCheckOta}
          onApplyOta={handleApplyOta}
          onClearAllData={handleClearAllData}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.undo && (
            <button type="button" className="undo-btn" onClick={() => void handleUndo()}>
              Desfazer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
