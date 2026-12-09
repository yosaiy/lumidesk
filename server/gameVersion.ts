import type { AllowedOrigin, GameVersionInfo } from './types.ts';

interface CachedVersion {
  initialVersion: string | null;
  latest: GameVersionInfo;
  fetchedAtMs: number;
}

const cache = new Map<AllowedOrigin, CachedVersion>();
const CACHE_TTL_MS = 60_000;

export async function checkGameVersion(
  origin: AllowedOrigin,
  force = false,
): Promise<GameVersionInfo> {
  const existing = cache.get(origin);
  const now = Date.now();
  if (!force && existing && now - existing.fetchedAtMs < CACHE_TTL_MS) {
    return { ...existing.latest };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`${origin}/version.json`, {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const raw = (await res.json()) as {
      version?: unknown;
      latest?: {
        id?: unknown;
        date?: unknown;
        time?: unknown;
        title?: unknown;
      };
    };

    const version = typeof raw.version === 'string' ? raw.version : null;
    const initialVersion = existing?.initialVersion ?? version;
    const info: GameVersionInfo = {
      origin,
      version,
      latestId: typeof raw.latest?.id === 'string' ? raw.latest.id : null,
      latestDate: typeof raw.latest?.date === 'string' ? raw.latest.date : null,
      latestTime: typeof raw.latest?.time === 'string' ? raw.latest.time : null,
      latestTitle: typeof raw.latest?.title === 'string' ? raw.latest.title : null,
      checkedAt: new Date().toISOString(),
      changedSinceBoot: Boolean(initialVersion && version && initialVersion !== version),
    };

    cache.set(origin, {
      initialVersion,
      latest: info,
      fetchedAtMs: now,
    });

    return { ...info };
  } catch (err: unknown) {
    const fallback: GameVersionInfo = {
      origin,
      version: existing?.latest.version ?? null,
      latestId: existing?.latest.latestId ?? null,
      latestDate: existing?.latest.latestDate ?? null,
      latestTime: existing?.latest.latestTime ?? null,
      latestTitle: existing?.latest.latestTitle ?? null,
      checkedAt: new Date().toISOString(),
      changedSinceBoot: existing?.latest.changedSinceBoot ?? false,
      error: err instanceof Error ? err.message : 'Unable to fetch /version.json',
    };
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}
