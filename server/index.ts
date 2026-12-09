import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccountStore, isAllowedOrigin, isValidAccountId } from './store.ts';
import { SessionManager, detectInstalledBrowsers, isValidLaunchMode } from './browserLauncher.ts';
import { detectHeadlessShell, installHeadlessShell } from './headlessShell.ts';
import { evaluateTelemetryAlerts } from './cdpObserver.ts';
import { probeOrigin } from './originProbe.ts';
import { getProxyDisplayInfo, testProxyConnection } from './proxyManager.ts';
import { checkGameVersion } from './gameVersion.ts';
import { FarmReportStore } from './farmReport.ts';
import { NotificationDispatcher } from './notifications.ts';
import { SessionWatchdog } from './watchdog.ts';
import { RemoteAccessController } from './remoteAccess.ts';
import {
  ALLOWED_ORIGINS,
  type AccountWithSession,
  type AlertSettings,
  type EcoSettings,
  type EngineMemorySnapshot,
  type HealthInfo,
  type ProfileGroupSummary,
  type RemoteAccessInfo,
  type WatchdogSettings,
} from './types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

const ALLOWED_GAME_ASSET_PATH =
  /^\/ui\/(?:class-window\/char-[a-z0-9]+\.webp|mobile\/portrait-novice\.webp|profile\/(?:meter|skull)\.webp|currency\/(?:silver|gold)\.webp|party\/(?:star|swords)\.webp|daily\/crown\.webp)$/;
const gameAssetCache = new Map<string, { body: Buffer; contentType: string; cachedAt: number }>();
const GAME_ASSET_CACHE_TTL_MS = 6 * 60 * 60_000;

function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 64 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON body must be an object');
  }
  return parsed as Record<string, unknown>;
}

export interface CompanionServerHandle {
  server: http.Server;
  port: number;
  store: AccountStore;
  sessions: SessionManager;
  reports: FarmReportStore;
  notifications: NotificationDispatcher;
  watchdog: SessionWatchdog;
  remoteAccess: RemoteAccessController;
  close: () => Promise<void>;
}

export async function createCompanionServer(options?: {
  port?: number;
  dataDir?: string;
}): Promise<CompanionServerHandle> {
  const dataDir =
    options?.dataDir ??
    process.env.LUMIDESK_DATA_DIR ??
    path.join(PROJECT_ROOT, 'data');
  const port = options?.port ?? Number(process.env.LUMIDESK_PORT ?? 4177);

  const store = new AccountStore(dataDir);
  await store.init();

  const reports = new FarmReportStore(dataDir);
  await reports.init();

  const sseClients = new Map<ServerResponse, boolean>();

  const buildSnapshot = async (options?: { redactSecrets?: boolean }): Promise<{
    profiles: ProfileGroupSummary[];
    accounts: AccountWithSession[];
    engineMemory: EngineMemorySnapshot;
    ecoSettings: EcoSettings;
    alertSettings: AlertSettings;
    watchdogSettings: WatchdogSettings;
    remoteAccess: RemoteAccessInfo;
  }> => {
    const redactSecrets = Boolean(options?.redactSecrets);
    const records = store.list();
    const accounts: AccountWithSession[] = await Promise.all(
      records.map(async (record) => {
        const runtime = sessions.getRuntime(record.id);
        const profileDir = store.getProfileDir(record.id);
        const hasPersistedProfile = await store.hasPersistedProfile(record.id);
        const watchedItems = record.watchedItems ?? {};
        const telemetry = {
          ...runtime.telemetry,
          alerts: evaluateTelemetryAlerts(runtime.telemetry, watchedItems),
        };
        return {
          ...record,
          watchedItems,
          ...runtime,
          memoryRssMb: sessions.getAccountRssMb(record.id),
          telemetry,
          profileDir,
          hasPersistedProfile,
        };
      }),
    );

    const profiles: ProfileGroupSummary[] = store.listProfiles().map((p) => {
      const members = accounts.filter((a) => a.profileId === p.id);
      const activeMembers = members.filter((a) => a.status === 'active');
      const heapVals = activeMembers
        .map((a) => a.telemetry.memoryHeapMb)
        .filter((v): v is number => v !== null);
      const rssVals = activeMembers
        .map((a) => a.memoryRssMb)
        .filter((v): v is number => v !== null);
      const proxyInfo = getProxyDisplayInfo(p.proxyUrl);
      return {
        ...p,
        proxyUrl: redactSecrets ? null : (p.proxyUrl ?? null),
        proxyDisplay: proxyInfo.proxyDisplay,
        proxyConfigured: proxyInfo.proxyConfigured,
        proxyHasAuth: proxyInfo.proxyHasAuth,
        accountCount: members.length,
        activeCount: activeMembers.length,
        totalHeapMb: heapVals.length
          ? Math.round(heapVals.reduce((s, v) => s + v, 0) * 10) / 10
          : null,
        totalRssMb: rssVals.length
          ? Math.round(rssVals.reduce((s, v) => s + v, 0) * 10) / 10
          : null,
      };
    });

    return {
      profiles,
      accounts,
      engineMemory: sessions.getEngineMemory(),
      ecoSettings: store.getEcoSettings(),
      alertSettings: store.getAlertSettings(),
      watchdogSettings: store.getWatchdogSettings(),
      remoteAccess: remoteAccess.getInfo(),
    };
  };

  let broadcastScheduled = false;
  const scheduleBroadcast = () => {
    if (broadcastScheduled) return;
    broadcastScheduled = true;
    setTimeout(async () => {
      broadcastScheduled = false;
      try {
        const snapshot = await buildSnapshot();
        notifications.processAccounts(snapshot.accounts);
        if (sseClients.size > 0) {
          const fullPayload = `event: accounts\ndata: ${JSON.stringify(snapshot)}\n\n`;
          let redactedPayload: string | null = null;
          for (const [client, redact] of sseClients.entries()) {
            if (redact) {
              if (!redactedPayload) {
                const redactedSnap = {
                  ...snapshot,
                  profiles: snapshot.profiles.map((p) => ({ ...p, proxyUrl: null })),
                };
                redactedPayload = `event: accounts\ndata: ${JSON.stringify(redactedSnap)}\n\n`;
              }
              client.write(redactedPayload);
            } else {
              client.write(fullPayload);
            }
          }
        }
      } catch (err) {
        console.error('[sse] broadcast error:', err);
      }
    }, 25);
  };

  const sessions = new SessionManager(store.engineDir, scheduleBroadcast, store.getEcoSettings());
  sessions.setProfileProxyResolver((profileId) => store.getProfile(profileId)?.proxyUrl ?? null);
  const syncActiveProxyBridges = async () => {
    const activeSet = new Set(
      store
        .listProfiles()
        .map((p) => p.proxyUrl)
        .filter((v): v is string => typeof v === 'string' && v.length > 0),
    );
    await sessions.pruneProxyBridges(activeSet);
  };
  sessions.setOnCharacterObserved((accountId, characterName) => {
    void store
      .update(accountId, { preferredCharacter: characterName })
      .then(() => scheduleBroadcast())
      .catch(() => {
        // Ignore if account was removed
      });
  });
  const notifications = new NotificationDispatcher(() => store.getAlertSettings());
  const watchdog = new SessionWatchdog(store, sessions);
  watchdog.start();

  const heartbeat = setInterval(() => {
    for (const client of sseClients.keys()) {
      client.write(': ping\n\n');
    }
  }, 25000);
  heartbeat.unref();

  let reportTick = 0;
  const reportSampler = setInterval(() => {
    reportTick += 1;
    void buildSnapshot()
      .then((snap) => {
        reports.recordSample(snap.accounts);
        notifications.processAccounts(snap.accounts);
        notifications.processThreeHourReports(reports.getBlocks());
        if (reportTick % 6 === 0) {
          return reports.flush();
        }
        return undefined;
      })
      .catch((err) => {
        console.error('[reports] sample error:', err);
      });
  }, 10_000);
  reportSampler.unref();

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    isRemoteListener: boolean,
  ): Promise<void> => {
    try {
      const originHeader = req.headers.origin;
      if (originHeader && (isLocalOrigin(originHeader) || isRemoteListener)) {
        res.setHeader('Access-Control-Allow-Origin', originHeader);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const pathname = url.pathname;

      // Remote PIN auth endpoints must stay accessible before the auth gate.
      if (req.method === 'GET' && pathname === '/api/auth/status') {
        const cfg = store.getRemoteSettings();
        sendJson(res, 200, {
          isRemote: isRemoteListener,
          authenticated: !isRemoteListener || remoteAccess.isAuthenticated(req),
          readOnly: isRemoteListener && cfg.readOnly,
          hasPin: Boolean(cfg.pinHash),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const pin = typeof body.pin === 'string' ? body.pin : '';
        const result = remoteAccess.attemptLogin(req, res, pin);
        sendJson(res, result.status, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        remoteAccess.logout(res);
        sendJson(res, 200, { ok: true });
        return;
      }

      // Enforce PIN auth and optional read-only mode on the remote listener.
      if (isRemoteListener && pathname.startsWith('/api/')) {
        if (!remoteAccess.isAuthenticated(req)) {
          sendJson(res, 401, {
            error: 'Remote PIN authentication required.',
            requiresAuth: true,
          });
          return;
        }
        if (pathname === '/api/remote-access' && req.method !== 'GET') {
          sendJson(res, 403, {
            error: 'Remote access settings can only be changed from the local computer.',
          });
          return;
        }
        if (store.getRemoteSettings().readOnly && req.method !== 'GET') {
          sendJson(res, 403, {
            error: 'Remote access is in Read-Only mode.',
          });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        const redactSecrets = isRemoteListener && store.getRemoteSettings().readOnly;
        sseClients.set(res, redactSecrets);
        const snapshot = await buildSnapshot({ redactSecrets });
        res.write(`event: accounts\ndata: ${JSON.stringify(snapshot)}\n\n`);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      // Local target-binding trampoline for the shared multi-profile engine.
      if (req.method === 'GET' && pathname === '/api/bind') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(
          '<!doctype html><html><head><meta charset="utf-8"><title>LumiDesk Bind</title></head><body style="margin:0;background:#09090b;color:#a1a1aa;font:13px/1.5 -apple-system,sans-serif;display:grid;place-items:center;height:100vh"><div>Connecting isolated profile...</div></body></html>',
        );
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        const [browsers, headlessShell] = await Promise.all([
          detectInstalledBrowsers(),
          detectHeadlessShell(store.dataDir),
        ]);
        const health: HealthInfo = {
          ok: true,
          mode: 'local-companion',
          engineArchitecture: 'shared-multi-profile',
          sharedEnginePid: sessions.getSharedEnginePid(),
          platform: process.platform,
          dataDir: store.dataDir,
          browsers,
          defaultBrowser: browsers[0] ?? null,
          headlessShell,
          allowedOrigins: ALLOWED_ORIGINS,
        };
        sendJson(res, 200, health);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/engine/install-headless-shell') {
        const headlessShell = await installHeadlessShell(store.dataDir);
        sendJson(res, 200, { ok: true, headlessShell });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/origin-probe') {
        const requested = url.searchParams.get('origin') ?? ALLOWED_ORIGINS[0];
        if (!isAllowedOrigin(requested)) {
          sendJson(res, 400, { error: 'Origin is not in the Lumivara allowlist.' });
          return;
        }
        const probe = await probeOrigin(requested);
        sendJson(res, 200, probe);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/proxy/test') {
        const body = await readJsonBody(req);
        const rawProxy = typeof body.proxyUrl === 'string' ? body.proxyUrl : '';
        const requestedOrigin = isAllowedOrigin(body.origin) ? body.origin : ALLOWED_ORIGINS[0];
        const result = await testProxyConnection(rawProxy, requestedOrigin);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/game-version') {
        const requested = url.searchParams.get('origin') ?? ALLOWED_ORIGINS[0];
        if (!isAllowedOrigin(requested)) {
          sendJson(res, 400, { error: 'Origin is not in the Lumivara allowlist.' });
          return;
        }
        const force = url.searchParams.get('force') === 'true';
        const info = await checkGameVersion(requested, force);
        sendJson(res, 200, info);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/game-asset') {
        const requestedOrigin = url.searchParams.get('origin') ?? ALLOWED_ORIGINS[0];
        const assetPath = url.searchParams.get('path') ?? '';
        if (!isAllowedOrigin(requestedOrigin) || !ALLOWED_GAME_ASSET_PATH.test(assetPath)) {
          sendJson(res, 400, { error: 'Unsupported game asset path or origin.' });
          return;
        }
        const cacheKey = `${requestedOrigin}${assetPath}`;
        const cached = gameAssetCache.get(cacheKey);
        if (cached && Date.now() - cached.cachedAt < GAME_ASSET_CACHE_TTL_MS) {
          res.writeHead(200, {
            'Content-Type': cached.contentType,
            'Cache-Control': 'public, max-age=86400',
          });
          res.end(cached.body);
          return;
        }
        try {
          const upstream = await fetch(cacheKey, {
            headers: {
              'User-Agent': 'LumiDesk/0.1',
              Accept: 'image/webp,image/*,*/*;q=0.8',
            },
          });
          const ct = upstream.headers.get('content-type') ?? '';
          if (!upstream.ok || !ct.toLowerCase().startsWith('image/')) {
            sendJson(res, 502, { error: `Asset unavailable (${upstream.status}).` });
            return;
          }
          const body = Buffer.from(await upstream.arrayBuffer());
          gameAssetCache.set(cacheKey, { body, contentType: ct, cachedAt: Date.now() });
          res.writeHead(200, {
            'Content-Type': ct,
            'Cache-Control': 'public, max-age=86400',
          });
          res.end(body);
        } catch {
          sendJson(res, 502, { error: 'Failed to fetch game asset.' });
        }
        return;
      }

      if (req.method === 'GET' && pathname === '/api/reports') {
        const snap = await buildSnapshot();
        reports.recordSample(snap.accounts);
        const profileId = url.searchParams.get('profileId') ?? undefined;
        sendJson(res, 200, {
          blocks: reports.getBlocks(profileId),
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/eco-settings') {
        sendJson(res, 200, { ecoSettings: store.getEcoSettings() });
        return;
      }

      if (req.method === 'PATCH' && pathname === '/api/eco-settings') {
        const body = await readJsonBody(req);
        const updated = await store.updateEcoSettings({
          useHeadlessShell:
            typeof body.useHeadlessShell === 'boolean' ? body.useHeadlessShell : undefined,
          ultraEcoHeadless:
            typeof body.ultraEcoHeadless === 'boolean' ? body.ultraEcoHeadless : undefined,
          blockAudioAssets:
            typeof body.blockAudioAssets === 'boolean' ? body.blockAudioAssets : undefined,
          shrinkViewportOnHide:
            typeof body.shrinkViewportOnHide === 'boolean' ? body.shrinkViewportOnHide : undefined,
          autoBatterySaver:
            typeof body.autoBatterySaver === 'boolean' ? body.autoBatterySaver : undefined,
          lowRamEngine:
            typeof body.lowRamEngine === 'boolean' ? body.lowRamEngine : undefined,
          autoHeadlessAfterLogin:
            typeof body.autoHeadlessAfterLogin === 'boolean'
              ? body.autoHeadlessAfterLogin
              : undefined,
          autoSelectCharacter:
            typeof body.autoSelectCharacter === 'boolean'
              ? body.autoSelectCharacter
              : undefined,
        });
        await sessions.updateEcoSettings(updated);
        scheduleBroadcast();
        const snapshot = await buildSnapshot();
        sendJson(res, 200, snapshot);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/alert-settings') {
        sendJson(res, 200, { alertSettings: store.getAlertSettings() });
        return;
      }

      if (req.method === 'PATCH' && pathname === '/api/alert-settings') {
        const body = await readJsonBody(req);
        await store.updateAlertSettings({
          telegramEnabled:
            typeof body.telegramEnabled === 'boolean' ? body.telegramEnabled : undefined,
          telegramBotToken:
            typeof body.telegramBotToken === 'string' ? body.telegramBotToken : undefined,
          telegramChatId:
            typeof body.telegramChatId === 'string' ? body.telegramChatId : undefined,
          discordEnabled:
            typeof body.discordEnabled === 'boolean' ? body.discordEnabled : undefined,
          discordWebhookUrl:
            typeof body.discordWebhookUrl === 'string' ? body.discordWebhookUrl : undefined,
          cooldownSeconds:
            typeof body.cooldownSeconds === 'number' ? body.cooldownSeconds : undefined,
          desktopNotifications:
            typeof body.desktopNotifications === 'boolean' ? body.desktopNotifications : undefined,
          soundAlerts: typeof body.soundAlerts === 'boolean' ? body.soundAlerts : undefined,
          notifyDead: typeof body.notifyDead === 'boolean' ? body.notifyDead : undefined,
          notifyDisconnected:
            typeof body.notifyDisconnected === 'boolean' ? body.notifyDisconnected : undefined,
          notifyAutoStopped:
            typeof body.notifyAutoStopped === 'boolean' ? body.notifyAutoStopped : undefined,
          notifyLowItem: typeof body.notifyLowItem === 'boolean' ? body.notifyLowItem : undefined,
          notifyOverweight:
            typeof body.notifyOverweight === 'boolean' ? body.notifyOverweight : undefined,
          notifyRareLoot:
            typeof body.notifyRareLoot === 'boolean' ? body.notifyRareLoot : undefined,
          notifyWhisper: typeof body.notifyWhisper === 'boolean' ? body.notifyWhisper : undefined,
          notifyThreeHourReport:
            typeof body.notifyThreeHourReport === 'boolean'
              ? body.notifyThreeHourReport
              : undefined,
        });
        scheduleBroadcast();
        const snapshot = await buildSnapshot();
        sendJson(res, 200, snapshot);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/alert-settings/test') {
        const result = await notifications.sendTest();
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/watchdog-settings') {
        sendJson(res, 200, { watchdogSettings: store.getWatchdogSettings() });
        return;
      }

      if (req.method === 'PATCH' && pathname === '/api/watchdog-settings') {
        const body = await readJsonBody(req);
        await store.updateWatchdogSettings({
          autoReconnectEnabled:
            typeof body.autoReconnectEnabled === 'boolean' ? body.autoReconnectEnabled : undefined,
          autoReconnectOnCrash:
            typeof body.autoReconnectOnCrash === 'boolean' ? body.autoReconnectOnCrash : undefined,
          wsDisconnectGraceSec:
            typeof body.wsDisconnectGraceSec === 'number' ? body.wsDisconnectGraceSec : undefined,
          maxReconnectAttempts:
            typeof body.maxReconnectAttempts === 'number' ? body.maxReconnectAttempts : undefined,
          autoReloadOnGameUpdate:
            typeof body.autoReloadOnGameUpdate === 'boolean'
              ? body.autoReloadOnGameUpdate
              : undefined,
          autoGcEnabled: typeof body.autoGcEnabled === 'boolean' ? body.autoGcEnabled : undefined,
          autoGcIntervalMin:
            typeof body.autoGcIntervalMin === 'number' ? body.autoGcIntervalMin : undefined,
          autoGcHeapThresholdMb:
            typeof body.autoGcHeapThresholdMb === 'number'
              ? body.autoGcHeapThresholdMb
              : undefined,
        });
        scheduleBroadcast();
        const snapshot = await buildSnapshot();
        sendJson(res, 200, snapshot);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/remote-access') {
        sendJson(res, 200, { remoteAccess: remoteAccess.getInfo() });
        return;
      }

      if (req.method === 'PATCH' && pathname === '/api/remote-access') {
        const body = await readJsonBody(req);
        await store.updateRemoteSettings({
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          port: typeof body.port === 'number' ? body.port : undefined,
          readOnly: typeof body.readOnly === 'boolean' ? body.readOnly : undefined,
          pin: typeof body.pin === 'string' ? body.pin : undefined,
          rotateSecret: Boolean(body.rotateSecret),
        });
        await remoteAccess.syncListener();
        scheduleBroadcast();
        const snapshot = await buildSnapshot();
        sendJson(res, 200, snapshot);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/profiles') {
        const snapshot = await buildSnapshot({
          redactSecrets: isRemoteListener && store.getRemoteSettings().readOnly,
        });
        sendJson(res, 200, snapshot);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/profiles') {
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name : '';
        const proxyUrl = typeof body.proxyUrl === 'string' ? body.proxyUrl : null;
        const rawAccounts = Array.isArray(body.accounts) ? body.accounts : [];
        const initialAccounts = rawAccounts
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            name: typeof item.name === 'string' ? item.name : '',
            origin: isAllowedOrigin(item.origin) ? item.origin : ALLOWED_ORIGINS[0],
          }))
          .filter((item) => item.name.trim().length > 0);

        const created = await store.createProfile(name, initialAccounts, proxyUrl);
        for (const acc of created.accounts) {
          sessions.recordEvent(
            acc.id,
            'info',
            `Created inside profile "${created.profile.name}" with isolated storage.`,
          );
        }
        scheduleBroadcast();
        const snapshot = await buildSnapshot();
        sendJson(res, 201, {
          profile: snapshot.profiles.find((p) => p.id === created.profile.id),
          createdAccountIds: created.accounts.map((a) => a.id),
          ...snapshot,
        });
        return;
      }

      const profileMatch = pathname.match(/^\/api\/profiles\/([a-z0-9-]+)(?:\/([a-z-]+))?$/);
      if (profileMatch) {
        const [, profileId, action] = profileMatch;
        if (!isValidAccountId(profileId)) {
          sendJson(res, 400, { error: 'Invalid profile ID.' });
          return;
        }
        const profile = store.getProfile(profileId);
        if (!profile) {
          sendJson(res, 404, { error: 'Profile not found.' });
          return;
        }

        if (!action && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const patch: { name?: string; proxyUrl?: string | null } = {};
          if (typeof body.name === 'string') patch.name = body.name;
          if (body.proxyUrl !== undefined) {
            patch.proxyUrl = typeof body.proxyUrl === 'string' ? body.proxyUrl : null;
          }
          await store.updateProfile(profileId, patch);
          await syncActiveProxyBridges();
          scheduleBroadcast();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, {
            profile: snapshot.profiles.find((p) => p.id === profileId),
            ...snapshot,
          });
          return;
        }

        if (!action && req.method === 'DELETE') {
          const purgeStorage = url.searchParams.get('purgeProfile') !== 'false';
          const members = store.listByProfile(profileId);
          for (const member of members) {
            await sessions.disconnect(member.id);
          }
          if (members.length > 0) {
            await new Promise((r) => setTimeout(r, 250));
          }
          const deletedIds = await store.removeProfile(profileId, purgeStorage);
          for (const accId of deletedIds) {
            sessions.deleteState(accId);
          }
          await syncActiveProxyBridges();
          scheduleBroadcast();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, {
            deleted: true,
            profileId,
            deletedAccountIds: deletedIds,
            purgedStorage: purgeStorage,
            ...snapshot,
          });
          return;
        }

        const members = store.listByProfile(profileId);

        if (action === 'launch-all' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const browserId = typeof body.browserId === 'string' ? body.browserId : undefined;
          const explicitMode = isValidLaunchMode(body.launchMode) ? body.launchMode : undefined;
          const autoHeadless = store.getEcoSettings().autoHeadlessAfterLogin;
          const launchedIds: string[] = [];
          for (let i = 0; i < members.length; i++) {
            const acc = members[i];
            if (sessions.getRuntime(acc.id).status !== 'active') {
              const hasSaved = await store.hasPersistedProfile(acc.id);
              const launchMode =
                explicitMode ?? (autoHeadless && hasSaved ? 'headless' : 'window');
              await sessions.launch(acc, store.getProfileDir(acc.id), {
                browserId,
                launchMode,
              });
              launchedIds.push(acc.id);
              if (i < members.length - 1) {
                await new Promise((r) => setTimeout(r, 1200));
              }
            }
          }
          void sessions.refreshOsMemory();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, { launchedIds, ...snapshot });
          return;
        }

        if (action === 'headless-all' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const browserId = typeof body.browserId === 'string' ? body.browserId : undefined;
          for (const acc of members) {
            const rt = sessions.getRuntime(acc.id);
            if (rt.status === 'active' && rt.launchMode !== 'headless') {
              await sessions.launch(acc, store.getProfileDir(acc.id), {
                browserId,
                launchMode: 'headless',
              });
            }
          }
          void sessions.refreshOsMemory();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }

        if (action === 'hide-all' && req.method === 'POST') {
          for (const acc of members) {
            if (sessions.getRuntime(acc.id).status === 'active') {
              await sessions.setWindowHidden(acc.id, true, true);
            }
          }
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }

        if (action === 'show-all' && req.method === 'POST') {
          for (const acc of members) {
            if (sessions.getRuntime(acc.id).status === 'active') {
              await sessions.setWindowHidden(acc.id, false, false);
            }
          }
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }

        if (action === 'battery-saver-all' && req.method === 'POST') {
          for (const acc of members) {
            if (sessions.getRuntime(acc.id).status === 'active') {
              await sessions.enableBatterySaver(acc.id);
            }
          }
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }

        if (action === 'gc-all' && req.method === 'POST') {
          for (const acc of members) {
            if (sessions.getRuntime(acc.id).status === 'active') {
              await sessions.collectGarbage(acc.id);
            }
          }
          await sessions.refreshOsMemory();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }

        if (action === 'disconnect-all' && req.method === 'POST') {
          for (const acc of members) {
            await sessions.disconnect(acc.id);
          }
          await sessions.refreshOsMemory();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }

        if (action === 'reconnect-all' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const browserId = typeof body.browserId === 'string' ? body.browserId : undefined;
          const activeMembers = members.filter(
            (acc) => sessions.getRuntime(acc.id).status !== 'disconnected',
          );
          for (let i = 0; i < activeMembers.length; i++) {
            const acc = activeMembers[i];
            await sessions.reconnect(acc, store.getProfileDir(acc.id), { browserId });
            if (i < activeMembers.length - 1) {
              await new Promise((r) => setTimeout(r, 800));
            }
          }
          await sessions.refreshOsMemory();
          const snapshot = await buildSnapshot();
          sendJson(res, 200, snapshot);
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/accounts') {
        const snapshot = await buildSnapshot({
          redactSecrets: isRemoteListener && store.getRemoteSettings().readOnly,
        });
        sendJson(res, 200, snapshot);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/accounts') {
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name : '';
        const origin = isAllowedOrigin(body.origin) ? body.origin : ALLOWED_ORIGINS[0];
        const profileId =
          typeof body.profileId === 'string' && isValidAccountId(body.profileId)
            ? body.profileId
            : undefined;
        const created = await store.create(name, origin, profileId);
        sessions.recordEvent(
          created.id,
          'info',
          `Account "${created.name}" created with isolated profile directory.`,
        );
        const snapshot = await buildSnapshot();
        sendJson(res, 201, {
          account: snapshot.accounts.find((a) => a.id === created.id),
          ...snapshot,
        });
        return;
      }

      const accountMatch = pathname.match(/^\/api\/accounts\/([a-z0-9-]+)(?:\/([a-z-]+))?$/);
      if (accountMatch) {
        const [, id, action] = accountMatch;
        if (!isValidAccountId(id)) {
          sendJson(res, 400, { error: 'Invalid account ID.' });
          return;
        }

        const account = store.get(id);
        if (!account) {
          sendJson(res, 404, { error: 'Account not found.' });
          return;
        }

        if (!action && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const patch: {
            name?: string;
            origin?: (typeof ALLOWED_ORIGINS)[number];
            preferredCharacter?: string | null;
          } = {};
          if (typeof body.name === 'string') patch.name = body.name;
          if (body.origin !== undefined) {
            if (!isAllowedOrigin(body.origin)) {
              sendJson(res, 400, { error: 'Unsupported target origin.' });
              return;
            }
            patch.origin = body.origin;
          }
          if (body.preferredCharacter !== undefined) {
            patch.preferredCharacter =
              typeof body.preferredCharacter === 'string' ? body.preferredCharacter : null;
          }
          const updated = await store.update(id, patch);
          if (patch.preferredCharacter !== undefined) {
            sessions.updateAccountPreferredCharacter(id, updated.preferredCharacter ?? null);
          }
          sessions.recordEvent(
            id,
            'info',
            `Updated account settings (name: "${updated.name}", origin: ${updated.origin}${
              updated.preferredCharacter ? `, auto-char: ${updated.preferredCharacter}` : ''
            }).`,
          );
          scheduleBroadcast();
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, 200, { account: snapshot });
          return;
        }

        if (!action && req.method === 'DELETE') {
          const purgeProfile = url.searchParams.get('purgeProfile') !== 'false';
          const profileDir = store.getProfileDir(id);
          const wasRunning = await sessions.disconnect(id);
          if (wasRunning) {
            await new Promise((r) => setTimeout(r, 250));
          }
          await store.remove(id, purgeProfile);
          sessions.deleteState(id);
          const profileStillExists = await store.profileExists(id);
          sendJson(res, 200, {
            deleted: true,
            id,
            purgedProfile: purgeProfile,
            profileDir,
            profileDeleted: !profileStillExists,
          });
          return;
        }

        if (action === 'launch' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const browserId = typeof body.browserId === 'string' ? body.browserId : undefined;
          const hasSaved = await store.hasPersistedProfile(id);
          const autoHeadless = store.getEcoSettings().autoHeadlessAfterLogin;
          const launchMode = isValidLaunchMode(body.launchMode)
            ? body.launchMode
            : autoHeadless && hasSaved
              ? 'headless'
              : 'window';
          const manualWindow = typeof body.manualWindow === 'boolean' ? body.manualWindow : undefined;
          const result = await sessions.launch(account, store.getProfileDir(id), {
            browserId,
            launchMode,
            manualWindow,
          });
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, 200, { ...result, account: snapshot });
          return;
        }

        if (action === 'focus' && req.method === 'POST') {
          const result = await sessions.focus(id);
          sendJson(res, result.ok ? 200 : 409, result);
          return;
        }

        if (action === 'visibility' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const hidden = Boolean(body.hidden);
          const withBatterySaver = body.withBatterySaver !== false;
          const result = await sessions.setWindowHidden(id, hidden, withBatterySaver);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, result.ok ? 200 : 409, { ...result, account: snapshot });
          return;
        }

        if (action === 'battery-saver' && req.method === 'POST') {
          const result = await sessions.enableBatterySaver(id);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, result.ok ? 200 : 409, { ...result, account: snapshot });
          return;
        }

        if (action === 'farm-meter' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const fmAction =
            body.action === 'reset' || body.action === 'toggle' ? body.action : 'show';
          const result = await sessions.controlFarmMeter(id, fmAction);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, result.ok ? 200 : 409, { ...result, account: snapshot });
          return;
        }

        if (action === 'gc' && req.method === 'POST') {
          const result = await sessions.collectGarbage(id);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, result.ok ? 200 : 409, { ...result, account: snapshot });
          return;
        }

        if (action === 'reload-page' && req.method === 'POST') {
          const result = await sessions.reloadPage(id);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, result.ok ? 200 : 409, { ...result, account: snapshot });
          return;
        }

        if (action === 'disconnect' && req.method === 'POST') {
          const stopped = await sessions.disconnect(id);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, 200, { disconnected: stopped, account: snapshot });
          return;
        }

        if (action === 'reconnect' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const browserId = typeof body.browserId === 'string' ? body.browserId : undefined;
          const launchMode = isValidLaunchMode(body.launchMode) ? body.launchMode : undefined;
          const result = await sessions.reconnect(account, store.getProfileDir(id), {
            browserId,
            launchMode,
          });
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, 200, { ...result, account: snapshot });
          return;
        }

        if (action === 'clear-session' && req.method === 'POST') {
          await sessions.disconnect(id);
          await store.clearProfile(id);
          sessions.recordEvent(
            id,
            'warning',
            'Cleared isolated browser profile cookies and local storage.',
          );
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, 200, { cleared: true, account: snapshot });
          return;
        }

        if (action === 'select-character' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const characterName =
            typeof body.characterName === 'string' && body.characterName.trim()
              ? body.characterName.trim()
              : undefined;
          const result = await sessions.selectCharacter(id, characterName, false);
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, result.ok ? 200 : 409, { ...result, account: snapshot });
          return;
        }

        if (action === 'screenshot' && req.method === 'GET') {
          const format = url.searchParams.get('format') === 'png' ? 'png' : 'jpeg';
          const qualityParam = Number(url.searchParams.get('quality') ?? '65');
          const quality = Number.isFinite(qualityParam) ? qualityParam : 65;
          const result = await sessions.captureScreenshot(id, { format, quality });
          sendJson(res, result.ok ? 200 : 409, result);
          return;
        }

        if (action === 'item-watch' && req.method === 'PUT') {
          const body = await readJsonBody(req);
          const itemName = typeof body.itemName === 'string' ? body.itemName : '';
          const minCount =
            body.minCount === null || body.minCount === undefined
              ? null
              : Number(body.minCount);
          await store.setWatchedItem(id, itemName, minCount);
          scheduleBroadcast();
          const snapshot = (await buildSnapshot()).accounts.find((a) => a.id === id);
          sendJson(res, 200, { account: snapshot });
          return;
        }
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      if (req.method === 'GET') {
        const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const candidate = path.resolve(DIST_DIR, safeRel);
        if (candidate.startsWith(DIST_DIR + path.sep) || candidate === path.join(DIST_DIR, 'index.html')) {
          try {
            const stat = await fs.stat(candidate);
            if (stat.isFile()) {
              const ext = path.extname(candidate);
              const content = await fs.readFile(candidate);
              res.writeHead(200, {
                'Content-Type': STATIC_MIME[ext] ?? 'application/octet-stream',
              });
              res.end(content);
              return;
            }
          } catch {
            // Fall through to SPA index.html
          }
        }
        try {
          const indexHtml = await fs.readFile(path.join(DIST_DIR, 'index.html'));
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(indexHtml);
          return;
        } catch {
          sendJson(res, 200, {
            service: 'LumiDesk Local Session Companion',
            hint: 'Run "npm run dev" for Vite UI or "npm run build && npm start" for production.',
          });
          return;
        }
      }

      sendJson(res, 405, { error: 'Method not allowed' });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 400, { error: message });
    }
  };

  const remoteAccess = new RemoteAccessController(store, (req, res, isRemote) => {
    void handleRequest(req, res, isRemote);
  });

  const server = http.createServer((req, res) => {
    void handleRequest(req, res, false);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  sessions.setApiPort(actualPort);

  await remoteAccess.syncListener();

  const close = async () => {
    clearInterval(heartbeat);
    clearInterval(reportSampler);
    watchdog.stop();
    try {
      const snap = await buildSnapshot();
      reports.recordSample(snap.accounts);
      await reports.flush();
    } catch {
      // Best effort flush on shutdown
    }
    for (const client of sseClients.keys()) {
      client.end();
    }
    sseClients.clear();
    await remoteAccess.stop();
    await sessions.shutdownAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return {
    server,
    port: actualPort,
    store,
    sessions,
    reports,
    notifications,
    watchdog,
    remoteAccess,
    close,
  };
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  createCompanionServer()
    .then(({ port, store }) => {
      console.log(`[lumidesk-api] Listening on http://127.0.0.1:${port}`);
      console.log(`[lumidesk-api] Data directory: ${store.dataDir}`);
    })
    .catch((err) => {
      console.error('[lumidesk-api] Startup failed:', err);
      process.exit(1);
    });
}
