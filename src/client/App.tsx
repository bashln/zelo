import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  Clock,
  Moon,
  Pause,
  Pencil,
  Play,
  Plus,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import {
  formatInterval,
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
import { ActivitySheet } from './components/ActivitySheet.js';
import { QuietSheet } from './components/QuietSheet.js';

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
    if (overdue < 1) return { text: 'Agora', isDue: true };
    if (overdue < 60) return { text: `Atrasado há ${overdue} min`, isDue: true };
    const h = Math.floor(overdue / 60);
    const m = overdue % 60;
    return { text: `Atrasado há ${h}h${m ? ` ${m}m` : ''}`, isDue: true };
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
  const [toast, setToast] = useState<string | null>(null);

  const [showQuietSheet, setShowQuietSheet] = useState(false);
  const [editingActivity, setEditingActivity] = useState<Activity | null | undefined>(undefined);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3400);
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
          await syncLocalNotifications(nextList, capacitorNotificationDriver);
        } catch (err) {
          console.error('[zelo] failed to sync local notifications:', err);
        }
      }
    },
    [notifStatus, store],
  );

  useEffect(() => {
    let active = true;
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
        void syncLocalNotifications(store.listActivities(), capacitorNotificationDriver);
      }
    });

    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onFocus = () => setNowMs(Date.now());
    window.addEventListener('focus', onFocus);

    return () => {
      active = false;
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
    const updated = store.completeOrSkipActivity(activity.id, 'done');
    if (updated) {
      const nextHour = formatClock(updated.nextDueAt, settings.timezone);
      if (updated.skippedInQuiet.length > 0) {
        const skippedText = updated.skippedInQuiet
          .map((d) => formatClock(d, settings.timezone))
          .join(', ');
        showToast(`Feito! Próximo às ${nextHour} (pulou ${skippedText} no silêncio)`);
      } else {
        showToast(`Feito! Próximo lembrete às ${nextHour}.`);
      }
    }
    await refreshAndSync();
  }

  async function handleSkip(activity: Activity) {
    const updated = store.completeOrSkipActivity(activity.id, 'skipped');
    if (updated) {
      showToast(`Pulado. Próximo às ${formatClock(updated.nextDueAt, settings.timezone)}.`);
    }
    await refreshAndSync();
  }

  async function handleSnooze(activity: Activity, minutes: number) {
    store.snoozeActivity(activity.id, minutes);
    showToast(`Adiado por ${minutes} min.`);
    await refreshAndSync();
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
      showToast('Alertas locais ativados no Android!');
      await refreshAndSync('granted');
    } else if (status === 'denied') {
      showToast('Permissão negada. Ative em Configurações > Apps > Zelo.');
    }
  }

  async function handleTestNotification() {
    await scheduleTestLocalNotification();
    showToast('Alerta de teste agendado para daqui 5 segundos!');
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

  function renderCard(activity: Activity) {
    const effectiveDue = activity.snoozedUntil ?? activity.nextDueAt;
    const rel = formatRelative(effectiveDue, nowMs);
    const skippedTimes = activity.skippedInQuiet.map((iso) => formatClock(iso, tz));

    return (
      <article
        key={activity.id}
        className={`activity-card ${!activity.paused && rel.isDue ? 'is-due' : ''} ${
          activity.paused ? 'is-paused' : ''
        }`}
      >
        <div className="card-top">
          <div className="card-title-row">
            <h3 className="card-title">{activity.title}</h3>
            {activity.notes && <p className="card-notes">{activity.notes}</p>}
          </div>
          <div style={{ display: 'flex', gap: 2 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleTogglePause(activity)}
              title={activity.paused ? 'Retomar' : 'Pausar'}
              aria-label={activity.paused ? 'Retomar' : 'Pausar'}
            >
              {activity.paused ? <Play size={17} /> : <Pause size={17} />}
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
        </div>

        <div className="card-meta">
          <span className="badge">
            <Clock size={12} />
            A cada {formatInterval(activity.intervalMinutes)}
          </span>
          <span className="badge">
            {activity.mode === 'fixed' ? 'Grade fixa' : 'Após concluir'}
          </span>
          {activity.snoozedUntil && <span className="badge snoozed">Adiado</span>}
          {skippedTimes.length > 0 && !activity.paused && (
            <span className="badge quiet-skip">
              <Moon size={12} />
              Pulou {skippedTimes.join(', ')}
            </span>
          )}
        </div>

        {!activity.paused && (
          <>
            <div className="due-block">
              <span className="due-time">{formatClock(effectiveDue, tz)}</span>
              <span className={`due-relative ${rel.isDue ? 'urgent' : ''}`}>{rel.text}</span>
            </div>

            <div className="card-actions">
              <button
                type="button"
                className="action-btn primary"
                onClick={() => handleDone(activity)}
              >
                <Check size={17} />
                Feito
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => handleSnooze(activity, 15)}
                title="Adiar 15 minutos"
              >
                +15m
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => handleSnooze(activity, 30)}
                title="Adiar 30 minutos"
              >
                +30m
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => handleSkip(activity)}
                title="Pular esta ocorrência"
                aria-label="Pular"
              >
                <SkipForward size={16} />
              </button>
            </div>
          </>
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
            <p>Offline · No seu ritmo</p>
          </div>
        </div>

        <div className="header-actions">
          {notifStatus === 'granted' && (
            <button type="button" className="pill-btn push-ok" onClick={handleTestNotification}>
              <BellRing size={15} />
              Testar 5s
            </button>
          )}
          {notifStatus === 'prompt' && (
            <button type="button" className="pill-btn" onClick={handleEnableNotifications}>
              <Bell size={15} />
              Alertas
            </button>
          )}
        </div>
      </header>

      <div className={`status-strip ${quietNow ? 'quiet-now' : ''}`}>
        <div className="status-strip-left">
          <Moon size={17} />
          <div>
            {settings.quietWindow.enabled ? (
              <>
                <strong>Não Perturbe</strong>{' '}
                {formatMinutesOfDay(settings.quietWindow.startMinute)}–
                {formatMinutesOfDay(settings.quietWindow.endMinute)}
                {quietNow && ' · Ativo agora'}
              </>
            ) : (
              <span>Não Perturbe desativado</span>
            )}
          </div>
        </div>
        <button type="button" className="link-btn" onClick={() => setShowQuietSheet(true)}>
          Ajustar
        </button>
      </div>

      {notifStatus === 'prompt' && (
        <div className="push-banner">
          <div>
            <strong>Ative os alertas locais</strong>
            <span>O Zelo funciona 100% offline usando notificações nativas do Android.</span>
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
            Configure atividades a cada X horas, 100% offline. Durante o Não Perturbe, o Zelo
            segue contando em silêncio e lembra só na próxima instância acordado.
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

      {showQuietSheet && (
        <QuietSheet
          settings={settings}
          onClose={() => setShowQuietSheet(false)}
          onSave={async (next) => {
            store.updateSettings(next);
            showToast('Janela de Não Perturbe atualizada.');
            await refreshAndSync();
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
