import type {
  AccountWithSession,
  AlertSettings,
  AllowedOrigin,
  DashboardSnapshot,
  EcoSettings,
  FarmReportBlock,
  GameVersionInfo,
  HeadlessShellInfo,
  HealthInfo,
  LaunchMode,
  OriginProbeResult,
  ProfileGroupSummary,
  ProxyTestResult,
  RemoteAccessInfo,
  ScreenshotResult,
  WatchdogSettings,
} from '../types.ts';

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
    );
  }
  return data as T;
}

export const sessionClient = {
  health(): Promise<HealthInfo> {
    return apiRequest<HealthInfo>('/api/health');
  },

  installHeadlessShell(): Promise<{ ok: boolean; headlessShell: HeadlessShellInfo }> {
    return apiRequest<{ ok: boolean; headlessShell: HeadlessShellInfo }>(
      '/api/engine/install-headless-shell',
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    );
  },

  listAccounts(): Promise<DashboardSnapshot> {
    return apiRequest<DashboardSnapshot>('/api/accounts');
  },

  listReports(profileId?: string): Promise<{ blocks: FarmReportBlock[]; generatedAt: string }> {
    const query = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    return apiRequest(`/api/reports${query}`);
  },

  updateEcoSettings(patch: Partial<EcoSettings>): Promise<DashboardSnapshot> {
    return apiRequest<DashboardSnapshot>('/api/eco-settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  updateAlertSettings(patch: Partial<AlertSettings>): Promise<DashboardSnapshot> {
    return apiRequest<DashboardSnapshot>('/api/alert-settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  testAlertSettings(): Promise<{
    telegram: { enabled: boolean; ok: boolean; message: string };
    discord: { enabled: boolean; ok: boolean; message: string };
  }> {
    return apiRequest('/api/alert-settings/test', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  updateWatchdogSettings(patch: Partial<WatchdogSettings>): Promise<DashboardSnapshot> {
    return apiRequest<DashboardSnapshot>('/api/watchdog-settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  updateRemoteAccess(patch: {
    enabled?: boolean;
    port?: number;
    readOnly?: boolean;
    pin?: string;
    rotateSecret?: boolean;
  }): Promise<DashboardSnapshot & { remoteAccess: RemoteAccessInfo }> {
    return apiRequest('/api/remote-access', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  getAuthStatus(): Promise<{
    isRemote: boolean;
    authenticated: boolean;
    readOnly: boolean;
    hasPin: boolean;
  }> {
    return apiRequest('/api/auth/status');
  },

  remoteLogin(pin: string): Promise<{ ok: boolean; message: string; readOnly?: boolean }> {
    return apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },

  remoteLogout(): Promise<{ ok: boolean }> {
    return apiRequest('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  captureScreenshot(
    id: string,
    format: 'jpeg' | 'png' = 'jpeg',
    quality = 65,
  ): Promise<ScreenshotResult> {
    return apiRequest(`/api/accounts/${id}/screenshot?format=${format}&quality=${quality}`);
  },

  createProfile(
    name: string,
    accounts: Array<{ name: string; origin: AllowedOrigin }>,
    proxyUrl?: string | null,
  ): Promise<DashboardSnapshot & { profile: ProfileGroupSummary; createdAccountIds: string[] }> {
    return apiRequest('/api/profiles', {
      method: 'POST',
      body: JSON.stringify({
        name,
        accounts,
        ...(proxyUrl ? { proxyUrl } : {}),
      }),
    });
  },

  renameProfile(
    profileId: string,
    name: string,
  ): Promise<DashboardSnapshot & { profile: ProfileGroupSummary }> {
    return apiRequest(`/api/profiles/${profileId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
  },

  updateProfileProxy(
    profileId: string,
    proxyUrl: string | null,
  ): Promise<DashboardSnapshot & { profile: ProfileGroupSummary }> {
    return apiRequest(`/api/profiles/${profileId}`, {
      method: 'PATCH',
      body: JSON.stringify({ proxyUrl }),
    });
  },

  testProxy(proxyUrl: string, origin?: AllowedOrigin): Promise<ProxyTestResult> {
    return apiRequest<ProxyTestResult>('/api/proxy/test', {
      method: 'POST',
      body: JSON.stringify({ proxyUrl, ...(origin ? { origin } : {}) }),
    });
  },

  deleteProfile(
    profileId: string,
    purgeProfile = true,
  ): Promise<DashboardSnapshot & { deleted: boolean; deletedAccountIds: string[] }> {
    return apiRequest(
      `/api/profiles/${profileId}?purgeProfile=${purgeProfile ? 'true' : 'false'}`,
      { method: 'DELETE' },
    );
  },

  launchProfileAll(profileId: string, browserId?: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/launch-all`, {
      method: 'POST',
      body: JSON.stringify({ browserId }),
    });
  },

  headlessProfileAll(profileId: string, browserId?: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/headless-all`, {
      method: 'POST',
      body: JSON.stringify({ browserId }),
    });
  },

  hideProfileAll(profileId: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/hide-all`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  showProfileAll(profileId: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/show-all`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  batterySaverProfileAll(profileId: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/battery-saver-all`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  gcProfileAll(profileId: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/gc-all`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  disconnectProfileAll(profileId: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/disconnect-all`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  reconnectProfileAll(profileId: string, browserId?: string): Promise<DashboardSnapshot> {
    return apiRequest(`/api/profiles/${profileId}/reconnect-all`, {
      method: 'POST',
      body: JSON.stringify({ browserId }),
    });
  },

  createAccount(
    name: string,
    origin: AllowedOrigin,
    profileId?: string,
  ): Promise<DashboardSnapshot & { account: AccountWithSession }> {
    return apiRequest('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ name, origin, profileId }),
    });
  },

  updateAccount(
    id: string,
    patch: { name?: string; origin?: AllowedOrigin; preferredCharacter?: string | null },
  ): Promise<{ account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteAccount(
    id: string,
    purgeProfile = true,
  ): Promise<{
    deleted: boolean;
    id: string;
    purgedProfile: boolean;
    profileDir?: string;
    profileDeleted?: boolean;
  }> {
    return apiRequest(
      `/api/accounts/${id}?purgeProfile=${purgeProfile ? 'true' : 'false'}`,
      { method: 'DELETE' },
    );
  },

  launchSession(
    id: string,
    options?: { browserId?: string; launchMode?: LaunchMode; manualWindow?: boolean },
  ): Promise<{
    launched: boolean;
    focused?: boolean;
    pid: number | null;
    launchMode: LaunchMode;
    account: AccountWithSession;
  }> {
    return apiRequest(`/api/accounts/${id}/launch`, {
      method: 'POST',
      body: JSON.stringify({
        browserId: options?.browserId,
        ...(options?.launchMode ? { launchMode: options.launchMode } : {}),
        ...(typeof options?.manualWindow === 'boolean'
          ? { manualWindow: options.manualWindow }
          : {}),
      }),
    });
  },

  focusSession(id: string): Promise<{ ok: boolean; focused: boolean; message: string }> {
    return apiRequest(`/api/accounts/${id}/focus`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  setVisibility(
    id: string,
    hidden: boolean,
    withBatterySaver = true,
  ): Promise<{
    ok: boolean;
    windowHidden: boolean;
    batterySaverOn: boolean;
    message: string;
    account: AccountWithSession;
  }> {
    return apiRequest(`/api/accounts/${id}/visibility`, {
      method: 'POST',
      body: JSON.stringify({ hidden, withBatterySaver }),
    });
  },

  enableBatterySaver(
    id: string,
  ): Promise<{ ok: boolean; active: boolean; message: string; account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/battery-saver`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  controlFarmMeter(
    id: string,
    action: 'show' | 'toggle' | 'reset',
  ): Promise<{ ok: boolean; visible: boolean; message: string; account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/farm-meter`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  collectGarbage(
    id: string,
  ): Promise<{ ok: boolean; message: string; account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/gc`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  reloadPage(id: string): Promise<{ ok: boolean; message: string; account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/reload-page`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  selectCharacter(
    id: string,
    characterName?: string,
  ): Promise<{
    ok: boolean;
    selectedName: string | null;
    message: string;
    account: AccountWithSession;
  }> {
    return apiRequest(`/api/accounts/${id}/select-character`, {
      method: 'POST',
      body: JSON.stringify(characterName ? { characterName } : {}),
    });
  },

  disconnectSession(id: string): Promise<{ disconnected: boolean; account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/disconnect`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  reconnectSession(
    id: string,
    options?: { browserId?: string; launchMode?: LaunchMode },
  ): Promise<{
    launched: boolean;
    pid: number | null;
    launchMode: LaunchMode;
    account: AccountWithSession;
  }> {
    return apiRequest(`/api/accounts/${id}/reconnect`, {
      method: 'POST',
      body: JSON.stringify({
        browserId: options?.browserId,
        launchMode: options?.launchMode,
      }),
    });
  },

  clearSession(id: string): Promise<{ cleared: boolean; account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/clear-session`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  probeOrigin(origin: AllowedOrigin): Promise<OriginProbeResult> {
    return apiRequest<OriginProbeResult>(
      `/api/origin-probe?origin=${encodeURIComponent(origin)}`,
    );
  },

  gameVersion(origin: AllowedOrigin, force = false): Promise<GameVersionInfo> {
    return apiRequest<GameVersionInfo>(
      `/api/game-version?origin=${encodeURIComponent(origin)}&force=${force ? 'true' : 'false'}`,
    );
  },

  setItemWatch(
    id: string,
    itemName: string,
    minCount: number | null,
  ): Promise<{ account: AccountWithSession }> {
    return apiRequest(`/api/accounts/${id}/item-watch`, {
      method: 'PUT',
      body: JSON.stringify({ itemName, minCount }),
    });
  },
};
