import { useState } from 'react';
import { BellRing, Download, Moon, X } from 'lucide-react';
import { formatMinutesOfDay, parseTimeToMinutes } from '../../shared/scheduler.js';
import type { FontPreference, Settings, ThemePreference } from '../../shared/types.js';
import type { NativeNotificationStatus } from '../notifications.js';
import { APP_VERSION, type OtaUpdateInfo } from '../ota.js';

interface SettingsSheetProps {
  settings: Settings;
  notifStatus: NativeNotificationStatus;
  otaUpdate: OtaUpdateInfo | null;
  otaBusy: boolean;
  otaMessage: string | null;
  onClose: () => void;
  onSave: (settings: Settings) => Promise<void>;
  onEnableNotifications: () => Promise<void>;
  onTestNotification: () => Promise<void>;
  onCheckOta: () => Promise<void>;
  onApplyOta: () => Promise<void>;
}

const QUIET_PRESETS = [
  { label: '21h – 07h', start: 21 * 60, end: 7 * 60 },
  { label: '22h – 07h', start: 22 * 60, end: 7 * 60 },
  { label: '23h – 08h', start: 23 * 60, end: 8 * 60 },
];

export function SettingsSheet({
  settings,
  notifStatus,
  otaUpdate,
  otaBusy,
  otaMessage,
  onClose,
  onSave,
  onEnableNotifications,
  onTestNotification,
  onCheckOta,
  onApplyOta,
}: SettingsSheetProps) {
  const [enabled, setEnabled] = useState(settings.quietWindow.enabled);
  const [startTime, setStartTime] = useState(formatMinutesOfDay(settings.quietWindow.startMinute));
  const [endTime, setEndTime] = useState(formatMinutesOfDay(settings.quietWindow.endMinute));
  const [font, setFont] = useState<FontPreference>(settings.appearance?.font ?? 'serif');
  const [theme, setTheme] = useState<ThemePreference>(settings.appearance?.theme ?? 'system');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function applyLivePreview(nextFont: FontPreference, nextTheme: ThemePreference) {
    document.documentElement.dataset.font = nextFont;
    document.documentElement.dataset.theme = nextTheme;
  }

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
        timezone:
          settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
        appearance: { font, theme },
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
          <h2>Ajustes</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={20} />
          </button>
        </div>

        {error && <div className="error-msg">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Moon size={14} />
              Horário de descanso (silêncio)
            </label>
            <label className="toggle-row">
              <span>Não me incomodar enquanto descanso</span>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
            </label>

            {enabled && (
              <>
                <div className="custom-interval" style={{ marginBottom: 10 }}>
                  <div>
                    <label htmlFor="quiet-start">Começa</label>
                    <input
                      id="quiet-start"
                      type="time"
                      className="input"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="quiet-end">Termina</label>
                    <input
                      id="quiet-end"
                      type="time"
                      className="input"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                    />
                  </div>
                </div>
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
              </>
            )}
          </div>

          <div className="field">
            <label>Fonte do aplicativo</label>
            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${font === 'serif' ? 'selected' : ''}`}
                style={{ fontFamily: 'var(--font-serif)' }}
                onClick={() => {
                  setFont('serif');
                  applyLivePreview('serif', theme);
                }}
              >
                Aa · Serif (Lora)
              </button>
              <button
                type="button"
                className={`seg-btn ${font === 'sans' ? 'selected' : ''}`}
                style={{ fontFamily: 'var(--font-sans)' }}
                onClick={() => {
                  setFont('sans');
                  applyLivePreview('sans', theme);
                }}
              >
                Aa · Sans (Inter)
              </button>
            </div>
          </div>

          <div className="field">
            <label>Tema visual</label>
            <div className="segmented cols-3">
              {(
                [
                  { id: 'system', label: 'Automático' },
                  { id: 'light', label: 'Claro' },
                  { id: 'dark', label: 'Escuro' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`seg-btn ${theme === item.id ? 'selected' : ''}`}
                  onClick={() => {
                    setTheme(item.id);
                    applyLivePreview(font, item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="preview-box">
            <div className="preview-title">
              <BellRing size={14} />
              <span>Alertas no Android (100% offline)</span>
            </div>
            {notifStatus === 'granted' ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: '0.82rem', color: 'var(--primary)', fontWeight: 600 }}>
                  ● Notificações locais ativas
                </span>
                <button
                  type="button"
                  className="preset-btn"
                  onClick={() => void onTestNotification()}
                >
                  Testar em 5s
                </button>
              </div>
            ) : notifStatus === 'prompt' ? (
              <button
                type="button"
                className="btn-primary-sm"
                onClick={() => void onEnableNotifications()}
              >
                Permitir notificações locais
              </button>
            ) : notifStatus === 'denied' ? (
              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Bloqueado no sistema. Libere em Configurações &gt; Apps &gt; Zelo.
              </span>
            ) : (
              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Prévia no navegador. Os alertas nativos ativam automaticamente no Android.
              </span>
            )}
          </div>

          <div className="preview-box">
            <div className="preview-title">
              <Download size={14} />
              <span>Atualizações do Zelo (v{APP_VERSION})</span>
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                {otaMessage ??
                  (otaUpdate
                    ? `Nova versão v${otaUpdate.version} disponível.`
                    : 'Atualize direto pelo app, sem reinstalar.')}
              </span>
              {otaUpdate ? (
                <button
                  type="button"
                  className="btn-primary-sm"
                  disabled={otaBusy}
                  onClick={() => void onApplyOta()}
                >
                  {otaBusy ? 'Baixando...' : 'Atualizar'}
                </button>
              ) : (
                <button
                  type="button"
                  className="preset-btn"
                  disabled={otaBusy}
                  onClick={() => void onCheckOta()}
                >
                  {otaBusy ? 'Verificando...' : 'Verificar'}
                </button>
              )}
            </div>
          </div>

          <div className="sheet-footer">
            <button type="submit" className="btn-full" disabled={saving}>
              {saving ? 'Salvando...' : 'Salvar ajustes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
