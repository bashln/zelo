import { useMemo, useState } from 'react';
import { Clock, Moon, Trash2, X } from 'lucide-react';
import {
  formatInterval,
  formatMinutesOfDay,
  previewSchedule,
  type QuietBehavior,
  type ScheduleMode,
} from '../../shared/scheduler.js';
import type {
  Activity,
  CreateActivityInput,
  Settings,
  UpdateActivityInput,
} from '../../shared/types.js';

interface ActivitySheetProps {
  settings: Settings;
  initial?: Activity | null;
  onClose: () => void;
  onSave: (payload: CreateActivityInput | UpdateActivityInput, id?: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

const PRESETS = [
  { label: '2h', minutes: 120 },
  { label: '4h', minutes: 240 },
  { label: '6h', minutes: 360 },
  { label: '8h', minutes: 480 },
  { label: '12h', minutes: 720 },
];

function formatHourMinute(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ActivitySheet({
  settings,
  initial,
  onClose,
  onSave,
  onDelete,
}: ActivitySheetProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [intervalMinutes, setIntervalMinutes] = useState(initial?.intervalMinutes ?? 240);
  const [showCustomInterval, setShowCustomInterval] = useState(
    Boolean(initial && !PRESETS.some((p) => p.minutes === initial.intervalMinutes)),
  );
  const [mode, setMode] = useState<ScheduleMode>(initial?.mode ?? 'fixed');
  const [quietBehavior, setQuietBehavior] = useState<QuietBehavior>(
    initial?.quietBehavior ?? (initial && initial.intervalMinutes >= 480 ? 'wake' : 'skip'),
  );
  const [quietBehaviorTouched, setQuietBehaviorTouched] = useState(Boolean(initial));
  const [useLastDone, setUseLastDone] = useState(false);
  const [lastDoneLocal, setLastDoneLocal] = useState(() => toLocalDateTimeInput(new Date()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hours = Math.floor(intervalMinutes / 60);
  const mins = intervalMinutes % 60;
  const wakeTimeLabel = formatMinutesOfDay(settings.quietWindow.endMinute);

  function selectInterval(minutes: number) {
    setIntervalMinutes(minutes);
    if (!quietBehaviorTouched) {
      setQuietBehavior(minutes >= 480 ? 'wake' : 'skip');
    }
  }

  const previewSlots = useMemo(() => {
    const safeInterval = Math.max(5, intervalMinutes || 60);
    const baseDate = useLastDone && lastDoneLocal ? new Date(lastDoneLocal) : new Date();
    const validBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;

    return previewSchedule({
      from: validBase,
      anchor: validBase,
      intervalMinutes: safeInterval,
      mode,
      quietBehavior,
      quietWindow: settings.quietWindow,
      timezone: settings.timezone,
      activeCount: 4,
    });
  }, [intervalMinutes, mode, quietBehavior, settings, lastDoneLocal, useLastDone]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Dê um nome para a rotina.');
      return;
    }
    if (intervalMinutes < 5) {
      setError('O intervalo mínimo é de 5 minutos.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const lastDoneAt =
        useLastDone && lastDoneLocal && !Number.isNaN(new Date(lastDoneLocal).getTime())
          ? new Date(lastDoneLocal).toISOString()
          : undefined;

      await onSave(
        {
          title: title.trim(),
          notes: notes.trim(),
          intervalMinutes,
          mode,
          quietBehavior,
          lastDoneAt,
        },
        initial?.id,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sheet-header">
          <h2>{initial ? 'Editar rotina' : 'Nova rotina'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={20} />
          </button>
        </div>

        {error && <div className="error-msg">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="activity-title">O que você quer lembrar?</label>
            <input
              id="activity-title"
              className="input"
              placeholder="Ex: Tomar remédio, Beber água, Colírio..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
            />
          </div>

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
            <label>Repetir a cada ({formatInterval(intervalMinutes)})</label>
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
                <span>Mantém a grade fixa (ex: 08h, 12h, 16h, 20h)</span>
              </button>
              <button
                type="button"
                className={`mode-card ${mode === 'relative' ? 'selected' : ''}`}
                onClick={() => setMode('relative')}
              >
                <strong>Contar após fazer</strong>
                <span>Conta {formatInterval(intervalMinutes)} depois de marcar Já fiz</span>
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
                  Sempre avisar
                </button>
              </div>
              <p style={{ margin: '6px 2px 0', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {quietBehavior === 'skip'
                  ? 'Segue contando em silêncio e lembra só na próxima instância acordado.'
                  : quietBehavior === 'wake'
                    ? `Avisa assim que o descanso termina (${wakeTimeLabel}) e segue o ciclo.`
                    : 'Ignora o descanso e toca mesmo de madrugada (ex: antibiótico rígido).'}
              </p>
            </div>
          )}

          <div className="field">
            <label className="toggle-row" style={{ marginBottom: useLastDone ? 8 : 0 }}>
              <span>Informar quando fiz a última vez</span>
              <input
                type="checkbox"
                checked={useLastDone}
                onChange={(e) => setUseLastDone(e.target.checked)}
              />
            </label>
            {useLastDone && (
              <input
                type="datetime-local"
                className="input ui-font"
                value={lastDoneLocal}
                onChange={(e) => setLastDoneLocal(e.target.value)}
              />
            )}
          </div>

          <div className="preview-box">
            <div className="preview-title">
              <Clock size={14} />
              <span>Próximos alertas</span>
            </div>
            <div className="preview-slots">
              {previewSlots.map((slot, idx) => (
                <span
                  key={`${slot.at.toISOString()}-${idx}`}
                  className={`preview-slot ${slot.silenced ? 'silenced' : ''}`}
                  title={
                    slot.silenced
                      ? 'Cai no horário de descanso (silenciado)'
                      : 'Alerta ativo'
                  }
                >
                  {slot.silenced && <Moon size={12} />}
                  {formatHourMinute(slot.at, settings.timezone)}
                </span>
              ))}
            </div>
          </div>

          <div className="sheet-footer">
            {initial && onDelete && (
              <button
                type="button"
                className="btn-danger"
                onClick={async () => {
                  setSaving(true);
                  await onDelete(initial.id);
                  onClose();
                }}
                disabled={saving}
                aria-label="Excluir rotina"
              >
                <Trash2 size={18} />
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
