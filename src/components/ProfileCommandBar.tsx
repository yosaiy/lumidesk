import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Bell,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Ghost,
  Globe,
  LogOut,
  Menu,
  Moon,
  Pencil,
  Play,
  Plus,
  Power,
  Recycle,
  Sun,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AccountWithSession,
  GameVersionInfo,
  ProfileGroupSummary,
} from '../types.ts';
import type { ThemeMode } from '../hooks/useTheme.ts';

interface ProfileCommandBarProps {
  profile: ProfileGroupSummary | null;
  accounts: AccountWithSession[];
  gameVersion: GameVersionInfo | null;
  mode: 'loading' | 'companion' | 'pure-web';
  bulkBusy: string | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  isRemoteSession?: boolean;
  readOnlyRemote?: boolean;
  alertsActiveCount?: number;
  remoteListening?: boolean;
  onOpenMobileMenu: () => void;
  onOpenAddAccount: () => void;
  onOpenProxy: () => void;
  onOpenReports: () => void;
  onOpenSettings: () => void;
  onRemoteLogout?: () => void;
  onRenameProfile: (profileId: string, name: string) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onBulkAction: (
    profileId: string,
    action:
      | 'launch-all'
      | 'headless-all'
      | 'hide-all'
      | 'show-all'
      | 'battery-saver-all'
      | 'gc-all'
      | 'disconnect-all'
      | 'reconnect-all',
  ) => void;
}

const numFmt = new Intl.NumberFormat();

function compactCount(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 100_000) return `${(n / 1e3).toFixed(1)}K`;
  return numFmt.format(n);
}

export function ProfileCommandBar({
  profile,
  accounts,
  gameVersion,
  mode,
  bulkBusy,
  theme,
  onToggleTheme,
  isRemoteSession = false,
  readOnlyRemote = false,
  alertsActiveCount = 0,
  remoteListening = false,
  onOpenMobileMenu,
  onOpenAddAccount,
  onOpenProxy,
  onOpenReports,
  onOpenSettings,
  onRemoteLogout,
  onRenameProfile,
  onDeleteProfile,
  onBulkAction,
}: ProfileCommandBarProps) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(profile?.name ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setEditing(false);
    setConfirmDelete(false);
    setMenuOpen(false);
    setDraftName(profile?.name ?? '');
  }, [profile?.id, profile?.name]);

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

  const activeCount = accounts.filter((a) => a.status === 'active').length;
  const headlessCount = accounts.filter(
    (a) => a.status === 'active' && a.launchMode === 'headless',
  ).length;
  const hiddenCount = accounts.filter(
    (a) => a.status === 'active' && (a.windowHidden || a.launchMode === 'headless'),
  ).length;

  const silverVals = accounts
    .map((a) => a.telemetry.silver)
    .filter((v): v is number => v !== null);
  const totalSilver = silverVals.length ? silverVals.reduce((s, v) => s + v, 0) : null;
  const totalSilverGain = accounts.reduce((s, a) => s + (a.telemetry.silverGained ?? 0), 0);

  const goldVals = accounts
    .map((a) => a.telemetry.gold)
    .filter((v): v is number => v !== null);
  const totalGold = goldVals.length ? goldVals.reduce((s, v) => s + v, 0) : null;

  const killVals = accounts
    .map((a) => a.telemetry.kills)
    .filter((v): v is number => v !== null);
  const totalKills = killVals.length ? killVals.reduce((s, v) => s + v, 0) : null;

  const autoOnCount = accounts.filter((a) => a.telemetry.autoPlay === true).length;

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!profile || !draftName.trim()) return;
    await onRenameProfile(profile.id, draftName.trim());
    setEditing(false);
  }

  function runMenuAction(fn: () => void) {
    setMenuOpen(false);
    fn();
  }

  return (
    <header className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="flex w-full flex-col gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Open profiles"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)] md:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            {profile && editing ? (
              <form onSubmit={submitRename} className="flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  maxLength={60}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  aria-label="Profile name"
                  className="rounded-md border border-[var(--accent)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  className="flex h-9 w-9 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-fg)]"
                  aria-label="Save name"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(profile.name);
                    setEditing(false);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                  aria-label="Cancel rename"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <div className="flex min-w-0 items-center gap-1.5">
                <h1 className="truncate text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                  {profile?.name ?? 'LumiDesk'}
                </h1>
                {profile && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    aria-label="Rename profile"
                    title="Rename profile"
                    className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {gameVersion?.version && (
              <span
                title={
                  gameVersion.latestTitle
                    ? `${gameVersion.latestDate ?? ''}: ${gameVersion.latestTitle}`
                    : `Build ${gameVersion.version}`
                }
                className={`hidden items-center gap-1 rounded border px-2 py-0.5 text-[11px] sm:inline-flex ${
                  gameVersion.changedSinceBoot
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]'
                }`}
              >
                <Tag className="h-3 w-3" aria-hidden="true" />
                <span className="font-mono">{gameVersion.version.slice(0, 8)}</span>
                {gameVersion.changedSinceBoot && <span>New</span>}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {profile && accounts.length > 0 && activeCount < accounts.length && (
              <button
                type="button"
                disabled={bulkBusy !== null}
                onClick={() => onBulkAction(profile.id, 'launch-all')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {bulkBusy === 'launch-all'
                  ? 'Starting...'
                  : `Start All (${accounts.length - activeCount})`}
              </button>
            )}

            {profile && (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  disabled={bulkBusy !== null}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <span>Actions</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 z-30 mt-1.5 w-48 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-elevated)]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(onOpenAddAccount)}
                      className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      Add Account
                    </button>

                    {mode === 'companion' && activeCount > 0 && headlessCount < activeCount && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() =>
                          runMenuAction(() => onBulkAction(profile.id, 'headless-all'))
                        }
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <Ghost className="h-3.5 w-3.5 text-[var(--signal-info-text)]" aria-hidden="true" />
                        Headless All
                      </button>
                    )}

                    {mode === 'companion' && activeCount > 0 && hiddenCount < activeCount && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runMenuAction(() => onBulkAction(profile.id, 'hide-all'))}
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <EyeOff className="h-3.5 w-3.5 text-[var(--signal-live-text)]" aria-hidden="true" />
                        Hide All
                      </button>
                    )}

                    {mode === 'companion' && hiddenCount > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runMenuAction(() => onBulkAction(profile.id, 'show-all'))}
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <Eye className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        Show All
                      </button>
                    )}

                    {mode === 'companion' && activeCount > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runMenuAction(() => onBulkAction(profile.id, 'gc-all'))}
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <Recycle className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        Free RAM
                      </button>
                    )}

                    {activeCount > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() =>
                          runMenuAction(() => onBulkAction(profile.id, 'disconnect-all'))
                        }
                        className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--signal-danger-text)] hover:bg-[var(--signal-danger-soft)]"
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                        Stop All
                      </button>
                    )}

                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => setConfirmDelete(true))}
                      className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--signal-danger-text)] hover:bg-[var(--signal-danger-soft)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete Profile
                    </button>
                  </div>
                )}
              </div>
            )}

            {mode === 'companion' && (
              <>
                {profile && (
                  <button
                    type="button"
                    onClick={onOpenProxy}
                    title={
                      profile.proxyDisplay
                        ? `Profile proxy: ${profile.proxyDisplay}`
                        : 'Configure optional proxy for this profile'
                    }
                    aria-label="Profile proxy settings"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                  >
                    <Globe
                      className={`h-3.5 w-3.5 ${
                        profile.proxyConfigured
                          ? 'text-[var(--signal-live-text)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="hidden sm:inline">Proxy</span>
                    {profile.proxyConfigured && (
                      <span
                        aria-label="Proxy configured"
                        className="h-2 w-2 rounded-full bg-[var(--signal-live)]"
                      />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenReports}
                  title="3-hour farm reports"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                >
                  <BarChart3 className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  <span className="hidden sm:inline">Reports</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  title="Alerts, Watchdog & Remote"
                  aria-label="Settings"
                  className="relative inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                >
                  <Bell className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                  <span className="hidden sm:inline">Settings</span>
                  {(alertsActiveCount > 0 || remoteListening) && (
                    <span
                      aria-label="Active alerts or remote listener"
                      className="h-2 w-2 rounded-full bg-[var(--signal-live)]"
                    />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
              className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {isRemoteSession && onRemoteLogout && (
              <button
                type="button"
                onClick={onRemoteLogout}
                title={readOnlyRemote ? 'Lock (Read-Only)' : 'Lock session'}
                aria-label="Lock session"
                className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--signal-danger-border)] hover:text-[var(--signal-danger-text)]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {profile && confirmDelete && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-3.5 py-2.5 text-xs">
            <p className="font-medium text-[var(--text-primary)]">
              Delete <strong>{profile.name}</strong> and its {accounts.length} account folder(s)?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={bulkBusy !== null}
                onClick={() => void onDeleteProfile(profile.id)}
                className="min-h-[36px] rounded-md bg-[var(--signal-danger)] px-3 py-1.5 font-semibold text-white hover:bg-[var(--signal-danger-hover)] disabled:opacity-50"
              >
                {bulkBusy === 'delete-profile' ? 'Deleting...' : 'Delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[36px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-xs tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">Online</span>
            <strong className="font-semibold text-[var(--text-primary)]">
              {activeCount}/{accounts.length}
            </strong>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">RAM</span>
            <strong className="font-semibold text-[var(--accent-text)]">
              {profile?.totalRssMb !== null && profile?.totalRssMb !== undefined
                ? `${Math.round(profile.totalRssMb)} MB`
                : 'Idle'}
            </strong>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">Silver</span>
            <strong className="font-semibold text-[var(--text-primary)]">
              {totalSilver !== null ? compactCount(totalSilver) : '--'}
            </strong>
            {totalSilverGain !== 0 && (
              <span
                className={
                  totalSilverGain > 0
                    ? 'font-medium text-[var(--signal-live-text)]'
                    : 'font-medium text-[var(--signal-danger-text)]'
                }
              >
                {totalSilverGain > 0 ? '+' : ''}
                {compactCount(totalSilverGain)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">Gold</span>
            <strong className="font-semibold text-[var(--accent-text)]">
              {totalGold !== null ? compactCount(totalGold) : '--'}
            </strong>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">Kills</span>
            <strong className="font-semibold text-[var(--text-primary)]">
              {totalKills !== null ? numFmt.format(totalKills) : '--'}
            </strong>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">Auto</span>
            <strong
              className={
                autoOnCount > 0
                  ? 'font-semibold text-[var(--signal-live-text)]'
                  : 'font-medium text-[var(--text-muted)]'
              }
            >
              {autoOnCount}/{accounts.length}
            </strong>
          </div>

          {profile?.proxyConfigured && profile.proxyDisplay && (
            <button
              type="button"
              onClick={onOpenProxy}
              title={`Edit proxy (${profile.proxyDisplay})`}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1 text-xs hover:border-[var(--border-strong)] sm:min-h-[28px] sm:py-0.5"
            >
              <span className="text-[var(--text-muted)]">Proxy</span>
              <strong className="max-w-[180px] truncate font-mono font-medium text-[var(--signal-live-text)]">
                {profile.proxyDisplay}
              </strong>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
