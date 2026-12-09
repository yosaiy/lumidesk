import { RotateCcw } from 'lucide-react';
import type { AllowedOrigin, GameTelemetry } from '../types.ts';
import { getLumivaraIconUrl } from '../lib/lumivaraAssets.ts';

interface FarmingPredictionsPanelProps {
  origin: AllowedOrigin;
  telemetry: GameTelemetry;
  canControlMeter?: boolean;
  busy?: boolean;
  onControlFarmMeter?: (action: 'show' | 'toggle' | 'reset') => void;
}

export function formatEtaMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return '--';
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `~${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 48) return `~${h}h ${String(remM).padStart(2, '0')}m`;
  const d = Math.floor(h / 24);
  return `~${d}d ${h % 24}h`;
}

export function FarmingPredictionsPanel({
  origin,
  telemetry,
  canControlMeter = false,
  busy = false,
  onControlFarmMeter,
}: FarmingPredictionsPanelProps) {
  const fm = telemetry.farmMeter ?? null;

  return (
    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <img
            src={getLumivaraIconUrl(origin, 'meter')}
            width={20}
            height={20}
            alt=""
            decoding="async"
            className="h-5 w-5 shrink-0 object-contain"
          />
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            In-Game Farm Meter
          </h3>
          {fm?.visible && (
            <span className="inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-primary)]">
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  fm.running ? 'bg-[var(--signal-live)]' : 'bg-[var(--dot-idle)]'
                }`}
              />
              {fm.timeText ?? '0:00'}
            </span>
          )}
        </div>

        {canControlMeter && onControlFarmMeter && (
          <div className="flex items-center gap-1.5">
            {fm?.visible ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onControlFarmMeter('reset')}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Reset
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onControlFarmMeter('toggle')}
                  className="inline-flex min-h-[34px] items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  Hide
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => onControlFarmMeter('show')}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-text)] hover:opacity-90 disabled:opacity-50"
              >
                Sync In-Game Meter
              </button>
            )}
          </div>
        )}
      </div>

      {fm?.visible ? (
        <div className="mt-3 space-y-2.5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 tabular-nums">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <img
                  src={getLumivaraIconUrl(origin, 'silver')}
                  width={14}
                  height={14}
                  alt=""
                  decoding="async"
                  className="h-3.5 w-3.5 shrink-0 object-contain"
                />
                <span>Silver (Market/NPC)</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-[var(--signal-live-text)]">
                {fm.silverRate ?? '0'}
                <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">/min</span>
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                Total {fm.silverTotal ?? '0'}
              </div>
            </div>

            <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 tabular-nums">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <img
                  src={getLumivaraIconUrl(origin, 'exp')}
                  width={14}
                  height={14}
                  alt=""
                  decoding="async"
                  className="h-3.5 w-3.5 shrink-0 object-contain"
                />
                <span>{fm.expLabel ?? 'EXP'}</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {fm.expRate ?? '0'}
                <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">/min</span>
              </div>
              <div className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                Total {fm.expTotal ?? '0'}
                {fm.expShare ? ` ${fm.expShare}` : ''}
              </div>
            </div>

            <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 tabular-nums">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <img
                  src={getLumivaraIconUrl(origin, 'swords')}
                  width={14}
                  height={14}
                  alt=""
                  decoding="async"
                  className="h-3.5 w-3.5 shrink-0 object-contain"
                />
                <span>Damage</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-[var(--accent-text)]">
                {fm.dpsRate ?? '0'}
                <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">/s</span>
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                Total {fm.damageTotal ?? '0'}
              </div>
            </div>

            <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 tabular-nums">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <img
                  src={getLumivaraIconUrl(origin, 'skull')}
                  width={14}
                  height={14}
                  alt=""
                  decoding="async"
                  className="h-3.5 w-3.5 shrink-0 object-contain"
                />
                <span>Kills</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {fm.killsRate ?? '0'}
                <span className="ml-0.5 text-[10px] font-normal text-[var(--text-muted)]">/min</span>
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                Total {fm.killsTotal ?? '0'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border-subtle)] pt-2 text-[11px] tabular-nums text-[var(--text-muted)]">
            <span>
              Job EXP/m:{' '}
              <strong className="font-mono text-[var(--text-primary)]">
                {fm.jobExpRate ?? '--'}
              </strong>
            </span>
            <span>
              Next Lv:{' '}
              <strong className="font-mono text-[var(--signal-live-text)]">
                {fm.etaText ?? '--'}
              </strong>
            </span>
            <span>
              10s DPS:{' '}
              <strong className="font-mono text-[var(--text-primary)]">
                {fm.recentDps ?? '--'}
              </strong>
            </span>
            <span>
              Best Hit:{' '}
              <strong className="font-mono text-[var(--accent-text)]">
                {fm.bestHit ?? '--'}
              </strong>
            </span>
            <span>
              Crit:{' '}
              <strong className="font-mono text-[var(--text-primary)]">
                {fm.critPct ?? '--'}
              </strong>
            </span>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-[var(--text-muted)]">
          {canControlMeter
            ? 'In-game Farm Meter is hidden. Click Sync In-Game Meter to read live Auction/NPC Silver per minute, DPS, Best Hit, and Crit%.'
            : 'Launch this session in-game to read the live Lumivara Farm Meter.'}
        </p>
      )}
    </div>
  );
}
