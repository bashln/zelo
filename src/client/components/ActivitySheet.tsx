import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Clock, Moon, Pause, Play, SlidersHorizontal, Trash2, X } from 'lucide-react';
import {
  DAILY_FREQUENCY_PRESETS,
  formatInterval,
  formatMinutesOfDay,
  intervalMinutesFromTimesPerDay,
  previewSchedule,
  resolveLastDoneTimeDate,
  resolveStartTimeDate,
  type DailyFrequency,
  type QuietBehavior,
  type ScheduleMode,
} from '../../shared/scheduler.js';
import type {
  Activity,
  CreateActivityInput,
  Settings,
  UpdateActivityInput,
} from '../../shared/types.js';
import {
  formatAdvancedOptionsSummary,
  formatClock,
  formatFixedModeExample,
  groupPreviewSlotsByDay,
} from '../activityDisplay.js';

interface ActivitySheetProps {
  settings: Settings;
  initial?: Activity | null;
  onClose: () => void;
  onSave: (payload: CreateActivityInput | UpdateActivityInput, id?: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onTogglePause?: (activity: Activity) => Promise<void>;
}

type FrequencyInputMode = 'daily' | 'interval';
type StartPointMode = 'default' | 'start_time' | 'last_done';

const PRESETS = [
  { label: '2h', minutes: 120 },
  { label: '4h', minutes: 240 },
  { label: '6h', minutes: 360 },
  { label: '8h', minutes: 480 },
  { label: '12h', minutes: 720 },
];

function toLocalTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function ActivitySheet({
  settings,
  initial,
  onClose,
  onSave,
  onDelete,
  onTogglePause,
}: ActivitySheetProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [frequencyMode, setFrequencyMode] = useState<FrequencyInputMode>(
    initial ? (initial.timesPerDay ? 'daily' : 'interval') : 'daily',
  );
  const [timesPerDay, setTimesPerDay] = useState<DailyFrequency>(initial?.timesPerDay ?? 4);
  const [intervalMinutes, setIntervalMinutes] = useState(
    initial?.intervalMinutes ?? intervalMinutesFromTimesPerDay(4),
  );
  const [showCustomInterval, setShowCustomInterval] = useState(
    Boolean(
      initial &&
        !initial.timesPerDay &&
        !PRESETS.some((p) => p.minutes === initial.intervalMinutes),
    ),
  );
  const [mode, setMode] = useState<ScheduleMode>(initial?.mode ?? 'fixed');
  const [quietBehavior, setQuietBehavior] = useState<QuietBehavior>(
    initial?.quietBehavior ?? (initial && initial.intervalMinutes >= 480 ? 'wake' : 'skip'),
  );
  const [quietBehaviorTouched, setQuietBehaviorTouched] = useState(Boolean(initial));
  const [startMode, setStartMode] = useState<StartPointMode>('default');
  const [startTimeLocal, setStartTimeLocal] = useState('08:00');
  const [lastDoneTimeLocal, setLastDoneTimeLocal] = useState(() => toLocalTimeInput(new Date()));
  const [showAdvanced, setShowAdvanced] = useState(Boolean(initial?.notes));
  const disclosureRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (showAdvanced) {
      disclosureRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [showAdvanced]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveIntervalMinutes =
    frequencyMode === 'daily' ? intervalMinutesFromTimesPerDay(timesPerDay) : intervalMinutes;
  const hours = Math.floor(intervalMinutes / 60);
  const mins = intervalMinutes % 60;
  const wakeTimeLabel = formatMinutesOfDay(settings.quietWindow.endMinute);

  function applyQuietDefault(minutes: number) {
    if (!quietBehaviorTouched) {
      setQuietBehavior(minutes >= 480 ? 'wake' : 'skip');
    }
  }

  function selectInterval(minutes: number) {
    setIntervalMinutes(minutes);
    applyQuietDefault(minutes);
  }

  function selectTimesPerDay(nextTimes: DailyFrequency) {
    setTimesPerDay(nextTimes);
    const nextMinutes = intervalMinutesFromTimesPerDay(nextTimes);
    setIntervalMinutes(nextMinutes);
    applyQuietDefault(nextMinutes);
  }

  function switchFrequencyMode(nextMode: FrequencyInputMode) {
    setFrequencyMode(nextMode);
    if (nextMode === 'daily') {
      const nextMinutes = intervalMinutesFromTimesPerDay(timesPerDay);
      setIntervalMinutes(nextMinutes);
      applyQuietDefault(nextMinutes);
    }
  }

  const resolvedStart = useMemo(() => {
    const now = new Date();
    const safeInterval = Math.max(5, effectiveIntervalMinutes || 60);

    if (startMode === 'start_time') {
      try {
        const firstDue = resolveStartTimeDate(startTimeLocal, mode, safeInterval, now);
        return { kind: 'start_time' as const, date: firstDue, now };
      } catch {
        return { kind: 'default' as const, date: now, now };
      }
    }

    if (startMode === 'last_done') {
      try {
        const lastDone = resolveLastDoneTimeDate(lastDoneTimeLocal, now);
        return { kind: 'last_done' as const, date: lastDone, now };
      } catch {
        return { kind: 'default' as const, date: now, now };
      }
    }

    return { kind: 'default' as const, date: now, now };
  }, [startMode, startTimeLocal, lastDoneTimeLocal, mode, effectiveIntervalMinutes]);

  const previewSlots = useMemo(() => {
    const safeInterval = Math.max(5, effectiveIntervalMinutes || 60);

    if (resolvedStart.kind === 'start_time') {
      return previewSchedule({
        from: new Date(resolvedStart.date.getTime() - 1000),
        anchor: resolvedStart.date,
        intervalMinutes: safeInterval,
        mode,
        quietBehavior,
        quietWindow: settings.quietWindow,
        timezone: settings.timezone,
        activeCount: 4,
      });
    }

    if (resolvedStart.kind === 'last_done') {
      return previewSchedule({
        from: resolvedStart.date,
        anchor: resolvedStart.date,
        intervalMinutes: safeInterval,
        mode,
        quietBehavior,
        quietWindow: settings.quietWindow,
        timezone: settings.timezone,
        activeCount: 4,
      });
    }

    const baseAnchor = initial ? new Date(initial.anchorAt) : resolvedStart.now;
    const validAnchor = Number.isNaN(baseAnchor.getTime()) ? resolvedStart.now : baseAnchor;

    return previewSchedule({
      from: resolvedStart.now,
      anchor: validAnchor,
      intervalMinutes: safeInterval,
      mode,
      quietBehavior,
      quietWindow: settings.quietWindow,
      timezone: settings.timezone,
      activeCount: 4,
    });
  }, [effectiveIntervalMinutes, mode, quietBehavior, settings, resolvedStart, initial]);

  const previewGroups = useMemo(
    () => groupPreviewSlotsByDay(previewSlots, resolvedStart.now, settings.timezone),
    [previewSlots, resolvedStart.now, settings.timezone],
  );

  const hasSilencedPreview = previewSlots.some((slot) => slot.silenced);
  const fixedExample = useMemo(
    () => formatFixedModeExample(effectiveIntervalMinutes),
    [effectiveIntervalMinutes],
  );
  const advancedSummary = useMemo(
    () =>
      formatAdvancedOptionsSummary({
        mode,
        quietEnabled: settings.quietWindow.enabled,
        quietBehavior,
        wakeTimeLabel,
        startMode,
        startTimeLocal,
        lastDoneTimeLocal,
        isEditing: Boolean(initial),
        hasNotes: notes.trim().length > 0,
      }),
    [
      mode,
      settings.quietWindow.enabled,
      quietBehavior,
      wakeTimeLabel,
      startMode,
      startTimeLocal,
      lastDoneTimeLocal,
      initial,
      notes,
    ],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Dê um nome para a rotina.');
      return;
    }
    if (effectiveIntervalMinutes < 5) {
      setError('O intervalo mínimo é de 5 minutos.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const now = new Date();
      let firstDueAt: string | undefined;
      let lastDoneAt: string | undefined;

      if (startMode === 'start_time') {
        firstDueAt = resolveStartTimeDate(
          startTimeLocal,
          mode,
          effectiveIntervalMinutes,
          now,
        ).toISOString();
      } else if (startMode === 'last_done') {
        lastDoneAt = resolveLastDoneTimeDate(lastDoneTimeLocal, now).toISOString();
      }

      if (initial) {
        const updatePayload: UpdateActivityInput = {
          title: title.trim(),
          notes: notes.trim(),
          intervalMinutes: effectiveIntervalMinutes,
          timesPerDay: frequencyMode === 'daily' ? timesPerDay : null,
          mode,
          quietBehavior,
          firstDueAt,
          lastDoneAt,
        };
        await onSave(updatePayload, initial.id);
      } else {
        const createPayload: CreateActivityInput = {
          title: title.trim(),
          notes: notes.trim(),
          intervalMinutes: effectiveIntervalMinutes,
          ...(frequencyMode === 'daily' ? { timesPerDay } : {}),
          mode,
          quietBehavior,
          firstDueAt,
          lastDoneAt,
        };
        await onSave(createPayload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="activity-sheet-title"
      >
        <div className="sheet-handle-wrap" aria-hidden="true">
          <span className="sheet-handle" />
        </div>

        <div className="sheet-header">
          <h2 id="activity-sheet-title">{initial ? 'Editar rotina' : 'Nova rotina'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={20} />
          </button>
        </div>

        <form className="sheet-form" onSubmit={handleSubmit}>
          <div className="sheet-body">
            {error && <div className="error-msg">{error}</div>}

            <div className="field">
              <label htmlFor="activity-title">O que você quer lembrar?</label>
              <input
                id="activity-title"
                className="input"
                placeholder="Ex: Tomar remédio, Beber água, Colírio..."
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError(null);
                }}
              />
            </div>

            <div className="field">
              <label>Frequência</label>
              <div className="segmented" style={{ marginBottom: 10 }}>
                <button
                  type="button"
                  className={`seg-btn ${frequencyMode === 'daily' ? 'selected' : ''}`}
                  onClick={() => switchFrequencyMode('daily')}
                >
                  Vezes ao dia
                </button>
                <button
                  type="button"
                  className={`seg-btn ${frequencyMode === 'interval' ? 'selected' : ''}`}
                  onClick={() => switchFrequencyMode('interval')}
                >
                  A cada X horas
                </button>
              </div>

              {frequencyMode === 'daily' ? (
                <>
                  <div className="preset-grid cols-4">
                    {DAILY_FREQUENCY_PRESETS.map((count) => (
                      <button
                        key={count}
                        type="button"
                        className={`preset-btn ${timesPerDay === count ? 'selected' : ''}`}
                        onClick={() => selectTimesPerDay(count)}
                      >
                        {count}x
                      </button>
                    ))}
                  </div>
                  <p className="field-hint">
                    {timesPerDay}x ao dia · equivale a repetir a cada{' '}
                    {formatInterval(effectiveIntervalMinutes)}.
                  </p>
                </>
              ) : (
                <>
                  <div className="preset-grid">
                    {PRESETS.map((p) => (
                      <button
                        key={p.minutes}
                        type="button"
                        className={`preset-btn ${
                          !showCustomInterval && intervalMinutes === p.minutes ? 'selected' : ''
                        }`}
                        onClick={() => {
                          selectInterval(p.minutes);
                          setShowCustomInterval(false);
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`preset-btn ${showCustomInterval ? 'selected' : ''}`}
                      onClick={() => setShowCustomInterval((prev) => !prev)}
                    >
                      Outro
                    </button>
                  </div>
                  {showCustomInterval && (
                    <div className="custom-interval">
                      <div>
                        <label htmlFor="interval-hours">Horas</label>
                        <input
                          id="interval-hours"
                          type="number"
                          min={0}
                          max={168}
                          className="input ui-font"
                          value={hours}
                          onChange={(e) => {
                            const h = Math.max(0, Number(e.target.value) || 0);
                            selectInterval(Math.max(5, h * 60 + mins));
                          }}
                        />
                      </div>
                      <div>
                        <label htmlFor="interval-mins">Minutos</label>
                        <input
                          id="interval-mins"
                          type="number"
                          min={0}
                          max={59}
                          step={5}
                          className="input ui-font"
                          value={mins}
                          onChange={(e) => {
                            const m = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                            selectInterval(Math.max(5, hours * 60 + m));
                          }}
                        />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="preview-box">
              <div className="preview-title">
                <Clock size={14} />
                <span>Próximos alertas</span>
              </div>
              <div className="preview-days">
                {previewGroups.map((group) => (
                  <div key={group.dayLabel} className="preview-day-row">
                    <span className="preview-day-label">{group.dayLabel}</span>
                    <div className="preview-slots">
                      {group.slots.map((slot, idx) => (
                        <span
                          key={`${slot.iso}-${idx}`}
                          className={`preview-slot ${slot.silenced ? 'silenced' : ''}`}
                          title={
                            slot.silenced
                              ? 'Cai no horário de descanso (silenciado)'
                              : 'Alerta ativo'
                          }
                        >
                          {slot.silenced && <Moon size={12} />}
                          {slot.clock}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {hasSilencedPreview && (
                <p className="field-hint" style={{ marginTop: 9 }}>
                  Horários riscados caem no seu descanso.
                </p>
              )}
            </div>

            <div ref={disclosureRef} className={`disclosure ${showAdvanced ? 'is-open' : ''}`}>
              <button
                type="button"
                className="disclosure-trigger"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((prev) => !prev)}
              >
                <div className="disclosure-copy">
                  <span className="disclosure-title">
                    <SlidersHorizontal size={14} />
                    Personalizar horários e detalhe
                  </span>
                  <span className="disclosure-summary">{advancedSummary}</span>
                </div>
                <ChevronDown size={18} className="disclosure-chevron" aria-hidden="true" />
              </button>

              {showAdvanced && (
                <div className="disclosure-body">
                  <div className="field">
                    <label htmlFor="activity-notes">Detalhe opcional</label>
                    <input
                      id="activity-notes"
                      className="input ui-font"
                      placeholder="Ex: 1 comprimido após comer"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </div>

                  <div className="field">
                    <label>Se você atrasar um pouco</label>
                    <div className="mode-grid">
                      <button
                        type="button"
                        className={`mode-card ${mode === 'fixed' ? 'selected' : ''}`}
                        onClick={() => setMode('fixed')}
                      >
                        <strong>Mesmos horários</strong>
                        <span>Mantém a grade fixa ({fixedExample})</span>
                      </button>
                      <button
                        type="button"
                        className={`mode-card ${mode === 'relative' ? 'selected' : ''}`}
                        onClick={() => setMode('relative')}
                      >
                        <strong>Contar após fazer</strong>
                        <span>
                          Conta {formatInterval(effectiveIntervalMinutes)} depois de marcar Já fiz
                        </span>
                      </button>
                    </div>
                  </div>

                  {settings.quietWindow.enabled && (
                    <div className="field">
                      <label>Se algum alerta cair no descanso</label>
                      <div className="segmented cols-3">
                        <button
                          type="button"
                          className={`seg-btn ${quietBehavior === 'skip' ? 'selected' : ''}`}
                          onClick={() => {
                            setQuietBehavior('skip');
                            setQuietBehaviorTouched(true);
                          }}
                        >
                          Pular
                        </button>
                        <button
                          type="button"
                          className={`seg-btn ${quietBehavior === 'wake' ? 'selected' : ''}`}
                          onClick={() => {
                            setQuietBehavior('wake');
                            setQuietBehaviorTouched(true);
                          }}
                        >
                          Às {wakeTimeLabel}
                        </button>
                        <button
                          type="button"
                          className={`seg-btn ${quietBehavior === 'ignore' ? 'selected' : ''}`}
                          onClick={() => {
                            setQuietBehavior('ignore');
                            setQuietBehaviorTouched(true);
                          }}
                        >
                          Sempre
                        </button>
                      </div>
                      <p className="field-hint">
                        {quietBehavior === 'skip'
                          ? 'Segue contando em silêncio e lembra só na próxima instância acordado.'
                          : quietBehavior === 'wake'
                            ? `Avisa assim que o descanso termina (${wakeTimeLabel}) e segue o ciclo.`
                            : 'Ignora o descanso e toca mesmo de madrugada (ex: antibiótico rígido).'}
                      </p>
                    </div>
                  )}

                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Quando começar</label>
                    <div
                      className="segmented cols-3"
                      style={{ marginBottom: startMode === 'default' ? 0 : 10 }}
                    >
                      <button
                        type="button"
                        className={`seg-btn ${startMode === 'default' ? 'selected' : ''}`}
                        onClick={() => setStartMode('default')}
                      >
                        {initial ? 'Manter atual' : 'Agora'}
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${startMode === 'start_time' ? 'selected' : ''}`}
                        onClick={() => setStartMode('start_time')}
                      >
                        A partir das
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${startMode === 'last_done' ? 'selected' : ''}`}
                        onClick={() => setStartMode('last_done')}
                      >
                        Já fiz às
                      </button>
                    </div>
                    {startMode === 'start_time' && (
                      <>
                        <input
                          id="activity-start-time"
                          type="time"
                          className="input ui-font"
                          value={startTimeLocal}
                          onChange={(e) => setStartTimeLocal(e.target.value)}
                        />
                        {resolvedStart.kind === 'start_time' && (
                          <p className="field-hint">
                            Primeiro alerta{' '}
                            {isSameLocalDay(resolvedStart.date, resolvedStart.now)
                              ? 'hoje'
                              : 'amanhã'}{' '}
                            às {formatClock(resolvedStart.date, settings.timezone)}.
                          </p>
                        )}
                      </>
                    )}
                    {startMode === 'last_done' && (
                      <>
                        <input
                          id="activity-last-done-time"
                          type="time"
                          className="input ui-font"
                          value={lastDoneTimeLocal}
                          onChange={(e) => setLastDoneTimeLocal(e.target.value)}
                        />
                        {resolvedStart.kind === 'last_done' && (
                          <p className="field-hint">
                            Última vez{' '}
                            {isSameLocalDay(resolvedStart.date, resolvedStart.now)
                              ? 'hoje'
                              : 'ontem'}{' '}
                            às {formatClock(resolvedStart.date, settings.timezone)}.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="sheet-footer">
            {initial && onTogglePause && (
              <button
                type="button"
                className="btn-secondary-icon"
                onClick={async () => {
                  setSaving(true);
                  await onTogglePause(initial);
                  onClose();
                }}
                disabled={saving}
                aria-label={initial.paused ? 'Retomar rotina' : 'Pausar rotina'}
                title={initial.paused ? 'Retomar rotina' : 'Pausar rotina'}
              >
                {initial.paused ? <Play size={18} /> : <Pause size={18} />}
              </button>
            )}
            {initial && onDelete && (
              <button
                type="button"
                className={`btn-danger ${confirmDelete ? 'is-confirming' : ''}`}
                onClick={async () => {
                  if (!confirmDelete) {
                    setConfirmDelete(true);
                    return;
                  }
                  setSaving(true);
                  await onDelete(initial.id);
                  onClose();
                }}
                disabled={saving}
                aria-label={confirmDelete ? 'Confirmar exclusão da rotina' : 'Excluir rotina'}
              >
                <Trash2 size={17} />
                {confirmDelete && <span>Excluir?</span>}
              </button>
            )}
            <button type="submit" className="btn-full" disabled={saving}>
              {saving ? 'Salvando...' : initial ? 'Salvar alterações' : 'Criar rotina'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
