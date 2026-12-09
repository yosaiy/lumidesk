import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sessionClient } from '../api/sessionClient.ts';
import {
  ALLOWED_ORIGINS,
  createEmptyTelemetry,
  DEFAULT_ALERT_SETTINGS,
  DEFAULT_ECO_SETTINGS,
  DEFAULT_WATCHDOG_SETTINGS,
  type AccountWithSession,
  type AlertSettings,
  type AllowedOrigin,
  type DashboardSnapshot,
  type EcoSettings,
  type EngineMemorySnapshot,
  type GameVersionInfo,
  type HealthInfo,
  type LaunchMode,
  type ProfileGroupSummary,
  type ProxyTestResult,
  type RemoteAccessInfo,
  type SessionEvent,
  type WatchdogSettings,
} from '../types.ts';

function playAlertChime(): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const beep = (start: number, freq: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    };
    beep(now, 880);
    beep(now + 0.2, 1174.66);
    setTimeout(() => void ctx.close().catch(() => {}), 600);
  } catch {
    // Ignore autoplay/audio restrictions
  }
}

const STORAGE_SELECTED_ACCOUNT = 'lumidesk:selectedAccountId';
const STORAGE_SELECTED_PROFILE = 'lumidesk:selectedProfileId';
const STORAGE_FALLBACK_ACCOUNTS = 'lumidesk:fallbackAccounts';
const STORAGE_BROWSER_KEY = 'lumidesk:selectedBrowserId';

const DEFAULT_FALLBACK_PROFILE: ProfileGroupSummary = {
  id: 'prof-default',
  name: 'Main Squad',
  proxyUrl: null,
  proxyDisplay: null,
  proxyConfigured: false,
  proxyHasAuth: false,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  accountCount: 0,
  activeCount: 0,
  totalHeapMb: null,
  totalRssMb: null,
};

function loadFallbackAccounts(): AccountWithSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_FALLBACK_ACCOUNTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AccountWithSession[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((a) => ({
      ...a,
      profileId: a.profileId || 'prof-default',
      watchedItems: a.watchedItems ?? {},
      status: 'disconnected',
      launchMode: null,
      windowHidden: false,
      pid: null,
      connectedAt: null,
      memoryRssMb: null,
      telemetry: createEmptyTelemetry(),
    }));
  } catch {
    return [];
  }
}

function saveFallbackAccounts(accounts: AccountWithSession[]): void {
  try {
    localStorage.setItem(STORAGE_FALLBACK_ACCOUNTS, JSON.stringify(accounts));
  } catch {
    // Ignore quota errors
  }
}

function makeEvent(type: SessionEvent['type'], message: string): SessionEvent {
  return {
    id: Math.random().toString(36).slice(2, 10),
    timestamp: new Date().toISOString(),
    type,
    message,
  };
}

export function useAccounts() {
  const [mode, setMode] = useState<'loading' | 'companion' | 'pure-web'>('loading');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [gameVersion, setGameVersion] = useState<GameVersionInfo | null>(null);
  const [profiles, setProfiles] = useState<ProfileGroupSummary[]>([]);
  const [accounts, setAccounts] = useState<AccountWithSession[]>([]);
  const [engineMemory, setEngineMemory] = useState<EngineMemorySnapshot>({
    sharedEnginePid: null,
    engineRssMb: null,
    engineProcessCount: 0,
    measuredAt: null,
  });
  const [ecoSettings, setEcoSettings] = useState<EcoSettings>({ ...DEFAULT_ECO_SETTINGS });
  const [alertSettings, setAlertSettings] = useState<AlertSettings>({ ...DEFAULT_ALERT_SETTINGS });
  const [watchdogSettings, setWatchdogSettings] = useState<WatchdogSettings>({
    ...DEFAULT_WATCHDOG_SETTINGS,
  });
  const [remoteAccess, setRemoteAccess] = useState<RemoteAccessInfo>({
    enabled: false,
    listening: false,
    port: 4178,
    readOnly: false,
    hasPin: false,
    urls: [],
    error: null,
  });
  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    isRemote: boolean;
    authenticated: boolean;
    readOnly: boolean;
  }>({
    checked: false,
    isRemote: false,
    authenticated: true,
    readOnly: false,
  });
  const [bootNonce, setBootNonce] = useState(0);

  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_SELECTED_PROFILE);
    } catch {
      return null;
    }
  });
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_SELECTED_ACCOUNT);
    } catch {
      return null;
    }
  });
  const [selectedBrowserId, setSelectedBrowserId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_BROWSER_KEY) ?? '';
    } catch {
      return '';
    }
  });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [installingShell, setInstallingShell] = useState(false);

  const popupHandles = useRef<Map<string, Window>>(new Map());
  const pendingHiddenSnapshot = useRef<DashboardSnapshot | null>(null);
  const seenBrowserAlerts = useRef<Map<string, number>>(new Map());
  const alertSettingsRef = useRef<AlertSettings>(alertSettings);
  alertSettingsRef.current = alertSettings;

  const notifyLocalAlerts = useCallback((nextAccounts: AccountWithSession[], nextSettings?: AlertSettings) => {
    const cfg = nextSettings ?? alertSettingsRef.current;
    if (!cfg.desktopNotifications && !cfg.soundAlerts) return;
    const now = Date.now();
    const cooldownMs = Math.max(15, cfg.cooldownSeconds) * 1000;
    let shouldChime = false;

    for (const acc of nextAccounts) {
      if (acc.status !== 'active') continue;
      for (const al of acc.telemetry.alerts) {
        const key = `${acc.id}:${al.id}`;
        const last = seenBrowserAlerts.current.get(key) ?? 0;
        if (now - last < cooldownMs) continue;
        seenBrowserAlerts.current.set(key, now);
        shouldChime = true;
        if (
          cfg.desktopNotifications &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          const title = acc.telemetry.characterName
            ? `LumiDesk: ${acc.name} (${acc.telemetry.characterName})`
            : `LumiDesk: ${acc.name}`;
          try {
            new Notification(title, { body: al.message, tag: key });
          } catch {
            // Ignore browser Notification failures
          }
        }
      }
    }

    if (shouldChime && cfg.soundAlerts) {
      playAlertChime();
    }
  }, []);

  const applySnapshot = useCallback((snap: DashboardSnapshot) => {
    if (Array.isArray(snap.profiles)) setProfiles(snap.profiles);
    if (Array.isArray(snap.accounts)) setAccounts(snap.accounts);
    if (snap.engineMemory) setEngineMemory(snap.engineMemory);
    if (snap.ecoSettings) setEcoSettings(snap.ecoSettings);
    if (snap.alertSettings) setAlertSettings(snap.alertSettings);
    if (snap.watchdogSettings) setWatchdogSettings(snap.watchdogSettings);
    if (snap.remoteAccess) setRemoteAccess(snap.remoteAccess);
  }, []);

  const persistSelectedProfile = useCallback((id: string | null) => {
    setSelectedProfileId(id);
    try {
      if (id) localStorage.setItem(STORAGE_SELECTED_PROFILE, id);
      else localStorage.removeItem(STORAGE_SELECTED_PROFILE);
    } catch {
      // Ignore
    }
  }, []);

  const persistSelectedAccount = useCallback((id: string | null) => {
    setSelectedAccountId(id);
    try {
      if (id) localStorage.setItem(STORAGE_SELECTED_ACCOUNT, id);
      else localStorage.removeItem(STORAGE_SELECTED_ACCOUNT);
    } catch {
      // Ignore
    }
  }, []);

  const updateBrowserId = useCallback((browserId: string) => {
    setSelectedBrowserId(browserId);
    try {
      localStorage.setItem(STORAGE_BROWSER_KEY, browserId);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    let eventSource: EventSource | null = null;

    async function boot() {
      try {
        try {
          const auth = await sessionClient.getAuthStatus();
          if (!active) return;
          setAuthStatus({
            checked: true,
            isRemote: auth.isRemote,
            authenticated: auth.authenticated,
            readOnly: auth.readOnly,
          });
          if (auth.isRemote && !auth.authenticated) {
            setMode('companion');
            return;
          }
        } catch {
          // Pure-web fallback or older server without /api/auth/status
          if (active) {
            setAuthStatus({ checked: true, isRemote: false, authenticated: true, readOnly: false });
          }
        }

        const healthData = await sessionClient.health();
        if (!active) return;
        setHealth(healthData);
        setMode('companion');

        if (healthData.defaultBrowser) {
          setSelectedBrowserId((prev) =>
            prev && healthData.browsers.some((b) => b.id === prev)
              ? prev
              : healthData.defaultBrowser!.id,
          );
        }

        const initial = await sessionClient.listAccounts();
        if (!active) return;
        applySnapshot(initial);

        sessionClient
          .gameVersion(ALLOWED_ORIGINS[0])
          .then((v) => {
            if (active) setGameVersion(v);
          })
          .catch(() => {});

        eventSource = new EventSource('/api/events', { withCredentials: true });
        eventSource.addEventListener('accounts', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as DashboardSnapshot;
            notifyLocalAlerts(payload.accounts, payload.alertSettings);
            if (document.hidden) {
              // Defer React re-renders while LumiDesk tab is in the background
              pendingHiddenSnapshot.current = payload;
            } else {
              pendingHiddenSnapshot.current = null;
              applySnapshot(payload);
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
      } catch {
        if (!active) return;
        setAuthStatus({ checked: true, isRemote: false, authenticated: true, readOnly: false });
        setMode('pure-web');
        setHealth(null);
        const fallback = loadFallbackAccounts();
        setAccounts(fallback);
        setProfiles([
          {
            ...DEFAULT_FALLBACK_PROFILE,
            accountCount: fallback.length,
            activeCount: 0,
          },
        ]);
      }
    }

    const onVisibilityChange = () => {
      if (!document.hidden && pendingHiddenSnapshot.current) {
        const latest = pendingHiddenSnapshot.current;
        pendingHiddenSnapshot.current = null;
        applySnapshot(latest);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    boot();

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      eventSource?.close();
    };
  }, [applySnapshot, notifyLocalAlerts, bootNonce]);

  useEffect(() => {
    if (profiles.length === 0) return;
    if (!selectedProfileId || !profiles.some((p) => p.id === selectedProfileId)) {
      persistSelectedProfile(profiles[0].id);
    }
  }, [profiles, selectedProfileId, persistSelectedProfile]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === selectedProfileId) ?? profiles[0] ?? null,
    [profiles, selectedProfileId],
  );

  const profileAccounts = useMemo(
    () =>
      activeProfile
        ? accounts.filter((a) => a.profileId === activeProfile.id)
        : accounts,
    [accounts, activeProfile],
  );

  useEffect(() => {
    if (profileAccounts.length === 0) {
      if (selectedAccountId !== null) persistSelectedAccount(null);
      return;
    }
    if (!selectedAccountId || !profileAccounts.some((a) => a.id === selectedAccountId)) {
      persistSelectedAccount(profileAccounts[0].id);
    }
  }, [profileAccounts, selectedAccountId, persistSelectedAccount]);

  useEffect(() => {
    if (mode !== 'pure-web') return;
    const interval = window.setInterval(() => {
      let changed = false;
      const closedIds = new Set<string>();
      for (const [id, win] of popupHandles.current.entries()) {
        if (win.closed) {
          popupHandles.current.delete(id);
          closedIds.add(id);
          changed = true;
        }
      }
      if (changed) {
        setAccounts((prev) => {
          const next = prev.map((a) =>
            closedIds.has(a.id)
              ? {
                  ...a,
                  status: 'disconnected' as const,
                  lastDisconnectedAt: new Date().toISOString(),
                  events: [
                    makeEvent('disconnected', 'Browser popup window was closed.'),
                    ...a.events,
                  ].slice(0, 20),
                }
              : a,
          );
          saveFallbackAccounts(next);
          return next;
        });
      }
    }, 1500);
    return () => window.clearInterval(interval);
  }, [mode]);

  const createProfileWithAccounts = useCallback(
    async (
      profileName: string,
      accountSpecs: Array<{ name: string; origin: AllowedOrigin }>,
      proxyUrl?: string | null,
    ) => {
      setError(null);
      setNotice(null);
      if (mode === 'companion') {
        const res = await sessionClient.createProfile(profileName, accountSpecs, proxyUrl);
        applySnapshot(res);
        persistSelectedProfile(res.profile.id);
        if (res.createdAccountIds[0]) {
          persistSelectedAccount(res.createdAccountIds[0]);
        }
        setNotice(
          `Created profile "${res.profile.name}" with ${res.createdAccountIds.length} isolated account slot(s)${
            res.profile.proxyDisplay ? ` via ${res.profile.proxyDisplay}` : ''
          }.`,
        );
        return res.profile;
      }

      const now = new Date().toISOString();
      const profId = `prof-${Math.random().toString(36).slice(2, 8)}`;
      const createdAccs: AccountWithSession[] = accountSpecs.map((spec) => ({
        id: `web-${Math.random().toString(36).slice(2, 10)}`,
        profileId: profId,
        name: spec.name.trim(),
        origin: spec.origin,
        watchedItems: {},
        createdAt: now,
        updatedAt: now,
        status: 'disconnected',
        launchMode: null,
        windowHidden: false,
        pid: null,
        browserName: 'Current Browser (Shared Profile)',
        profileDir: 'Browser Profile (Unisolated in Pure-Web Mode)',
        hasPersistedProfile: false,
        connectedAt: null,
        lastDisconnectedAt: null,
        lastExitCode: null,
        memoryRssMb: null,
        telemetry: createEmptyTelemetry(),
        events: [makeEvent('info', `Created "${spec.name.trim()}" in Pure-Web mode.`)],
      }));
      const newProf: ProfileGroupSummary = {
        id: profId,
        name: profileName.trim(),
        proxyUrl: null,
        proxyDisplay: null,
        proxyConfigured: false,
        proxyHasAuth: false,
        createdAt: now,
        updatedAt: now,
        accountCount: createdAccs.length,
        activeCount: 0,
        totalHeapMb: null,
        totalRssMb: null,
      };
      setProfiles((prev) => [...prev, newProf]);
      setAccounts((prev) => {
        const next = [...prev, ...createdAccs];
        saveFallbackAccounts(next);
        return next;
      });
      persistSelectedProfile(profId);
      if (createdAccs[0]) persistSelectedAccount(createdAccs[0].id);
      return newProf;
    },
    [mode, applySnapshot, persistSelectedProfile, persistSelectedAccount],
  );

  const renameProfile = useCallback(
    async (profileId: string, name: string) => {
      setError(null);
      if (mode === 'companion') {
        const res = await sessionClient.renameProfile(profileId, name);
        applySnapshot(res);
      } else {
        setProfiles((prev) =>
          prev.map((p) => (p.id === profileId ? { ...p, name: name.trim() } : p)),
        );
      }
    },
    [mode, applySnapshot],
  );

  const updateProfileProxy = useCallback(
    async (profileId: string, proxyUrl: string | null) => {
      setError(null);
      if (mode !== 'companion') {
        throw new Error('Proxy routing requires the local companion backend.');
      }
      const res = await sessionClient.updateProfileProxy(profileId, proxyUrl);
      applySnapshot(res);
      setNotice(
        res.profile.proxyDisplay
          ? `Saved proxy ${res.profile.proxyDisplay} for "${res.profile.name}".`
          : `Switched "${res.profile.name}" back to direct connection.`,
      );
      return res.profile;
    },
    [mode, applySnapshot],
  );

  const testProxy = useCallback(
    async (proxyUrl: string, origin?: AllowedOrigin): Promise<ProxyTestResult> => {
      if (mode !== 'companion') {
        throw new Error('Proxy testing requires the local companion backend.');
      }
      return sessionClient.testProxy(proxyUrl, origin);
    },
    [mode],
  );

  const deleteProfileGroup = useCallback(
    async (profileId: string) => {
      setError(null);
      setNotice(null);
      setBulkBusy('delete-profile');
      const targetName = profiles.find((p) => p.id === profileId)?.name ?? 'Profile';
      try {
        if (mode === 'companion') {
          const res = await sessionClient.deleteProfile(profileId, true);
          applySnapshot(res);
          setNotice(
            `Deleted profile "${targetName}" and permanently purged ${res.deletedAccountIds.length} isolated storage folder(s).`,
          );
          return;
        }
        setProfiles((prev) => prev.filter((p) => p.id !== profileId));
        setAccounts((prev) => {
          const next = prev.filter((a) => a.profileId !== profileId);
          saveFallbackAccounts(next);
          return next;
        });
        setNotice(`Deleted profile "${targetName}".`);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to delete profile.');
      } finally {
        setBulkBusy(null);
      }
    },
    [mode, profiles, applySnapshot],
  );

  const runProfileBulk = useCallback(
    async (
      profileId: string,
      action:
        | 'launch-all'
        | 'headless-all'
        | 'hide-all'
        | 'show-all'
        | 'battery-saver-all'
        | 'gc-all'
        | 'disconnect-all'
        | 'reconnect-all',
    ) => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') {
        setNotice('Bulk isolated profile orchestration requires the local companion backend.');
        return;
      }
      setBulkBusy(action);
      try {
        let res: DashboardSnapshot;
        if (action === 'launch-all') {
          res = await sessionClient.launchProfileAll(profileId, selectedBrowserId || undefined);
          setNotice('Launched all disconnected accounts in this profile.');
        } else if (action === 'headless-all') {
          res = await sessionClient.headlessProfileAll(profileId, selectedBrowserId || undefined);
          setNotice('Switched all active accounts in this profile to true headless mode.');
        } else if (action === 'hide-all') {
          res = await sessionClient.hideProfileAll(profileId);
          setNotice('Minimized all active accounts to Eco Background with Battery Saver.');
        } else if (action === 'show-all') {
          res = await sessionClient.showProfileAll(profileId);
          setNotice('Restored all active account windows.');
        } else if (action === 'battery-saver-all') {
          res = await sessionClient.batterySaverProfileAll(profileId);
          setNotice('Requested Battery Saver on all in-game accounts.');
        } else if (action === 'gc-all') {
          res = await sessionClient.gcProfileAll(profileId);
          setNotice('Ran V8 Heap GC across all active accounts.');
        } else if (action === 'reconnect-all') {
          res = await sessionClient.reconnectProfileAll(profileId, selectedBrowserId || undefined);
          setNotice('Reconnected active accounts in this profile with updated network settings.');
        } else {
          res = await sessionClient.disconnectProfileAll(profileId);
          setNotice('Disconnected all accounts in this profile.');
        }
        applySnapshot(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Bulk profile action failed.');
      } finally {
        setBulkBusy(null);
      }
    },
    [mode, selectedBrowserId, applySnapshot],
  );

  const addAccount = useCallback(
    async (
      name: string,
      origin: AllowedOrigin = ALLOWED_ORIGINS[0],
      profileId?: string,
    ) => {
      setError(null);
      setNotice(null);
      const targetProfileId = profileId ?? activeProfile?.id;
      if (mode === 'companion') {
        const res = await sessionClient.createAccount(name, origin, targetProfileId);
        applySnapshot(res);
        persistSelectedAccount(res.account.id);
        return res.account;
      }

      const now = new Date().toISOString();
      const created: AccountWithSession = {
        id: `web-${Math.random().toString(36).slice(2, 10)}`,
        profileId: targetProfileId ?? 'prof-default',
        name: name.trim(),
        origin,
        watchedItems: {},
        createdAt: now,
        updatedAt: now,
        status: 'disconnected',
        launchMode: null,
        windowHidden: false,
        pid: null,
        browserName: 'Current Browser (Shared Profile)',
        profileDir: 'Browser Profile (Unisolated in Pure-Web Mode)',
        hasPersistedProfile: false,
        connectedAt: null,
        lastDisconnectedAt: null,
        lastExitCode: null,
        memoryRssMb: null,
        telemetry: createEmptyTelemetry(),
        events: [makeEvent('info', `Account "${name.trim()}" created in Pure-Web mode.`)],
      };
      setAccounts((prev) => {
        const next = [...prev, created];
        saveFallbackAccounts(next);
        return next;
      });
      persistSelectedAccount(created.id);
      return created;
    },
    [mode, activeProfile, applySnapshot, persistSelectedAccount],
  );

  const renameAccount = useCallback(
    async (id: string, name: string) => {
      setError(null);
      if (mode === 'companion') {
        const { account } = await sessionClient.updateAccount(id, { name });
        setAccounts((prev) => prev.map((a) => (a.id === id ? account : a)));
        return;
      }
      setAccounts((prev) => {
        const next = prev.map((a) =>
          a.id === id ? { ...a, name: name.trim(), updatedAt: new Date().toISOString() } : a,
        );
        saveFallbackAccounts(next);
        return next;
      });
    },
    [mode],
  );

  const updateOrigin = useCallback(
    async (id: string, origin: AllowedOrigin) => {
      setError(null);
      if (mode === 'companion') {
        const { account } = await sessionClient.updateAccount(id, { origin });
        setAccounts((prev) => prev.map((a) => (a.id === id ? account : a)));
        return;
      }
      setAccounts((prev) => {
        const next = prev.map((a) =>
          a.id === id ? { ...a, origin, updatedAt: new Date().toISOString() } : a,
        );
        saveFallbackAccounts(next);
        return next;
      });
    },
    [mode],
  );

  const selectCharacter = useCallback(
    async (id: string, characterName?: string) => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') return;
      setBusyId(id);
      try {
        const res = await sessionClient.selectCharacter(id, characterName);
        if (res.account) {
          setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
        }
        setNotice(res.message);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to select character.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const clearPreferredCharacter = useCallback(
    async (id: string) => {
      setError(null);
      if (mode !== 'companion') return;
      try {
        const { account } = await sessionClient.updateAccount(id, { preferredCharacter: null });
        setAccounts((prev) => prev.map((a) => (a.id === id ? account : a)));
        setNotice('Cleared saved auto-enter character for this account.');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to clear preferred character.');
      }
    },
    [mode],
  );

  const removeAccount = useCallback(
    async (id: string, purgeProfile = true) => {
      setError(null);
      setNotice(null);
      setBusyId(id);
      const targetName = accounts.find((a) => a.id === id)?.name ?? 'Account';
      try {
        if (mode === 'companion') {
          const res = await sessionClient.deleteAccount(id, purgeProfile);
          setAccounts((prev) => prev.filter((a) => a.id !== id));
          setNotice(
            res.profileDeleted
              ? `Deleted "${targetName}" and permanently removed its isolated storage.`
              : `Deleted "${targetName}".`,
          );
          return;
        }
        const win = popupHandles.current.get(id);
        if (win && !win.closed) win.close();
        popupHandles.current.delete(id);
        setAccounts((prev) => {
          const next = prev.filter((a) => a.id !== id);
          saveFallbackAccounts(next);
          return next;
        });
        setNotice(`Deleted "${targetName}".`);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to delete account.');
      } finally {
        setBusyId(null);
      }
    },
    [mode, accounts],
  );

  const launchAccount = useCallback(
    async (id: string, launchMode?: LaunchMode, manualWindow?: boolean) => {
      setError(null);
      setNotice(null);
      setBusyId(id);
      try {
        if (mode === 'companion') {
          const res = await sessionClient.launchSession(id, {
            browserId: selectedBrowserId || undefined,
            launchMode,
            manualWindow,
          });
          setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
          return;
        }
        const target = accounts.find((a) => a.id === id);
        if (!target) return;
        const opened = window.open(target.origin, `lumidesk-${id}`, 'noopener=no,width=1280,height=800');
        if (!opened) {
          setError('Popup was blocked by your browser. Allow popups for this site to launch sessions.');
          return;
        }
        popupHandles.current.set(id, opened);
        setAccounts((prev) => {
          const next = prev.map((a) =>
            a.id === id
              ? { ...a, status: 'active' as const, launchMode: 'window' as const, connectedAt: new Date().toISOString() }
              : a,
          );
          saveFallbackAccounts(next);
          return next;
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to launch session.');
      } finally {
        setBusyId(null);
      }
    },
    [mode, selectedBrowserId, accounts],
  );

  const focusAccount = useCallback(
    async (id: string, silent = false) => {
      setError(null);
      if (!silent) setNotice(null);
      if (mode === 'companion') {
        try {
          const res = await sessionClient.focusSession(id);
          if (!res.focused && !silent) setNotice(res.message);
        } catch (err: unknown) {
          if (!silent) setError(err instanceof Error ? err.message : 'Could not focus window.');
        }
        return;
      }
      const win = popupHandles.current.get(id);
      if (win && !win.closed) win.focus();
    },
    [mode],
  );

  const disconnectAccount = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      setBusyId(id);
      try {
        if (mode === 'companion') {
          const res = await sessionClient.disconnectSession(id);
          setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
          return;
        }
        const win = popupHandles.current.get(id);
        if (win && !win.closed) win.close();
        popupHandles.current.delete(id);
        setAccounts((prev) => {
          const next = prev.map((a) =>
            a.id === id ? { ...a, status: 'disconnected' as const, lastDisconnectedAt: new Date().toISOString() } : a,
          );
          saveFallbackAccounts(next);
          return next;
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to disconnect session.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const reconnectAccount = useCallback(
    async (id: string, launchMode?: LaunchMode) => {
      setError(null);
      setNotice(null);
      setBusyId(id);
      try {
        if (mode === 'companion') {
          const res = await sessionClient.reconnectSession(id, {
            browserId: selectedBrowserId || undefined,
            launchMode,
          });
          setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
          return;
        }
        await launchAccount(id, 'window');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to reconnect session.');
      } finally {
        setBusyId(null);
      }
    },
    [mode, selectedBrowserId, launchAccount],
  );

  const clearAccountSession = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      setBusyId(id);
      try {
        if (mode === 'companion') {
          const res = await sessionClient.clearSession(id);
          setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
          setNotice('Cleared isolated profile cookies and local storage.');
        } else {
          setNotice('Pure-Web mode cannot clear third-party cookies. Sign out directly inside the game window.');
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to clear profile data.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const toggleVisibility = useCallback(
    async (id: string, hidden: boolean) => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') return;
      setBusyId(id);
      try {
        const res = await sessionClient.setVisibility(id, hidden, true);
        setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not change window visibility.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const triggerBatterySaver = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') return;
      setBusyId(id);
      try {
        const res = await sessionClient.enableBatterySaver(id);
        setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
        setNotice(res.message);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not enable Battery Saver.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const triggerFarmMeter = useCallback(
    async (id: string, action: 'show' | 'toggle' | 'reset') => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') return;
      setBusyId(id);
      try {
        const res = await sessionClient.controlFarmMeter(id, action);
        if (res.account) {
          setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
        }
        setNotice(res.message);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not update Farm Meter.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const triggerGc = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') return;
      setBusyId(id);
      try {
        const res = await sessionClient.collectGarbage(id);
        setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
        setNotice(res.message);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not run memory GC.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const reloadGamePage = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      if (mode !== 'companion') return;
      setBusyId(id);
      try {
        const res = await sessionClient.reloadPage(id);
        setAccounts((prev) => prev.map((a) => (a.id === id ? res.account : a)));
        setNotice(res.message);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not reload game page.');
      } finally {
        setBusyId(null);
      }
    },
    [mode],
  );

  const setItemWatch = useCallback(
    async (id: string, itemName: string, minCount: number | null) => {
      setError(null);
      if (mode === 'companion') {
        const { account } = await sessionClient.setItemWatch(id, itemName, minCount);
        setAccounts((prev) => prev.map((a) => (a.id === id ? account : a)));
      }
    },
    [mode],
  );

  const updateEcoSetting = useCallback(
    async (patch: Partial<EcoSettings>) => {
      setError(null);
      if (mode !== 'companion') return;
      try {
        const snap = await sessionClient.updateEcoSettings(patch);
        applySnapshot(snap);
        if (typeof patch.lowRamEngine === 'boolean') {
          setNotice(
            patch.lowRamEngine
              ? '1x Scale + 320MB V8 Cap enabled (takes effect on next browser engine start).'
              : '1x Scale + V8 Cap disabled (takes effect on next browser engine start).',
          );
        } else {
          setNotice('Eco Engine settings updated live across active sessions.');
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to update eco settings.');
      }
    },
    [mode, applySnapshot],
  );

  const installHeadlessShell = useCallback(async () => {
    if (mode !== 'companion') return;
    setError(null);
    setNotice(null);
    setInstallingShell(true);
    try {
      const res = await sessionClient.installHeadlessShell();
      setHealth((prev) => (prev ? { ...prev, headlessShell: res.headlessShell } : prev));
      setNotice(
        `Installed chrome-headless-shell${
          res.headlessShell.version ? ` v${res.headlessShell.version}` : ''
        }. Next headless launch will use it automatically.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to install chrome-headless-shell.');
    } finally {
      setInstallingShell(false);
    }
  }, [mode]);

  const updateAlertSettings = useCallback(
    async (patch: Partial<AlertSettings>) => {
      const snap = await sessionClient.updateAlertSettings(patch);
      applySnapshot(snap);
    },
    [applySnapshot],
  );

  const testAlertSettings = useCallback(async () => {
    return sessionClient.testAlertSettings();
  }, []);

  const updateWatchdogSettings = useCallback(
    async (patch: Partial<WatchdogSettings>) => {
      const snap = await sessionClient.updateWatchdogSettings(patch);
      applySnapshot(snap);
    },
    [applySnapshot],
  );

  const updateRemoteAccess = useCallback(
    async (patch: {
      enabled?: boolean;
      port?: number;
      readOnly?: boolean;
      pin?: string;
      rotateSecret?: boolean;
    }) => {
      const snap = await sessionClient.updateRemoteAccess(patch);
      applySnapshot(snap);
    },
    [applySnapshot],
  );

  const loginWithPin = useCallback(async (pin: string) => {
    const res = await sessionClient.remoteLogin(pin);
    if (!res.ok) throw new Error(res.message || 'Incorrect PIN.');
    setAuthStatus({
      checked: true,
      isRemote: true,
      authenticated: true,
      readOnly: Boolean(res.readOnly),
    });
    setBootNonce((n) => n + 1);
  }, []);

  const logoutRemote = useCallback(async () => {
    await sessionClient.remoteLogout().catch(() => {});
    setAuthStatus((prev) => ({ ...prev, authenticated: false }));
    setBootNonce((n) => n + 1);
  }, []);

  return {
    mode,
    authStatus,
    health,
    gameVersion,
    engineMemory,
    ecoSettings,
    alertSettings,
    watchdogSettings,
    remoteAccess,
    profiles,
    activeProfile,
    accounts,
    profileAccounts,
    selectedProfileId: activeProfile?.id ?? null,
    selectedAccountId,
    selectedAccount: profileAccounts.find((a) => a.id === selectedAccountId) ?? null,
    selectedBrowserId,
    error,
    notice,
    busyId,
    bulkBusy,
    installingShell,
    setError,
    setNotice,
    selectProfile: persistSelectedProfile,
    selectAccount: persistSelectedAccount,
    setSelectedBrowserId: updateBrowserId,
    createProfileWithAccounts,
    renameProfile,
    updateProfileProxy,
    testProxy,
    deleteProfileGroup,
    runProfileBulk,
    addAccount,
    renameAccount,
    updateOrigin,
    removeAccount,
    launchAccount,
    focusAccount,
    toggleVisibility,
    triggerBatterySaver,
    triggerFarmMeter,
    triggerGc,
    reloadGamePage,
    selectCharacter,
    clearPreferredCharacter,
    disconnectAccount,
    reconnectAccount,
    clearAccountSession,
    setItemWatch,
    updateEcoSetting,
    installHeadlessShell,
    updateAlertSettings,
    testAlertSettings,
    updateWatchdogSettings,
    updateRemoteAccess,
    loginWithPin,
    logoutRemote,
  };
}
