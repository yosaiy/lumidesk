import { AlertTriangle, MapPin, Skull, Users } from 'lucide-react';
import type { AllowedOrigin, GameTelemetry } from '../types.ts';
import { getLumivaraIconUrl } from '../lib/lumivaraAssets.ts';
import { CharacterPortrait } from './CharacterPortrait.tsx';

interface PartyPanelProps {
  origin: AllowedOrigin;
  telemetry: GameTelemetry;
}

export function PartyPanel({ origin, telemetry }: PartyPanelProps) {
  const info = telemetry.partyInfo;
  const members = info?.members ?? telemetry.party;
  const invite = info?.recentInvite ?? null;

  return (
    <div className="space-y-3">
      {info && members.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`rounded border px-2.5 py-1 font-medium ${
              info.shareExp
                ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]'
            }`}
            title={
              info.shareExp
                ? `Same-map members within +/-${info.levelGap} levels`
                : 'EXP sharing is off'
            }
          >
            {info.shareExp
              ? info.expBonusPct !== null
                ? `EXP +${info.expBonusPct}%`
                : 'Share EXP ON'
              : 'Share EXP OFF'}
          </span>

          <span
            className={`rounded border px-2.5 py-1 font-medium ${
              info.shareLoot
                ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]'
            }`}
          >
            {info.shareLoot ? 'Share Loot ON' : 'Share Loot OFF'}
          </span>

          {info.dropBonusPct !== null && (
            <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 font-medium text-[var(--accent-text)]">
              Drop +{info.dropBonusPct}%
            </span>
          )}

          <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-1 font-mono text-[11px] text-[var(--text-muted)]">
            Gap +/-{info.levelGap}
          </span>
        </div>
      )}

      {invite && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <span>
            {invite.kind === 'request'
              ? `${invite.from} requested to join`
              : invite.kind === 'merge'
                ? `${invite.from} requested party merge`
                : `${invite.from} invited you`}
          </span>
          <span className="font-mono text-[11px] text-[var(--accent-text)]">
            Reply in game
          </span>
        </div>
      )}

      {members.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-8 text-center">
          <Users className="h-5 w-5 text-[var(--text-muted)]" aria-hidden="true" />
          <p className="text-xs font-medium text-[var(--text-secondary)]">Solo</p>
          <p className="text-xs text-[var(--text-muted)]">
            Join a party in-game to track member HP and bonuses.
          </p>
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {members.map((m) => {
            const hpPct =
              m.hpPct !== null
                ? Math.max(0, Math.min(100, Math.round(m.hpPct)))
                : null;
            return (
              <div
                key={m.id}
                className={`flex flex-col gap-2 rounded-md border px-3 py-2.5 ${
                  m.dead
                    ? 'border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)]'
                    : m.self
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-inset)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <CharacterPortrait
                      origin={origin}
                      classId={m.classId}
                      jobText={m.className}
                      name={m.name}
                      size={36}
                      dimmed={m.dead || !m.here}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {m.leader && (
                          <img
                            src={getLumivaraIconUrl(origin, 'crown')}
                            width={14}
                            height={14}
                            alt="Party leader"
                            title="Party leader"
                            referrerPolicy="no-referrer"
                            decoding="async"
                            className="h-3.5 w-3.5 shrink-0 object-contain"
                          />
                        )}
                        <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {m.name}
                        </span>
                        {m.self && (
                          <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                            You
                          </span>
                        )}
                        {m.dead && (
                          <Skull
                            className="h-3.5 w-3.5 shrink-0 text-[var(--signal-danger-text)]"
                            aria-label="Dead"
                          />
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        {m.className && <span>{m.className}</span>}
                        {m.level !== null && (
                          <span
                            className={
                              m.overLevelGap
                                ? 'inline-flex items-center gap-0.5 font-medium text-[var(--accent-text)]'
                                : ''
                            }
                            title={
                              m.overLevelGap
                                ? `Over +/-${info?.levelGap ?? 15} level gap`
                                : undefined
                            }
                          >
                            {m.overLevelGap && (
                              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            )}
                            Lv.{m.level}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${
                      hpPct !== null && hpPct <= 30
                        ? 'text-[var(--signal-danger-text)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {hpPct !== null ? `${hpPct}%` : '--'}
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--bg-elevated)]">
                  <div
                    className={`h-full transition-all ${
                      m.dead
                        ? 'bg-[var(--signal-danger)]'
                        : hpPct !== null && hpPct <= 35
                          ? 'bg-[var(--accent)]'
                          : 'bg-[var(--signal-live)]'
                    }`}
                    style={{ width: `${hpPct ?? 0}%` }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex min-w-0 items-center gap-1 truncate">
                    <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {m.map ?? (m.here ? 'Same map' : 'Other map')}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums">
                    {m.self
                      ? 'Self'
                      : m.tilesAway !== null
                        ? m.tilesAway <= 3
                          ? 'Near'
                          : `${m.tilesAway}t`
                        : m.here
                          ? 'Here'
                          : 'Away'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
