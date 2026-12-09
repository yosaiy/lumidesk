import {
  AlertTriangle,
  BatteryCharging,
  Camera,
  ExternalLink,
  Eye,
  EyeOff,
  Ghost,
  Play,
  Plus,
  Power,
} from 'lucide-react';
import type { AccountWithSession, LaunchMode } from '../types.ts';
import { getLumivaraIconUrl } from '../lib/lumivaraAssets.ts';
import { CharacterPortrait } from './CharacterPortrait.tsx';
import { StatusDot } from './StatusDot.tsx';

interface TrioBoardProps {
  accounts: AccountWithSession[];
  selectedAccountId: string | null;
  busyId: string | null;
  mode: 'loading' | 'companion' | 'pure-web';
  onSelect: (account: AccountWithSession) => void;
  onLaunch: (id: string, launchMode?: LaunchMode, manualWindow?: boolean) => void;
  onFocus: (id: string) => void;
  onToggleVisibility: (id: string, hidden: boolean) => void;
  onDisconnect: (id: string) => void;
  onPeek: (account: AccountWithSession) => void;
  onSelectCharacter: (id: string, characterName: string) => void;
  onOpenAddAccount: () => void;
}

const numFmt = new Intl.NumberFormat();

function compactCount(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '--';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1e6).toFixed(1)}M`;
  if (abs >= 100_000) return `${(n / 1e3).toFixed(1)}K`;
  return numFmt.format(n);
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

export function TrioBoard({
  accounts,
  selectedAccountId,
  busyId,
  mode,
  onSelect,
  onLaunch,
  onFocus,
  onToggleVisibility,
  onDisconnect,
  onPeek,
  onSelectCharacter,
  onOpenAddAccount,
}: TrioBoardProps) {
  return (
    <section aria-label="Profile accounts">
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {accounts.map((account, index) => {
          const isSelected = account.id === selectedAccountId;
          const isActive = account.status === 'active';
          const isConnecting = account.status === 'connecting';
          const isTransitioning = Boolean(account.transitioningTo);
          const isBusy = busyId === account.id || isConnecting;
          const isTrueHeadless = isActive && account.launchMode === 'headless';
          const isBackground = isActive && (account.windowHidden || isTrueHeadless);
          const t = account.telemetry;
          const hpPct = parseRatioPercent(t.hpText);
          const spPct = parseRatioPercent(t.spText);

          const statusTag = isTransitioning
            ? account.transitioningTo === 'headless'
              ? 'To Headless'
              : 'To Window'
            : isConnecting
              ? 'Starting'
              : isTrueHeadless
                ? 'Headless'
                : isActive
                  ? isBackground
                    ? 'Hidden'
                    : 'Window'
                  : 'Offline';

          const subline = isTransitioning
            ? 'Switching mode...'
            : isConnecting
              ? 'Launching...'
              : t.characterName
                ? `${t.characterName}${t.level ? ` · ${t.level}` : ''}`
                : isActive && t.bootShown
                  ? t.screenState === 'char-select'
                    ? 'Select character'
                    : t.screenState === 'login'
                      ? 'Sign in required'
                      : 'Connecting...'
                  : account.hasPersistedProfile
                    ? 'Saved'
                    : 'Not signed in';

          const ramText =
            account.memoryRssMb !== null
              ? `${Math.round(account.memoryRssMb)} MB`
              : t.memoryHeapMb !== null
                ? `${t.memoryHeapMb.toFixed(0)} MB`
                : null;

          return (
            <article
              key={account.id}
              className={`relative flex flex-col overflow-hidden rounded-lg border bg-[var(--bg-surface)] transition-colors ${
                isSelected
                  ? 'border-[var(--accent)]'
                  : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              {isSelected && (
                <div
                  aria-hidden="true"
                  className="h-[2px] w-full bg-[var(--accent)]"
                />
              )}

              <button
                type="button"
                onClick={() => onSelect(account)}
                aria-pressed={isSelected}
                className="flex flex-1 flex-col gap-3 p-4 text-left"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CharacterPortrait
                      origin={account.origin}
                      classId={t.classId}
                      jobText={t.job}
                      name={t.characterName ?? account.name}
                      size={40}
                      dimmed={!isActive}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)]">
                          0{index + 1}
                        </span>
                        <StatusDot status={account.status} />
                        <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {account.name}
                        </h2>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                        {subline}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                        isConnecting
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : isTrueHeadless
                            ? 'bg-[var(--signal-info-soft)] text-[var(--signal-info-text)]'
                            : isActive
                              ? 'bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                              : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                      }`}
                    >
                      {statusTag}
                    </span>
                    {ramText && (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                        {ramText}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-[var(--text-muted)]">HP</span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {hpPct !== null ? `${hpPct}%` : '--'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--bg-elevated)]">
                      <div
                        className="h-full bg-[var(--signal-live)]"
                        style={{ width: `${hpPct ?? 0}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-[var(--text-muted)]">SP</span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {spPct !== null ? `${spPct}%` : '--'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--bg-elevated)]">
                      <div
                        className="h-full bg-[var(--signal-info)]"
                        style={{ width: `${spPct ?? 0}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-2 text-xs tabular-nums">
                  <div>
                    <span className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <img
                        src={getLumivaraIconUrl(account.origin, 'silver')}
                        width={13}
                        height={13}
                        alt=""
                        referrerPolicy="no-referrer"
                        decoding="async"
                        className="h-3.5 w-3.5 shrink-0 object-contain"
                      />
                      Silver
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {compactCount(t.silver)}
                    </span>
                  </div>
                  <div>
                    <span className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <img
                        src={getLumivaraIconUrl(account.origin, 'gold')}
                        width={13}
                        height={13}
                        alt=""
                        referrerPolicy="no-referrer"
                        decoding="async"
                        className="h-3.5 w-3.5 shrink-0 object-contain"
                      />
                      Gold
                    </span>
                    <span className="font-semibold text-[var(--accent-text)]">
                      {compactCount(t.gold)}
                    </span>
                  </div>
                  <div>
                    <span className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <img
                        src={getLumivaraIconUrl(account.origin, 'skull')}
                        width={13}
                        height={13}
                        alt=""
                        referrerPolicy="no-referrer"
                        decoding="async"
                        className="h-3.5 w-3.5 shrink-0 object-contain"
                      />
                      Kills
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t.kills !== null ? numFmt.format(t.kills) : '--'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate text-[var(--text-muted)]">
                    {t.field ?? account.origin.replace('https://', '')}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {t.autoPlay === true && (
                      <span className="rounded bg-[var(--signal-live-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--signal-live-text)]">
                        AUTO
                      </span>
                    )}
                    {t.batterySaverOn && (
                      <span
                        title="Battery Saver active"
                        className="inline-flex items-center gap-0.5 rounded bg-[var(--signal-live-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--signal-live-text)]"
                      >
                        <BatteryCharging className="h-3 w-3" aria-hidden="true" />
                        Saver
                      </span>
                    )}
                    {t.alerts.length > 0 && (
                      <span
                        title={`${t.alerts.length} active alert(s)`}
                        className="inline-flex items-center gap-0.5 rounded bg-[var(--signal-danger-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--signal-danger-text)]"
                      >
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        {t.alerts.length}
                      </span>
                    )}
                  </div>
                </div>
              </button>

              {isActive &&
                mode === 'companion' &&
                t.screenState === 'char-select' &&
                t.charSelectOptions.length > 0 && (
                  <div className="border-t border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--accent-text)]">
                      <span>Pick Character</span>
                      {account.preferredCharacter && (
                        <span className="font-normal text-[var(--text-secondary)]">
                          Auto: {account.preferredCharacter}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {t.charSelectOptions.map((opt) => (
                        <button
                          key={`${opt.index}-${opt.name}`}
                          type="button"
                          disabled={isBusy || opt.blocked}
                          onClick={() => onSelectCharacter(account.id, opt.name)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-elevated)] disabled:opacity-45"
                        >
                          <span>{opt.name}</span>
                          {opt.level && (
                            <span className="font-mono text-[11px] text-[var(--text-muted)]">
                              {opt.level}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              <div className="flex items-center gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2">
                {isConnecting ? (
                  <div className="flex min-h-[38px] flex-1 items-center justify-center gap-2 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-text)]">
                    <Ghost className="h-3.5 w-3.5" aria-hidden="true" />
                    {isTransitioning
                      ? account.transitioningTo === 'headless'
                        ? 'Switching to Headless...'
                        : 'Opening Window...'
                      : 'Starting...'}
                  </div>
                ) : !isActive ? (
                  <>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onLaunch(account.id)}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-50"
                    >
                      {account.hasPersistedProfile ? (
                        <Ghost className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {account.hasPersistedProfile ? 'Start' : 'Login'}
                    </button>
                    {mode === 'companion' && account.hasPersistedProfile && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onLaunch(account.id, 'window', true)}
                        title="Open visible window"
                        aria-label={`Open ${account.name} window`}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Window
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {mode === 'companion' &&
                      (isTrueHeadless ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onLaunch(account.id, 'window', true)}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Window
                        </button>
                      ) : isBackground ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onToggleVisibility(account.id, false)}
                            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Show
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onLaunch(account.id, 'headless')}
                            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md border border-[var(--signal-info-border)] bg-[var(--signal-info-soft)] px-3 py-1.5 text-xs font-medium text-[var(--signal-info-text)] hover:opacity-90 disabled:opacity-50"
                          >
                            <Ghost className="h-3.5 w-3.5" aria-hidden="true" />
                            Headless
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onLaunch(account.id, 'headless')}
                            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--signal-info-border)] bg-[var(--signal-info-soft)] px-3 py-1.5 text-xs font-medium text-[var(--signal-info-text)] hover:opacity-90 disabled:opacity-50"
                          >
                            <Ghost className="h-3.5 w-3.5" aria-hidden="true" />
                            Headless
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onFocus(account.id)}
                            aria-label={`Focus ${account.name}`}
                            title="Focus window"
                            className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onToggleVisibility(account.id, true)}
                            aria-label={`Hide ${account.name}`}
                            title="Hide with Battery Saver"
                            className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--signal-live-text)] hover:bg-[var(--signal-live-soft)] disabled:opacity-50"
                          >
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </>
                      ))}

                    {mode === 'companion' && account.telemetry.attached && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onPeek(account)}
                        aria-label={`Peek ${account.name}`}
                        title="Live Peek"
                        className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--signal-info-text)] hover:bg-[var(--signal-info-soft)] disabled:opacity-50"
                      >
                        <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onDisconnect(account.id)}
                      aria-label={`Stop ${account.name}`}
                      title="Stop session"
                      className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--signal-danger-border)] hover:text-[var(--signal-danger-text)] disabled:opacity-50"
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            </article>
          );
        })}

        {accounts.length < 3 && (
          <button
            type="button"
            onClick={onOpenAddAccount}
            className="flex min-h-[180px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/50 p-5 text-center text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent-text)]">
              <Plus className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>Add Account ({accounts.length}/3)</span>
          </button>
        )}
      </div>
    </section>
  );
}
