import { useState } from 'react';
import {
  Bell,
  Compass,
  Gem,
  Gift,
  Package,
  Skull,
  Users,
} from 'lucide-react';
import type { AccountWithSession } from '../types.ts';
import { formatEtaMinutes } from './FarmingPredictionsPanel.tsx';

interface MinimapAndNearbyProps {
  account: AccountWithSession;
  onSetItemWatch: (id: string, itemName: string, minCount: number | null) => Promise<void>;
}

type NearbyTab = 'mobs' | 'loot' | 'players' | 'drops' | 'inventory';

export function MinimapAndNearby({ account, onSetItemWatch }: MinimapAndNearbyProps) {
  const [tab, setTab] = useState<NearbyTab>('mobs');
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [watchMin, setWatchMin] = useState<string>('10');

  const t = account.telemetry;
  const hasCoords = t.posX !== null && t.posY !== null;

  const radarScale = 120;
  const project = (x: number | null, y: number | null): { cx: number; cy: number } | null => {
    if (!hasCoords || x === null || y === null || t.posX === null || t.posY === null) {
      return null;
    }
    const dx = Math.max(-radarScale, Math.min(radarScale, x - t.posX));
    const dy = Math.max(-radarScale, Math.min(radarScale, y - t.posY));
    return {
      cx: 100 + (dx / radarScale) * 86,
      cy: 100 + (dy / radarScale) * 86,
    };
  };

  const botRangeRadius =
    t.botSettings?.radius && t.botSettings.radius > 0 ? t.botSettings.radius : null;
  const botRangeCenter =
    hasCoords && botRangeRadius !== null
      ? t.botSettings?.anchorX !== null &&
        t.botSettings?.anchorX !== undefined &&
        t.botSettings?.anchorY !== null &&
        t.botSettings?.anchorY !== undefined
        ? project(t.botSettings.anchorX, t.botSettings.anchorY)
        : { cx: 100, cy: 100 }
      : null;
  const botRangeSvgR =
    botRangeRadius !== null ? Math.min(86, Math.max(8, (botRangeRadius / radarScale) * 86)) : 0;

  async function saveWatch(itemName: string) {
    const parsed = Number(watchMin);
    await onSetItemWatch(
      account.id,
      itemName,
      Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null,
    );
    setEditingItem(null);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5 lg:col-span-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Compass className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span className="truncate">{t.field ?? 'Field Radar'}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
            {t.channel && (
              <span>
                CH {t.channel}
                {t.channelsTotal ? `/${t.channelsTotal}` : ''}
              </span>
            )}
            {hasCoords && (
              <span>
                ({t.posX}, {t.posY})
              </span>
            )}
          </div>
        </div>

        <div className="relative flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <svg
            viewBox="0 0 200 200"
            width="176"
            height="176"
            className="h-44 w-44"
            role="img"
            aria-label="Field radar minimap"
          >
            <circle cx="100" cy="100" r="86" fill="none" stroke="var(--radar-ring)" strokeWidth="1" />
            <circle
              cx="100"
              cy="100"
              r="56"
              fill="none"
              stroke="var(--radar-subring)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle cx="100" cy="100" r="28" fill="none" stroke="var(--radar-subring)" strokeWidth="1" />
            <line x1="14" y1="100" x2="186" y2="100" stroke="var(--radar-axis)" strokeWidth="1" />
            <line x1="100" y1="14" x2="100" y2="186" stroke="var(--radar-axis)" strokeWidth="1" />

            {botRangeCenter && botRangeSvgR > 0 && (
              <circle
                cx={botRangeCenter.cx}
                cy={botRangeCenter.cy}
                r={botRangeSvgR}
                fill="var(--accent-soft)"
                stroke="var(--accent)"
                strokeWidth="1.5"
                strokeDasharray={t.autoPlay ? undefined : '4 3'}
              />
            )}

            {t.drops.map((drop) => {
              const p = project(drop.x, drop.y);
              if (!p) return null;
              return (
                <rect
                  key={`d-${drop.id}`}
                  x={p.cx - 2}
                  y={p.cy - 2}
                  width="4"
                  height="4"
                  fill="var(--accent)"
                />
              );
            })}

            {t.mobs.map((mob) => {
              const p = project(mob.x, mob.y);
              if (!p) return null;
              return (
                <g key={`m-${mob.id}`}>
                  {mob.elite && (
                    <circle
                      cx={p.cx}
                      cy={p.cy}
                      r="5.5"
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="1.2"
                    />
                  )}
                  <circle cx={p.cx} cy={p.cy} r="3" fill="var(--signal-danger)" />
                </g>
              );
            })}

            {t.players.map((pl) => {
              const p = project(pl.x, pl.y);
              if (!p) return null;
              return (
                <circle
                  key={`p-${pl.id}`}
                  cx={p.cx}
                  cy={p.cy}
                  r="3.2"
                  fill={pl.inParty ? 'var(--accent)' : 'var(--signal-info)'}
                />
              );
            })}

            {(t.partyInfo?.members ?? [])
              .filter(
                (pm) =>
                  !pm.self &&
                  pm.here &&
                  pm.x !== null &&
                  pm.y !== null &&
                  !t.players.some(
                    (pl) => pl.name.toLowerCase() === pm.name.toLowerCase() && pl.x !== null,
                  ),
              )
              .map((pm) => {
                const p = project(pm.x, pm.y);
                if (!p) return null;
                return (
                  <circle
                    key={`pm-${pm.id}`}
                    cx={p.cx}
                    cy={p.cy}
                    r="3.6"
                    fill="var(--accent)"
                    stroke="var(--bg-surface)"
                    strokeWidth="0.8"
                  />
                );
              })}

            {hasCoords && <circle cx="100" cy="100" r="4" fill="var(--signal-live)" />}
          </svg>

          {!hasCoords && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-muted)]">
                Waiting for position
              </span>
            </div>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-[var(--text-muted)]">
          <span className="flex items-center gap-1.5">
            <i className="h-2 w-2 rounded-full bg-[var(--signal-live)]" /> Self
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2 w-2 rounded-full bg-[var(--signal-danger)]" /> Mob
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2 w-2 rounded-full bg-[var(--signal-info)]" /> Player
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2 w-2 bg-[var(--accent)]" /> Drop / Party
          </span>
          {t.mapPlayers !== null && (
            <span className="ml-auto font-mono text-[11px]">{t.mapPlayers} in map</span>
          )}
        </div>
      </div>

      <div className="flex flex-col rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5 lg:col-span-7">
        <div
          className="mb-3 flex flex-wrap items-center gap-1 border-b border-[var(--border-subtle)] pb-2"
          role="tablist"
          aria-label="Nearby and bag views"
        >
          {(
            [
              ['mobs', 'Mobs', t.mobs.length, Skull],
              ['loot', 'Loot', t.loot.length, Gift],
              ['inventory', 'Bag', t.inventory.length, Package],
              ['players', 'Players', t.players.length, Users],
              ['drops', 'Drops', t.drops.length, Gem],
            ] as const
          ).map(([key, label, count, Icon]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                tab === key
                  ? 'border border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {count}
              </span>
            </button>
          ))}
        </div>

        <div className="max-h-60 flex-1 space-y-1.5 overflow-y-auto text-xs">
          {tab === 'mobs' &&
            (t.mobs.length === 0 ? (
              <p className="py-8 text-center text-[var(--text-muted)]">No monsters yet.</p>
            ) : (
              t.mobs.map((m) => {
                const hpPct =
                  m.hp !== null && m.hpMax && m.hpMax > 0
                    ? Math.max(0, Math.min(100, Math.round((m.hp / m.hpMax) * 100)))
                    : null;
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {m.elite && (
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                          Elite
                        </span>
                      )}
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {m.name}
                      </span>
                      {m.level !== null && (
                        <span className="text-[11px] text-[var(--text-muted)]">Lv.{m.level}</span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5 tabular-nums">
                      {m.kills != null && m.kills > 0 && (
                        <span className="rounded bg-[var(--signal-live-soft)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--signal-live-text)]">
                          x{m.kills}
                        </span>
                      )}
                      {m.lastBaseExp != null && (
                        <span className="hidden font-mono text-[11px] text-[var(--text-muted)] sm:inline">
                          +{m.lastBaseExp.toLocaleString()} EXP
                        </span>
                      )}
                      {hpPct !== null && (
                        <div className="h-1.5 w-14 overflow-hidden rounded-sm bg-[var(--bg-elevated)]">
                          <div
                            className="h-full bg-[var(--signal-danger)]"
                            style={{ width: `${hpPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            ))}

          {tab === 'loot' &&
            (t.loot.length === 0 ? (
              <p className="py-8 text-center text-[var(--text-muted)]">No loot yet.</p>
            ) : (
              t.loot.map((l) => (
                <div
                  key={l.id}
                  className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 ${
                    l.kind === 'card'
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                      : l.kind === 'gear'
                        ? 'border-[var(--signal-info-border)] bg-[var(--signal-info-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {l.kind === 'card' && (
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                        Card
                      </span>
                    )}
                    {l.kind === 'gear' && (
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--signal-info-text)]">
                        {l.tier ?? 'Gear'}
                      </span>
                    )}
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {l.name}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono font-semibold text-[var(--signal-live-text)]">
                    x{l.count}
                  </span>
                </div>
              ))
            ))}

          {tab === 'players' &&
            (t.players.length === 0 ? (
              <p className="py-8 text-center text-[var(--text-muted)]">No nearby players.</p>
            ) : (
              t.players.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {p.name}
                    </span>
                    {p.inParty && (
                      <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                        Party
                      </span>
                    )}
                    {p.className && (
                      <span className="text-[11px] text-[var(--text-muted)]">{p.className}</span>
                    )}
                  </div>
                  {p.level !== null && (
                    <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                      Lv.{p.level}
                    </span>
                  )}
                </div>
              ))
            ))}

          {tab === 'drops' &&
            (t.drops.length === 0 ? (
              <p className="py-8 text-center text-[var(--text-muted)]">No ground drops.</p>
            ) : (
              t.drops.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
                >
                  <span className="truncate font-medium text-[var(--text-primary)]">{d.name}</span>
                  {d.mine && (
                    <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                      Mine
                    </span>
                  )}
                </div>
              ))
            ))}

          {tab === 'inventory' &&
            (t.inventory.length === 0 ? (
              <p className="py-8 text-center text-[var(--text-muted)]">Bag empty.</p>
            ) : (
              t.inventory.map((item) => {
                const threshold = account.watchedItems?.[item.name] ?? null;
                const isLow = threshold !== null && item.count < threshold;
                const isEditing = editingItem === item.name;
                return (
                  <div
                    key={item.id}
                    className={`rounded-md border px-3 py-2 ${
                      isLow
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {item.name}
                          </span>
                          {threshold !== null && (
                            <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                              <Bell className="h-2.5 w-2.5" aria-hidden="true" /> &lt;{threshold}
                            </span>
                          )}
                        </div>
                        {(item.usedSession ?? 0) > 0 && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                            <span>
                              {item.usedPerHour !== null && item.usedPerHour !== undefined
                                ? `${item.usedPerHour}/h`
                                : `-${item.usedSession}`}
                            </span>
                            {item.keepsUp ? (
                              <span className="text-[var(--signal-live-text)]">Steady</span>
                            ) : item.emptyInMinutes !== null &&
                              item.emptyInMinutes !== undefined ? (
                              <span className="text-[var(--accent-text)]">
                                {formatEtaMinutes(item.emptyInMinutes)}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          x{item.count}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingItem(isEditing ? null : item.name);
                            setWatchMin(String(threshold ?? 10));
                          }}
                          className="min-h-[28px] rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                          Alert
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2">
                        <label
                          htmlFor={`watch-min-${item.id}`}
                          className="text-[11px] text-[var(--text-secondary)]"
                        >
                          Warn below
                        </label>
                        <input
                          id={`watch-min-${item.id}`}
                          type="number"
                          min={0}
                          max={99999}
                          value={watchMin}
                          onChange={(e) => setWatchMin(e.target.value)}
                          className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-1 text-xs text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => void saveWatch(item.name)}
                          className="min-h-[28px] rounded bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)]"
                        >
                          Save
                        </button>
                        {threshold !== null && (
                          <button
                            type="button"
                            onClick={() => {
                              void onSetItemWatch(account.id, item.name, null);
                              setEditingItem(null);
                            }}
                            className="min-h-[28px] rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            ))}
        </div>
      </div>
    </div>
  );
}
