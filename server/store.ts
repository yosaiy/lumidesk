import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseProxyInput } from './proxyManager.ts';
import {
  ALLOWED_ORIGINS,
  DEFAULT_ALERT_SETTINGS,
  DEFAULT_ECO_SETTINGS,
  DEFAULT_WATCHDOG_SETTINGS,
  type AccountRecord,
  type AlertSettings,
  type AllowedOrigin,
  type EcoSettings,
  type ProfileGroupRecord,
  type RemoteAccessStoredSettings,
  type WatchdogSettings,
} from './types.ts';

const ID_PATTERN = /^[a-z0-9-]+$/;
export const DEFAULT_PROFILE_ID = 'prof-default';

export function isAllowedOrigin(value: unknown): value is AllowedOrigin {
  return typeof value === 'string' && (ALLOWED_ORIGINS as readonly string[]).includes(value);
}

export function isValidAccountId(id: string): boolean {
  return ID_PATTERN.test(id) && id.length >= 4 && id.length <= 64;
}

interface PersistedStateV2 {
  version: 2;
  profiles: ProfileGroupRecord[];
  accounts: AccountRecord[];
  ecoSettings?: EcoSettings;
  alertSettings?: AlertSettings;
  watchdogSettings?: WatchdogSettings;
  remoteSettings?: RemoteAccessStoredSettings;
}

function createDefaultRemoteSettings(): RemoteAccessStoredSettings {
  return {
    enabled: false,
    port: 4178,
    readOnly: false,
    pinSalt: '',
    pinHash: '',
    sessionSecret: crypto.randomBytes(32).toString('hex'),
  };
}

export function hashRemotePin(pin: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, actualSalt, 32).toString('hex');
  return { salt: actualSalt, hash: derived };
}

export function verifyRemotePin(pin: string, salt: string, expectedHash: string): boolean {
  if (!pin || !salt || !expectedHash) return false;
  try {
    const derived = crypto.scryptSync(pin, salt, 32);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export class AccountStore {
  readonly dataDir: string;
  readonly accountsFile: string;
  readonly engineDir: string;
  readonly legacyProfilesDir: string;
  private profiles: ProfileGroupRecord[] = [];
  private accounts: AccountRecord[] = [];
  private ecoSettings: EcoSettings = { ...DEFAULT_ECO_SETTINGS };
  private alertSettings: AlertSettings = { ...DEFAULT_ALERT_SETTINGS };
  private watchdogSettings: WatchdogSettings = { ...DEFAULT_WATCHDOG_SETTINGS };
  private remoteSettings: RemoteAccessStoredSettings = createDefaultRemoteSettings();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.accountsFile = path.join(this.dataDir, 'accounts.json');
    this.engineDir = path.join(this.dataDir, 'chrome-engine');
    this.legacyProfilesDir = path.join(this.dataDir, 'profiles');
  }

  private ensureDefaultProfile(): ProfileGroupRecord {
    const existing = this.profiles[0];
    if (existing) return existing;
    const now = new Date().toISOString();
    const def: ProfileGroupRecord = {
      id: DEFAULT_PROFILE_ID,
      name: 'Main Squad',
      createdAt: now,
      updatedAt: now,
    };
    this.profiles.push(def);
    return def;
  }

  async init(): Promise<void> {
    await fs.mkdir(this.engineDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.accountsFile, 'utf8');
      const parsed = JSON.parse(raw) as unknown;

      if (Array.isArray(parsed)) {
        // Legacy v1 array of accounts -> migrate seamlessly into Default Profile
        const def = this.ensureDefaultProfile();
        this.accounts = parsed
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .filter(
            (record) =>
              typeof record.id === 'string' &&
              isValidAccountId(record.id) &&
              typeof record.name === 'string' &&
              record.name.trim().length > 0 &&
              isAllowedOrigin(record.origin) &&
              typeof record.createdAt === 'string' &&
              typeof record.updatedAt === 'string',
          )
          .map((record) => ({
            id: record.id as string,
            profileId:
              typeof record.profileId === 'string' && isValidAccountId(record.profileId)
                ? record.profileId
                : def.id,
            name: record.name as string,
            origin: record.origin as AllowedOrigin,
            watchedItems:
              record.watchedItems && typeof record.watchedItems === 'object'
                ? (record.watchedItems as Record<string, number>)
                : {},
            createdAt: record.createdAt as string,
            updatedAt: record.updatedAt as string,
          }));
        await this.persist();
      } else if (parsed && typeof parsed === 'object') {
        const doc = parsed as Partial<PersistedStateV2>;
        if (Array.isArray(doc.profiles)) {
          this.profiles = doc.profiles
            .filter(
              (p): p is ProfileGroupRecord =>
                Boolean(
                  p &&
                    typeof p === 'object' &&
                    typeof p.id === 'string' &&
                    isValidAccountId(p.id) &&
                    typeof p.name === 'string' &&
                    p.name.trim().length > 0,
                ),
            )
            .map((p) => {
              let proxyUrl: string | null = null;
              if (typeof p.proxyUrl === 'string' && p.proxyUrl.trim().length > 0) {
                try {
                  proxyUrl = parseProxyInput(p.proxyUrl)?.normalizedUrl ?? null;
                } catch {
                  proxyUrl = null;
                }
              }
              return {
                id: p.id,
                name: p.name,
                proxyUrl,
                createdAt: p.createdAt,
                updatedAt: p.updatedAt,
              };
            });
        }
        const fallbackProfile = this.ensureDefaultProfile();
        const validProfileIds = new Set(this.profiles.map((p) => p.id));

        if (Array.isArray(doc.accounts)) {
          this.accounts = doc.accounts
            .filter((item): item is AccountRecord =>
              Boolean(
                item &&
                  typeof item === 'object' &&
                  typeof item.id === 'string' &&
                  isValidAccountId(item.id) &&
                  typeof item.name === 'string' &&
                  item.name.trim().length > 0 &&
                  isAllowedOrigin(item.origin),
              ),
            )
            .map((a) => ({
              ...a,
              profileId:
                typeof a.profileId === 'string' && validProfileIds.has(a.profileId)
                  ? a.profileId
                  : fallbackProfile.id,
              watchedItems: a.watchedItems ?? {},
            }));
        }

        if (doc.ecoSettings && typeof doc.ecoSettings === 'object') {
          this.ecoSettings = {
            useHeadlessShell:
              typeof doc.ecoSettings.useHeadlessShell === 'boolean'
                ? doc.ecoSettings.useHeadlessShell
                : DEFAULT_ECO_SETTINGS.useHeadlessShell,
            ultraEcoHeadless:
              typeof doc.ecoSettings.ultraEcoHeadless === 'boolean'
                ? doc.ecoSettings.ultraEcoHeadless
                : DEFAULT_ECO_SETTINGS.ultraEcoHeadless,
            blockAudioAssets:
              typeof doc.ecoSettings.blockAudioAssets === 'boolean'
                ? doc.ecoSettings.blockAudioAssets
                : DEFAULT_ECO_SETTINGS.blockAudioAssets,
            shrinkViewportOnHide:
              typeof doc.ecoSettings.shrinkViewportOnHide === 'boolean'
                ? doc.ecoSettings.shrinkViewportOnHide
                : DEFAULT_ECO_SETTINGS.shrinkViewportOnHide,
            autoBatterySaver:
              typeof doc.ecoSettings.autoBatterySaver === 'boolean'
                ? doc.ecoSettings.autoBatterySaver
                : DEFAULT_ECO_SETTINGS.autoBatterySaver,
            lowRamEngine:
              typeof doc.ecoSettings.lowRamEngine === 'boolean'
                ? doc.ecoSettings.lowRamEngine
                : DEFAULT_ECO_SETTINGS.lowRamEngine,
            autoHeadlessAfterLogin:
              typeof doc.ecoSettings.autoHeadlessAfterLogin === 'boolean'
                ? doc.ecoSettings.autoHeadlessAfterLogin
                : DEFAULT_ECO_SETTINGS.autoHeadlessAfterLogin,
            autoSelectCharacter:
              typeof doc.ecoSettings.autoSelectCharacter === 'boolean'
                ? doc.ecoSettings.autoSelectCharacter
                : DEFAULT_ECO_SETTINGS.autoSelectCharacter,
          };
        }

        if (doc.alertSettings && typeof doc.alertSettings === 'object') {
          const a = doc.alertSettings;
          this.alertSettings = {
            telegramEnabled:
              typeof a.telegramEnabled === 'boolean'
                ? a.telegramEnabled
                : DEFAULT_ALERT_SETTINGS.telegramEnabled,
            telegramBotToken:
              typeof a.telegramBotToken === 'string'
                ? a.telegramBotToken
                : DEFAULT_ALERT_SETTINGS.telegramBotToken,
            telegramChatId:
              typeof a.telegramChatId === 'string'
                ? a.telegramChatId
                : DEFAULT_ALERT_SETTINGS.telegramChatId,
            discordEnabled:
              typeof a.discordEnabled === 'boolean'
                ? a.discordEnabled
                : DEFAULT_ALERT_SETTINGS.discordEnabled,
            discordWebhookUrl:
              typeof a.discordWebhookUrl === 'string'
                ? a.discordWebhookUrl
                : DEFAULT_ALERT_SETTINGS.discordWebhookUrl,
            cooldownSeconds:
              typeof a.cooldownSeconds === 'number' && Number.isFinite(a.cooldownSeconds)
                ? Math.max(15, Math.min(3600, Math.round(a.cooldownSeconds)))
                : DEFAULT_ALERT_SETTINGS.cooldownSeconds,
            desktopNotifications:
              typeof a.desktopNotifications === 'boolean'
                ? a.desktopNotifications
                : DEFAULT_ALERT_SETTINGS.desktopNotifications,
            soundAlerts:
              typeof a.soundAlerts === 'boolean'
                ? a.soundAlerts
                : DEFAULT_ALERT_SETTINGS.soundAlerts,
            notifyDead:
              typeof a.notifyDead === 'boolean' ? a.notifyDead : DEFAULT_ALERT_SETTINGS.notifyDead,
            notifyDisconnected:
              typeof a.notifyDisconnected === 'boolean'
                ? a.notifyDisconnected
                : DEFAULT_ALERT_SETTINGS.notifyDisconnected,
            notifyAutoStopped:
              typeof a.notifyAutoStopped === 'boolean'
                ? a.notifyAutoStopped
                : DEFAULT_ALERT_SETTINGS.notifyAutoStopped,
            notifyLowItem:
              typeof a.notifyLowItem === 'boolean'
                ? a.notifyLowItem
                : DEFAULT_ALERT_SETTINGS.notifyLowItem,
            notifyOverweight:
              typeof a.notifyOverweight === 'boolean'
                ? a.notifyOverweight
                : DEFAULT_ALERT_SETTINGS.notifyOverweight,
            notifyRareLoot:
              typeof a.notifyRareLoot === 'boolean'
                ? a.notifyRareLoot
                : DEFAULT_ALERT_SETTINGS.notifyRareLoot,
            notifyWhisper:
              typeof a.notifyWhisper === 'boolean'
                ? a.notifyWhisper
                : DEFAULT_ALERT_SETTINGS.notifyWhisper,
            notifyThreeHourReport:
              typeof a.notifyThreeHourReport === 'boolean'
                ? a.notifyThreeHourReport
                : DEFAULT_ALERT_SETTINGS.notifyThreeHourReport,
          };
        }

        if (doc.watchdogSettings && typeof doc.watchdogSettings === 'object') {
          const w = doc.watchdogSettings;
          this.watchdogSettings = {
            autoReconnectEnabled:
              typeof w.autoReconnectEnabled === 'boolean'
                ? w.autoReconnectEnabled
                : DEFAULT_WATCHDOG_SETTINGS.autoReconnectEnabled,
            autoReconnectOnCrash:
              typeof w.autoReconnectOnCrash === 'boolean'
                ? w.autoReconnectOnCrash
                : DEFAULT_WATCHDOG_SETTINGS.autoReconnectOnCrash,
            wsDisconnectGraceSec:
              typeof w.wsDisconnectGraceSec === 'number' && Number.isFinite(w.wsDisconnectGraceSec)
                ? Math.max(10, Math.min(600, Math.round(w.wsDisconnectGraceSec)))
                : DEFAULT_WATCHDOG_SETTINGS.wsDisconnectGraceSec,
            maxReconnectAttempts:
              typeof w.maxReconnectAttempts === 'number' && Number.isFinite(w.maxReconnectAttempts)
                ? Math.max(1, Math.min(20, Math.round(w.maxReconnectAttempts)))
                : DEFAULT_WATCHDOG_SETTINGS.maxReconnectAttempts,
            autoReloadOnGameUpdate:
              typeof w.autoReloadOnGameUpdate === 'boolean'
                ? w.autoReloadOnGameUpdate
                : DEFAULT_WATCHDOG_SETTINGS.autoReloadOnGameUpdate,
            autoGcEnabled:
              typeof w.autoGcEnabled === 'boolean'
                ? w.autoGcEnabled
                : DEFAULT_WATCHDOG_SETTINGS.autoGcEnabled,
            autoGcIntervalMin:
              typeof w.autoGcIntervalMin === 'number' && Number.isFinite(w.autoGcIntervalMin)
                ? Math.max(5, Math.min(240, Math.round(w.autoGcIntervalMin)))
                : DEFAULT_WATCHDOG_SETTINGS.autoGcIntervalMin,
            autoGcHeapThresholdMb:
              typeof w.autoGcHeapThresholdMb === 'number' && Number.isFinite(w.autoGcHeapThresholdMb)
                ? Math.max(120, Math.min(2048, Math.round(w.autoGcHeapThresholdMb)))
                : DEFAULT_WATCHDOG_SETTINGS.autoGcHeapThresholdMb,
          };
        }

        if (doc.remoteSettings && typeof doc.remoteSettings === 'object') {
          const r = doc.remoteSettings;
          const def = createDefaultRemoteSettings();
          this.remoteSettings = {
            enabled: typeof r.enabled === 'boolean' ? r.enabled : def.enabled,
            port:
              typeof r.port === 'number' && Number.isInteger(r.port) && r.port >= 1024 && r.port <= 65535
                ? r.port
                : def.port,
            readOnly: typeof r.readOnly === 'boolean' ? r.readOnly : def.readOnly,
            pinSalt: typeof r.pinSalt === 'string' ? r.pinSalt : '',
            pinHash: typeof r.pinHash === 'string' ? r.pinHash : '',
            sessionSecret:
              typeof r.sessionSecret === 'string' && r.sessionSecret.length >= 32
                ? r.sessionSecret
                : def.sessionSecret,
          };
        }
      }
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        console.warn('[store] Failed to parse accounts.json, starting fresh:', err);
      }
      this.profiles = [];
      this.accounts = [];
      this.ensureDefaultProfile();
      await this.persist();
    }
  }

  listProfiles(): ProfileGroupRecord[] {
    return this.profiles.map((p) => ({ ...p }));
  }

  getProfile(profileId: string): ProfileGroupRecord | undefined {
    const found = this.profiles.find((p) => p.id === profileId);
    return found ? { ...found } : undefined;
  }

  async createProfile(
    name: string,
    initialAccounts?: Array<{ name: string; origin?: AllowedOrigin }>,
    proxyUrl?: string | null,
  ): Promise<{ profile: ProfileGroupRecord; accounts: AccountRecord[] }> {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 60) {
      throw new Error('Profile name must be between 1 and 60 characters.');
    }
    const normalizedProxy = parseProxyInput(proxyUrl)?.normalizedUrl ?? null;
    const now = new Date().toISOString();
    const profile: ProfileGroupRecord = {
      id: `prof-${crypto.randomUUID().slice(0, 8)}`,
      name: trimmed,
      proxyUrl: normalizedProxy,
      createdAt: now,
      updatedAt: now,
    };
    this.profiles.push(profile);

    const createdAccounts: AccountRecord[] = [];
    const specs = Array.isArray(initialAccounts) ? initialAccounts.slice(0, 6) : [];
    for (const spec of specs) {
      const accName = spec.name?.trim();
      if (!accName) continue;
      const origin = isAllowedOrigin(spec.origin) ? spec.origin : ALLOWED_ORIGINS[0];
      const acc: AccountRecord = {
        id: `acc-${crypto.randomUUID().slice(0, 8)}`,
        profileId: profile.id,
        name: accName.slice(0, 60),
        origin,
        watchedItems: {},
        createdAt: now,
        updatedAt: now,
      };
      this.accounts.push(acc);
      await fs.mkdir(this.getProfileDir(acc.id), { recursive: true });
      createdAccounts.push({ ...acc });
    }

    await this.persist();
    return { profile: { ...profile }, accounts: createdAccounts };
  }

  async updateProfile(
    profileId: string,
    patch: { name?: string; proxyUrl?: string | null },
  ): Promise<ProfileGroupRecord> {
    const idx = this.profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) throw new Error('Profile not found.');
    const current = this.profiles[idx];
    let nextName = current.name;
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed || trimmed.length > 60) {
        throw new Error('Profile name must be between 1 and 60 characters.');
      }
      nextName = trimmed;
    }
    let nextProxyUrl = current.proxyUrl ?? null;
    if (patch.proxyUrl !== undefined) {
      nextProxyUrl = parseProxyInput(patch.proxyUrl)?.normalizedUrl ?? null;
    }
    const updated: ProfileGroupRecord = {
      ...current,
      name: nextName,
      proxyUrl: nextProxyUrl,
      updatedAt: new Date().toISOString(),
    };
    this.profiles[idx] = updated;
    await this.persist();
    return { ...updated };
  }

  async renameProfile(profileId: string, name: string): Promise<ProfileGroupRecord> {
    return this.updateProfile(profileId, { name });
  }

  async removeProfile(profileId: string, purgeStorage = true): Promise<string[]> {
    const idx = this.profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) return [];
    const memberIds = this.accounts
      .filter((a) => a.profileId === profileId)
      .map((a) => a.id);

    this.accounts = this.accounts.filter((a) => a.profileId !== profileId);
    this.profiles.splice(idx, 1);
    if (this.profiles.length === 0) {
      this.ensureDefaultProfile();
    }
    await this.persist();

    if (purgeStorage) {
      for (const accId of memberIds) {
        await this.clearProfile(accId);
      }
    }
    return memberIds;
  }

  list(): AccountRecord[] {
    return this.accounts.map((a) => ({ ...a }));
  }

  listByProfile(profileId: string): AccountRecord[] {
    return this.accounts.filter((a) => a.profileId === profileId).map((a) => ({ ...a }));
  }

  get(id: string): AccountRecord | undefined {
    const found = this.accounts.find((a) => a.id === id);
    return found ? { ...found } : undefined;
  }

  getProfileDir(id: string): string {
    if (!isValidAccountId(id)) {
      throw new Error('Invalid account ID');
    }
    const resolved = path.resolve(this.engineDir, id);
    if (!resolved.startsWith(this.engineDir + path.sep)) {
      throw new Error('Profile directory escaped engine root');
    }
    return resolved;
  }

  private getLegacyProfileDir(id: string): string {
    if (!isValidAccountId(id)) {
      throw new Error('Invalid account ID');
    }
    return path.resolve(this.legacyProfilesDir, id);
  }

  async hasPersistedProfile(id: string): Promise<boolean> {
    const dirs = [this.getProfileDir(id), `${this.getProfileDir(id)}-shell`];
    for (const dir of dirs) {
      try {
        const entries = await fs.readdir(dir);
        if (
          entries.some(
            (entry) =>
              entry === 'Cookies' ||
              entry === 'Preferences' ||
              entry === 'Local Storage' ||
              entry === 'Network' ||
              entry === 'Default',
          )
        ) {
          return true;
        }
      } catch {
        // Try next dir
      }
    }
    return false;
  }

  async create(
    name: string,
    origin: AllowedOrigin = ALLOWED_ORIGINS[0],
    profileId?: string,
  ): Promise<AccountRecord> {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 60) {
      throw new Error('Account name must be between 1 and 60 characters.');
    }
    if (!isAllowedOrigin(origin)) {
      throw new Error('Unsupported target origin.');
    }
    const targetProfile =
      (profileId ? this.getProfile(profileId) : undefined) ?? this.ensureDefaultProfile();

    const now = new Date().toISOString();
    const record: AccountRecord = {
      id: `acc-${crypto.randomUUID().slice(0, 8)}`,
      profileId: targetProfile.id,
      name: trimmed,
      origin,
      watchedItems: {},
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.push(record);
    await fs.mkdir(this.getProfileDir(record.id), { recursive: true });
    await this.persist();
    return { ...record };
  }

  async update(
    id: string,
    patch: {
      name?: string;
      origin?: AllowedOrigin;
      profileId?: string;
      preferredCharacter?: string | null;
    },
  ): Promise<AccountRecord> {
    const idx = this.accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      throw new Error('Account not found.');
    }
    const current = this.accounts[idx];
    const nextName = patch.name !== undefined ? patch.name.trim() : current.name;
    if (!nextName || nextName.length > 60) {
      throw new Error('Account name must be between 1 and 60 characters.');
    }
    const nextOrigin = patch.origin !== undefined ? patch.origin : current.origin;
    if (!isAllowedOrigin(nextOrigin)) {
      throw new Error('Unsupported target origin.');
    }
    const nextProfileId =
      patch.profileId !== undefined
        ? this.getProfile(patch.profileId)?.id ?? current.profileId
        : current.profileId;
    const nextPreferredChar =
      patch.preferredCharacter !== undefined
        ? patch.preferredCharacter && patch.preferredCharacter.trim()
          ? patch.preferredCharacter.trim().slice(0, 60)
          : null
        : current.preferredCharacter ?? null;

    const updated: AccountRecord = {
      ...current,
      profileId: nextProfileId,
      name: nextName,
      origin: nextOrigin,
      preferredCharacter: nextPreferredChar,
      updatedAt: new Date().toISOString(),
    };
    this.accounts[idx] = updated;
    await this.persist();
    return { ...updated };
  }

  async setWatchedItem(
    id: string,
    itemName: string,
    minCount: number | null,
  ): Promise<AccountRecord> {
    const idx = this.accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      throw new Error('Account not found.');
    }
    const trimmed = itemName.trim();
    if (!trimmed || trimmed.length > 80) {
      throw new Error('Item name must be between 1 and 80 characters.');
    }
    const current = this.accounts[idx];
    const nextWatched: Record<string, number> = { ...(current.watchedItems ?? {}) };
    if (minCount === null || !Number.isFinite(minCount) || minCount <= 0) {
      delete nextWatched[trimmed];
    } else {
      nextWatched[trimmed] = Math.round(minCount);
    }
    const updated: AccountRecord = {
      ...current,
      watchedItems: nextWatched,
      updatedAt: new Date().toISOString(),
    };
    this.accounts[idx] = updated;
    await this.persist();
    return { ...updated, watchedItems: { ...nextWatched } };
  }

  async profileExists(id: string): Promise<boolean> {
    const dir = this.getProfileDir(id);
    try {
      await fs.access(dir);
      return true;
    } catch {
      return false;
    }
  }

  async remove(id: string, purgeProfile = true): Promise<boolean> {
    const idx = this.accounts.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    this.accounts.splice(idx, 1);
    await this.persist();
    if (purgeProfile) {
      await this.clearProfile(id);
    }
    return true;
  }

  async clearProfile(id: string): Promise<void> {
    const profileDir = this.getProfileDir(id);
    const targets = [profileDir, `${profileDir}-shell`, this.getLegacyProfileDir(id)];
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        for (const dir of targets) {
          await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
        }
        if (!(await this.profileExists(id))) {
          return;
        }
      } catch (err) {
        lastError = err;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (await this.profileExists(id)) {
      throw new Error(
        `Could not completely delete isolated profile directory (${this.getProfileDir(id)})${
          lastError instanceof Error ? `: ${lastError.message}` : ''
        }`,
      );
    }
  }

  getEcoSettings(): EcoSettings {
    return { ...this.ecoSettings };
  }

  async updateEcoSettings(patch: Partial<EcoSettings>): Promise<EcoSettings> {
    this.ecoSettings = {
      useHeadlessShell:
        typeof patch.useHeadlessShell === 'boolean'
          ? patch.useHeadlessShell
          : this.ecoSettings.useHeadlessShell,
      ultraEcoHeadless:
        typeof patch.ultraEcoHeadless === 'boolean'
          ? patch.ultraEcoHeadless
          : this.ecoSettings.ultraEcoHeadless,
      blockAudioAssets:
        typeof patch.blockAudioAssets === 'boolean'
          ? patch.blockAudioAssets
          : this.ecoSettings.blockAudioAssets,
      shrinkViewportOnHide:
        typeof patch.shrinkViewportOnHide === 'boolean'
          ? patch.shrinkViewportOnHide
          : this.ecoSettings.shrinkViewportOnHide,
      autoBatterySaver:
        typeof patch.autoBatterySaver === 'boolean'
          ? patch.autoBatterySaver
          : this.ecoSettings.autoBatterySaver,
      lowRamEngine:
        typeof patch.lowRamEngine === 'boolean'
          ? patch.lowRamEngine
          : this.ecoSettings.lowRamEngine,
      autoHeadlessAfterLogin:
        typeof patch.autoHeadlessAfterLogin === 'boolean'
          ? patch.autoHeadlessAfterLogin
          : this.ecoSettings.autoHeadlessAfterLogin,
      autoSelectCharacter:
        typeof patch.autoSelectCharacter === 'boolean'
          ? patch.autoSelectCharacter
          : this.ecoSettings.autoSelectCharacter,
    };
    await this.persist();
    return this.getEcoSettings();
  }

  getAlertSettings(): AlertSettings {
    return { ...this.alertSettings };
  }

  async updateAlertSettings(patch: Partial<AlertSettings>): Promise<AlertSettings> {
    const cur = this.alertSettings;
    this.alertSettings = {
      telegramEnabled:
        typeof patch.telegramEnabled === 'boolean' ? patch.telegramEnabled : cur.telegramEnabled,
      telegramBotToken:
        typeof patch.telegramBotToken === 'string'
          ? patch.telegramBotToken.trim()
          : cur.telegramBotToken,
      telegramChatId:
        typeof patch.telegramChatId === 'string' ? patch.telegramChatId.trim() : cur.telegramChatId,
      discordEnabled:
        typeof patch.discordEnabled === 'boolean' ? patch.discordEnabled : cur.discordEnabled,
      discordWebhookUrl:
        typeof patch.discordWebhookUrl === 'string'
          ? patch.discordWebhookUrl.trim()
          : cur.discordWebhookUrl,
      cooldownSeconds:
        typeof patch.cooldownSeconds === 'number' && Number.isFinite(patch.cooldownSeconds)
          ? Math.max(15, Math.min(3600, Math.round(patch.cooldownSeconds)))
          : cur.cooldownSeconds,
      desktopNotifications:
        typeof patch.desktopNotifications === 'boolean'
          ? patch.desktopNotifications
          : cur.desktopNotifications,
      soundAlerts:
        typeof patch.soundAlerts === 'boolean' ? patch.soundAlerts : cur.soundAlerts,
      notifyDead: typeof patch.notifyDead === 'boolean' ? patch.notifyDead : cur.notifyDead,
      notifyDisconnected:
        typeof patch.notifyDisconnected === 'boolean'
          ? patch.notifyDisconnected
          : cur.notifyDisconnected,
      notifyAutoStopped:
        typeof patch.notifyAutoStopped === 'boolean'
          ? patch.notifyAutoStopped
          : cur.notifyAutoStopped,
      notifyLowItem:
        typeof patch.notifyLowItem === 'boolean' ? patch.notifyLowItem : cur.notifyLowItem,
      notifyOverweight:
        typeof patch.notifyOverweight === 'boolean' ? patch.notifyOverweight : cur.notifyOverweight,
      notifyRareLoot:
        typeof patch.notifyRareLoot === 'boolean' ? patch.notifyRareLoot : cur.notifyRareLoot,
      notifyWhisper:
        typeof patch.notifyWhisper === 'boolean' ? patch.notifyWhisper : cur.notifyWhisper,
      notifyThreeHourReport:
        typeof patch.notifyThreeHourReport === 'boolean'
          ? patch.notifyThreeHourReport
          : cur.notifyThreeHourReport,
    };
    await this.persist();
    return this.getAlertSettings();
  }

  getWatchdogSettings(): WatchdogSettings {
    return { ...this.watchdogSettings };
  }

  async updateWatchdogSettings(patch: Partial<WatchdogSettings>): Promise<WatchdogSettings> {
    const cur = this.watchdogSettings;
    this.watchdogSettings = {
      autoReconnectEnabled:
        typeof patch.autoReconnectEnabled === 'boolean'
          ? patch.autoReconnectEnabled
          : cur.autoReconnectEnabled,
      autoReconnectOnCrash:
        typeof patch.autoReconnectOnCrash === 'boolean'
          ? patch.autoReconnectOnCrash
          : cur.autoReconnectOnCrash,
      wsDisconnectGraceSec:
        typeof patch.wsDisconnectGraceSec === 'number' && Number.isFinite(patch.wsDisconnectGraceSec)
          ? Math.max(10, Math.min(600, Math.round(patch.wsDisconnectGraceSec)))
          : cur.wsDisconnectGraceSec,
      maxReconnectAttempts:
        typeof patch.maxReconnectAttempts === 'number' && Number.isFinite(patch.maxReconnectAttempts)
          ? Math.max(1, Math.min(20, Math.round(patch.maxReconnectAttempts)))
          : cur.maxReconnectAttempts,
      autoReloadOnGameUpdate:
        typeof patch.autoReloadOnGameUpdate === 'boolean'
          ? patch.autoReloadOnGameUpdate
          : cur.autoReloadOnGameUpdate,
      autoGcEnabled:
        typeof patch.autoGcEnabled === 'boolean' ? patch.autoGcEnabled : cur.autoGcEnabled,
      autoGcIntervalMin:
        typeof patch.autoGcIntervalMin === 'number' && Number.isFinite(patch.autoGcIntervalMin)
          ? Math.max(5, Math.min(240, Math.round(patch.autoGcIntervalMin)))
          : cur.autoGcIntervalMin,
      autoGcHeapThresholdMb:
        typeof patch.autoGcHeapThresholdMb === 'number' &&
        Number.isFinite(patch.autoGcHeapThresholdMb)
          ? Math.max(120, Math.min(2048, Math.round(patch.autoGcHeapThresholdMb)))
          : cur.autoGcHeapThresholdMb,
    };
    await this.persist();
    return this.getWatchdogSettings();
  }

  getRemoteSettings(): RemoteAccessStoredSettings {
    return { ...this.remoteSettings };
  }

  async updateRemoteSettings(patch: {
    enabled?: boolean;
    port?: number;
    readOnly?: boolean;
    pin?: string;
    rotateSecret?: boolean;
  }): Promise<RemoteAccessStoredSettings> {
    const cur = this.remoteSettings;
    const next: RemoteAccessStoredSettings = {
      ...cur,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
      port:
        typeof patch.port === 'number' &&
        Number.isInteger(patch.port) &&
        patch.port >= 1024 &&
        patch.port <= 65535
          ? patch.port
          : cur.port,
      readOnly: typeof patch.readOnly === 'boolean' ? patch.readOnly : cur.readOnly,
    };
    if (typeof patch.pin === 'string' && patch.pin.trim().length > 0) {
      const cleanPin = patch.pin.trim();
      if (cleanPin.length < 4 || cleanPin.length > 32) {
        throw new Error('Remote access PIN must be between 4 and 32 characters.');
      }
      const { salt, hash } = hashRemotePin(cleanPin);
      next.pinSalt = salt;
      next.pinHash = hash;
      next.sessionSecret = crypto.randomBytes(32).toString('hex');
    } else if (patch.rotateSecret) {
      next.sessionSecret = crypto.randomBytes(32).toString('hex');
    }
    if (next.enabled && !next.pinHash) {
      throw new Error('Set a PIN (4-32 characters) before enabling Remote LAN Access.');
    }
    this.remoteSettings = next;
    await this.persist();
    return this.getRemoteSettings();
  }

  private async persist(): Promise<void> {
    const doc: PersistedStateV2 = {
      version: 2,
      profiles: this.profiles,
      accounts: this.accounts,
      ecoSettings: this.ecoSettings,
      alertSettings: this.alertSettings,
      watchdogSettings: this.watchdogSettings,
      remoteSettings: this.remoteSettings,
    };
    const payload = JSON.stringify(doc, null, 2) + '\n';
    const tmpPath = `${this.accountsFile}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    this.writeQueue = this.writeQueue.then(async () => {
      await fs.mkdir(this.dataDir, { recursive: true });
      const handle = await fs.open(tmpPath, 'w', 0o600);
      try {
        await handle.writeFile(payload, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, this.accountsFile);
    });
    return this.writeQueue;
  }
}
