import { useState } from 'react';
import { X } from 'lucide-react';
import type { Activity } from '../../shared/types.js';
import { describeDueState, formatClock } from '../activityDisplay.js';

type WhenChoice = 'slot' | 'now' | 'custom';

interface WhenSheetProps {
  activity: Activity;
  timezone: string;
  nowMs: number;
  onClose: () => void;
  /** `undefined` means the action happened now. */
  onConfirm: (actedAt?: Date) => Promise<void>;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toTimeInput(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseClock(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function WhenSheet({ activity, timezone, nowMs, onClose, onConfirm }: WhenSheetProps) {
  const now = new Date(nowMs);
  const slotIso = activity.snoozedUntil ?? activity.nextDueAt;
  const slot = new Date(slotIso);
  const slotIsValid = !Number.isNaN(slot.getTime());
  // v1 backfills the current instance only, so a stale instance from another
  // day is not offered as a one-tap choice.
  const slotIsToday = slotIsValid && isSameLocalDay(slot, now);
  const slotIsPast = slotIsValid && slot.getTime() <= now.getTime();
  const slotSelectable = slotIsToday && slotIsPast;

  const [choice, setChoice] = useState<WhenChoice>(slotSelectable ? 'slot' : 'now');
  const [customTime, setCustomTime] = useState(() =>
    slotIsValid ? toTimeInput(slot) : toTimeInput(now),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const custom = parseClock(customTime);
  const customDate = custom ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), custom.hour, custom.minute) : null;
  const customInvalid = !customDate || customDate.getTime() > now.getTime();

  const chosenDate = choice === 'slot' ? slot : choice === 'now' ? now : customDate;
  const chosenClock = chosenDate ? formatClock(chosenDate, timezone) : '--:--';
  const slotRelative = slotIsValid
    ? describeDueState(slot.toISOString(), nowMs, timezone).relativeText
    : '';

  async function handleConfirm() {
    if (choice === 'custom' && customInvalid) return;
    setSaving(true);
    setError(null);
    try {
      const actedAt =
        choice === 'slot' ? slot : choice === 'custom' ? (customDate ?? undefined) : undefined;
      await onConfirm(actedAt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registrar.');
      setSaving(false);
    }
  }

  const hint =
    activity.mode === 'relative'
      ? `O próximo lembrete conta a partir das ${chosenClock}, não do momento do toque.`
      : `A grade de horários não muda. O histórico registra ${chosenClock}.`;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="when-sheet-title"
      >
        <div className="sheet-handle-wrap" aria-hidden="true">
          <span className="sheet-handle" />
        </div>

        <div className="sheet-header">
          <h2 id="when-sheet-title">Quando foi?</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          <p className="when-lead">
            {activity.title} · lembrete das {formatClock(slot, timezone)}
          </p>

          <div className="when-choices" role="radiogroup" aria-label="Horário em que você fez">
            <button
              type="button"
              role="radio"
              aria-checked={choice === 'slot'}
              className={`when-choice ${choice === 'slot' ? 'is-selected' : ''}`}
              onClick={() => setChoice('slot')}
              disabled={!slotSelectable}
            >
              <span className="when-choice-main">
                <span className="when-choice-title">No horário</span>
                <span className="when-choice-sub">
                  {slotSelectable
                    ? `${formatClock(slot, timezone)} · ${slotRelative}`
                    : 'instância de outro dia'}
                </span>
              </span>
              <span className="when-choice-mark" aria-hidden="true" />
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={choice === 'now'}
              className={`when-choice ${choice === 'now' ? 'is-selected' : ''}`}
              onClick={() => setChoice('now')}
            >
              <span className="when-choice-main">
                <span className="when-choice-title">Agora</span>
                <span className="when-choice-sub">{formatClock(now, timezone)}</span>
              </span>
              <span className="when-choice-mark" aria-hidden="true" />
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={choice === 'custom'}
              className={`when-choice ${choice === 'custom' ? 'is-selected' : ''}`}
              onClick={() => setChoice('custom')}
            >
              <span className="when-choice-main">
                <span className="when-choice-title">Outro horário</span>
                <span className="when-choice-sub">
                  {choice === 'custom' && customDate
                    ? `${formatClock(customDate, timezone)} · hoje`
                    : 'escolher na hora'}
                </span>
              </span>
              <span className="when-choice-mark" aria-hidden="true" />
            </button>
          </div>

          {choice === 'custom' && (
            <div className="when-custom-input">
              <label htmlFor="when-custom-time" className="visually-hidden">
                Horário em que você fez
              </label>
              <input
                id="when-custom-time"
                type="time"
                className="input ui-font"
                value={customTime}
                onChange={(event) => setCustomTime(event.target.value)}
              />
            </div>
          )}

          {choice === 'custom' && customInvalid ? (
            <p className="when-error">Escolha um horário de hoje até agora.</p>
          ) : (
            <p className="field-hint">{hint}</p>
          )}

          {error && <p className="when-error">{error}</p>}
        </div>

        <div className="sheet-footer">
          <button
            type="button"
            className="btn-full"
            onClick={() => void handleConfirm()}
            disabled={saving || (choice === 'custom' && customInvalid)}
          >
            {saving ? 'Registrando...' : `Registrar às ${chosenClock}`}
          </button>
        </div>
      </div>
    </div>
  );
}
