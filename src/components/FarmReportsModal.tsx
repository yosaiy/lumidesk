import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Clock, Coins, Gift, RefreshCw, Skull, X } from 'lucide-react';
import { sessionClient } from '../api/sessionClient.ts';
import type { FarmReportBlock } from '../types.ts';

interface FarmReportsModalProps {
  open: boolean;
  activeProfileId: string | null;
  activeProfileName?: string;
  onClose: () => void;
}

const numFmt = new Intl.NumberFormat();

function formatDurationMs(ms: number): string {
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 1) return '<1m';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatSigned(n: number): string {
  if (n === 0) return '0';
  return `${n > 0 ? '+' : '-'}${numFmt.format(Math.abs(Math.round(n)))}`;
}

export function FarmReportsModal({
  open,
  activeProfileId,
  activeProfileName,
  onClose,
}: FarmReportsModalProps) {
  const [blocks, setBlocks] = useState<FarmReportBlock[]>([]);
  const [selectedFromMs, setSelectedFromMs] = useState<number | null>(null);
  const [scope, setScope] = useState<'profile' | 'all'>('profile');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const profileFilter = scope === 'profile' && activeProfileId ? activeProfileId : undefined;
      const res = await sessionClient.listReports(profileFilter);
      setBlocks(res.blocks);
      setUpdatedAt(res.generatedAt);
      setSelectedFromMs((prev) => {
        if (prev !== null && res.blocks.some((b) => b.fromMs === prev)) return prev;
        return res.blocks.at(-1)?.fromMs ?? null;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, [scope, activeProfileId]);

  useEffect(() => {
    if (!open) return;
    void loadReports();
    const timer = window.setInterval(() => {
      void loadReports();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [open, loadReports]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const shown =
    blocks.find((b) => b.fromMs === selectedFromMs) ?? blocks.at(-1) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="3-Hour Reports"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">3-Hour Reports</h2>
              {updatedAt && (
                <p className="font-mono text-[11px] text-[var(--text-muted)]">
                  Synced{' '}
                  {new Date(updatedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeProfileId && (
              <div className="flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScope('profile')}
                  className={`min-h-[30px] rounded px-2.5 py-1 font-medium ${
                    scope === 'profile'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {activeProfileName ?? 'Profile'}
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`min-h-[30px] rounded px-2.5 py-1 font-medium ${
                    scope === 'all'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  All
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void loadReports()}
              disabled={loading}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              title="Refresh"
              aria-label="Refresh reports"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              aria-label="Close"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {blocks.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-2.5">
            {blocks.map((block) => {
              const active = shown?.fromMs === block.fromMs;
              return (
                <button
                  key={block.fromMs}
                  type="button"
                  onClick={() => setSelectedFromMs(block.fromMs)}
                  className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md border px-3 py-1 font-mono text-xs tabular-nums transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {block.going && (
                    <span className="h-2 w-2 rounded-full bg-[var(--signal-live)]" />
                  )}
                  <span>{block.hoursLabel}</span>
                  {block.going && (
                    <span className="rounded bg-[var(--signal-live-soft)] px-1 text-[10px] font-semibold text-[var(--signal-live-text)]">
                      LIVE
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-md border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-3 py-2 text-xs text-[var(--signal-danger-text)]">
              {error}
            </div>
          )}

          {!shown ? (
            <p className="py-10 text-center text-xs text-[var(--text-muted)]">
              {loading ? 'Loading reports...' : 'No reports yet.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Net Silver</div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                      shown.totals.totalSilverDelta > 0
                        ? 'text-[var(--signal-live-text)]'
                        : shown.totals.totalSilverDelta < 0
                          ? 'text-[var(--signal-danger-text)]'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {formatSigned(shown.totals.totalSilverDelta)}
                  </div>
                </div>

                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2.5">
                  <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Coins className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>ETC Value</span>
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--accent-text)]">
                    +{numFmt.format(shown.totals.totalDropSilver)}
                  </div>
                </div>

                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Kills</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                    {numFmt.format(shown.totals.totalKills)}
                  </div>
                </div>

                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2.5">
                  <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    <span>Played</span>
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatDurationMs(shown.totals.totalPlayedMs)}
                  </div>
                </div>

                <div className="col-span-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2.5 sm:col-span-1">
                  <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Skull className="h-3 w-3 text-[var(--signal-danger-text)]" aria-hidden="true" />
                    <span>Deaths</span>
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                      shown.totals.totalDeaths > 0
                        ? 'text-[var(--signal-danger-text)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {shown.totals.totalDeaths}
                  </div>
                </div>
              </div>

              {shown.accounts.length === 0 ? (
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                  No activity recorded during {shown.hoursLabel}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {shown.accounts.map((acc) => (
                    <article
                      key={acc.accountId}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5"
                    >
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              acc.online ? 'bg-[var(--signal-live)]' : 'bg-[var(--dot-idle)]'
                            }`}
                          />
                          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                            {acc.accountName}
                          </h3>
                          {acc.characterName && (
                            <span className="text-xs font-medium text-[var(--accent-text)]">
                              {acc.characterName}
                            </span>
                          )}
                          {acc.map && (
                            <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              {acc.map}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                          <span>{formatDurationMs(acc.playedMs)}</span>
                          {!acc.online ? (
                            <span className="rounded bg-[var(--signal-danger-soft)] px-1.5 py-0.5 text-[10px] text-[var(--signal-danger-text)]">
                              Offline
                            </span>
                          ) : acc.offlineMs >= 180_000 ? (
                            <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent-text)]">
                              DC {formatDurationMs(acc.offlineMs)}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                          <div className="text-[10px] text-[var(--text-muted)]">EXP</div>
                          <div className="font-mono font-semibold tabular-nums text-[var(--signal-live-text)]">
                            {acc.expPercentDelta !== null
                              ? `${acc.expPercentDelta >= 0 ? '+' : '-'}${Math.abs(acc.expPercentDelta).toFixed(1)}%`
                              : '--'}
                          </div>
                        </div>

                        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                          <div className="text-[10px] text-[var(--text-muted)]">Kills</div>
                          <div className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                            {numFmt.format(acc.kills)}
                          </div>
                        </div>

                        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                          <div className="text-[10px] text-[var(--text-muted)]">Silver</div>
                          <div
                            className={`font-mono font-semibold tabular-nums ${
                              acc.silverDelta > 0
                                ? 'text-[var(--signal-live-text)]'
                                : acc.silverDelta < 0
                                  ? 'text-[var(--signal-danger-text)]'
                                  : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {formatSigned(acc.silverDelta)}
                          </div>
                        </div>

                        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                          <div className="text-[10px] text-[var(--text-muted)]">ETC</div>
                          <div className="font-mono font-semibold tabular-nums text-[var(--accent-text)]">
                            {acc.dropSilver > 0
                              ? `+${numFmt.format(acc.dropSilver)}`
                              : acc.dropPieces > 0
                                ? `${acc.dropPieces} pcs`
                                : '0'}
                          </div>
                        </div>

                        <div className="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 sm:col-span-1">
                          <div className="text-[10px] text-[var(--text-muted)]">Deaths</div>
                          <div
                            className={`font-mono font-semibold tabular-nums ${
                              acc.deaths > 0
                                ? 'text-[var(--signal-danger-text)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {acc.deaths}
                            {acc.deathsByPlayers > 0 && (
                              <span className="ml-1 text-[10px] font-normal text-[var(--accent-text)]">
                                ({acc.deathsByPlayers} PK)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {acc.notableLoot.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                            <Gift className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                            Loot:
                          </span>
                          {acc.notableLoot.map((item) => (
                            <span
                              key={`${item.kind}-${item.name}`}
                              className={`rounded border px-2 py-0.5 text-[11px] ${
                                item.kind === 'card'
                                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                                  : item.kind === 'gear'
                                    ? 'border-[var(--signal-info-border)] bg-[var(--signal-info-soft)] text-[var(--signal-info-text)]'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {item.name}
                              {item.count > 1 ? ` x${numFmt.format(item.count)}` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
