import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  Check,
  Copy,
  Cpu,
  Send,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import type {
  AlertSettings,
  RemoteAccessInfo,
  WatchdogSettings,
} from '../types.ts';

interface OperationsSettingsModalProps {
  open: boolean;
  isRemoteSession: boolean;
  readOnlyRemote: boolean;
  alertSettings: AlertSettings;
  watchdogSettings: WatchdogSettings;
  remoteAccess: RemoteAccessInfo;
  onClose: () => void;
  onSaveAlerts: (patch: Partial<AlertSettings>) => Promise<void>;
  onTestAlerts: () => Promise<{
    telegram: { enabled: boolean; ok: boolean; message: string };
    discord: { enabled: boolean; ok: boolean; message: string };
  }>;
  onSaveWatchdog: (patch: Partial<WatchdogSettings>) => Promise<void>;
  onSaveRemote: (patch: {
    enabled?: boolean;
    port?: number;
    readOnly?: boolean;
    pin?: string;
    rotateSecret?: boolean;
  }) => Promise<void>;
}

type TabKey = 'alerts' | 'watchdog' | 'remote';

export function OperationsSettingsModal({
  open,
  isRemoteSession,
  readOnlyRemote,
  alertSettings,
  watchdogSettings,
  remoteAccess,
  onClose,
  onSaveAlerts,
  onTestAlerts,
  onSaveWatchdog,
  onSaveRemote,
}: OperationsSettingsModalProps) {
  const [tab, setTab] = useState<TabKey>('alerts');
  const [alertDraft, setAlertDraft] = useState<AlertSettings>(alertSettings);
  const [wdDraft, setWdDraft] = useState<WatchdogSettings>(watchdogSettings);
  const [remoteEnabled, setRemoteEnabled] = useState(remoteAccess.enabled);
  const [remotePort, setRemotePort] = useState(String(remoteAccess.port));
  const [remoteReadOnly, setRemoteReadOnly] = useState(remoteAccess.readOnly);
  const [remotePin, setRemotePin] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAlertDraft(alertSettings);
    setWdDraft(watchdogSettings);
    setRemoteEnabled(remoteAccess.enabled);
    setRemotePort(String(remoteAccess.port));
    setRemoteReadOnly(remoteAccess.readOnly);
    setRemotePin('');
    setStatusMsg(null);
    setErrMsg(null);
    // Sync form drafts only when the modal opens so live SSE snapshots do not overwrite edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleSaveAlerts(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrMsg(null);
    try {
      await onSaveAlerts(alertDraft);
      if (
        alertDraft.desktopNotifications &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        void Notification.requestPermission();
      }
      setStatusMsg('Alert settings saved.');
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestAlerts() {
    setTesting(true);
    setStatusMsg(null);
    setErrMsg(null);
    try {
      await onSaveAlerts(alertDraft);
      const res = await onTestAlerts();
      const parts: string[] = [];
      if (res.telegram.enabled) {
        parts.push(`Telegram: ${res.telegram.ok ? 'OK' : res.telegram.message}`);
      }
      if (res.discord.enabled) {
        parts.push(`Discord: ${res.discord.ok ? 'OK' : res.discord.message}`);
      }
      if (parts.length === 0) {
        setErrMsg('Enable Telegram or Discord first.');
      } else {
        const anyFail =
          (res.telegram.enabled && !res.telegram.ok) ||
          (res.discord.enabled && !res.discord.ok);
        if (anyFail) setErrMsg(parts.join(' · '));
        else setStatusMsg(parts.join(' · '));
      }
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveWatchdog(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrMsg(null);
    try {
      await onSaveWatchdog(wdDraft);
      setStatusMsg('Watchdog settings saved.');
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRemote(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrMsg(null);
    try {
      const parsedPort = Number(remotePort);
      await onSaveRemote({
        enabled: remoteEnabled,
        port: Number.isInteger(parsedPort) ? parsedPort : 4178,
        readOnly: remoteReadOnly,
        ...(remotePin.trim().length > 0 ? { pin: remotePin.trim() } : {}),
      });
      setRemotePin('');
      setStatusMsg(remoteEnabled ? 'Remote access active.' : 'Remote access stopped.');
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update remote access.');
    } finally {
      setSaving(false);
    }
  }

  function copyUrl(url: string) {
    void navigator.clipboard?.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Settings tabs"
          className="flex gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 pt-2"
        >
          {(
            [
              { id: 'alerts', label: 'Alerts', icon: Bell },
              { id: 'watchdog', label: 'Watchdog', icon: Cpu },
              { id: 'remote', label: 'Remote LAN', icon: Smartphone },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(item.id);
                  setStatusMsg(null);
                  setErrMsg(null);
                }}
                className={`inline-flex min-h-[38px] items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[var(--accent)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </div>

        {(statusMsg || errMsg) && (
          <div
            role={errMsg ? 'alert' : 'status'}
            className={`border-b px-5 py-2 text-xs font-medium ${
              errMsg
                ? 'border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] text-[var(--signal-danger-text)]'
                : 'border-[var(--signal-live-border)] bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
            }`}
          >
            {errMsg ?? statusMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {tab === 'alerts' && (
            <form onSubmit={handleSaveAlerts} className="space-y-4">
              <div className="space-y-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
                <label
                  htmlFor="tg-enabled"
                  className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]"
                >
                  <span>Telegram Bot</span>
                  <input
                    id="tg-enabled"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={alertDraft.telegramEnabled}
                    onChange={(e) =>
                      setAlertDraft((d) => ({ ...d, telegramEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="tg-token" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      Bot Token
                    </label>
                    <input
                      id="tg-token"
                      type="password"
                      disabled={readOnlyRemote}
                      placeholder="123456:ABC..."
                      value={alertDraft.telegramBotToken}
                      onChange={(e) =>
                        setAlertDraft((d) => ({ ...d, telegramBotToken: e.target.value }))
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="tg-chat" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      Chat ID
                    </label>
                    <input
                      id="tg-chat"
                      type="text"
                      disabled={readOnlyRemote}
                      placeholder="Chat ID"
                      value={alertDraft.telegramChatId}
                      onChange={(e) =>
                        setAlertDraft((d) => ({ ...d, telegramChatId: e.target.value }))
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
                <label
                  htmlFor="dc-enabled"
                  className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]"
                >
                  <span>Discord Webhook</span>
                  <input
                    id="dc-enabled"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={alertDraft.discordEnabled}
                    onChange={(e) =>
                      setAlertDraft((d) => ({ ...d, discordEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <div>
                  <label htmlFor="dc-webhook" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                    Webhook URL
                  </label>
                  <input
                    id="dc-webhook"
                    type="password"
                    disabled={readOnlyRemote}
                    placeholder="https://discord.com/api/webhooks/..."
                    value={alertDraft.discordWebhookUrl}
                    onChange={(e) =>
                      setAlertDraft((d) => ({ ...d, discordWebhookUrl: e.target.value }))
                    }
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5 sm:grid-cols-3">
                <label htmlFor="alert-desktop" className="flex items-center gap-2 text-[var(--text-primary)]">
                  <input
                    id="alert-desktop"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={alertDraft.desktopNotifications}
                    onChange={(e) =>
                      setAlertDraft((d) => ({ ...d, desktopNotifications: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  Desktop Popup
                </label>
                <label htmlFor="alert-sound" className="flex items-center gap-2 text-[var(--text-primary)]">
                  <input
                    id="alert-sound"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={alertDraft.soundAlerts}
                    onChange={(e) =>
                      setAlertDraft((d) => ({ ...d, soundAlerts: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  Sound
                </label>
                <div className="flex items-center gap-2">
                  <label htmlFor="alert-cooldown" className="text-[11px] text-[var(--text-muted)]">
                    Cooldown (s)
                  </label>
                  <input
                    id="alert-cooldown"
                    type="number"
                    min={15}
                    max={3600}
                    disabled={readOnlyRemote}
                    value={alertDraft.cooldownSeconds}
                    onChange={(e) =>
                      setAlertDraft((d) => ({
                        ...d,
                        cooldownSeconds: Number(e.target.value) || 180,
                      }))
                    }
                    className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
                <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                  Notify On
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      ['notifyDead', 'Dead'],
                      ['notifyDisconnected', 'Disconnect'],
                      ['notifyAutoStopped', 'Auto Off'],
                      ['notifyLowItem', 'Low Item'],
                      ['notifyOverweight', 'Overweight'],
                      ['notifyRareLoot', 'Rare Loot'],
                      ['notifyWhisper', 'Whisper'],
                      ['notifyThreeHourReport', '3h Report'],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      htmlFor={`trig-${key}`}
                      className="flex items-center gap-2 text-[var(--text-secondary)]"
                    >
                      <input
                        id={`trig-${key}`}
                        type="checkbox"
                        disabled={readOnlyRemote}
                        checked={alertDraft[key]}
                        onChange={(e) =>
                          setAlertDraft((d) => ({ ...d, [key]: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {!readOnlyRemote && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={testing || saving}
                    onClick={() => void handleTestAlerts()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5 text-[var(--signal-info-text)]" aria-hidden="true" />
                    {testing ? 'Sending...' : 'Test'}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              )}
            </form>
          )}

          {tab === 'watchdog' && (
            <form onSubmit={handleSaveWatchdog} className="space-y-4">
              <div className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Auto-Reconnect
                </div>
                <label
                  htmlFor="wd-reconnect"
                  className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                >
                  <span>Recover dropped WebSocket</span>
                  <input
                    id="wd-reconnect"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={wdDraft.autoReconnectEnabled}
                    onChange={(e) =>
                      setWdDraft((d) => ({ ...d, autoReconnectEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <label
                  htmlFor="wd-crash"
                  className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                >
                  <span>Relaunch on browser crash</span>
                  <input
                    id="wd-crash"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={wdDraft.autoReconnectOnCrash}
                    onChange={(e) =>
                      setWdDraft((d) => ({ ...d, autoReconnectOnCrash: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <label
                  htmlFor="wd-update"
                  className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                >
                  <span>Reload on game version update</span>
                  <input
                    id="wd-update"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={wdDraft.autoReloadOnGameUpdate}
                    onChange={(e) =>
                      setWdDraft((d) => ({ ...d, autoReloadOnGameUpdate: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="wd-grace"
                      className="mb-1 block text-[11px] text-[var(--text-muted)]"
                    >
                      Grace Period (sec)
                    </label>
                    <input
                      id="wd-grace"
                      type="number"
                      min={10}
                      max={600}
                      disabled={readOnlyRemote}
                      value={wdDraft.wsDisconnectGraceSec}
                      onChange={(e) =>
                        setWdDraft((d) => ({
                          ...d,
                          wsDisconnectGraceSec: Number(e.target.value) || 35,
                        }))
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="wd-max"
                      className="mb-1 block text-[11px] text-[var(--text-muted)]"
                    >
                      Max Retries
                    </label>
                    <input
                      id="wd-max"
                      type="number"
                      min={1}
                      max={20}
                      disabled={readOnlyRemote}
                      value={wdDraft.maxReconnectAttempts}
                      onChange={(e) =>
                        setWdDraft((d) => ({
                          ...d,
                          maxReconnectAttempts: Number(e.target.value) || 5,
                        }))
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Memory Guard
                </div>
                <label
                  htmlFor="wd-gc"
                  className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                >
                  <span>Auto heap cleanup (GC)</span>
                  <input
                    id="wd-gc"
                    type="checkbox"
                    disabled={readOnlyRemote}
                    checked={wdDraft.autoGcEnabled}
                    onChange={(e) =>
                      setWdDraft((d) => ({ ...d, autoGcEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="wd-gc-int"
                      className="mb-1 block text-[11px] text-[var(--text-muted)]"
                    >
                      Interval (min)
                    </label>
                    <input
                      id="wd-gc-int"
                      type="number"
                      min={5}
                      max={240}
                      disabled={readOnlyRemote}
                      value={wdDraft.autoGcIntervalMin}
                      onChange={(e) =>
                        setWdDraft((d) => ({
                          ...d,
                          autoGcIntervalMin: Number(e.target.value) || 20,
                        }))
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="wd-gc-mb"
                      className="mb-1 block text-[11px] text-[var(--text-muted)]"
                    >
                      Heap Limit (MB)
                    </label>
                    <input
                      id="wd-gc-mb"
                      type="number"
                      min={120}
                      max={2048}
                      disabled={readOnlyRemote}
                      value={wdDraft.autoGcHeapThresholdMb}
                      onChange={(e) =>
                        setWdDraft((d) => ({
                          ...d,
                          autoGcHeapThresholdMb: Number(e.target.value) || 280,
                        }))
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>

              {!readOnlyRemote && (
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              )}
            </form>
          )}

          {tab === 'remote' && (
            <form onSubmit={handleSaveRemote} className="space-y-4">
              {isRemoteSession && (
                <div className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3 text-xs text-[var(--accent-text)]">
                  Edit remote access on the local desktop (`127.0.0.1`).
                </div>
              )}

              <div className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                    <ShieldCheck className="h-4 w-4 text-[var(--signal-live-text)]" aria-hidden="true" />
                    <span>LAN / Tailscale Listener</span>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      remoteAccess.listening
                        ? 'bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                    }`}
                  >
                    {remoteAccess.listening ? `:${remoteAccess.port}` : 'Off'}
                  </span>
                </div>

                <label
                  htmlFor="remote-enable"
                  className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                >
                  <span>Enable PIN-protected remote access</span>
                  <input
                    id="remote-enable"
                    type="checkbox"
                    disabled={isRemoteSession}
                    checked={remoteEnabled}
                    onChange={(e) => setRemoteEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>

                <label
                  htmlFor="remote-readonly"
                  className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                >
                  <span>Read-only mode (view stats & peek only)</span>
                  <input
                    id="remote-readonly"
                    type="checkbox"
                    disabled={isRemoteSession}
                    checked={remoteReadOnly}
                    onChange={(e) => setRemoteReadOnly(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="remote-port"
                      className="mb-1 block text-[11px] text-[var(--text-muted)]"
                    >
                      Port
                    </label>
                    <input
                      id="remote-port"
                      type="number"
                      min={1024}
                      max={65535}
                      disabled={isRemoteSession}
                      value={remotePort}
                      onChange={(e) => setRemotePort(e.target.value)}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="remote-pin"
                      className="mb-1 block text-[11px] text-[var(--text-muted)]"
                    >
                      {remoteAccess.hasPin ? 'New PIN (optional)' : 'PIN (4-32 chars)'}
                    </label>
                    <input
                      id="remote-pin"
                      type="password"
                      disabled={isRemoteSession}
                      placeholder={remoteAccess.hasPin ? 'Leave blank to keep' : 'Enter PIN'}
                      value={remotePin}
                      onChange={(e) => setRemotePin(e.target.value)}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                {remoteAccess.error && (
                  <div className="rounded border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-3 py-2 text-[11px] text-[var(--signal-danger-text)]">
                    {remoteAccess.error}
                  </div>
                )}

                {remoteAccess.listening && remoteAccess.urls.length > 0 && (
                  <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                    <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      Phone URLs
                    </div>
                    {remoteAccess.urls.map((url) => (
                      <div
                        key={url}
                        className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                      >
                        <code className="truncate font-mono text-xs text-[var(--signal-info-text)]">
                          {url}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyUrl(url)}
                          className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          {copiedUrl === url ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--signal-live-text)]" aria-hidden="true" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" aria-hidden="true" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {!isRemoteSession && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {remoteAccess.hasPin && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        void onSaveRemote({ rotateSecret: true }).then(() =>
                          setStatusMsg('Signed out all phones.'),
                        )
                      }
                      className="min-h-[38px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--signal-danger-border)] hover:text-[var(--signal-danger-text)]"
                    >
                      Sign Out All
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="ml-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {saving ? 'Applying...' : 'Apply'}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
