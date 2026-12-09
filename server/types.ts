export const ALLOWED_ORIGINS = [
  'https://lumivaraonline.com',
  'https://dev.cointh.com',
] as const;

export type AllowedOrigin = (typeof ALLOWED_ORIGINS)[number];

export type SessionStatus = 'disconnected' | 'connecting' | 'active';

export type LaunchMode = 'window' | 'headless' | 'clean-login';

export interface NearbyMob {
  id: string;
  name: string;
  level: number | null;
  hp: number | null;
  hpMax: number | null;
  x: number | null;
  y: number | null;
  elite: boolean;
  kills?: number | null;
  lastBaseExp?: number | null;
  lastJobExp?: number | null;
  lastSeenAt?: string | null;
  source?: 'ws' | 'event';
}

export interface NearbyPlayer {
  id: string;
  name: string;
  className: string | null;
  level: number | null;
  x: number | null;
  y: number | null;
  inParty: boolean;
}

export interface NearbyDrop {
  id: string;
  name: string;
  x: number | null;
  y: number | null;
  mine: boolean;
}

export interface InventoryItem {
  id: string;
  name: string;
  count: number;
  usedSession?: number;
  usedPerHour?: number | null;
  gainedPerHour?: number | null;
  emptyInMinutes?: number | null;
  keepsUp?: boolean;
}

export interface LootEntry {
  id: string;
  name: string;
  count: number;
  lastAt: string;
  kind?: 'item' | 'gear' | 'card';
  tier?: string | null;
}

export interface ActiveStatus {
  id: string;
  name: string;
  kind: 'buff' | 'debuff' | 'bonus';
  label: string | null;
}

export interface PartyMember {
  id: string;
  name: string;
  classId: string | null;
  className: string | null;
  level: number | null;
  hp: number | null;
  hpMax: number | null;
  hpPct: number | null;
  map: string | null;
  x: number | null;
  y: number | null;
  here: boolean;
  self: boolean;
  leader: boolean;
  dead: boolean;
  overLevelGap: boolean;
  tilesAway: number | null;
}

export interface PartyInviteNotice {
  kind: 'invite' | 'request' | 'merge';
  from: string;
  count?: number;
  at: string;
}

export interface PartyInfo {
  shareExp: boolean;
  shareLoot: boolean;
  expBonusPct: number | null;
  dropBonusPct: number | null;
  levelGap: number;
  members: PartyMember[];
  recentInvite: PartyInviteNotice | null;
}

export interface ItemUsageForecast {
  id: string;
  name: string;
  count: number;
  isPotion: boolean;
  usedSession: number;
  usedPerHour: number | null;
  gainedPerHour: number | null;
  emptyInMinutes: number | null;
  keepsUp: boolean;
}

export interface GearDurabilitySnapshot {
  lowestPct: number | null;
  lowestPiece: string | null;
  brokenPieces: string[];
  breaksInMinutes: number | null;
  breaksAtIso: string | null;
}

export interface FarmingPredictions {
  baseExpPerHour: number | null;
  baseExpEtaMinutes: number | null;
  baseExpPct: number | null;
  jobExpPerHour: number | null;
  jobExpEtaMinutes: number | null;
  jobExpPct: number | null;
  guildExpPerHour: number | null;
  silverPerHour: number | null;
  dropSilverPerHour: number | null;
  killsPerHour: number | null;
  takenPerMinute: number | null;
  takenHitsPerMinute: number | null;
  takenPerHit: number | null;
  gear: GearDurabilitySnapshot;
  consumables: ItemUsageForecast[];
}

export interface FarmReportLootItem {
  name: string;
  count: number;
  kind: 'item' | 'gear' | 'card';
}

export interface FarmReportAccountRow {
  accountId: string;
  accountName: string;
  characterName: string | null;
  profileId: string;
  map: string | null;
  online: boolean;
  playedMs: number;
  offlineMs: number;
  expPercentDelta: number | null;
  kills: number;
  silverDelta: number;
  dropSilver: number;
  dropPieces: number;
  deaths: number;
  deathsByPlayers: number;
  silverLostOnDeath: number;
  notableLoot: FarmReportLootItem[];
}

export interface FarmReportBlock {
  fromMs: number;
  toMs: number;
  hoursLabel: string;
  going: boolean;
  totals: {
    activeAccounts: number;
    totalKills: number;
    totalSilverDelta: number;
    totalDropSilver: number;
    totalDeaths: number;
    totalPlayedMs: number;
  };
  accounts: FarmReportAccountRow[];
}

export interface GameFeedItem {
  id: string;
  timestamp: string;
  kind: 'attack' | 'taken' | 'loot' | 'exp' | 'alert' | 'other';
  text: string;
}

export interface ChatFeedItem {
  id: string;
  timestamp: string;
  channel: 'world' | 'party' | 'guild' | 'whisper' | 'map' | 'trade' | 'lfg' | 'megaphone' | 'system';
  sender: string | null;
  text: string;
}

export interface TelemetryAlert {
  id: string;
  severity: 'warn' | 'danger';
  kind: 'dead' | 'disconnected' | 'auto-stopped' | 'low-item' | 'overweight' | 'mail';
  message: string;
}

export interface BotSettingsSummary {
  radius: number | null;
  anchorX: number | null;
  anchorY: number | null;
  attackAll: boolean | null;
  targetMonsters: string[];
  reviveEnabled: boolean | null;
  reviveLimit: number | null;
  reviveDelaySec: number | null;
  repairEnabled: boolean | null;
  repairDurability: number | null;
  dismantleEnabled: boolean | null;
  depositEnabled: boolean | null;
  depositSlots: number | null;
  extraSummary: string[];
  updatedAt: string | null;
}

export interface CharSelectOption {
  index: number;
  name: string;
  level: string | null;
  job: string | null;
  area: string | null;
  selected: boolean;
  blocked: boolean;
}

export interface FarmMeterSnapshot {
  visible: boolean;
  running: boolean;
  timeText: string | null;
  silverTotal: string | null;
  silverRate: string | null;
  expLabel: string | null;
  expTotal: string | null;
  expShare: string | null;
  expRate: string | null;
  damageTotal: string | null;
  dpsRate: string | null;
  killsTotal: string | null;
  killsRate: string | null;
  jobExpRate: string | null;
  etaText: string | null;
  recentDps: string | null;
  bestHit: string | null;
  critPct: string | null;
  updatedAt: string | null;
}

export interface GameTelemetry {
  attached: boolean;
  cdpPort: number | null;
  pageUrl: string | null;
  pageTitle: string | null;
  socketConnected: boolean;
  socketFrames: number;
  socketCloseCode: number | null;
  socketCloseReason: string | null;
  pingMs: number | null;
  serverOnline: number | null;
  mapPlayers: number | null;
  lastUpdateAt: string | null;

  // Measured via CDP Performance.getMetrics.
  memoryHeapMb: number | null;
  memoryHeapTotalMb: number | null;
  domNodes: number | null;

  inGame: boolean;
  screenState: 'unknown' | 'login' | 'char-select' | 'boot' | 'in-game';
  bootShown: boolean;
  bootQueue: boolean;
  bootMessage: string | null;
  charSelectOptions: CharSelectOption[];
  charSelectMessage: string | null;

  characterName: string | null;
  classId: string | null;
  level: string | null;
  job: string | null;
  field: string | null;
  channel: string | null;
  channelsTotal: number | null;
  posX: number | null;
  posY: number | null;
  dead: boolean;
  deathCause: string | null;
  mailPending: number;
  overweight: boolean;
  unspentPoints: string | null;
  statsSummary: string | null;
  hpText: string | null;
  spText: string | null;
  expText: string | null;
  jobExpText: string | null;
  weightText: string | null;

  silver: number | null;
  silverGained: number | null;
  silverPerHour: number | null;
  gold: number | null;
  goldGained: number | null;
  kills: number | null;
  killsGained: number | null;
  killsPerHour: number | null;
  expPerHour: number | null;
  expEtaMinutes: number | null;
  dpsRecent: number | null;
  dpsAverage: number | null;
  takenPerMinute: number | null;
  dropPieces: number;
  dropSilver: number | null;

  autoPlay: boolean | null;
  autoStatus: string | null;
  botSettings: BotSettingsSummary | null;
  batterySaverOn: boolean;
  pkMode: boolean | null;
  chatRoom: string | null;
  gameState: string | null;

  nearbyMonsters: number | null;
  mobs: NearbyMob[];
  players: NearbyPlayer[];
  drops: NearbyDrop[];
  loot: LootEntry[];
  inventory: InventoryItem[];
  statuses: ActiveStatus[];
  party: PartyMember[];
  partyInfo: PartyInfo | null;
  farmMeter: FarmMeterSnapshot | null;
  predictions: FarmingPredictions;
  gameEvents: GameFeedItem[];
  chatMessages: ChatFeedItem[];
  alerts: TelemetryAlert[];
}

export function createEmptyTelemetry(): GameTelemetry {
  return {
    attached: false,
    cdpPort: null,
    pageUrl: null,
    pageTitle: null,
    socketConnected: false,
    socketFrames: 0,
    socketCloseCode: null,
    socketCloseReason: null,
    pingMs: null,
    serverOnline: null,
    mapPlayers: null,
    lastUpdateAt: null,
    memoryHeapMb: null,
    memoryHeapTotalMb: null,
    domNodes: null,
    inGame: false,
    screenState: 'unknown',
    bootShown: false,
    bootQueue: false,
    bootMessage: null,
    charSelectOptions: [],
    charSelectMessage: null,
    characterName: null,
    classId: null,
    level: null,
    job: null,
    field: null,
    channel: null,
    channelsTotal: null,
    posX: null,
    posY: null,
    dead: false,
    deathCause: null,
    mailPending: 0,
    overweight: false,
    unspentPoints: null,
    statsSummary: null,
    hpText: null,
    spText: null,
    expText: null,
    jobExpText: null,
    weightText: null,
    silver: null,
    silverGained: null,
    silverPerHour: null,
    gold: null,
    goldGained: null,
    kills: null,
    killsGained: null,
    killsPerHour: null,
    expPerHour: null,
    expEtaMinutes: null,
    dpsRecent: null,
    dpsAverage: null,
    takenPerMinute: null,
    dropPieces: 0,
    dropSilver: null,
    autoPlay: null,
    autoStatus: null,
    botSettings: null,
    batterySaverOn: false,
    pkMode: null,
    chatRoom: null,
    gameState: null,
    nearbyMonsters: null,
    mobs: [],
    players: [],
    drops: [],
    loot: [],
    inventory: [],
    statuses: [],
    party: [],
    partyInfo: null,
    farmMeter: null,
    predictions: {
      baseExpPerHour: null,
      baseExpEtaMinutes: null,
      baseExpPct: null,
      jobExpPerHour: null,
      jobExpEtaMinutes: null,
      jobExpPct: null,
      guildExpPerHour: null,
      silverPerHour: null,
      dropSilverPerHour: null,
      killsPerHour: null,
      takenPerMinute: null,
      takenHitsPerMinute: null,
      takenPerHit: null,
      gear: {
        lowestPct: null,
        lowestPiece: null,
        brokenPieces: [],
        breaksInMinutes: null,
        breaksAtIso: null,
      },
      consumables: [],
    },
    gameEvents: [],
    chatMessages: [],
    alerts: [],
  };
}

export interface ProfileGroupRecord {
  id: string;
  name: string;
  proxyUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProxyTestResult {
  ok: boolean;
  normalizedDisplay: string | null;
  protocol: 'http' | 'https' | 'socks5' | 'socks4' | null;
  hasAuth: boolean;
  targetOrigin: AllowedOrigin;
  targetReachable: boolean;
  targetStatusCode: number | null;
  exitIp: string | null;
  latencyMs: number;
  checkedAt: string;
  message: string;
  error?: string;
}

export interface AccountRecord {
  id: string;
  profileId: string;
  name: string;
  origin: AllowedOrigin;
  preferredCharacter?: string | null;
  watchedItems?: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface SessionEvent {
  id: string;
  timestamp: string;
  type: 'info' | 'connected' | 'disconnected' | 'focused' | 'warning' | 'error';
  message: string;
}

export interface EngineMemorySnapshot {
  sharedEnginePid: number | null;
  engineRssMb: number | null;
  engineProcessCount: number;
  measuredAt: string | null;
}

export interface EcoSettings {
  useHeadlessShell: boolean;
  ultraEcoHeadless: boolean;
  blockAudioAssets: boolean;
  shrinkViewportOnHide: boolean;
  autoBatterySaver: boolean;
  lowRamEngine: boolean;
  autoHeadlessAfterLogin: boolean;
  autoSelectCharacter: boolean;
}

export const DEFAULT_ECO_SETTINGS: EcoSettings = {
  useHeadlessShell: true,
  ultraEcoHeadless: true,
  blockAudioAssets: true,
  shrinkViewportOnHide: true,
  autoBatterySaver: true,
  lowRamEngine: true,
  autoHeadlessAfterLogin: true,
  autoSelectCharacter: true,
};

export interface AlertSettings {
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  discordEnabled: boolean;
  discordWebhookUrl: string;
  cooldownSeconds: number;
  desktopNotifications: boolean;
  soundAlerts: boolean;
  notifyDead: boolean;
  notifyDisconnected: boolean;
  notifyAutoStopped: boolean;
  notifyLowItem: boolean;
  notifyOverweight: boolean;
  notifyRareLoot: boolean;
  notifyWhisper: boolean;
  notifyThreeHourReport: boolean;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  discordEnabled: false,
  discordWebhookUrl: '',
  cooldownSeconds: 180,
  desktopNotifications: true,
  soundAlerts: false,
  notifyDead: true,
  notifyDisconnected: true,
  notifyAutoStopped: true,
  notifyLowItem: true,
  notifyOverweight: true,
  notifyRareLoot: true,
  notifyWhisper: true,
  notifyThreeHourReport: true,
};

export interface WatchdogSettings {
  autoReconnectEnabled: boolean;
  autoReconnectOnCrash: boolean;
  wsDisconnectGraceSec: number;
  maxReconnectAttempts: number;
  autoReloadOnGameUpdate: boolean;
  autoGcEnabled: boolean;
  autoGcIntervalMin: number;
  autoGcHeapThresholdMb: number;
}

export const DEFAULT_WATCHDOG_SETTINGS: WatchdogSettings = {
  autoReconnectEnabled: true,
  autoReconnectOnCrash: true,
  wsDisconnectGraceSec: 35,
  maxReconnectAttempts: 5,
  autoReloadOnGameUpdate: false,
  autoGcEnabled: true,
  autoGcIntervalMin: 20,
  autoGcHeapThresholdMb: 280,
};

export interface RemoteAccessStoredSettings {
  enabled: boolean;
  port: number;
  readOnly: boolean;
  pinSalt: string;
  pinHash: string;
  sessionSecret: string;
}

export interface RemoteAccessInfo {
  enabled: boolean;
  listening: boolean;
  port: number;
  readOnly: boolean;
  hasPin: boolean;
  urls: string[];
  error?: string | null;
}

export interface ScreenshotResult {
  ok: boolean;
  dataUrl: string | null;
  capturedAt: string | null;
  screenState?: GameTelemetry['screenState'];
  launchMode?: LaunchMode | null;
  message?: string;
}

export interface AccountWithSession extends AccountRecord {
  watchedItems: Record<string, number>;
  status: SessionStatus;
  launchMode: LaunchMode | null;
  transitioningTo: LaunchMode | null;
  windowHidden: boolean;
  pid: number | null;
  browserName: string | null;
  activeProxyDisplay: string | null;
  profileDir: string;
  hasPersistedProfile: boolean;
  connectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastExitCode: number | null;
  /** Estimated OS RAM share or standalone RSS (MB), null when disconnected or unmeasured */
  memoryRssMb: number | null;
  telemetry: GameTelemetry;
  events: SessionEvent[];
}

export interface ProfileGroupSummary extends ProfileGroupRecord {
  proxyDisplay: string | null;
  proxyConfigured: boolean;
  proxyHasAuth: boolean;
  accountCount: number;
  activeCount: number;
  totalHeapMb: number | null;
  totalRssMb: number | null;
}

export interface DetectedBrowser {
  id: string;
  name: string;
  executablePath: string;
}

export interface HeadlessShellInfo {
  installed: boolean;
  executablePath: string | null;
  version: string | null;
  source: 'env' | 'managed' | 'cache' | 'system' | null;
  platformTag: string;
}

export interface OriginProbeResult {
  origin: AllowedOrigin;
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number;
  xFrameOptions: string | null;
  contentSecurityPolicy: string | null;
  frameBlocked: boolean;
  checkedAt: string;
  error?: string;
}

export interface GameVersionInfo {
  origin: AllowedOrigin;
  version: string | null;
  latestId: string | null;
  latestDate: string | null;
  latestTime: string | null;
  latestTitle: string | null;
  checkedAt: string;
  changedSinceBoot: boolean;
  error?: string;
}

export interface HealthInfo {
  ok: boolean;
  mode: 'local-companion';
  engineArchitecture: 'shared-multi-profile';
  sharedEnginePid: number | null;
  platform: string;
  dataDir: string;
  browsers: DetectedBrowser[];
  defaultBrowser: DetectedBrowser | null;
  headlessShell: HeadlessShellInfo;
  allowedOrigins: readonly AllowedOrigin[];
}
