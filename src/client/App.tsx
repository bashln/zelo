import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Moon,
  Pause,
  Pencil,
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
  CreateActivityInput,
  Settings,
  UpdateActivityInput,
} from '../shared/types.js';
import { createBrowserStore, type LocalZeloStore } from './localStore.js';
import {
  capacitorNotificationDriver,
  initNativeNotifications,
  isNativeAndroid,
  requestNativeNotificationPermission,
  scheduleTestLocalNotification,
  syncLocalNotifications,
  type NativeNotificationStatus,
} from './notifications.js';
import {
  applyOtaUpdate,
  checkForOtaUpdate,
  notifyOtaAppReady,
  type OtaUpdateInfo,
} from './ota.js';
import { ActivitySheet } from './components/ActivitySheet.js';
import { SettingsSheet } from './components/SettingsSheet.js';

interface ToastState {
  message: string;
  undoSnapshot?: Activity;
}

function formatClock(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

function formatRelative(iso: string, nowMs: number): { text: string; isDue: boolean } {
  const diffMin = Math.round((new Date(iso).getTime() - nowMs) / 60_000);
  if (diffMin <= 0) {
    const overdue = Math.abs(diffMin);
    if (overdue < 1) return { text: 'Na hora', isDue: true };
    if (overdue < 60) return { text: `Há ${overdue} min`, isDue: true };
    const h = Math.floor(overdue / 60);
    const m = overdue % 60;
    return { text: `Há ${h}h${m ? ` ${m}m` : ''}`, isDue: true };
  }
  if (diffMin < 60) return { text: `em ${diffMin} min`, isDue: false };
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return { text: `em ${h}h${m ? ` ${m}m` : ''}`, isDue: false };
}

export function App() {
  const storeRef = useRef<LocalZeloStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = createBrowserStore();
  }
  const store = storeRef.current;

  const [settings, setSettings] = useState<Settings>(() => store.getSettings());
  const [activities, setActivities] = useState<Activity[]>(() => store.listActivities());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notifStatus, setNotifStatus] = useState<NativeNotificationStatus>(
    isNativeAndroid() ? 'prompt' : 'web-preview',
  );
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [editingActivity, setEditingActivity] = useState<Activity | null | undefined>(undefined);
  const [otaUpdate, setOtaUpdate] = useState<OtaUpdateInfo | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [otaMessage, setOtaMessage] = useState<string | null>(null);

  // Sync font & theme attributes on <html>
  useEffect(() => {
    const font = settings.appearance?.font ?? 'serif';
    const theme = settings.appearance?.theme ?? 'system';
    document.documentElement.dataset.font = font;
    document.documentElement.dataset.theme = theme;
  }, [settings.appearance]);

  const showToast = useCallback((message: string, undoSnapshot?: Activity) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message, undoSnapshot });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, undoSnapshot ? 5200 : 3200);
  }, []);

  const refreshAndSync = useCallback(
    async (statusOverride?: NativeNotificationStatus) => {
      const nextSettings = store.getSettings();
      const nextList = store.listActivities();
      setSettings(nextSettings);
      setActivities(nextList);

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

  useEffect(() => {
    let active = true;
    void notifyOtaAppReady();

    // Silent background OTA check (never interrupts offline usage)
    const otaTimer = window.setTimeout(() => {
      void checkForOtaUpdate().then((res) => {
        if (!active) return;
        if (res.status === 'update-available') {
          setOtaUpdate(res);
        }
      });
    }, 3000);

    void initNativeNotifications((activityId, actionId) => {
      if (actionId === 'done') {
        store.completeOrSkipActivity(activityId, 'done');
      } else if (actionId === 'snooze_15') {
        store.snoozeActivity(activityId, 15);
      }
      void refreshAndSync('granted');
    }).then((status) => {
      if (!active) return;
      setNotifStatus(status);
      if (status === 'granted') {
        void syncLocalNotifications(
          store.listActivities(),
          store.getSettings(),
          capacitorNotificationDriver,
        );
      }
    });

    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onFocus = () => setNowMs(Date.now());
    window.addEventListener('focus', onFocus);

    return () => {
      active = false;
      window.clearTimeout(otaTimer);
      window.clearInterval(tick);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshAndSync, store]);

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
    store.deleteActivity(id);
    showToast('Rotina removida.');
    await refreshAndSync();
  }

  async function handleDone(activity: Activity) {
    const snapshot = structuredClone(activity);
    const updated = store.completeOrSkipActivity(activity.id, 'done');
    if (updated) {
      const nextHour = formatClock(updated.nextDueAt, settings.timezone);
      if (updated.skippedInQuiet.length > 0) {
        showToast(`Feito! Você descansa — próximo às ${nextHour}`, snapshot);
      } else {
        showToast(`Feito! Próximo alerta às ${nextHour}`, snapshot);
      }
    }
    await refreshAndSync();
  }

  async function handleSkip(activity: Activity) {
    const snapshot = structuredClone(activity);
    const updated = store.completeOrSkipActivity(activity.id, 'skipped');
    if (updated) {
      showToast(`Pulado. Próximo às ${formatClock(updated.nextDueAt, settings.timezone)}`, snapshot);
    }
    await refreshAndSync();
  }

  async function handleSnooze(activity: Activity, minutes: number) {
    const snapshot = structuredClone(activity);
    store.snoozeActivity(activity.id, minutes);
    showToast(`Adiado por ${minutes} min`, snapshot);
    await refreshAndSync();
  }

  async function handleUndo() {
    if (!toast?.undoSnapshot) return;
    store.restoreActivity(toast.undoSnapshot);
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
        setOtaMessage(`Nova versão v${res.version} pronta para instalar.`);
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
    setOtaMessage(`Baixando v${otaUpdate.version}...`);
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
  const activeCount = dueList.length + upcomingList.length;

  function renderCard(activity: Activity) {
    const effectiveDue = activity.snoozedUntil ?? activity.nextDueAt;
    const rel = formatRelative(effectiveDue, nowMs);
    const skippedTimes = activity.skippedInQuiet.map((iso) => formatClock(iso, tz));
    const modeLabel = activity.mode === 'fixed' ? 'Mesmos horários' : 'Após fazer';

    return (
      <article
        key={activity.id}
        className={`activity-card ${!activity.paused && rel.isDue ? 'is-due' : ''} ${
          activity.paused ? 'is-paused' : ''
        }`}
      >
        <div className="card-header-row">
          <div className="card-title-col">
            <h3 className="card-title">{activity.title}</h3>
            <p className="card-sub">
              {activity.notes ? `${activity.notes} · ` : ''}
              {formatFrequency(activity.intervalMinutes, activity.timesPerDay)} · {modeLabel}
            </p>
          </div>
          {!activity.paused ? (
            <div className="card-time-col">
              <div className="due-time">{formatClock(effectiveDue, tz)}</div>
              <div className={`due-relative ${rel.isDue ? 'urgent' : ''}`}>{rel.text}</div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 2 }}>
              <button
                type="button"
                className="icon-btn"
                onClick={() => handleTogglePause(activity)}
                title="Retomar"
                aria-label="Retomar"
              >
                <Play size={17} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingActivity(activity)}
                title="Editar"
                aria-label="Editar"
              >
                <Pencil size={17} />
              </button>
            </div>
          )}
        </div>

        {!activity.paused &&
          (skippedTimes.length > 0 ||
            activity.snoozedUntil ||
            (settings.quietWindow.enabled && activity.quietBehavior === 'ignore')) && (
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
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span className="timeline-pill active">{formatClock(effectiveDue, tz)}</span>
                </>
              )}
            </div>
          )}

        {!activity.paused && (
          <div className="card-actions">
            <button
              type="button"
              className="action-btn primary"
              onClick={() => handleDone(activity)}
            >
              <Check size={16} />
              Já fiz
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => handleSnooze(activity, 15)}
              title="Adiar 15 minutos"
            >
              +15 min
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => handleSkip(activity)}
              title="Pular esta vez"
            >
              Pular
            </button>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <button
                type="button"
                className="icon-btn"
                onClick={() => handleTogglePause(activity)}
                title="Pausar"
                aria-label="Pausar"
              >
                <Pause size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingActivity(activity)}
                title="Editar"
                aria-label="Editar"
              >
                <Pencil size={16} />
              </button>
            </div>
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
          <div>
            <h1>Zelo</h1>
            <p>
              {activeCount === 0
                ? '100% offline · No seu ritmo'
                : `Hoje · ${activeCount} ${activeCount === 1 ? 'rotina ativa' : 'rotinas ativas'}`}
            </p>
          </div>
        </div>

        <button
          type="button"
          className="pill-btn"
          onClick={() => setShowSettingsSheet(true)}
        >
          <SettingsIcon size={15} />
          Ajustes
        </button>
      </header>

      <div className={`status-strip ${settings.quietWindow.enabled ? '' : 'off'}`}>
        <div className="status-strip-left">
          <Moon size={16} />
          <div>
            {settings.quietWindow.enabled ? (
              <>
                <strong>Descanso</strong>{' '}
                {formatMinutesOfDay(settings.quietWindow.startMinute)} –{' '}
                {formatMinutesOfDay(settings.quietWindow.endMinute)}
                {quietNow && ' · Em silêncio agora'}
              </>
            ) : (
              <span>Horário de descanso não configurado</span>
            )}
          </div>
        </div>
        <button type="button" className="link-btn" onClick={() => setShowSettingsSheet(true)}>
          {settings.quietWindow.enabled ? 'Editar' : 'Configurar'}
        </button>
      </div>

      {otaUpdate && (
        <div className="push-banner">
          <div>
            <strong>Nova versão do Zelo (v{otaUpdate.version})</strong>
            <span>Atualize com 1 toque, sem precisar baixar APK.</span>
          </div>
          <button
            type="button"
            className="btn-primary-sm"
            disabled={otaBusy}
            onClick={() => void handleApplyOta()}
          >
            {otaBusy ? 'Baixando...' : 'Atualizar'}
          </button>
        </div>
      )}

      {notifStatus === 'prompt' && (
        <div className="push-banner">
          <div>
            <strong>Ative os alertas locais</strong>
            <span>O Zelo funciona 100% offline com notificações nativas do Android.</span>
          </div>
          <button type="button" className="btn-primary-sm" onClick={handleEnableNotifications}>
            Permitir
          </button>
        </div>
      )}

      {notifStatus === 'denied' && (
        <div className="push-banner">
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

      {editingActivity !== undefined && (
        <ActivitySheet
          settings={settings}
          initial={editingActivity}
          onClose={() => setEditingActivity(undefined)}
          onSave={handleSaveActivity}
          onDelete={handleDeleteActivity}
        />
      )}

      {showSettingsSheet && (
        <SettingsSheet
          settings={settings}
          notifStatus={notifStatus}
          otaUpdate={otaUpdate}
          otaBusy={otaBusy}
          otaMessage={otaMessage}
          onClose={() => {
            // Re-sync live preview back to saved settings if user closed without saving
            document.documentElement.dataset.font = settings.appearance?.font ?? 'serif';
            document.documentElement.dataset.theme = settings.appearance?.theme ?? 'system';
            setShowSettingsSheet(false);
          }}
          onSave={async (next) => {
            store.updateSettings(next);
            showToast('Ajustes salvos.');
            await refreshAndSync();
          }}
          onEnableNotifications={handleEnableNotifications}
          onTestNotification={handleTestNotification}
          onCheckOta={handleCheckOta}
          onApplyOta={handleApplyOta}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.undoSnapshot && (
            <button type="button" className="undo-btn" onClick={() => void handleUndo()}>
              Desfazer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
