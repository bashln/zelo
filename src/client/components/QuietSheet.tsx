import { useState } from 'react';
import { Moon, X } from 'lucide-react';
import { formatMinutesOfDay, parseTimeToMinutes } from '../../shared/scheduler.js';
import type { Settings } from '../../shared/types.js';

interface QuietSheetProps {
  settings: Settings;
  onClose: () => void;
  onSave: (settings: Settings) => Promise<void>;
}

const QUIET_PRESETS = [
  { label: '21:00 – 07:00', start: 21 * 60, end: 7 * 60 },
  { label: '22:00 – 07:00', start: 22 * 60, end: 7 * 60 },
  { label: '23:00 – 08:00', start: 23 * 60, end: 8 * 60 },
];

export function QuietSheet({ settings, onClose, onSave }: QuietSheetProps) {
  const [enabled, setEnabled] = useState(settings.quietWindow.enabled);
  const [startTime, setStartTime] = useState(formatMinutesOfDay(settings.quietWindow.startMinute));
  const [endTime, setEndTime] = useState(formatMinutesOfDay(settings.quietWindow.endMinute));
  const [timezone, setTimezone] = useState(
    settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({
        quietWindow: {
          enabled,
          startMinute: parseTimeToMinutes(startTime),
          endMinute: parseTimeToMinutes(endTime),
        },
        timezone,
      });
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
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Moon size={19} />
            Não Perturbe
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={20} />
          </button>
        </div>

        <p style={{ marginTop: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
          Durante este período, o Zelo segue contando seus intervalos em silêncio e só te lembra na
          próxima instância fora do descanso.
        </p>

        {error && <div className="error-msg">{error}</div>}

        <form onSubmit={handleSubmit}>
          <label className="toggle-row">
            <strong>Ativar janela de silêncio</strong>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
          </label>

          {enabled && (
            <>
              <div className="field">
                <label>Atalhos</label>
                <div className="preset-grid">
                  {QUIET_PRESETS.map((p) => {
                    const s = formatMinutesOfDay(p.start);
                    const e = formatMinutesOfDay(p.end);
                    const selected = startTime === s && endTime === e;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        className={`preset-btn ${selected ? 'selected' : ''}`}
                        onClick={() => {
                          setStartTime(s);
                          setEndTime(e);
                        }}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="custom-interval" style={{ marginBottom: 16 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="quiet-start">Início do silêncio</label>
                  <input
                    id="quiet-start"
                    type="time"
                    className="input"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="quiet-end">Fim do silêncio</label>
                  <input
                    id="quiet-end"
                    type="time"
                    className="input"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          <div className="field">
            <label htmlFor="quiet-tz">Fuso horário</label>
            <input
              id="quiet-tz"
              className="input"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            />
          </div>

          <div className="sheet-footer">
            <button type="submit" className="btn-full" disabled={saving}>
              {saving ? 'Salvando...' : 'Salvar silêncio'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
