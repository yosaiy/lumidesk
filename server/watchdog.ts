import type { SessionManager } from './browserLauncher.ts';
import type { AccountStore } from './store.ts';
import { checkGameVersion } from './gameVersion.ts';
import {
  ALLOWED_ORIGINS,
  type AllowedOrigin,
  type LaunchMode,
  type WatchdogSettings,
} from './types.ts';

interface AccountWatchState {
  wsDownSinceMs: number | null;
  reconnectAttempts: number;
  nextActionAtMs: number;
  lastGcAtMs: number;
  crashTimer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
}

const BACKOFF_SCHEDULE_MS = [15_000, 30_000, 60_000, 120_000, 240_000];
const HEAP_GC_COOLDOWN_MS = 5 * 60_000;

export class SessionWatchdog {
  private readonly store: AccountStore;
  private readonly sessions: SessionManager;
  private states = new Map<string, AccountWatchState>();
  private seenVersionByOrigin = new Map<AllowedOrigin, string>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private versionTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(store: AccountStore, sessions: SessionManager) {
    this.store = store;
    this.sessions = sessions;
  }

  private getState(accountId: string): AccountWatchState {
    let st = this.states.get(accountId);
    if (!st) {
      st = {
        wsDownSinceMs: null,
        reconnectAttempts: 0,
        nextActionAtMs: 0,
        lastGcAtMs: Date.now(),
        crashTimer: null,
        inFlight: false,
      };
      this.states.set(accountId, st);
    }
    return st;
  }

  start(): void {
    this.stopped = false;
    this.sessions.setOnUnexpectedExit((accountId, lastMode, reason) => {
      this.handleUnexpectedExit(accountId, lastMode, reason);
    });

    this.tickTimer = setInterval(() => {
      void this.tick();
    }, 10_000);
    this.tickTimer.unref();

    this.versionTimer = setInterval(() => {
      void this.checkGameUpdates();
    }, 5 * 60_000);
    this.versionTimer.unref();
  }

  stop(): void {
    this.stopped = true;
    this.sessions.setOnUnexpectedExit(null);
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.versionTimer) {
      clearInterval(this.versionTimer);
      this.versionTimer = null;
    }
    for (const st of this.states.values()) {
      if (st.crashTimer) {
        clearTimeout(st.crashTimer);
        st.crashTimer = null;
      }
    }
    this.states.clear();
  }

  private getSettings(): WatchdogSettings {
    return this.store.getWatchdogSettings();
  }

  handleUnexpectedExit(accountId: string, lastMode: LaunchMode, reason: string): void {
    if (this.stopped) return;
    const settings = this.getSettings();
    if (!settings.autoReconnectEnabled || !settings.autoReconnectOnCrash) return;

    const account = this.store.get(accountId);
    if (!account) return;

    const st = this.getState(accountId);
    if (st.reconnectAttempts >= settings.maxReconnectAttempts) {
      this.sessions.recordEvent(
        accountId,
        'warning',
        `Watchdog paused after ${st.reconnectAttempts} crash-recovery attempts.`,
      );
      return;
    }

    const delayMs =
      BACKOFF_SCHEDULE_MS[Math.min(st.reconnectAttempts, BACKOFF_SCHEDULE_MS.length - 1)];
    st.reconnectAttempts += 1;

    if (st.crashTimer) clearTimeout(st.crashTimer);
    this.sessions.recordEvent(
      accountId,
      'warning',
      `Watchdog detected unexpected exit (${reason}). Relaunching in ${Math.round(delayMs / 1000)}s (attempt ${st.reconnectAttempts}/${settings.maxReconnectAttempts})...`,
    );

    st.crashTimer = setTimeout(() => {
      st.crashTimer = null;
      if (this.stopped) return;
      const curAcc = this.store.get(accountId);
      if (!curAcc) return;
      const rt = this.sessions.getRuntime(accountId);
      if (rt.status !== 'disconnected') return;
      const modeToUse: LaunchMode = lastMode === 'clean-login' ? 'window' : lastMode;
      void this.sessions
        .launch(curAcc, this.store.getProfileDir(accountId), { launchMode: modeToUse })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.sessions.recordEvent(accountId, 'error', `Watchdog relaunch failed: ${msg}`);
        });
    }, delayMs);
    st.crashTimer.unref();
  }

  async tick(nowMs = Date.now()): Promise<void> {
    if (this.stopped) return;
    const settings = this.getSettings();
    const accounts = this.store.list();

    for (const acc of accounts) {
      const rt = this.sessions.getRuntime(acc.id);
      const st = this.getState(acc.id);

      if (rt.status !== 'active') {
        st.wsDownSinceMs = null;
        continue;
      }

      const t = rt.telemetry;

      if (t.socketConnected) {
        st.wsDownSinceMs = null;
        if (st.reconnectAttempts > 0) {
          st.reconnectAttempts = 0;
        }
      }

      if (
        settings.autoReconnectEnabled &&
        !st.inFlight &&
        t.attached &&
        !t.socketConnected &&
        t.screenState !== 'login' &&
        rt.launchMode !== 'clean-login'
      ) {
        if (st.wsDownSinceMs === null) {
          st.wsDownSinceMs = nowMs;
        } else {
          const downForMs = nowMs - st.wsDownSinceMs;
          const graceMs = settings.wsDisconnectGraceSec * 1000;
          if (downForMs >= graceMs && nowMs >= st.nextActionAtMs) {
            if (st.reconnectAttempts >= settings.maxReconnectAttempts) {
              if (st.reconnectAttempts === settings.maxReconnectAttempts) {
                st.reconnectAttempts += 1;
                this.sessions.recordEvent(
                  acc.id,
                  'warning',
                  `Watchdog reached max ${settings.maxReconnectAttempts} reconnect attempts. Manual check recommended.`,
                );
              }
            } else {
              st.inFlight = true;
              st.reconnectAttempts += 1;
              const backoffMs =
                BACKOFF_SCHEDULE_MS[Math.min(st.reconnectAttempts - 1, BACKOFF_SCHEDULE_MS.length - 1)];
              st.nextActionAtMs = nowMs + backoffMs;
              const attempt = st.reconnectAttempts;
              const launchMode = rt.launchMode ?? this.sessions.getLastLaunchMode(acc.id);

              void (async () => {
                try {
                  if (attempt === 1) {
                    this.sessions.recordEvent(
                      acc.id,
                      'warning',
                      `Watchdog: WebSocket offline for ${Math.round(downForMs / 1000)}s. Soft-reloading page (attempt 1/${settings.maxReconnectAttempts})...`,
                    );
                    await this.sessions.reloadPage(acc.id);
                  } else {
                    this.sessions.recordEvent(
                      acc.id,
                      'warning',
                      `Watchdog: WebSocket still offline. Reconnecting ${launchMode} session (attempt ${attempt}/${settings.maxReconnectAttempts})...`,
                    );
                    await this.sessions.reconnect(acc, this.store.getProfileDir(acc.id), {
                      launchMode,
                    });
                  }
                  st.wsDownSinceMs = null;
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err);
                  this.sessions.recordEvent(acc.id, 'error', `Watchdog recovery error: ${msg}`);
                } finally {
                  st.inFlight = false;
                }
              })();
            }
          }
        }
      } else if (t.screenState === 'login') {
        st.wsDownSinceMs = null;
      }

      if (settings.autoGcEnabled && t.attached && !st.inFlight) {
        const elapsedGcMs = nowMs - st.lastGcAtMs;
        const intervalDue = elapsedGcMs >= settings.autoGcIntervalMin * 60_000;
        const heapOverLimit =
          t.memoryHeapMb !== null &&
          t.memoryHeapMb >= settings.autoGcHeapThresholdMb &&
          elapsedGcMs >= HEAP_GC_COOLDOWN_MS;

        if (intervalDue || heapOverLimit) {
          st.lastGcAtMs = nowMs;
          const reason = heapOverLimit
            ? `heap ${t.memoryHeapMb?.toFixed(0)} MB >= ${settings.autoGcHeapThresholdMb} MB`
            : `scheduled ${settings.autoGcIntervalMin}m interval`;
          void this.sessions
            .collectGarbage(acc.id)
            .then((res) => {
              if (res.ok) {
                this.sessions.recordEvent(acc.id, 'info', `Memory Guard ran V8 GC (${reason}).`);
              }
            })
            .catch(() => {
              // Ignore transient CDP errors
            });
        }
      }
    }
  }

  private async checkGameUpdates(): Promise<void> {
    if (this.stopped) return;
    const settings = this.getSettings();
    if (!settings.autoReloadOnGameUpdate) return;

    const accounts = this.store.list();
    const activeOrigins = new Set<AllowedOrigin>();
    for (const acc of accounts) {
      if (this.sessions.getRuntime(acc.id).status === 'active') {
        activeOrigins.add(acc.origin);
      }
    }
    if (activeOrigins.size === 0) return;

    for (const origin of ALLOWED_ORIGINS) {
      if (!activeOrigins.has(origin)) continue;
      const info = await checkGameVersion(origin, true);
      if (!info.version) continue;
      const prev = this.seenVersionByOrigin.get(origin);
      this.seenVersionByOrigin.set(origin, info.version);
      if (!prev && !info.changedSinceBoot) continue;
      if (prev && prev === info.version) continue;

      for (const acc of accounts) {
        const rt = this.sessions.getRuntime(acc.id);
        if (acc.origin === origin && rt.status === 'active' && rt.telemetry.attached) {
          this.sessions.recordEvent(
            acc.id,
            'info',
            `Game build updated to ${info.version.slice(0, 8)}. Auto-reloading page...`,
          );
          await this.sessions.reloadPage(acc.id);
        }
      }
    }
  }
}
