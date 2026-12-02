import { useState } from 'react';
import { BellRing, Download, Moon, Shield, Trash2, X } from 'lucide-react';
import { formatMinutesOfDay, parseTimeToMinutes } from '../../shared/scheduler.js';
import type { FontPreference, Settings, ThemePreference } from '../../shared/types.js';
import type { ExactAlarmStatus, NativeNotificationStatus } from '../notifications.js';
import { APP_VERSION, type OtaUpdateInfo } from '../ota.js';
import { Switch } from './Switch.js';

interface SettingsSheetProps {
  settings: Settings;
  notifStatus: NativeNotificationStatus;
  exactAlarmStatus: ExactAlarmStatus;
  activityCount: number;
  otaUpdate: OtaUpdateInfo | null;
  otaBusy: boolean;
  otaMessage: string | null;
  onClose: () => void;
  onUpdateSettings: (settings: Settings) => Promise<void>;
  onEnableNotifications: () => Promise<void>;
  onOpenExactAlarmSettings: () => Promise<void>;
  onTestNotification: () => Promise<void>;
  onCheckOta: () => Promise<void>;
  onApplyOta: () => Promise<void>;
  onClearAllData: () => Promise<void>;
}

const QUIET_PRESETS = [
  { label: '21h – 07h', start: 21 * 60, end: 7 * 60 },
  { label: '22h – 07h', start: 22 * 60, end: 7 * 60 },
  { label: '23h – 08h', start: 23 * 60, end: 8 * 60 },
];

export function SettingsSheet({
  settings,
  notifStatus,
  exactAlarmStatus,
  activityCount,
  otaUpdate,
  otaBusy,
  otaMessage,
  onClose,
  onUpdateSettings,
  onEnableNotifications,
  onOpenExactAlarmSettings,
  onTestNotification,
  onCheckOta,
  onApplyOta,
  onClearAllData,
}: SettingsSheetProps) {
  const [startTime, setStartTime] = useState(formatMinutesOfDay(settings.quietWindow.startMinute));
  const [endTime, setEndTime] = useState(formatMinutesOfDay(settings.quietWindow.endMinute));
  const [confirmClear, setConfirmClear] = useState(false);

  const enabled = settings.quietWindow.enabled;
  const font: FontPreference = settings.appearance?.font ?? 'serif';
  const theme: ThemePreference = settings.appearance?.theme ?? 'system';
  const discreetNotifications = Boolean(settings.privacy?.discreetNotifications);

  function commitSettings(overrides: {
    enabled?: boolean;
    startMinute?: number;
    endMinute?: number;
    font?: FontPreference;
    theme?: ThemePreference;
    discreetNotifications?: boolean;
  }) {
    const next: Settings = {
      quietWindow: {
        enabled: overrides.enabled ?? enabled,
        startMinute: overrides.startMinute ?? settings.quietWindow.startMinute,
        endMinute: overrides.endMinute ?? settings.quietWindow.endMinute,
      },
      timezone:
        settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
      appearance: {
        font: overrides.font ?? font,
        theme: overrides.theme ?? theme,
      },
      privacy: {
        discreetNotifications: overrides.discreetNotifications ?? discreetNotifications,
      },
    };
    void onUpdateSettings(next);
  }

  function handleTimeChange(kind: 'start' | 'end', value: string) {
    if (kind === 'start') setStartTime(value);
    else setEndTime(value);

    try {
      const minutes = parseTimeToMinutes(value);
      commitSettings(kind === 'start' ? { startMinute: minutes } : { endMinute: minutes });
    } catch {
      // Wait for complete HH:MM value before persisting
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-sheet-title"
      >
        <div className="sheet-handle-wrap" aria-hidden="true">
          <span className="sheet-handle" />
        </div>

        <div className="sheet-header">
          <h2 id="settings-sheet-title">Ajustes</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={20} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="preview-box">
            <div className="preview-title">
              <Download size={14} />
              <span>Atualizações do Zelo (v{APP_VERSION})</span>
            </div>
            <div className="settings-inline-row">
              <span className="settings-muted-copy">
                {otaMessage ??
                  (otaUpdate
                    ? `Nova versão v${otaUpdate.version} verificada (SHA-256).`
                    : 'Verifica sob demanda via GitHub (SHA-256).')}
              </span>
              {otaUpdate ? (
                <button
                  type="button"
                  className="btn-tonal-sm"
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

          <div className="field">
            <label className="field-label-icon">
              <Moon size={14} />
              Horário de descanso (silêncio)
            </label>
            <Switch
              id="quiet-enabled"
              checked={enabled}
              onChange={(nextEnabled) => commitSettings({ enabled: nextEnabled })}
              label="Não me incomodar enquanto descanso"
              description={
                enabled
                  ? `Silêncio entre ${startTime} e ${endTime}`
                  : 'Desativado · alertas tocam 24h'
              }
            />

            {enabled && (
              <>
                <div className="custom-interval" style={{ marginBottom: 10 }}>
                  <div>
                    <label htmlFor="quiet-start">Começa</label>
                    <input
                      id="quiet-start"
                      type="time"
                      className="input ui-font"
                      value={startTime}
                      onChange={(e) => handleTimeChange('start', e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="quiet-end">Termina</label>
                    <input
                      id="quiet-end"
                      type="time"
                      className="input ui-font"
                      value={endTime}
                      onChange={(e) => handleTimeChange('end', e.target.value)}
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
                          commitSettings({ startMinute: p.start, endMinute: p.end });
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

          <div className="preview-box">
            <div className="preview-title">
              <Download size={14} />
              <span>Atualizações do Zelo (v{APP_VERSION})</span>
            </div>
            <div className="settings-inline-row">
              <span className="settings-muted-copy">
                {otaMessage ??
                  (otaUpdate
                    ? `Nova versão v${otaUpdate.version} verificada (SHA-256).`
                    : 'Verifica sob demanda via GitHub (SHA-256).')}
              </span>
              {otaUpdate ? (
                <button
                  type="button"
                  className="btn-tonal-sm"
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

          <div className="field">
            <label>Fonte do aplicativo</label>
            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${font === 'serif' ? 'selected' : ''}`}
                style={{ fontFamily: 'var(--font-serif)' }}
                onClick={() => commitSettings({ font: 'serif' })}
              >
                Aa · Serif (Lora)
              </button>
              <button
                type="button"
                className={`seg-btn ${font === 'sans' ? 'selected' : ''}`}
                style={{ fontFamily: 'var(--font-sans)' }}
                onClick={() => commitSettings({ font: 'sans' })}
              >
                Aa · Sans (Inter)
              </button>
            </div>
          </div>

          <div className="preview-box">
            <div className="preview-title">
              <Download size={14} />
              <span>Atualizações do Zelo (v{APP_VERSION})</span>
            </div>
            <div className="settings-inline-row">
              <span className="settings-muted-copy">
                {otaMessage ??
                  (otaUpdate
                    ? `Nova versão v${otaUpdate.version} verificada (SHA-256).`
                    : 'Verifica sob demanda via GitHub (SHA-256).')}
              </span>
              {otaUpdate ? (
                <button
                  type="button"
                  className="btn-tonal-sm"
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
                  onClick={() => commitSettings({ theme: item.id })}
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="settings-inline-row">
                  <span className="status-ok">● Notificações locais ativas</span>
                  <button
                    type="button"
                    className="preset-btn"
                    onClick={() => void onTestNotification()}
                  >
                    Testar em 5s
                  </button>
                </div>
                {exactAlarmStatus === 'denied' && (
                  <div className="settings-inline-row">
                    <span className="settings-muted-copy">
                      Alarmes exatos desativados — alertas podem atrasar.
                    </span>
                    <button
                      type="button"
                      className="btn-tonal-sm"
                      onClick={() => void onOpenExactAlarmSettings()}
                    >
                      Ativar
                    </button>
                  </div>
                )}
              </div>
            ) : notifStatus === 'prompt' ? (
              <div className="settings-inline-row">
                <span className="settings-muted-copy">
                  Permita para receber alertas mesmo offline.
                </span>
                <button
                  type="button"
                  className="btn-tonal-sm"
                  onClick={() => void onEnableNotifications()}
                >
                  Permitir
                </button>
              </div>
            ) : notifStatus === 'denied' ? (
              <span className="settings-muted-copy">
                Bloqueado no sistema. Libere em Configurações &gt; Apps &gt; Zelo.
              </span>
            ) : (
              <span className="settings-muted-copy">
                Prévia no navegador. Os alertas nativos ativam automaticamente no Android.
              </span>
            )}
          </div>

          <div className="preview-box">
            <div className="preview-title">
              <Download size={14} />
              <span>Atualizações do Zelo (v{APP_VERSION})</span>
            </div>
            <div className="settings-inline-row">
              <span className="settings-muted-copy">
                {otaMessage ??
                  (otaUpdate
                    ? `Nova versão v${otaUpdate.version} verificada (SHA-256).`
                    : 'Verifica sob demanda via GitHub (SHA-256).')}
              </span>
              {otaUpdate ? (
                <button
                  type="button"
                  className="btn-tonal-sm"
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

          <div className="field">
            <label className="field-label-icon">
              <Shield size={14} />
              Privacidade e dados locais
            </label>
            <Switch
              id="discreet-notifications"
              checked={discreetNotifications}
              onChange={(nextDiscreet) =>
                commitSettings({ discreetNotifications: nextDiscreet })
              }
              label="Notificações discretas"
              description="Oculta nome e detalhes da rotina nos alertas"
            />

            <button
              type="button"
              className={`btn-danger btn-danger-wide ${confirmClear ? 'is-confirming' : ''}`}
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  return;
                }
                void onClearAllData();
              }}
            >
              <Trash2 size={16} />
              <span>
                {confirmClear
                  ? 'Toque novamente para apagar tudo'
                  : activityCount > 0
                    ? `Apagar dados locais (${activityCount} ${activityCount === 1 ? 'rotina' : 'rotinas'})`
                    : 'Apagar dados e ajustes locais'}
              </span>
            </button>
          </div>

          <p className="settings-autosave-note">
            100% offline · salvo automaticamente no dispositivo · v{APP_VERSION}
          </p>
        </div>
      </div>
    </div>
  );
}
