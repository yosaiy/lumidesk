import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Camera,
  Check,
  ChevronDown,
  Eye,
  Ghost,
  Globe,
  KeyRound,
  Mail,
  MoreHorizontal,
  Pencil,
  Recycle,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Trash2,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { sessionClient } from '../api/sessionClient.ts';
import {
  ALLOWED_ORIGINS,
  type AccountWithSession,
  type AllowedOrigin,
  type LaunchMode,
  type OriginProbeResult,
} from '../types.ts';
import { StatusDot } from './StatusDot.tsx';
import { CharacterPortrait } from './CharacterPortrait.tsx';
import { FeedsPanel } from './FeedsPanel.tsx';
import { PartyPanel } from './PartyPanel.tsx';
import { FarmingPredictionsPanel } from './FarmingPredictionsPanel.tsx';

interface SessionWorkspaceProps {
  account: AccountWithSession;
  mode: 'loading' | 'companion' | 'pure-web';
  busy: boolean;
  onLaunch: (id: string, launchMode?: LaunchMode, manualWindow?: boolean) => void;
  onToggleVisibility: (id: string, hidden: boolean) => void;
  onEnableBatterySaver: (id: string) => void;
  onControlFarmMeter: (id: string, action: 'show' | 'toggle' | 'reset') => void;
  onRunGc: (id: string) => void;
  onReloadPage: (id: string) => void;
  onPeek: (account: AccountWithSession) => void;
  onSelectCharacter: (id: string, characterName: string) => void;
  onClearPreferredCharacter: (id: string) => void;
  onReconnect: (id: string, launchMode?: LaunchMode) => void;
  onRename: (id: string, name: string) => Promise<void>;
  onUpdateOrigin: (id: string, origin: AllowedOrigin) => Promise<void>;
  onClearSession: (id: string) => Promise<void>;
  onRemove: (id: string, purgeProfile: boolean) => Promise<void>;
}

type InspectorTab = 'overview' | 'party' | 'activity';

const numFmt = new Intl.NumberFormat();

function formatDuration(sinceIso: string | null, nowMs: number): string {
  if (!sinceIso) return '--';
  const elapsedSec = Math.max(0, Math.floor((nowMs - Date.parse(sinceIso)) / 1000));
  const hrs = Math.floor(elapsedSec / 3600);
  const mins = Math.floor((elapsedSec % 3600) / 60);
  const secs = elapsedSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function parseRatioPercent(text: string | null): number | null {
  if (!text) return null;
  const match = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const cur = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(cur) || !Number.isFinite(max) || max <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((cur / max) * 100)));
}

export function SessionWorkspace({
  account,
  mode,
  busy,
  onLaunch,
  onToggleVisibility,
  onEnableBatterySaver,
  onControlFarmMeter,
  onRunGc,
  onReloadPage,
  onPeek,
  onSelectCharacter,
  onClearPreferredCharacter,
  onReconnect,
  onRename,
  onUpdateOrigin,
  onClearSession,
  onRemove,
}: SessionWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('overview');
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(account.name);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [probe, setProbe] = useState<OriginProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setEditingName(false);
    setDraftName(account.name);
    setConfirmRemove(false);
    setMenuOpen(false);
  }, [account.id, account.name]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (account.status !== 'active') return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [account.status, account.connectedAt]);

  const runProbe = useCallback(async () => {
    if (mode !== 'companion') {
      setProbe(null);
      return;
    }
    setProbing(true);
    try {
      const result = await sessionClient.probeOrigin(account.origin);
      setProbe(result);
    } catch {
      setProbe(null);
    } finally {
      setProbing(false);
    }
  }, [mode, account.origin]);

  useEffect(() => {
    if (activeTab === 'activity') {
      void runProbe();
    }
  }, [activeTab, runProbe]);

  async function handleSaveName(e: FormEvent) {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    await onRename(account.id, trimmed);
    setEditingName(false);
  }

  function runMenuAction(fn: () => void) {
    setMenuOpen(false);
    fn();
  }

  const isActive = account.status === 'active';
  const isTrueHeadless = isActive && account.launchMode === 'headless';
  const isBackground = isActive && (account.windowHidden || isTrueHeadless);
  const t = account.telemetry;
  const expPct = parseRatioPercent(t.expText);
  const partyCount = (t.partyInfo?.members ?? t.party).length;
  const activityCount = t.gameEvents.length + t.chatMessages.length;

  return (
    <section
      aria-label={`Inspector for ${account.name}`}
      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      <div className="space-y-3 border-b border-[var(--border-subtle)] p-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <CharacterPortrait
              origin={account.origin}
              classId={t.classId}
              jobText={t.job}
              name={t.characterName ?? account.name}
              size={48}
              dimmed={!isActive}
            />
            <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusDot status={account.status} size="md" />
              {editingName ? (
                <form onSubmit={handleSaveName} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    maxLength={60}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    aria-label="Account name"
                    className="rounded-md border border-[var(--accent)] bg-[var(--bg-inset)] px-2.5 py-1 text-sm font-semibold text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    className="flex h-8 w-8 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-fg)]"
                    aria-label="Save name"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(account.name);
                      setEditingName(false);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    aria-label="Cancel rename"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1">
                  <h2 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)]">
                    {account.name}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setEditingName(true)}
                    className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    title="Rename"
                    aria-label="Rename account"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {t.characterName && (
                <span className="text-xs font-medium text-[var(--accent-text)]">
                  {t.characterName}
                  {t.level ? ` · ${t.level}` : ''}
                  {t.job ? ` · ${t.job}` : ''}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-[var(--text-muted)]">
              <span>{t.field ?? account.origin.replace('https://', '')}</span>
              {isActive && <span>Up {formatDuration(account.connectedAt, nowMs)}</span>}
              {account.memoryRssMb !== null && (
                <span>RAM {Math.round(account.memoryRssMb)} MB</span>
              )}
              {isActive && t.attached && (
                <span className="font-mono text-[11px]">
                  {t.socketConnected ? `WS ${t.socketFrames}` : 'CDP'}
                </span>
              )}
              {isActive && account.activeProxyDisplay && (
                <span className="font-mono text-[11px] text-[var(--signal-live-text)]">
                  Proxy {account.activeProxyDisplay}
                </span>
              )}
              {account.preferredCharacter && mode === 'companion' && (
                <span className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                  Auto: <strong className="text-[var(--accent-text)]">{account.preferredCharacter}</strong>
                  <button
                    type="button"
                    onClick={() => onClearPreferredCharacter(account.id)}
                    title="Clear auto character"
                    aria-label="Clear auto character"
                    className="ml-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              )}
            </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isActive && mode === 'companion' && t.attached && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onPeek(account)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--signal-info-border)] bg-[var(--signal-info-soft)] px-3 py-1.5 text-xs font-medium text-[var(--signal-info-text)] hover:opacity-90 disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  Peek
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onReloadPage(account.id)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reload
                </button>
              </>
            )}

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                disabled={busy}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="Account options"
                onClick={() => setMenuOpen((v) => !v)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                <span>More</span>
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-1.5 w-52 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-elevated)]"
                >
                  {!isActive && mode === 'companion' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => onLaunch(account.id, 'clean-login'))}
                      className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      Clean OAuth Login
                    </button>
                  )}

                  {isActive && mode === 'companion' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        runMenuAction(() =>
                          isTrueHeadless
                            ? onLaunch(account.id, 'window', true)
                            : onLaunch(account.id, 'headless'),
                        )
                      }
                      className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      {isTrueHeadless ? (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Ghost className="h-3.5 w-3.5 text-[var(--signal-info-text)]" aria-hidden="true" />
                      )}
                      {isTrueHeadless ? 'Show Window' : 'Go Headless'}
                    </button>
                  )}

                  {isActive && mode === 'companion' && t.attached && !t.batterySaverOn && t.inGame && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => onEnableBatterySaver(account.id))}
                      className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--signal-live-text)] hover:bg-[var(--signal-live-soft)]"
                    >
                      <BatteryCharging className="h-3.5 w-3.5" aria-hidden="true" />
                      Battery Saver
                    </button>
                  )}

                  {isActive && mode === 'companion' && t.attached && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => onRunGc(account.id))}
                      className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      <Recycle className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                      Free RAM
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(() => onReconnect(account.id))}
                    className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                    Restart Session
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(() => void onClearSession(account.id))}
                    className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear Cookies
                  </button>

                  <div className="my-1 border-t border-[var(--border-subtle)]" />

                  <div className="px-2 py-1.5">
                    <label
                      htmlFor={`origin-sel-${account.id}`}
                      className="mb-1 flex items-center gap-1 text-[11px] text-[var(--text-muted)]"
                    >
                      <Globe className="h-3 w-3" aria-hidden="true" />
                      Server Origin
                    </label>
                    <select
                      id={`origin-sel-${account.id}`}
                      value={account.origin}
                      disabled={isActive || busy}
                      onChange={(e) =>
                        void onUpdateOrigin(account.id, e.target.value as AllowedOrigin)
                      }
                      className="min-h-[32px] w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-1 text-xs text-[var(--text-primary)] disabled:opacity-50"
                    >
                      {ALLOWED_ORIGINS.map((origin) => (
                        <option key={origin} value={origin}>
                          {origin.replace('https://', '')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="my-1 border-t border-[var(--border-subtle)]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(() => setConfirmRemove(true))}
                    className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--signal-danger-text)] hover:bg-[var(--signal-danger-soft)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete Slot
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {confirmRemove && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] p-3 text-xs">
            <span className="font-medium text-[var(--text-primary)]">
              Delete <strong>{account.name}</strong> and its local session data?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onRemove(account.id, true)}
                className="min-h-[34px] rounded-md bg-[var(--signal-danger)] px-3 py-1 font-semibold text-white hover:bg-[var(--signal-danger-hover)] disabled:opacity-50"
              >
                {busy ? 'Deleting...' : 'Delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmRemove(false)}
                className="min-h-[34px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[var(--text-secondary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {isActive && t.bootShown && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
            <span>
              <strong className="text-[var(--accent-text)]">
                {t.screenState === 'char-select'
                  ? 'Character Select:'
                  : t.screenState === 'login'
                    ? 'Sign-In:'
                    : t.bootQueue
                      ? 'Queue:'
                      : 'Connecting:'}
              </strong>{' '}
              {t.bootMessage ?? 'Waiting for game.'}
            </span>
            <div className="flex items-center gap-2">
              {isBackground && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    isTrueHeadless
                      ? onLaunch(account.id, 'window', true)
                      : onToggleVisibility(account.id, false)
                  }
                  className="min-h-[32px] rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  Open Window
                </button>
              )}
              {t.screenState === 'boot' && t.attached && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onReloadPage(account.id)}
                  className="min-h-[32px] rounded-md border border-[var(--accent-border)] px-2.5 py-1 text-xs font-medium text-[var(--accent-text)]"
                >
                  Reload
                </button>
              )}
            </div>
          </div>
        )}

        {isActive &&
          mode === 'companion' &&
          t.screenState === 'char-select' &&
          t.charSelectOptions.length > 0 && (
            <div className="rounded-md border border-[var(--accent-border)] bg-[var(--bg-inset)] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--accent-text)]">Select Character</span>
                {t.charSelectMessage && (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {t.charSelectMessage}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {t.charSelectOptions.map((opt) => (
                  <button
                    key={`${opt.index}-${opt.name}`}
                    type="button"
                    disabled={busy || opt.blocked}
                    onClick={() => onSelectCharacter(account.id, opt.name)}
                    className={`flex min-h-[44px] items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors disabled:opacity-45 ${
                      opt.selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-border)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{opt.name}</div>
                      <div className="truncate text-[11px] text-[var(--text-muted)]">
                        {[opt.level, opt.job, opt.area].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <span className="shrink-0 rounded bg-[var(--accent)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-fg)]">
                      {opt.blocked ? 'Locked' : 'Enter'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

        {t.alerts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {t.alerts.map((al) => (
              <span
                key={al.id}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                  al.severity === 'danger'
                    ? 'border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] text-[var(--signal-danger-text)]'
                    : 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                }`}
              >
                {al.kind === 'mail' ? (
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {al.message}
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1 space-y-1">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="font-medium text-[var(--text-secondary)]">EXP</span>
              <span className="font-mono text-[var(--text-primary)]">{t.expText ?? '--'}</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--bg-elevated)]">
              <div className="h-full bg-[var(--accent)]" style={{ width: `${expPct ?? 0}%` }} />
            </div>
          </div>

          {(t.weightText || t.unspentPoints || t.pkMode !== null) && (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs tabular-nums text-[var(--text-muted)] sm:pl-4">
              {t.weightText && <span>Wt {t.weightText}</span>}
              {t.unspentPoints && (
                <span className="font-medium text-[var(--accent-text)]">
                  Pts {t.unspentPoints}
                </span>
              )}
              {t.pkMode !== null && (
                <span className={t.pkMode ? 'font-semibold text-[var(--signal-danger-text)]' : ''}>
                  PK {t.pkMode ? 'ON' : 'OFF'}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Account sections"
        className="flex gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 pt-2 sm:px-5"
      >
        {(
          [
            { id: 'overview', label: 'Farm Meter', icon: Activity, count: null },
            { id: 'party', label: 'Party', icon: Users, count: partyCount > 0 ? partyCount : null },
            {
              id: 'activity',
              label: 'Activity',
              icon: ScrollText,
              count: activityCount > 0 ? activityCount : null,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(item.id)}
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon
                className={`h-3.5 w-3.5 ${active ? 'text-[var(--accent-text)]' : ''}`}
                aria-hidden="true"
              />
              <span>{item.label}</span>
              {item.count !== null && item.count > 0 && (
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="p-4 sm:p-5">
        {activeTab === 'overview' && (
          <FarmingPredictionsPanel
            origin={account.origin}
            telemetry={t}
            canControlMeter={isActive && mode === 'companion' && t.attached}
            busy={busy}
            onControlFarmMeter={(action) => onControlFarmMeter(account.id, action)}
          />
        )}

        {activeTab === 'party' && <PartyPanel origin={account.origin} telemetry={t} />}

        {activeTab === 'activity' && (
          <div className="space-y-4">
            <FeedsPanel telemetry={t} />

            <details className="group rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
              <summary className="flex min-h-[42px] list-none items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  System & Session Log ({account.events.length})
                </span>
                <ChevronDown
                  className="h-4 w-4 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>

              <div className="space-y-4 border-t border-[var(--border-subtle)] p-3.5 text-xs">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5">
                      <span className="text-[var(--text-muted)]">CDP / DOM</span>
                      <span className="font-mono text-[11px] text-[var(--text-primary)]">
                        {t.cdpPort ? `:${t.cdpPort}` : 'Idle'}
                        {t.domNodes !== null ? ` · ${numFmt.format(t.domNodes)} nodes` : ''}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[var(--text-muted)]">Profile Path</span>
                      <code className="block break-all rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        {account.profileDir}
                      </code>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--text-secondary)]">Origin Probe</span>
                      {mode === 'companion' && (
                        <button
                          type="button"
                          disabled={probing}
                          onClick={() => void runProbe()}
                          className="min-h-[28px] rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                        >
                          {probing ? 'Checking...' : 'Check'}
                        </button>
                      )}
                    </div>
                    {probe ? (
                      <dl className="space-y-1.5">
                        <div className="flex justify-between border-b border-[var(--border-subtle)] pb-1">
                          <dt className="text-[var(--text-muted)]">HTTP</dt>
                          <dd
                            className={
                              probe.reachable
                                ? 'font-medium text-[var(--signal-live-text)]'
                                : 'font-medium text-[var(--signal-danger-text)]'
                            }
                          >
                            {probe.reachable
                              ? `${probe.statusCode} (${probe.latencyMs} ms)`
                              : probe.error ?? 'Offline'}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[var(--text-muted)]">X-Frame</dt>
                          <dd className="font-mono text-[11px] text-[var(--text-primary)]">
                            {probe.xFrameOptions ?? 'None'}
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="text-[var(--text-muted)]">Unavailable offline.</p>
                    )}
                  </div>
                </div>

                {account.events.length > 0 && (
                  <ul className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                    {account.events.map((evt) => (
                      <li
                        key={evt.id}
                        className="flex items-baseline gap-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1"
                      >
                        <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                          {formatTime(evt.timestamp)}
                        </span>
                        <span className="text-[var(--text-primary)]">{evt.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          </div>
        )}
      </div>
    </section>
  );
}
