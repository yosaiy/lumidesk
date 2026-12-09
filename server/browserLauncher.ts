import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { constants as fsConstants } from 'node:fs';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { CdpTelemetryObserver, type CdpCookieParam } from './cdpObserver.ts';
import { detectHeadlessShell } from './headlessShell.ts';
import { LocalProxyBridgeManager } from './proxyManager.ts';
import {
  createEmptyTelemetry,
  DEFAULT_ECO_SETTINGS,
  type AccountRecord,
  type DetectedBrowser,
  type EcoSettings,
  type EngineMemorySnapshot,
  type GameTelemetry,
  type LaunchMode,
  type ScreenshotResult,
  type SessionEvent,
  type SessionStatus,
} from './types.ts';

interface SharedEngineHost {
  process: ChildProcess;
  pid: number;
  port: number;
  browser: DetectedBrowser;
  exitResolvers: Array<() => void>;
}

interface ManagedSession {
  accountId: string;
  accountRecord: AccountRecord | null;
  profileDir: string | null;
  preferredBrowserId?: string;
  usesSharedEngine: boolean;
  standaloneProcess: ChildProcess | null;
  observer: CdpTelemetryObserver | null;
  pid: number | null;
  browserName: string | null;
  activeProxyDisplay: string | null;
  launchMode: LaunchMode | null;
  windowHidden: boolean;
  lastLaunchMode: LaunchMode;
  manualWindowOverride: boolean;
  autoSwitchedToWindowForLogin: boolean;
  autoTransitionTimer: ReturnType<typeof setTimeout> | null;
  autoCharTimer: ReturnType<typeof setTimeout> | null;
  autoCharAttempts: number;
  autoCharMissingWarned: boolean;
  transitioning: boolean;
  transitioningTo: LaunchMode | null;
  userDisconnected: boolean;
  status: SessionStatus;
  connectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastExitCode: number | null;
  telemetry: GameTelemetry;
  events: SessionEvent[];
  exitResolvers: Array<() => void>;
  pendingHandoffCookies: CdpCookieParam[];
}

const MAX_EVENTS = 30;

const BROWSER_CANDIDATES: Record<string, Array<{ id: string; name: string; paths: string[] }>> = {
  darwin: [
    {
      id: 'chrome',
      name: 'Google Chrome',
      paths: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    },
    {
      id: 'brave',
      name: 'Brave Browser',
      paths: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
    },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      paths: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
    },
    {
      id: 'chromium',
      name: 'Chromium',
      paths: ['/Applications/Chromium.app/Contents/MacOS/Chromium'],
    },
  ],
  linux: [
    {
      id: 'chrome',
      name: 'Google Chrome',
      paths: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
    },
    {
      id: 'chromium',
      name: 'Chromium',
      paths: ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
    },
    {
      id: 'brave',
      name: 'Brave Browser',
      paths: ['/usr/bin/brave-browser', '/usr/bin/brave'],
    },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      paths: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    },
  ],
  win32: [
    {
      id: 'chrome',
      name: 'Google Chrome',
      paths: [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ],
    },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      paths: [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ],
    },
    {
      id: 'brave',
      name: 'Brave Browser',
      paths: ['C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'],
    },
  ],
};

// Eco flags keep WebSockets and Auto Play timers alive while cutting background GPU/RAM.
// Intentionally omits --disable-backgrounding-occluded-windows so minimized windows pause 60 FPS painting.
const ECO_CHROME_FLAGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-sync',
  '--disable-extensions',
  '--disable-component-update',
  '--disable-background-networking',
  '--disable-default-apps',
  '--mute-audio',
  '--disable-background-timer-throttling',
  '--disable-renderer-accessibility',
  '--disable-smooth-scrolling',
  '--disk-cache-size=10485760',
  '--media-cache-size=1',
  '--disable-features=BackForwardCache,Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,HardwareMediaKeyHandling',
] as const;

const LOW_RAM_ENGINE_FLAGS = [
  '--force-device-scale-factor=1',
  '--window-size=960,640',
  '--js-flags=--max-old-space-size=320',
] as const;

const ULTRA_ECO_HEADLESS_FLAGS = [
  '--disable-gpu',
  '--disable-gpu-compositing',
  '--disable-accelerated-2d-canvas',
  '--disable-accelerated-video-decode',
  '--disable-canvas-aa',
  '--disable-2d-canvas-clip-aa',
  '--disable-dev-shm-usage',
  '--renderer-process-limit=1',
  '--force-device-scale-factor=1',
  '--disk-cache-size=4194304',
  '--js-flags=--max-old-space-size=256 --optimize-for-size',
] as const;

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function detectInstalledBrowsers(): Promise<DetectedBrowser[]> {
  const detected: DetectedBrowser[] = [];
  const envBin = process.env.LUMIDESK_BROWSER_BIN?.trim();
  if (envBin && (await isExecutable(envBin))) {
    detected.push({
      id: 'custom',
      name: 'Custom Chromium Browser',
      executablePath: envBin,
    });
  }

  const list = BROWSER_CANDIDATES[process.platform] ?? [];
  for (const candidate of list) {
    for (const candidatePath of candidate.paths) {
      if (await isExecutable(candidatePath)) {
        detected.push({
          id: candidate.id,
          name: candidate.name,
          executablePath: candidatePath,
        });
        break;
      }
    }
  }
  return detected;
}

function findFreeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      if (!address || typeof address === 'string') {
        srv.close(() => reject(new Error('Could not allocate ephemeral local port')));
        return;
      }
      const { port } = address;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function execFileAsync(cmd: string, args: string[], timeoutMs = 4000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout ?? '', stderr: stderr?.trim() ?? '' });
    });
  });
}

// Sum resident memory (RSS in MB) across a process tree on macOS/Linux.
async function measureProcessTreeRssMb(rootPid: number): Promise<{ rssMb: number | null; count: number }> {
  if (!rootPid || rootPid <= 0 || process.platform === 'win32') {
    return { rssMb: null, count: 0 };
  }
  const res = await execFileAsync('ps', ['-axo', 'pid=,ppid=,rss='], 3000);
  if (!res.ok || !res.stdout) return { rssMb: null, count: 0 };

  const childrenMap = new Map<number, number[]>();
  const rssMap = new Map<number, number>();

  for (const rawLine of res.stdout.split('\n')) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    const rssKb = Number(parts[2]);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(rssKb)) continue;
    rssMap.set(pid, rssKb);
    const list = childrenMap.get(ppid);
    if (list) list.push(pid);
    else childrenMap.set(ppid, [pid]);
  }

  if (!rssMap.has(rootPid)) return { rssMb: null, count: 0 };

  const visited = new Set<number>();
  const queue = [rootPid];
  let totalKb = 0;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    totalKb += rssMap.get(cur) ?? 0;
    const kids = childrenMap.get(cur);
    if (kids) {
      for (const k of kids) {
        if (!visited.has(k)) queue.push(k);
      }
    }
  }

  return {
    rssMb: Math.round((totalKb / 1024) * 10) / 10,
    count: visited.size,
  };
}

export function isValidLaunchMode(value: unknown): value is LaunchMode {
  return value === 'window' || value === 'headless' || value === 'clean-login';
}

const LEGACY_PROFILE_MARKERS = new Set([
  'Preferences',
  'Cookies',
  'Local Storage',
  'Network',
  'Session Storage',
  'IndexedDB',
]);

async function sanitizeProfileLocalState(profileDir: string): Promise<void> {
  const localStatePath = path.join(profileDir, 'Local State');
  try {
    const raw = await fs.readFile(localStatePath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const profileObj = parsed.profile as Record<string, unknown> | undefined;
    if (profileObj && typeof profileObj === 'object') {
      let modified = false;
      if (profileObj.last_used && profileObj.last_used !== 'Default') {
        profileObj.last_used = 'Default';
        modified = true;
      }
      if (Array.isArray(profileObj.last_active_profiles)) {
        const cleaned = profileObj.last_active_profiles.filter((p) => p === 'Default');
        if (cleaned.length !== profileObj.last_active_profiles.length) {
          profileObj.last_active_profiles = ['Default'];
          modified = true;
        }
      }
      if (modified) {
        await fs.writeFile(localStatePath, JSON.stringify(parsed), 'utf8');
      }
    }
  } catch {
    // Missing or unreadable Local State is fine; Chrome will create a clean one
  }
}

// One-time migration from legacy shared-engine layout to standalone --user-data-dir/Default.
async function ensureStandaloneProfileLayout(profileDir: string, engineDir: string): Promise<void> {
  await fs.mkdir(profileDir, { recursive: true });
  const defaultDir = path.join(profileDir, 'Default');
  let defaultExists = false;
  try {
    const stat = await fs.stat(defaultDir);
    defaultExists = stat.isDirectory();
  } catch {
    defaultExists = false;
  }

  if (defaultExists) {
    await sanitizeProfileLocalState(profileDir);
    return;
  }

  let entries: string[];
  try {
    entries = await fs.readdir(profileDir);
  } catch {
    return;
  }

  const hasLegacyProfile = entries.some((entry) => LEGACY_PROFILE_MARKERS.has(entry));
  if (!hasLegacyProfile) return;

  await fs.mkdir(defaultDir, { recursive: true });
  for (const entry of entries) {
    if (
      entry === 'Default' ||
      entry === 'Local State' ||
      entry.startsWith('Singleton') ||
      entry === 'LOCK' ||
      entry === 'RunningChromeVersion'
    ) {
      continue;
    }
    const src = path.join(profileDir, entry);
    const dst = path.join(defaultDir, entry);
    try {
      await fs.cp(src, dst, { recursive: true, force: false, errorOnExist: false });
    } catch {
      // Skip locked/transient cache files
    }
  }

  // Only carry over os_crypt (if present, e.g. on Windows) without stale profile.last_used
  const sharedLocalState = path.join(engineDir, 'Local State');
  const targetLocalState = path.join(profileDir, 'Local State');
  try {
    const raw = await fs.readFile(sharedLocalState, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.os_crypt) {
      await fs.writeFile(
        targetLocalState,
        JSON.stringify({ os_crypt: parsed.os_crypt, profile: { last_used: 'Default' } }),
        'utf8',
      );
    }
  } catch {
    // Optional
  }
}

// Wait for Chromium SingletonLock release (or remove stale lock for dead PIDs)
// to avoid races when switching between Window and Headless modes.
async function waitForProfileUnlock(profileDir: string, maxWaitMs = 3000): Promise<void> {
  const lockPath = path.join(profileDir, 'SingletonLock');
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    let target: string | null = null;
    try {
      target = await fs.readlink(lockPath);
    } catch {
      try {
        await fs.lstat(lockPath);
      } catch {
        return; // Lock is gone
      }
    }
    if (target) {
      const pidMatch = target.match(/-(\d+)$/);
      if (pidMatch) {
        const pid = Number(pidMatch[1]);
        if (Number.isFinite(pid) && pid > 0) {
          let alive = true;
          try {
            process.kill(pid, 0);
          } catch (err: unknown) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code === 'ESRCH') alive = false;
          }
          if (!alive) {
            await fs.rm(lockPath, { force: true }).catch(() => {});
            await fs.rm(path.join(profileDir, 'SingletonSocket'), { force: true }).catch(() => {});
            await fs.rm(path.join(profileDir, 'SingletonCookie'), { force: true }).catch(() => {});
            return;
          }
        }
      }
    }
    await new Promise((r) => setTimeout(r, 90));
  }
}

async function hasSavedCookiesInProfile(profileDir: string): Promise<boolean> {
  const candidates = [
    path.join(profileDir, 'Default', 'Cookies'),
    path.join(profileDir, 'Default', 'Network', 'Cookies'),
    path.join(profileDir, 'Cookies'),
  ];
  for (const file of candidates) {
    try {
      const st = await fs.stat(file);
      if (st.size > 0) return true;
    } catch {
      // Check next
    }
  }
  return false;
}

async function copyLocalStorageIfMissing(srcProfileDir: string, dstProfileDir: string): Promise<void> {
  const srcDir = path.join(srcProfileDir, 'Default', 'Local Storage');
  const dstDir = path.join(dstProfileDir, 'Default', 'Local Storage');
  try {
    await fs.access(dstDir);
    return;
  } catch {
    // Destination missing; copy from source if present
  }
  try {
    await fs.access(srcDir);
    await fs.mkdir(path.dirname(dstDir), { recursive: true });
    await fs.cp(srcDir, dstDir, { recursive: true, force: false });
  } catch {
    // Best effort
  }
}

async function extractCookiesFromChromeProfile(
  chromeExecutablePath: string,
  sourceProfileDir: string,
): Promise<CdpCookieParam[]> {
  let cdpPort: number;
  try {
    cdpPort = await findFreeLocalPort();
  } catch {
    return [];
  }

  const child = spawn(
    chromeExecutablePath,
    [
      `--user-data-dir=${sourceProfileDir}`,
      '--profile-directory=Default',
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      `--remote-debugging-port=${cdpPort}`,
      '--remote-debugging-address=127.0.0.1',
      'about:blank',
    ],
    { stdio: 'ignore', detached: false },
  );

  let ws: WebSocket | null = null;
  try {
    let wsUrl: string | null = null;
    for (let i = 0; i < 30; i++) {
      try {
        const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        if (listRes.ok) {
          const targets = (await listRes.json()) as Array<{
            type?: string;
            webSocketDebuggerUrl?: string;
          }>;
          const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (page?.webSocketDebuggerUrl) {
            wsUrl = page.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // Wait for CDP
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    if (!wsUrl) return [];

    ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 3000);
      ws!.addEventListener('open', () => {
        clearTimeout(t);
        resolve();
      }, { once: true });
      ws!.addEventListener('error', () => {
        clearTimeout(t);
        reject(new Error('ws error'));
      }, { once: true });
    });

    const rawCookies = await new Promise<Array<Record<string, unknown>>>((resolve) => {
      const t = setTimeout(() => resolve([]), 3000);
      ws!.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            id?: number;
            result?: { cookies?: Array<Record<string, unknown>> };
          };
          if (msg.id === 1) {
            clearTimeout(t);
            resolve(Array.isArray(msg.result?.cookies) ? msg.result.cookies : []);
          }
        } catch {
          // Ignore
        }
      });
      ws!.send(JSON.stringify({ id: 1, method: 'Storage.getCookies', params: {} }));
    });

    const sanitized: CdpCookieParam[] = [];
    for (const c of rawCookies) {
      if (typeof c.name !== 'string' || typeof c.value !== 'string') continue;
      sanitized.push({
        name: c.name,
        value: c.value,
        ...(typeof c.domain === 'string' ? { domain: c.domain } : {}),
        ...(typeof c.path === 'string' ? { path: c.path } : {}),
        ...(typeof c.secure === 'boolean' ? { secure: c.secure } : {}),
        ...(typeof c.httpOnly === 'boolean' ? { httpOnly: c.httpOnly } : {}),
        ...(c.sameSite === 'Strict' || c.sameSite === 'Lax' || c.sameSite === 'None'
          ? { sameSite: c.sameSite }
          : {}),
        ...(typeof c.expires === 'number' && Number.isFinite(c.expires) && c.expires > 0
          ? { expires: c.expires }
          : {}),
      });
    }
    return sanitized;
  } catch {
    return [];
  } finally {
    try {
      ws?.close();
    } catch {
      // Ignore
    }
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore
    }
    await waitForProfileUnlock(sourceProfileDir, 2000).catch(() => {});
  }
}

export class SessionManager {
  private readonly engineDir: string;
  private readonly dataDir: string;
  private sharedEngine: SharedEngineHost | null = null;
  private sessions = new Map<string, ManagedSession>();
  private standaloneRssCache = new Map<string, number>();
  private ecoSettings: EcoSettings = { ...DEFAULT_ECO_SETTINGS };
  private engineMemory: EngineMemorySnapshot = {
    sharedEnginePid: null,
    engineRssMb: null,
    engineProcessCount: 0,
    measuredAt: null,
  };
  private memPollTimer: ReturnType<typeof setInterval> | null = null;
  private onChange: () => void;
  private onUnexpectedExit: ((accountId: string, lastMode: LaunchMode, reason: string) => void) | null = null;
  private onCharacterObserved: ((accountId: string, characterName: string) => void) | null = null;
  private profileProxyResolver: ((profileId: string) => string | null) | null = null;
  private proxyBridges = new LocalProxyBridgeManager();

  constructor(engineDir: string, onChange: () => void, initialEcoSettings?: EcoSettings) {
    this.engineDir = engineDir;
    this.dataDir = path.dirname(path.resolve(engineDir));
    this.onChange = onChange;
    if (initialEcoSettings) {
      this.ecoSettings = { ...initialEcoSettings };
    }
    this.memPollTimer = setInterval(() => {
      if (!this.hasAnyActiveProcess()) return;
      void this.refreshOsMemory();
    }, 8000);
    this.memPollTimer.unref();
  }

  private hasAnyActiveProcess(): boolean {
    if (this.sharedEngine && this.sharedEngine.pid > 0) return true;
    for (const s of this.sessions.values()) {
      if (s.status === 'active' || s.status === 'connecting') return true;
    }
    return false;
  }

  getEcoSettings(): EcoSettings {
    return { ...this.ecoSettings };
  }

  async updateEcoSettings(next: EcoSettings): Promise<void> {
    this.ecoSettings = { ...next };
    const tasks: Array<Promise<void>> = [];
    for (const s of this.sessions.values()) {
      if (s.observer && s.status === 'active') {
        tasks.push(s.observer.updateEcoSettings(this.ecoSettings));
      }
    }
    await Promise.allSettled(tasks);
    this.onChange();
  }

  setApiPort(_port: number): void {
    // Retained for server bootstrap compatibility
  }

  setOnUnexpectedExit(
    cb: ((accountId: string, lastMode: LaunchMode, reason: string) => void) | null,
  ): void {
    this.onUnexpectedExit = cb;
  }

  setOnCharacterObserved(cb: ((accountId: string, characterName: string) => void) | null): void {
    this.onCharacterObserved = cb;
  }

  setProfileProxyResolver(cb: ((profileId: string) => string | null) | null): void {
    this.profileProxyResolver = cb;
  }

  async pruneProxyBridges(activeProxyUrls: Set<string>): Promise<void> {
    await this.proxyBridges.pruneUnused(activeProxyUrls);
  }

  updateAccountPreferredCharacter(accountId: string, preferredCharacter: string | null): void {
    const state = this.sessions.get(accountId);
    if (state?.accountRecord) {
      state.accountRecord = { ...state.accountRecord, preferredCharacter };
      state.autoCharAttempts = 0;
      state.autoCharMissingWarned = false;
    }
  }

  getLastLaunchMode(accountId: string): LaunchMode {
    return this.sessions.get(accountId)?.lastLaunchMode ?? 'headless';
  }

  getSharedEnginePid(): number | null {
    return this.sharedEngine?.pid ?? null;
  }

  getSharedEnginePort(): number | null {
    return this.sharedEngine?.port ?? null;
  }

  getEngineMemory(): EngineMemorySnapshot {
    return { ...this.engineMemory };
  }

  getAccountRssMb(accountId: string): number | null {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active') return null;
    if (state.usesSharedEngine) {
      const activeShared = this.countActiveSharedSessions();
      if (this.engineMemory.engineRssMb !== null && activeShared > 0) {
        return Math.round((this.engineMemory.engineRssMb / activeShared) * 10) / 10;
      }
      return null;
    }
    return this.standaloneRssCache.get(accountId) ?? null;
  }

  async refreshOsMemory(): Promise<void> {
    let changed = false;
    let totalRss = 0;
    let totalProcs = 0;
    let firstPid: number | null = null;

    if (this.sharedEngine && this.sharedEngine.pid > 0) {
      const measured = await measureProcessTreeRssMb(this.sharedEngine.pid);
      if (measured.rssMb !== null) {
        totalRss += measured.rssMb;
        totalProcs += measured.count;
        firstPid = this.sharedEngine.pid;
      }
    }

    for (const [id, state] of this.sessions.entries()) {
      if (!state.usesSharedEngine && state.status === 'active' && state.pid) {
        const measured = await measureProcessTreeRssMb(state.pid);
        if (measured.rssMb !== null) {
          totalRss += measured.rssMb;
          totalProcs += measured.count;
          if (firstPid === null) firstPid = state.pid;
          if (this.standaloneRssCache.get(id) !== measured.rssMb) {
            this.standaloneRssCache.set(id, measured.rssMb);
            changed = true;
          }
        }
      } else if (this.standaloneRssCache.has(id)) {
        this.standaloneRssCache.delete(id);
        changed = true;
      }
    }

    const nextRss = totalProcs > 0 ? Math.round(totalRss * 10) / 10 : null;
    if (
      nextRss !== this.engineMemory.engineRssMb ||
      totalProcs !== this.engineMemory.engineProcessCount ||
      firstPid !== this.engineMemory.sharedEnginePid
    ) {
      this.engineMemory = {
        sharedEnginePid: firstPid,
        engineRssMb: nextRss,
        engineProcessCount: totalProcs,
        measuredAt: totalProcs > 0 ? new Date().toISOString() : null,
      };
      changed = true;
    }

    if (changed) {
      this.onChange();
    }
  }

  private getOrCreateState(accountId: string): ManagedSession {
    let state = this.sessions.get(accountId);
    if (!state) {
      state = {
        accountId,
        accountRecord: null,
        profileDir: null,
        usesSharedEngine: false,
        standaloneProcess: null,
        observer: null,
        pid: null,
        browserName: null,
        activeProxyDisplay: null,
        launchMode: null,
        windowHidden: false,
        lastLaunchMode: 'window',
        manualWindowOverride: false,
        autoSwitchedToWindowForLogin: false,
        autoTransitionTimer: null,
        autoCharTimer: null,
        autoCharAttempts: 0,
        autoCharMissingWarned: false,
        transitioning: false,
        transitioningTo: null,
        userDisconnected: false,
        status: 'disconnected',
        connectedAt: null,
        lastDisconnectedAt: null,
        lastExitCode: null,
        telemetry: createEmptyTelemetry(),
        events: [],
        exitResolvers: [],
        pendingHandoffCookies: [],
      };
      this.sessions.set(accountId, state);
    }
    return state;
  }

  private clearAutoTransitionTimer(state: ManagedSession): void {
    if (state.autoTransitionTimer) {
      clearTimeout(state.autoTransitionTimer);
      state.autoTransitionTimer = null;
    }
    if (state.autoCharTimer) {
      clearTimeout(state.autoCharTimer);
      state.autoCharTimer = null;
    }
  }

  recordEvent(accountId: string, type: SessionEvent['type'], message: string): void {
    const state = this.getOrCreateState(accountId);
    state.events.unshift({
      id: crypto.randomUUID().slice(0, 8),
      timestamp: new Date().toISOString(),
      type,
      message,
    });
    if (state.events.length > MAX_EVENTS) {
      state.events.length = MAX_EVENTS;
    }
    this.onChange();
  }

  getRuntime(accountId: string): {
    status: SessionStatus;
    launchMode: LaunchMode | null;
    transitioningTo: LaunchMode | null;
    windowHidden: boolean;
    pid: number | null;
    browserName: string | null;
    activeProxyDisplay: string | null;
    connectedAt: string | null;
    lastDisconnectedAt: string | null;
    lastExitCode: number | null;
    telemetry: GameTelemetry;
    events: SessionEvent[];
  } {
    const state = this.sessions.get(accountId);
    if (!state) {
      return {
        status: 'disconnected',
        launchMode: null,
        transitioningTo: null,
        windowHidden: false,
        pid: null,
        browserName: null,
        activeProxyDisplay: null,
        connectedAt: null,
        lastDisconnectedAt: null,
        lastExitCode: null,
        telemetry: createEmptyTelemetry(),
        events: [],
      };
    }
    return {
      status: state.status,
      launchMode: state.launchMode,
      transitioningTo: state.transitioningTo,
      windowHidden: state.windowHidden,
      pid: state.pid,
      browserName: state.browserName,
      activeProxyDisplay: state.activeProxyDisplay,
      connectedAt: state.connectedAt,
      lastDisconnectedAt: state.lastDisconnectedAt,
      lastExitCode: state.lastExitCode,
      telemetry: { ...state.telemetry },
      events: state.events.map((e) => ({ ...e })),
    };
  }

  deleteState(accountId: string): void {
    const state = this.sessions.get(accountId);
    state?.observer?.stop();
    this.sessions.delete(accountId);
    this.onChange();
  }

  private markSessionClosed(state: ManagedSession, reason: string, exitCode: number | null = 0): void {
    this.clearAutoTransitionTimer(state);

    // During an intentional mode switch (e.g. Login Window -> Headless), silently
    // release old handles without flashing 'disconnected'/'Offline' or wiping the card!
    if (state.transitioning) {
      state.observer?.stop();
      state.observer = null;
      state.standaloneProcess = null;
      state.usesSharedEngine = false;
      state.pid = null;
      const resolvers = state.exitResolvers.splice(0);
      resolvers.forEach((r) => r());
      return;
    }

    if (state.status === 'disconnected') return;
    const wasExpected = state.userDisconnected;
    const lastMode = state.launchMode ?? state.lastLaunchMode ?? 'headless';
    state.observer?.stop();
    state.observer = null;
    state.standaloneProcess = null;
    state.usesSharedEngine = false;
    state.pid = null;
    state.activeProxyDisplay = null;
    state.launchMode = null;
    state.transitioningTo = null;
    state.windowHidden = false;
    state.status = 'disconnected';
    state.telemetry = createEmptyTelemetry();
    state.lastDisconnectedAt = new Date().toISOString();
    state.lastExitCode = exitCode;
    this.recordEvent(
      state.accountId,
      'disconnected',
      `Session closed (${reason}). Isolated profile preserved on disk.`,
    );
    const resolvers = state.exitResolvers.splice(0);
    resolvers.forEach((r) => r());

    // If the user finished signing in via Clean OAuth and closed the login window,
    // seamlessly continue into true headless mode when Auto-Headless is enabled!
    if (
      lastMode === 'clean-login' &&
      !wasExpected &&
      this.ecoSettings.autoHeadlessAfterLogin &&
      state.accountRecord &&
      state.profileDir
    ) {
      const account = state.accountRecord;
      const profileDir = state.profileDir;
      void (async () => {
        await waitForProfileUnlock(profileDir, 2500);
        if (state.status !== 'disconnected' || state.userDisconnected) return;
        if (!(await hasSavedCookiesInProfile(profileDir))) return;
        this.recordEvent(
          account.id,
          'info',
          'Clean OAuth window closed with saved session. Starting true headless mode...',
        );
        await this.launch(account, profileDir, {
          browserId: state.preferredBrowserId,
          launchMode: 'headless',
        });
      })().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.recordEvent(state.accountId, 'error', `Post-OAuth headless launch failed: ${msg}`);
      });
      return;
    }

    if (!wasExpected && this.onUnexpectedExit) {
      this.onUnexpectedExit(state.accountId, lastMode, reason);
    }
  }

  private countActiveSharedSessions(): number {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.usesSharedEngine && (s.status === 'active' || s.status === 'connecting')) {
        count += 1;
      }
    }
    return count;
  }

  private async stopSharedEngineIfIdle(): Promise<void> {
    if (!this.sharedEngine) return;
    if (this.countActiveSharedSessions() > 0) return;

    const host = this.sharedEngine;
    this.sharedEngine = null;

    const waitForExit = new Promise<void>((resolve) => {
      host.exitResolvers.push(resolve);
    });
    try {
      host.process.kill('SIGTERM');
    } catch {
      return;
    }
    await Promise.race([
      waitForExit,
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]);
    if (host.process.exitCode === null) {
      try {
        host.process.kill('SIGKILL');
      } catch {
        // Already gone
      }
    }
  }

  async launch(
    account: AccountRecord,
    profileDir: string,
    options?: {
      browserId?: string;
      launchMode?: LaunchMode;
      urlOverride?: string;
      headless?: boolean;
      manualWindow?: boolean;
    },
  ): Promise<{
    launched: boolean;
    focused?: boolean;
    pid: number | null;
    browserName: string;
    launchMode: LaunchMode;
  }> {
    const state = this.getOrCreateState(account.id);
    const requestedMode: LaunchMode =
      options?.launchMode ?? (options?.headless ? 'headless' : 'window');

    state.accountRecord = { ...account };
    state.profileDir = profileDir;
    state.userDisconnected = false;
    if (options?.browserId) {
      state.preferredBrowserId = options.browserId;
    }

    if (requestedMode === 'window') {
      state.manualWindowOverride = Boolean(options?.manualWindow);
    } else if (requestedMode === 'headless') {
      state.manualWindowOverride = false;
      state.autoSwitchedToWindowForLogin = false;
    }
    state.autoCharAttempts = 0;
    state.autoCharMissingWarned = false;

    if (state.status === 'active' && state.pid) {
      if (state.launchMode && state.launchMode !== requestedMode) {
        this.clearAutoTransitionTimer(state);
        state.transitioning = true;
        state.transitioningTo = requestedMode;
        state.status = 'connecting';
        this.recordEvent(
          account.id,
          'info',
          `Switching session mode from ${state.launchMode} to ${requestedMode}...`,
        );
        this.onChange();
        try {
          if (state.observer) {
            const exported = await state.observer.exportCookies();
            if (exported.length > 0) {
              state.pendingHandoffCookies = exported;
            }
          }
          await this.disconnect(account.id);
          await waitForProfileUnlock(profileDir, 3000);
          await waitForProfileUnlock(`${profileDir}-shell`, 3000);
        } catch (err) {
          state.transitioning = false;
          state.transitioningTo = null;
          throw err;
        }
      } else {
        const focusRes =
          state.launchMode === 'headless'
            ? { ok: true, focused: false, message: 'Session is already running in Headless mode.' }
            : await this.focus(account.id);
        return {
          launched: false,
          focused: focusRes.focused,
          pid: state.pid,
          browserName: state.browserName ?? 'Browser',
          launchMode: state.launchMode ?? requestedMode,
        };
      }
    }

    const browsers = await detectInstalledBrowsers();
    const chosen =
      (options?.browserId ? browsers.find((b) => b.id === options.browserId) : undefined) ??
      browsers[0];

    if (!chosen) {
      state.transitioning = false;
      state.transitioningTo = null;
      const msg =
        'No supported Chromium browser (Chrome, Brave, Edge, or Chromium) was found on this machine.';
      this.recordEvent(account.id, 'error', msg);
      throw new Error(msg);
    }

    await fs.mkdir(this.engineDir, { recursive: true });
    await ensureStandaloneProfileLayout(profileDir, this.engineDir);
    await waitForProfileUnlock(profileDir, 3000);

    const targetUrl = options?.urlOverride ?? account.origin;
    const allowAutoTransition = !options?.urlOverride;

    // Per-account --user-data-dir avoids SingletonLock conflicts across accounts and preserves sessions across modes.
    try {
      return await this.launchStandalone(
        account,
        profileDir,
        chosen,
        targetUrl,
        requestedMode,
        allowAutoTransition,
      );
    } finally {
      state.transitioning = false;
      state.transitioningTo = null;
      this.onChange();
    }
  }

  private handleAutoCharacterSelect(state: ManagedSession, telemetry: GameTelemetry): void {
    // Remember last-played character automatically whenever in-game
    if (
      telemetry.screenState === 'in-game' &&
      telemetry.inGame &&
      telemetry.characterName &&
      state.accountRecord
    ) {
      const charName = telemetry.characterName.trim();
      if (charName && charName !== state.accountRecord.preferredCharacter) {
        state.accountRecord = { ...state.accountRecord, preferredCharacter: charName };
        this.onCharacterObserved?.(state.accountId, charName);
      }
    }

    if (telemetry.screenState !== 'char-select') {
      if (state.autoCharTimer) {
        clearTimeout(state.autoCharTimer);
        state.autoCharTimer = null;
      }
      if (telemetry.screenState === 'in-game') {
        state.autoCharAttempts = 0;
        state.autoCharMissingWarned = false;
      }
      return;
    }

    // Only auto-select in headless mode (let user freely pick in visible window)
    if (
      !this.ecoSettings.autoSelectCharacter ||
      state.launchMode !== 'headless' ||
      state.transitioning ||
      state.status !== 'active' ||
      telemetry.bootQueue ||
      telemetry.charSelectOptions.length === 0
    ) {
      return;
    }

    if (state.autoCharAttempts >= 2 || state.autoCharTimer) {
      return;
    }

    const available = telemetry.charSelectOptions.filter((opt) => !opt.blocked);
    if (available.length === 0) return;

    const preferred = state.accountRecord?.preferredCharacter?.trim() || null;
    let targetChar: string | null = null;
    if (preferred) {
      const matched = available.find(
        (opt) => opt.name.toLowerCase() === preferred.toLowerCase(),
      );
      if (matched) {
        targetChar = matched.name;
      } else {
        if (!state.autoCharMissingWarned) {
          state.autoCharMissingWarned = true;
          this.recordEvent(
            state.accountId,
            'warning',
            `Preferred character "${preferred}" not found on Character Select. Pick a character from the dashboard.`,
          );
        }
        return;
      }
    } else if (available.length === 1) {
      targetChar = available[0].name;
    } else {
      // Multiple characters exist and no preferred character saved yet -> wait for manual pick
      return;
    }

    const delayMs = state.autoCharAttempts === 0 ? 1200 : 5000;
    const chosenName = targetChar;
    state.autoCharTimer = setTimeout(() => {
      state.autoCharTimer = null;
      if (
        state.status !== 'active' ||
        state.launchMode !== 'headless' ||
        state.transitioning ||
        !this.ecoSettings.autoSelectCharacter ||
        state.telemetry.screenState !== 'char-select' ||
        state.telemetry.bootQueue
      ) {
        return;
      }
      state.autoCharAttempts += 1;
      void this.selectCharacter(state.accountId, chosenName, true);
    }, delayMs);
    state.autoCharTimer.unref();
  }

  private handleAutoHeadlessTelemetry(state: ManagedSession, telemetry: GameTelemetry): void {
    if (!this.ecoSettings.autoHeadlessAfterLogin || state.transitioning) {
      this.clearAutoTransitionTimer(state);
      return;
    }

    const account = state.accountRecord;
    const profileDir = state.profileDir;
    if (!account || !profileDir) return;

    // Switch Window to Headless once on-origin, in-game, and WebSocket stays live for 2.5s.
    if (state.launchMode === 'window' && !state.manualWindowOverride) {
      const onGameOrigin = !telemetry.pageUrl || telemetry.pageUrl.startsWith(account.origin);
      const readyForHeadless =
        onGameOrigin &&
        telemetry.screenState === 'in-game' &&
        telemetry.inGame &&
        telemetry.socketConnected;

      if (readyForHeadless) {
        if (!state.autoTransitionTimer) {
          state.autoTransitionTimer = setTimeout(() => {
            state.autoTransitionTimer = null;
            if (
              state.status !== 'active' ||
              state.launchMode !== 'window' ||
              state.manualWindowOverride ||
              state.transitioning ||
              !this.ecoSettings.autoHeadlessAfterLogin
            ) {
              return;
            }
            const cur = state.telemetry;
            const stillOnOrigin = !cur.pageUrl || cur.pageUrl.startsWith(account.origin);
            if (
              !stillOnOrigin ||
              cur.screenState !== 'in-game' ||
              !cur.inGame ||
              !cur.socketConnected
            ) {
              return;
            }
            this.recordEvent(
              account.id,
              'info',
              'Login & WebSocket verified in-game. Smoothly switching to true headless mode...',
            );
            void this.launch(account, profileDir, {
              browserId: state.preferredBrowserId,
              launchMode: 'headless',
            }).catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              this.recordEvent(account.id, 'error', `Auto-headless switch failed: ${msg}`);
            });
          }, 2500);
          state.autoTransitionTimer.unref();
        }
      } else {
        this.clearAutoTransitionTimer(state);
      }
      return;
    }

    // Switch Headless back to a visible Window if the saved session expired.
    if (state.launchMode === 'headless' && !state.autoSwitchedToWindowForLogin) {
      if (telemetry.screenState === 'login') {
        if (!state.autoTransitionTimer) {
          state.autoTransitionTimer = setTimeout(() => {
            state.autoTransitionTimer = null;
            if (
              state.status !== 'active' ||
              state.launchMode !== 'headless' ||
              state.autoSwitchedToWindowForLogin ||
              state.transitioning ||
              !this.ecoSettings.autoHeadlessAfterLogin
            ) {
              return;
            }
            if (state.telemetry.screenState !== 'login') {
              return;
            }
            state.autoSwitchedToWindowForLogin = true;
            this.recordEvent(
              account.id,
              'info',
              'Sign-in required. Opening visible window (will auto-return to headless after login)...',
            );
            void this.launch(account, profileDir, {
              browserId: state.preferredBrowserId,
              launchMode: 'window',
              manualWindow: false,
            }).catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              this.recordEvent(account.id, 'error', `Auto-login window switch failed: ${msg}`);
            });
          }, 3000);
          state.autoTransitionTimer.unref();
        }
      } else {
        this.clearAutoTransitionTimer(state);
      }
    }
  }

  private async launchStandalone(
    account: AccountRecord,
    profileDir: string,
    chosen: DetectedBrowser,
    targetUrl: string,
    requestedMode: LaunchMode,
    allowAutoTransition = true,
  ): Promise<{
    launched: boolean;
    pid: number | null;
    browserName: string;
    launchMode: LaunchMode;
  }> {
    const state = this.getOrCreateState(account.id);
    const enableTelemetry = requestedMode !== 'clean-login';
    const cdpPort = enableTelemetry ? await findFreeLocalPort() : null;
    const rawProxyUrl = this.profileProxyResolver?.(account.profileId) ?? null;
    const resolvedProxy = await this.proxyBridges.resolveChromiumProxy(rawProxyUrl);

    const ultraEco = requestedMode === 'headless' && this.ecoSettings.ultraEcoHeadless;
    const shellInfo =
      requestedMode === 'headless' && this.ecoSettings.useHeadlessShell
        ? await detectHeadlessShell(this.dataDir)
        : null;
    const useHeadlessShell = Boolean(shellInfo?.installed && shellInfo.executablePath);
    const executablePath = useHeadlessShell ? shellInfo!.executablePath! : chosen.executablePath;
    const effectiveProfileDir = useHeadlessShell ? `${profileDir}-shell` : profileDir;

    if (useHeadlessShell) {
      await fs.mkdir(effectiveProfileDir, { recursive: true });
      await waitForProfileUnlock(effectiveProfileDir, 3000);
      await copyLocalStorageIfMissing(profileDir, effectiveProfileDir);
      if (
        state.pendingHandoffCookies.length === 0 &&
        !(await hasSavedCookiesInProfile(effectiveProfileDir)) &&
        (await hasSavedCookiesInProfile(profileDir))
      ) {
        this.recordEvent(
          account.id,
          'info',
          'Migrating saved session cookies to chrome-headless-shell (one-time)...',
        );
        const migrated = await extractCookiesFromChromeProfile(chosen.executablePath, profileDir);
        if (migrated.length > 0) {
          state.pendingHandoffCookies = migrated;
        }
      }
    }

    const seedCookies =
      cdpPort !== null && state.pendingHandoffCookies.length > 0
        ? state.pendingHandoffCookies.splice(0)
        : [];
    const initialUrl = seedCookies.length > 0 ? 'about:blank' : targetUrl;

    const args =
      requestedMode === 'clean-login'
        ? [
            `--user-data-dir=${effectiveProfileDir}`,
            '--profile-directory=Default',
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-sync',
          ]
        : [
            `--user-data-dir=${effectiveProfileDir}`,
            '--profile-directory=Default',
            ...ECO_CHROME_FLAGS,
            ...(ultraEco
              ? ULTRA_ECO_HEADLESS_FLAGS
              : this.ecoSettings.lowRamEngine
                ? LOW_RAM_ENGINE_FLAGS
                : []),
          ];

    if (resolvedProxy) {
      args.push(
        `--proxy-server=${resolvedProxy.proxyServerArg}`,
        `--proxy-bypass-list=${resolvedProxy.bypassListArg}`,
      );
    }

    if (cdpPort !== null) {
      args.push(
        `--remote-debugging-port=${cdpPort}`,
        '--remote-debugging-address=127.0.0.1',
      );
    }

    if (requestedMode === 'headless') {
      if (!useHeadlessShell) {
        args.push('--headless=new');
      }
      const winSize = ultraEco
        ? '--window-size=320,240'
        : this.ecoSettings.lowRamEngine
          ? '--window-size=480,360'
          : '--window-size=1280,800';
      args.push(winSize, initialUrl);
    } else {
      args.push('--new-window', `--app=${initialUrl}`);
    }

    const displayBrowserName = useHeadlessShell
      ? ultraEco
        ? 'Headless Shell (Ultra Eco)'
        : 'Headless Shell'
      : requestedMode === 'headless'
        ? ultraEco
          ? `${chosen.name} (Ultra Eco)`
          : `${chosen.name} (Headless)`
        : chosen.name;

    const prevTelemetry = state.transitioning ? state.telemetry : null;
    state.usesSharedEngine = false;
    state.status = 'connecting';
    state.browserName = displayBrowserName;
    state.activeProxyDisplay = resolvedProxy?.displayLabel ?? null;
    state.launchMode = requestedMode;
    state.windowHidden = requestedMode === 'headless';
    state.lastLaunchMode = requestedMode;
    state.telemetry = {
      ...createEmptyTelemetry(),
      ...(prevTelemetry
        ? {
            characterName: prevTelemetry.characterName,
            level: prevTelemetry.level,
            job: prevTelemetry.job,
            field: prevTelemetry.field,
            silver: prevTelemetry.silver,
            gold: prevTelemetry.gold,
          }
        : {}),
      cdpPort,
    };

    this.recordEvent(
      account.id,
      'info',
      resolvedProxy
        ? `Launching ${displayBrowserName} in ${requestedMode} mode via proxy ${resolvedProxy.displayLabel}${resolvedProxy.viaLocalBridge ? ' (auth bridge)' : ''}`
        : `Launching ${displayBrowserName} in ${requestedMode} mode for ${targetUrl}`,
    );

    const child = spawn(executablePath, args, {
      stdio: 'ignore',
      detached: false,
    });

    state.standaloneProcess = child;
    state.pid = child.pid ?? null;

    child.once('spawn', () => {
      state.status = 'active';
      state.pid = child.pid ?? null;
      state.transitioning = false;
      state.transitioningTo = null;
      state.connectedAt = new Date().toISOString();
      state.lastExitCode = null;
      this.recordEvent(
        account.id,
        'connected',
        `Isolated ${requestedMode} session active (${displayBrowserName}, PID ${child.pid ?? 'unknown'})`,
      );

      // On macOS, bring newly opened Window / Clean-Login browser to foreground so user sees login right away
      if (requestedMode !== 'headless' && process.platform === 'darwin' && child.pid) {
        const spawnedPid = child.pid;
        setTimeout(() => {
          if (state.standaloneProcess !== child || state.status !== 'active') return;
          void execFileAsync('osascript', [
            '-e',
            `tell application "System Events" to set frontmost of first process whose unix id is ${spawnedPid} to true`,
          ]);
        }, 600).unref();
      }

      if (cdpPort !== null) {
        const expectedOrigin = (() => {
          try {
            return new URL(targetUrl).origin;
          } catch {
            return account.origin;
          }
        })();
        const observer = new CdpTelemetryObserver({
          port: cdpPort,
          expectedOrigin,
          isHeadless: requestedMode === 'headless',
          ...(seedCookies.length > 0
            ? { seedCookies, navigateAfterAttachUrl: targetUrl }
            : {}),
          ecoSettings: this.getEcoSettings(),
          onUpdate: (telemetry) => {
            if (state.standaloneProcess === child) {
              state.telemetry = telemetry;
              this.onChange();
              if (allowAutoTransition) {
                this.handleAutoHeadlessTelemetry(state, telemetry);
              }
              this.handleAutoCharacterSelect(state, telemetry);
            }
          },
          onLog: (type, message) => {
            if (state.standaloneProcess === child) {
              this.recordEvent(account.id, type, message);
            }
          },
        });
        state.observer = observer;
        observer.start();
      }
      setTimeout(() => void this.refreshOsMemory(), 1200).unref();
    });

    child.once('error', (err) => {
      if (state.standaloneProcess === child) {
        this.recordEvent(account.id, 'error', `Failed to launch browser: ${err.message}`);
        this.markSessionClosed(state, `spawn error: ${err.message}`, -1);
      }
    });

    child.once('exit', (code, signal) => {
      if (state.standaloneProcess === child) {
        const reason = signal !== null ? `signal ${signal}` : `exit code ${code ?? 0}`;
        this.markSessionClosed(state, reason, code);
      }
    });

    await new Promise<void>((resolve) => {
      if (state.status !== 'connecting') {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, 450);
      child.once('spawn', () => {
        clearTimeout(timer);
        resolve();
      });
      child.once('error', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    return {
      launched: true,
      pid: state.pid,
      browserName: displayBrowserName,
      launchMode: requestedMode,
    };
  }

  async setWindowHidden(
    accountId: string,
    hidden: boolean,
    withBatterySaver = true,
  ): Promise<{ ok: boolean; windowHidden: boolean; batterySaverOn: boolean; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.pid) {
      return {
        ok: false,
        windowHidden: false,
        batterySaverOn: false,
        message: 'Session is not currently active.',
      };
    }
    if (state.launchMode === 'headless') {
      if (!hidden && state.accountRecord && state.profileDir) {
        await this.launch(state.accountRecord, state.profileDir, {
          browserId: state.preferredBrowserId,
          launchMode: 'window',
          manualWindow: true,
        });
        return {
          ok: true,
          windowHidden: false,
          batterySaverOn: state.telemetry.batterySaverOn,
          message: 'Switched from true headless to visible window.',
        };
      }
      return {
        ok: true,
        windowHidden: true,
        batterySaverOn: state.telemetry.batterySaverOn,
        message: 'Session is running in true headless mode (no window).',
      };
    }

    if (hidden && withBatterySaver && state.observer && state.telemetry.inGame && !state.telemetry.batterySaverOn) {
      await state.observer.enableBatterySaver();
    }

    const cdpOk = state.observer ? await state.observer.setWindowVisibility(hidden) : false;

    // On restore, bring the browser app forward on macOS (never hide the whole shared PID on hide!)
    if (!hidden && process.platform === 'darwin') {
      await execFileAsync('osascript', [
        '-e',
        `tell application "System Events" to set frontmost of first process whose unix id is ${state.pid} to true`,
      ]);
    }

    state.windowHidden = hidden;
    this.recordEvent(
      accountId,
      'info',
      hidden
        ? `Minimized window to Eco Background${state.telemetry.batterySaverOn ? ' + Battery Saver ON' : ''} (no reload).`
        : 'Restored game window to foreground without reload.',
    );

    return {
      ok: true,
      windowHidden: hidden,
      batterySaverOn: state.telemetry.batterySaverOn,
      message: cdpOk
        ? hidden
          ? 'Window minimized in Eco Background mode (GPU rendering paused, no reload).'
          : 'Game window restored.'
        : hidden
          ? 'Requested Eco Background minimize.'
          : 'Requested window restore.',
    };
  }

  async enableBatterySaver(
    accountId: string,
  ): Promise<{ ok: boolean; active: boolean; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.observer) {
      return {
        ok: false,
        active: false,
        message: 'Active CDP session is required to toggle Battery Saver.',
      };
    }
    const res = await state.observer.enableBatterySaver();
    if (res.ok && res.active) {
      this.recordEvent(accountId, 'info', 'Enabled Lumivara built-in Battery Saver.');
    }
    return res;
  }

  async controlFarmMeter(
    accountId: string,
    action: 'show' | 'toggle' | 'reset',
  ): Promise<{ ok: boolean; visible: boolean; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.observer) {
      return {
        ok: false,
        visible: false,
        message: 'Active CDP session is required to sync Farm Meter.',
      };
    }
    const res = await state.observer.controlFarmMeter(action);
    if (res.ok) {
      this.recordEvent(accountId, 'info', res.message);
    }
    return res;
  }

  async collectGarbage(accountId: string): Promise<{ ok: boolean; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.observer) {
      return { ok: false, message: 'Active CDP session is required.' };
    }
    const ok = await state.observer.collectGarbage();
    if (ok) {
      this.recordEvent(accountId, 'info', 'Triggered V8 Heap GC to free memory.');
    }
    return { ok, message: ok ? 'Memory GC completed.' : 'Could not run GC.' };
  }

  async reloadPage(accountId: string): Promise<{ ok: boolean; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.observer) {
      return {
        ok: false,
        message: 'Active CDP session is required to reload the page in place.',
      };
    }
    const ok = await state.observer.reloadPage();
    if (ok) {
      this.recordEvent(accountId, 'info', 'Reloaded game page in place via CDP.');
    }
    return {
      ok,
      message: ok ? 'Reloaded game page.' : 'Could not reload game page right now.',
    };
  }

  async selectCharacter(
    accountId: string,
    characterName?: string | null,
    isAuto = false,
  ): Promise<{ ok: boolean; selectedName: string | null; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.observer) {
      return {
        ok: false,
        selectedName: null,
        message: 'Active CDP session is required to select a character.',
      };
    }
    const res = await state.observer.selectCharacter(characterName);
    if (res.ok && res.selectedName) {
      if (state.accountRecord) {
        state.accountRecord = { ...state.accountRecord, preferredCharacter: res.selectedName };
      }
      this.onCharacterObserved?.(accountId, res.selectedName);
      this.recordEvent(
        accountId,
        'info',
        isAuto
          ? `Auto-selected character "${res.selectedName}" and entered game.`
          : `Selected character "${res.selectedName}" from dashboard and clicked Start Game.`,
      );
    } else if (!res.ok && !isAuto) {
      this.recordEvent(accountId, 'warning', `Character select failed: ${res.message}`);
    }
    return res;
  }

  async captureScreenshot(
    accountId: string,
    options?: { format?: 'jpeg' | 'png'; quality?: number },
  ): Promise<ScreenshotResult> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.observer) {
      return {
        ok: false,
        dataUrl: null,
        capturedAt: null,
        message: 'Active CDP session is required to capture a live screenshot.',
      };
    }
    const shot = await state.observer.captureScreenshot(options);
    if (!shot) {
      return {
        ok: false,
        dataUrl: null,
        capturedAt: null,
        screenState: state.telemetry.screenState,
        launchMode: state.launchMode,
        message: 'Could not capture screenshot right now (page may still be loading).',
      };
    }
    return {
      ok: true,
      dataUrl: shot.dataUrl,
      capturedAt: shot.capturedAt,
      screenState: state.telemetry.screenState,
      launchMode: state.launchMode,
    };
  }

  async focus(accountId: string): Promise<{ ok: boolean; focused: boolean; message: string }> {
    const state = this.sessions.get(accountId);
    if (!state || state.status !== 'active' || !state.pid) {
      return { ok: false, focused: false, message: 'Session is not currently active.' };
    }

    if (state.launchMode === 'headless') {
      return {
        ok: true,
        focused: false,
        message: 'Session is running in Headless mode (no window).',
      };
    }

    // Restore this specific target window via CDP first
    if (state.observer) {
      await state.observer.setWindowVisibility(false);
      state.windowHidden = false;
    }

    const pid = state.pid;
    if (process.platform === 'darwin') {
      const script = `tell application "System Events" to set frontmost of first process whose unix id is ${pid} to true`;
      const result = await execFileAsync('osascript', ['-e', script]);
      if (result.ok) {
        this.recordEvent(accountId, 'focused', `Focused window (PID ${pid}).`);
        return { ok: true, focused: true, message: 'Window focused.' };
      }
      return {
        ok: true,
        focused: false,
        message: 'Window restored; bring browser forward if macOS Accessibility is disabled.',
      };
    }

    if (process.platform === 'win32') {
      const psScript = `(New-Object -ComObject WScript.Shell).AppActivate(${pid})`;
      const result = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript]);
      return {
        ok: true,
        focused: result.ok,
        message: result.ok ? 'Window focused.' : 'Window restored.',
      };
    }

    return { ok: true, focused: true, message: 'Window restored.' };
  }

  async disconnect(accountId: string, timeoutMs = 4000): Promise<boolean> {
    const state = this.sessions.get(accountId);
    if (!state || state.status === 'disconnected') {
      return false;
    }
    if (!state.transitioning) {
      state.userDisconnected = true;
    }

    // Shared engine account: close ONLY this account's target window!
    if (state.usesSharedEngine) {
      const obs = state.observer;
      state.observer = null;
      if (obs) {
        await obs.closeTarget();
      }
      this.markSessionClosed(state, 'disconnected by user', 0);
      await this.stopSharedEngineIfIdle();
      return true;
    }

    // Standalone process: prefer graceful CDP `Browser.close` so Chromium flushes
    // SQLite Cookies / Local Storage cleanly before exiting (SIGTERM can drop new cookies!)
    const child = state.standaloneProcess;
    const obs = state.observer;
    state.observer = null;
    if (!child) {
      obs?.stop();
      this.markSessionClosed(state, 'disconnected', 0);
      return true;
    }

    const waitForExit = new Promise<void>((resolve) => {
      state.exitResolvers.push(resolve);
    });

    if (obs) {
      const closedGracefully = await obs.closeBrowser();
      if (closedGracefully) {
        await Promise.race([
          waitForExit,
          new Promise<void>((resolve) => setTimeout(resolve, Math.min(timeoutMs, 3500))),
        ]);
      }
    }

    if (state.standaloneProcess === child && child.exitCode === null) {
      try {
        child.kill('SIGTERM');
      } catch {
        this.markSessionClosed(state, 'disconnected', 0);
        return true;
      }

      await Promise.race([
        waitForExit,
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    }

    if (state.standaloneProcess === child && child.exitCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited
      }
      await Promise.race([
        waitForExit,
        new Promise<void>((resolve) => setTimeout(resolve, 1000)),
      ]);
    }

    return true;
  }

  async reconnect(
    account: AccountRecord,
    profileDir: string,
    options?: { browserId?: string; launchMode?: LaunchMode },
  ): Promise<{ launched: boolean; pid: number | null; browserName: string; launchMode: LaunchMode }> {
    const state = this.getOrCreateState(account.id);
    const modeToUse = options?.launchMode ?? state.launchMode ?? state.lastLaunchMode ?? 'window';
    if (state.status !== 'disconnected') {
      this.recordEvent(account.id, 'info', 'Reconnecting session cleanly...');
      await this.disconnect(account.id);
      await new Promise((r) => setTimeout(r, 250));
    }
    return this.launch(account, profileDir, {
      browserId: options?.browserId,
      launchMode: modeToUse,
    });
  }

  async shutdownAll(): Promise<void> {
    if (this.memPollTimer) {
      clearInterval(this.memPollTimer);
      this.memPollTimer = null;
    }
    const ids = Array.from(this.sessions.keys());
    await Promise.all(ids.map((id) => this.disconnect(id, 3000)));
    await this.stopSharedEngineIfIdle();
    await this.proxyBridges.closeAll();
  }
}
