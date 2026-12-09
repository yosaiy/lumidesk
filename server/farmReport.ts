import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AccountWithSession,
  FarmReportAccountRow,
  FarmReportBlock,
  FarmReportLootItem,
} from './types.ts';

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const MAX_BLOCKS = 8; // 24 hours
const MAX_STEP_MS = 60_000;

interface AccountSampleTracker {
  lastAt: number;
  sessionKey: string | null;
  wasOnlineInBlock: boolean;
  silver: number | null;
  kills: number | null;
  dropSilver: number | null;
  dropPieces: number;
  expPct: number | null;
  dead: boolean;
  lootCounts: Map<string, { name: string; count: number; kind: 'item' | 'gear' | 'card' }>;
}

interface PersistedReportsFile {
  version: 1;
  blocks: FarmReportBlock[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getThreeHourBlockBounds(nowMs: number): {
  fromMs: number;
  toMs: number;
  hoursLabel: string;
} {
  const d = new Date(nowMs);
  const startHour = Math.floor(d.getHours() / 3) * 3;
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), startHour, 0, 0, 0);
  const fromMs = start.getTime();
  const toMs = fromMs + THREE_HOURS_MS;
  const endHour = startHour + 3;
  const hoursLabel = `${pad2(startHour)}:00–${pad2(endHour)}:00`;
  return { fromMs, toMs, hoursLabel };
}

function parseExpPct(text: string | null): number | null {
  if (!text) return null;
  const match = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const cur = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(cur) || !Number.isFinite(max) || max <= 0) return null;
  return Math.max(0, Math.min(100, (cur / max) * 100));
}

function computeBlockTotals(accounts: FarmReportAccountRow[]): FarmReportBlock['totals'] {
  let activeAccounts = 0;
  let totalKills = 0;
  let totalSilverDelta = 0;
  let totalDropSilver = 0;
  let totalDeaths = 0;
  let totalPlayedMs = 0;

  for (const row of accounts) {
    if (row.playedMs > 0 || row.online) activeAccounts += 1;
    totalKills += row.kills;
    totalSilverDelta += row.silverDelta;
    totalDropSilver += row.dropSilver;
    totalDeaths += row.deaths;
    totalPlayedMs += row.playedMs;
  }

  return {
    activeAccounts,
    totalKills,
    totalSilverDelta,
    totalDropSilver,
    totalDeaths,
    totalPlayedMs,
  };
}

function sortNotableLoot(items: FarmReportLootItem[]): FarmReportLootItem[] {
  const rank = (k: FarmReportLootItem['kind']) => (k === 'card' ? 0 : k === 'gear' ? 1 : 2);
  return [...items]
    .sort((a, b) => rank(a.kind) - rank(b.kind) || b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 12);
}

export class FarmReportStore {
  private readonly filePath: string;
  private blocks: FarmReportBlock[] = [];
  private trackers = new Map<string, AccountSampleTracker>();
  private dirty = false;
  private writing = false;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'reports.json');
  }

  async init(): Promise<void> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedReportsFile>;
      if (Array.isArray(parsed.blocks)) {
        this.blocks = parsed.blocks
          .filter((b): b is FarmReportBlock => Boolean(b && typeof b.fromMs === 'number' && Array.isArray(b.accounts)))
          .sort((a, b) => a.fromMs - b.fromMs)
          .slice(-MAX_BLOCKS);
      }
    } catch {
      this.blocks = [];
    }
  }

  private ensureCurrentBlock(nowMs: number): FarmReportBlock {
    const { fromMs, toMs, hoursLabel } = getThreeHourBlockBounds(nowMs);
    for (const b of this.blocks) {
      b.going = b.fromMs === fromMs;
    }
    let current = this.blocks.find((b) => b.fromMs === fromMs);
    if (!current) {
      current = {
        fromMs,
        toMs,
        hoursLabel,
        going: true,
        totals: {
          activeAccounts: 0,
          totalKills: 0,
          totalSilverDelta: 0,
          totalDropSilver: 0,
          totalDeaths: 0,
          totalPlayedMs: 0,
        },
        accounts: [],
      };
      this.blocks.push(current);
      this.blocks.sort((a, b) => a.fromMs - b.fromMs);
      if (this.blocks.length > MAX_BLOCKS) {
        this.blocks = this.blocks.slice(-MAX_BLOCKS);
      }
      // Reset per-block online markers when rolling over to a new 3-hour window
      for (const tr of this.trackers.values()) {
        tr.wasOnlineInBlock = false;
      }
      this.dirty = true;
    }
    return current;
  }

  recordSample(accounts: AccountWithSession[], nowMs = Date.now()): void {
    const block = this.ensureCurrentBlock(nowMs);
    let mutated = false;

    for (const acc of accounts) {
      const t = acc.telemetry;
      const isOnline = acc.status === 'active' && (t.inGame || t.socketConnected);
      const isSessionRunning = acc.status === 'active';
      const sessionKey = acc.connectedAt ?? (isSessionRunning ? `pid-${acc.pid ?? 'active'}` : null);
      const curExpPct = t.predictions?.baseExpPct ?? parseExpPct(t.expText);

      const prev = this.trackers.get(acc.id);
      const shouldInclude =
        isSessionRunning ||
        Boolean(prev?.wasOnlineInBlock) ||
        block.accounts.some((r) => r.accountId === acc.id);

      if (!shouldInclude) {
        this.trackers.set(acc.id, {
          lastAt: nowMs,
          sessionKey,
          wasOnlineInBlock: false,
          silver: t.silver,
          kills: t.kills,
          dropSilver: t.dropSilver,
          dropPieces: t.dropPieces,
          expPct: curExpPct,
          dead: t.dead,
          lootCounts: new Map(),
        });
        continue;
      }

      let row = block.accounts.find((r) => r.accountId === acc.id);
      if (!row) {
        row = {
          accountId: acc.id,
          accountName: acc.name,
          characterName: t.characterName,
          profileId: acc.profileId,
          map: t.field,
          online: isOnline,
          playedMs: 0,
          offlineMs: 0,
          expPercentDelta: null,
          kills: 0,
          silverDelta: 0,
          dropSilver: 0,
          dropPieces: 0,
          deaths: 0,
          deathsByPlayers: 0,
          silverLostOnDeath: 0,
          notableLoot: [],
        };
        block.accounts.push(row);
        mutated = true;
      }

      row.accountName = acc.name;
      row.profileId = acc.profileId;
      if (t.characterName) row.characterName = t.characterName;
      if (t.field) row.map = t.field;
      row.online = isOnline;

      if (prev) {
        const dt = Math.min(MAX_STEP_MS, Math.max(0, nowMs - prev.lastAt));
        if (isOnline) {
          row.playedMs += dt;
          mutated = true;
        } else if (prev.wasOnlineInBlock || row.playedMs > 0) {
          row.offlineMs += dt;
          mutated = true;
        }

        const sameSession = sessionKey !== null && prev.sessionKey === sessionKey;

        if (t.silver !== null && prev.silver !== null) {
          const dSilver = t.silver - prev.silver;
          if (dSilver !== 0) {
            row.silverDelta += dSilver;
            mutated = true;
          }
        }

        // Monotonic within a session.
        if (t.kills !== null && prev.kills !== null && t.kills > prev.kills) {
          row.kills += t.kills - prev.kills;
          mutated = true;
        } else if (!sameSession && t.kills !== null && t.kills > 0 && t.killsGained && t.killsGained > 0) {
          row.kills += t.killsGained;
          mutated = true;
        }

        // Session-scoped drop counters.
        if (sameSession) {
          if (t.dropSilver !== null && prev.dropSilver !== null && t.dropSilver > prev.dropSilver) {
            row.dropSilver += t.dropSilver - prev.dropSilver;
            mutated = true;
          } else if (t.dropSilver !== null && prev.dropSilver === null && t.dropSilver > 0) {
            row.dropSilver += t.dropSilver;
            mutated = true;
          }
          if (t.dropPieces > prev.dropPieces) {
            row.dropPieces += t.dropPieces - prev.dropPieces;
            mutated = true;
          }
        }

        if (curExpPct !== null && prev.expPct !== null && curExpPct !== prev.expPct) {
          let dPct = curExpPct - prev.expPct;
          if (dPct < -25 && prev.expPct > 50) {
            // Handle level-up bar wraparound.
            dPct = 100 - prev.expPct + curExpPct;
          }
          if (Math.abs(dPct) < 200) {
            row.expPercentDelta = Math.round(((row.expPercentDelta ?? 0) + dPct) * 10) / 10;
            mutated = true;
          }
        }

        if (!prev.dead && t.dead) {
          row.deaths += 1;
          const cause = (t.deathCause ?? '').toLowerCase();
          if (cause.includes('pk') || cause.includes('player') || cause.includes('ผู้เล่น')) {
            row.deathsByPlayers += 1;
          }
          if (t.silver !== null && prev.silver !== null && t.silver < prev.silver) {
            row.silverLostOnDeath += prev.silver - t.silver;
          }
          mutated = true;
        }

        if (sameSession && t.loot.length > 0) {
          const lootByKey = new Map<string, FarmReportLootItem>();
          for (const existing of row.notableLoot) {
            lootByKey.set(`${existing.kind}:${existing.name.toLowerCase()}`, { ...existing });
          }
          for (const item of t.loot) {
            const kind = item.kind ?? 'item';
            const k = `${kind}:${item.name.toLowerCase()}`;
            const prevCount = prev.lootCounts.get(k)?.count ?? 0;
            const delta = item.count - prevCount;
            if (delta > 0) {
              const cur = lootByKey.get(k);
              if (cur) cur.count += delta;
              else lootByKey.set(k, { name: item.name, count: delta, kind });
              mutated = true;
            }
          }
          if (mutated) {
            row.notableLoot = sortNotableLoot(Array.from(lootByKey.values()));
          }
        }
      }

      const nextLootMap = new Map<string, { name: string; count: number; kind: 'item' | 'gear' | 'card' }>();
      for (const item of t.loot) {
        const kind = item.kind ?? 'item';
        nextLootMap.set(`${kind}:${item.name.toLowerCase()}`, {
          name: item.name,
          count: item.count,
          kind,
        });
      }

      this.trackers.set(acc.id, {
        lastAt: nowMs,
        sessionKey,
        wasOnlineInBlock: isOnline || Boolean(prev?.wasOnlineInBlock),
        silver: t.silver,
        kills: t.kills,
        dropSilver: t.dropSilver,
        dropPieces: t.dropPieces,
        expPct: curExpPct,
        dead: t.dead,
        lootCounts: nextLootMap,
      });
    }

    block.totals = computeBlockTotals(block.accounts);
    if (mutated) {
      this.dirty = true;
    }
  }

  getBlocks(profileId?: string): FarmReportBlock[] {
    const nowMs = Date.now();
    this.ensureCurrentBlock(nowMs);
    return this.blocks.map((block) => {
      const accounts = profileId
        ? block.accounts.filter((a) => a.profileId === profileId)
        : block.accounts;
      return {
        ...block,
        totals: computeBlockTotals(accounts),
        accounts: accounts.map((a) => ({
          ...a,
          notableLoot: a.notableLoot.map((l) => ({ ...l })),
        })),
      };
    });
  }

  async flush(): Promise<void> {
    if (!this.dirty || this.writing) return;
    this.writing = true;
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const payload: PersistedReportsFile = {
        version: 1,
        blocks: this.blocks,
      };
      const tmp = `${this.filePath}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
      await fs.rename(tmp, this.filePath);
      this.dirty = false;
    } finally {
      this.writing = false;
    }
  }
}
