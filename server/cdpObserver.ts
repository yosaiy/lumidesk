import crypto from 'node:crypto';
import {
  createEmptyTelemetry,
  DEFAULT_ECO_SETTINGS,
  type BotSettingsSummary,
  type CharSelectOption,
  type ChatFeedItem,
  type EcoSettings,
  type FarmMeterSnapshot,
  type GameFeedItem,
  type GameTelemetry,
  type GearDurabilitySnapshot,
  type InventoryItem,
  type ItemUsageForecast,
  type LootEntry,
  type NearbyMob,
  type PartyInfo,
  type PartyInviteNotice,
  type PartyMember,
  type TelemetryAlert,
} from './types.ts';

const AUDIO_BLOCK_PATTERNS = [
  '*.mp3',
  '*.mp3?*',
  '*.ogg',
  '*.ogg?*',
  '*.wav',
  '*.wav?*',
  '*.m4a',
  '*.m4a?*',
  '*.flac',
  '*.flac?*',
];

const ULTRA_ECO_MEDIA_FONT_PATTERNS = [
  '*.woff',
  '*.woff?*',
  '*.woff2',
  '*.woff2?*',
  '*.ttf',
  '*.ttf?*',
  '*.otf',
  '*.otf?*',
  '*.eot',
  '*.eot?*',
  '*.mp4',
  '*.mp4?*',
  '*.webm',
  '*.webm?*',
];

export interface CdpCookieParam {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  expires?: number;
}

interface CdpTarget {
  id: string;
  type: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

interface DomPartyMemberRaw {
  id: string;
  name: string;
  classId: string | null;
  className: string | null;
  level: number | null;
  hp: number | null;
  hpMax: number | null;
  hpPct: number | null;
  map: string | null;
  here: boolean;
  self: boolean;
  leader: boolean;
  dead: boolean;
  overLevelGap: boolean;
}

interface DomHudSnapshot {
  pageUrl: string | null;
  pageTitle: string | null;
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
  silver: number | null;
  gold: number | null;
  kills: number | null;
  autoPlay: boolean | null;
  autoStatus: string | null;
  batterySaverOn: boolean;
  pkMode: boolean | null;
  chatRoom: string | null;
  gameState: string | null;
  unspentPoints: string | null;
  statsSummary: string | null;
  hpText: string | null;
  spText: string | null;
  expText: string | null;
  jobExpText: string | null;
  weightText: string | null;
  farmMeter: FarmMeterSnapshot | null;
  domPartyMembers: DomPartyMemberRaw[];
}

interface BindingMessage {
  type: 'hud' | 'event' | 'chat' | 'loot-notice';
  source?: 'log' | 'exp' | 'chat';
  text?: string;
  lootKind?: 'item' | 'gear' | 'card';
  lootTier?: string | null;
  hud?: DomHudSnapshot;
}

const MAX_FEED_ITEMS = 100;
const MAX_CHAT_ITEMS = 80;
const BINDING_NAME = '__lumideskEmit';

/**
 * Strictly read-only HUD DOM snapshot helper (shared by both instant observer and fallback poll).
 */
const READONLY_HUD_FUNCTION_SRC = `function readHudSnapshot() {
  const clean = (val) => {
    if (!val) return null;
    const s = String(val).replace(/\\s+/g, ' ').trim();
    return s.length ? s : null;
  };
  const parseNum = (val) => {
    if (!val) return null;
    const cleaned = String(val).replace(/[^0-9.-]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  };
  const textOf = (sel) => clean(document.querySelector(sel)?.textContent);

  const saver = document.body?.classList?.contains('battery-saver-on') ?? false;
  const isVisible = (el) => {
    if (!el || el.hidden) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden';
  };
  const charSelectEl = document.querySelector('.login-card.char-select');
  const loginCardEl = document.querySelector('.login-card:not(.char-select)');
  const loginOpen = document.documentElement?.classList?.contains('login-open') ?? false;
  const charSelectVisible = Boolean(charSelectEl && isVisible(charSelectEl) && isVisible(charSelectEl.parentElement));
  const loginVisible = Boolean(
    !charSelectVisible &&
    loginCardEl &&
    isVisible(loginCardEl) &&
    isVisible(loginCardEl.parentElement)
  );
  const bootEl = document.getElementById('boot-screen');
  const bootVisible = isVisible(bootEl);
  const queueEl = document.getElementById('boot-queue');
  const bootQueue = Boolean(queueEl && !queueEl.hidden);

  const href = location.href || '';
  const host = (location.hostname || '').toLowerCase();
  const pathname = (location.pathname || '').toLowerCase();
  const isOAuthPage =
    host.includes('accounts.google.') ||
    host.includes('google.com') ||
    pathname.startsWith('/auth');

  let screenState = 'unknown';
  let bootShown = false;
  let bootMessage = null;
  if (isOAuthPage) {
    screenState = 'login';
    bootShown = true;
    bootMessage = 'Completing Google Sign-In in the login window...';
  } else if (charSelectVisible) {
    screenState = 'char-select';
    bootShown = true;
    bootMessage = 'Character Select: choose a character and click Start Game in the game window.';
  } else if (loginVisible) {
    screenState = 'login';
    bootShown = true;
    bootMessage = textOf('#login-message') || 'Sign in with Google in the game window.';
  } else if (bootVisible || loginOpen) {
    screenState = 'boot';
    bootShown = true;
    bootMessage = textOf('#boot-message');
  } else {
    const hasHudRoot = Boolean(
      document.getElementById('bot-run') ||
      document.querySelector('.bot-hero') ||
      document.querySelector('.map-name') ||
      document.getElementById('basic-silver') ||
      document.querySelector('.basic-silver') ||
      document.getElementById('kills')
    );
    if (hasHudRoot) {
      screenState = 'in-game';
    } else {
      screenState = 'boot';
      bootShown = true;
      bootMessage = 'Loading Lumivara Online...';
    }
  }

  let field = null;
  const mapEl = document.querySelector('.map-name');
  if (mapEl) {
    const clone = mapEl.cloneNode(true);
    clone.querySelectorAll('small').forEach((el) => el.remove());
    field = clean(clone.textContent);
  }

  const botBtn = document.getElementById('bot-run');
  const botHero = document.querySelector('.bot-hero');
  let autoPlay = null;
  if (botBtn && botBtn.hasAttribute('aria-pressed')) {
    autoPlay = botBtn.getAttribute('aria-pressed') === 'true';
  } else if (botHero && botHero.hasAttribute('data-state')) {
    const ds = botHero.getAttribute('data-state');
    if (ds === 'running' || ds === 'active') autoPlay = true;
    else if (ds === 'stopped' || ds === 'idle') autoPlay = false;
  }

  const pkBtn = document.getElementById('pk-mode');
  const pkMode =
    pkBtn && pkBtn.hasAttribute('aria-pressed')
      ? pkBtn.getAttribute('aria-pressed') === 'true'
      : null;

  const chatSelect = document.querySelector('select[data-chat-room]');
  const chatRoom = chatSelect && 'value' in chatSelect ? clean(chatSelect.value) : null;

  const silverRaw = textOf('#basic-silver') ?? textOf('.basic-silver b');
  const goldRaw =
    textOf('#basic-gold') ??
    textOf('.basic-gold b') ??
    textOf('[data-currency="gold"]');
  const killsRaw = textOf('#kills');

  let charSelectOptions = [];
  let charSelectMessage = null;
  if (charSelectVisible && charSelectEl) {
    charSelectMessage = clean(charSelectEl.querySelector('.char-message')?.textContent);
    const slotNodes = Array.from(
      charSelectEl.querySelectorAll('.char-slots button.char-slot:not(.char-empty)')
    );
    charSelectOptions = slotNodes
      .map((slot, idx) => {
        const name = clean(slot.querySelector('.char-plate strong')?.textContent);
        if (!name) return null;
        return {
          index: idx,
          name,
          level: clean(slot.querySelector('.char-level')?.textContent),
          job: clean(slot.querySelector('.char-line')?.textContent),
          area: clean(slot.querySelector(':scope > small')?.textContent),
          selected: slot.getAttribute('aria-selected') === 'true',
          blocked: Boolean(slot.querySelector('.char-banned')),
        };
      })
      .filter(Boolean);
  }

  const extractClassFromStyle = (str) => {
    if (!str) return null;
    const m = String(str).match(/char-([a-z0-9_-]+)\\.webp/i) || String(str).match(/portrait-([a-z0-9_-]+)\\.webp/i);
    return m ? m[1].toLowerCase() : null;
  };

  let selfClassId =
    extractClassFromStyle(document.querySelector('.party-member.self .party-face')?.getAttribute('style')) ||
    extractClassFromStyle(document.getElementById('mm-avatar')?.getAttribute('src')) ||
    null;

  let farmMeter = null;
  const fmEl = document.getElementById('farm-meter');
  if (fmEl) {
    const fmVal = (k) => clean(fmEl.querySelector('[data-k="' + k + '"]')?.textContent);
    farmMeter = {
      visible: true,
      running: fmEl.classList.contains('running'),
      timeText: fmVal('time'),
      silverTotal: fmVal('silverTotal'),
      silverRate: fmVal('silverRate'),
      expLabel: fmVal('expLabel'),
      expTotal: fmVal('expTotal'),
      expShare: fmVal('expShare'),
      expRate: fmVal('expRate'),
      damageTotal: fmVal('dpsTotal'),
      dpsRate: fmVal('dpsRate'),
      killsTotal: fmVal('killsTotal'),
      killsRate: fmVal('killsRate'),
      jobExpRate: fmVal('job'),
      etaText: fmVal('eta') === '\u2014' ? null : fmVal('eta'),
      recentDps: fmVal('recent'),
      bestHit: fmVal('best'),
      critPct: fmVal('crit'),
      updatedAt: new Date().toISOString(),
    };
  }

  const domPartyMembers = [];
  const partyNodes = Array.from(document.querySelectorAll('#party-panel .party-member, .party-member'));
  const seenPartyIds = new Set();
  for (let idx = 0; idx < partyNodes.length; idx++) {
    const row = partyNodes[idx];
    const hpEl = row.querySelector('.party-hp');
    const memberId = clean(hpEl?.getAttribute('data-hp')) || clean(row.getAttribute('data-pick')) || ('dom-party-' + idx);
    if (seenPartyIds.has(memberId)) continue;
    seenPartyIds.add(memberId);

    const whoB = row.querySelector('.party-who b');
    let name = null;
    if (whoB) {
      const clone = whoB.cloneNode(true);
      clone.querySelectorAll('.party-crown, img').forEach((n) => n.remove());
      name = clean(clone.textContent);
    }
    if (!name) continue;

    const faceStyle = row.querySelector('.party-face')?.getAttribute('style') || '';
    const mClassId = extractClassFromStyle(faceStyle);
    const mClassName = clean(row.querySelector('.party-job')?.textContent);
    const smallText = clean(row.querySelector('.party-who small')?.textContent) || '';
    const lvMatch = smallText.match(/Lv\\.?\\s*(\\d+)/i);
    const level = lvMatch ? Number(lvMatch[1]) : null;
    const hpWidthStr = hpEl?.style?.width || '';
    const hpPctMatch = hpWidthStr.match(/(\\d+(?:\\.\\d+)?)\\s*%/);
    let hpPct = hpPctMatch ? Math.max(0, Math.min(100, Math.round(Number(hpPctMatch[1])))) : null;
    let hp = null;
    let hpMax = null;
    const titleStr = row.getAttribute('title') || '';
    const hpTitleMatch = titleStr.match(/HP\\s*([\\d,]+)\\s*\\/\\s*([\\d,]+)/i);
    if (hpTitleMatch) {
      hp = Number(hpTitleMatch[1].replace(/,/g, ''));
      hpMax = Number(hpTitleMatch[2].replace(/,/g, ''));
      if (hpMax > 0 && hpPct === null) {
        hpPct = Math.max(0, Math.min(100, Math.round((hp / hpMax) * 100)));
      }
    }
    const isSelfRow = row.classList.contains('self');
    if (isSelfRow && mClassId && !selfClassId) selfClassId = mClassId;

    domPartyMembers.push({
      id: memberId,
      name,
      classId: mClassId,
      className: mClassName,
      level,
      hp,
      hpMax,
      hpPct,
      map: clean(row.querySelector('.party-away')?.textContent),
      here: !row.classList.contains('away'),
      self: isSelfRow,
      leader: Boolean(row.querySelector('.party-crown')),
      dead: row.classList.contains('dead'),
      overLevelGap: Boolean(row.querySelector('.party-far')),
    });
  }

  return {
    pageUrl: location.href || null,
    pageTitle: document.title || null,
    screenState,
    bootShown,
    bootQueue,
    bootMessage,
    charSelectOptions,
    charSelectMessage,
    characterName: textOf('.identity h2'),
    classId: selfClassId,
    level: textOf('#level'),
    job: textOf('#basic-job') ?? textOf('#mm-player-class'),
    field,
    silver: parseNum(silverRaw),
    gold: parseNum(goldRaw),
    kills: parseNum(killsRaw),
    autoPlay,
    autoStatus: textOf('#bot-status'),
    batterySaverOn: saver,
    pkMode,
    chatRoom,
    gameState: textOf('#state'),
    unspentPoints: textOf('#points'),
    statsSummary: textOf('#stats'),
    hpText: (saver && textOf('.bs-hp span')) || textOf('#hp-text'),
    spText: (saver && textOf('.bs-sp span')) || textOf('#sp-text'),
    expText: textOf('#exp-text'),
    jobExpText: textOf('#basic-job-exp'),
    weightText: textOf('#basic-weight'),
    farmMeter,
    domPartyMembers,
  };
}`;

const READONLY_HUD_EXPRESSION = `(() => { ${READONLY_HUD_FUNCTION_SRC} return readHudSnapshot(); })()`;

// Read-only MutationObserver on Lumivara logs/chat/HUD; pushes via CDP Runtime.addBinding.
// WeakSet<Node> emits each newly added DOM node once without dropping repeated identical lines.
const INSTALL_READONLY_OBSERVER_EXPRESSION = `(() => {
  if (window.__lumideskObserverInstalled) return 'already-installed';
  if (typeof window.${BINDING_NAME} !== 'function') return 'no-binding';
  window.__lumideskObserverInstalled = true;

  ${READONLY_HUD_FUNCTION_SRC}

  const seenNodes = new WeakSet();
  const clean = (val) => {
    if (!val) return null;
    const s = String(val).replace(/\\s+/g, ' ').trim();
    return s.length ? s : null;
  };
  const send = (payload) => {
    try {
      window.${BINDING_NAME}(JSON.stringify(payload));
    } catch {
      // Ignore if binding detached
    }
  };

  const emitLineNode = (node, source) => {
    if (!node || seenNodes.has(node)) return;
    if (node.nodeType === 1) {
      const el = node;
      const tag = el.tagName;
      if (tag === 'FORM' || tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'STYLE' || tag === 'SCRIPT') return;
      if (el.classList?.contains('chat-footer') || el.id === 'mm-chat-form') return;
    }
    const text = clean(node.textContent);
    if (!text || text.length > 320) return;
    if (source === 'chat' && text.includes('แชทผู้เล่นใช้งานได้ในโหมดออนไลน์')) return;
    seenNodes.add(node);
    if (source === 'chat') {
      send({ type: 'chat', source: 'chat', text });
    } else {
      send({ type: 'event', source, text });
    }
  };

  const watchLogContainer = (el, source, initialLimit) => {
    if (!el || el.__lumideskWatched) return;
    el.__lumideskWatched = true;

    // Emit existing history once (in chronological order, oldest -> newest)
    const initialChildren = Array.from(el.children).slice(-initialLimit);
    for (const child of initialChildren) {
      emitLineNode(child, source);
    }

    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes.length > 0) {
          for (const added of m.addedNodes) {
            if (added.nodeType === 1 || added.nodeType === 3) {
              emitLineNode(added, source);
            }
          }
        }
      }
    });
    obs.observe(el, { childList: true, subtree: false });
  };

  const watchChatContainer = (panel) => {
    if (!panel || panel.__lumideskWatched) return;
    panel.__lumideskWatched = true;

    const isChatLine = (node) => {
      if (!node || node.nodeType !== 1) return false;
      const el = node;
      if (el.closest?.('form') || el.classList?.contains('chat-footer')) return false;
      const tag = el.tagName;
      if (tag === 'FORM' || tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON') return false;
      // Only emit leaf-ish line items (avoid emitting an entire message list wrapper)
      const childBlocks = el.querySelectorAll('div, p, li');
      return childBlocks.length <= 2;
    };

    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const added of m.addedNodes) {
          if (isChatLine(added)) {
            emitLineNode(added, 'chat');
          } else if (added.nodeType === 1) {
            const innerLines = added.querySelectorAll('div, p, li');
            for (const line of innerLines) {
              if (isChatLine(line)) emitLineNode(line, 'chat');
            }
          }
        }
      }
    });
    obs.observe(panel, { childList: true, subtree: true });

    // Emit up to 15 existing chat lines on attach
    const existing = Array.from(panel.querySelectorAll('div, p, li')).filter(isChatLine).slice(-15);
    for (const line of existing) emitLineNode(line, 'chat');
  };

  // Throttled instant HUD push when key HUD values mutate
  let hudTimer = null;
  const scheduleHudPush = () => {
    if (hudTimer) return;
    hudTimer = setTimeout(() => {
      hudTimer = null;
      send({ type: 'hud', hud: readHudSnapshot() });
    }, 150);
  };

  const watchLootNotices = (container) => {
    if (!container || container.__lumideskWatched) return;
    container.__lumideskWatched = true;

    const emitLootNotice = (node) => {
      if (!node || node.nodeType !== 1 || seenNodes.has(node)) return;
      seenNodes.add(node);
      const el = node;
      const tier = clean(el.querySelector('.loot-tier')?.textContent);
      const bodyTitle = clean(el.querySelector('.loot-body b, .loot-body strong, .loot-title')?.textContent);
      const ribbon = clean(el.querySelector('.loot-ribbon')?.textContent) ?? '';
      const spanText = clean(el.querySelector('span')?.textContent);
      const fullText = clean(el.textContent);

      let lootKind = 'item';
      if (ribbon.includes('การ์ด') || /card/i.test(ribbon)) lootKind = 'card';
      else if (ribbon.includes('อุปกรณ์') || /gear|equip/i.test(ribbon) || tier) lootKind = 'gear';

      const text = bodyTitle || spanText || fullText;
      if (!text) return;
      send({ type: 'loot-notice', text, lootKind, lootTier: tier });
    };

    for (const child of Array.from(container.children)) {
      emitLootNotice(child);
    }

    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const added of m.addedNodes) emitLootNotice(added);
      }
    });
    obs.observe(container, { childList: true, subtree: false });
  };

  const attachAll = () => {
    watchLogContainer(document.getElementById('log'), 'log', 20);
    watchLogContainer(document.getElementById('exp-log'), 'exp', 15);
    const chatLines = document.getElementById('chat-lines');
    if (chatLines) {
      watchLogContainer(chatLines, 'chat', 15);
    } else {
      watchChatContainer(document.getElementById('player-chat-panel'));
    }
    watchLootNotices(document.getElementById('loot-notices'));

    // Watch document.body for lazy #loot-notices mount
    if (document.body && !document.body.__lumideskBodyWatched) {
      document.body.__lumideskBodyWatched = true;
      const bodyObs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const added of m.addedNodes) {
            if (added.nodeType === 1 && added.id === 'loot-notices') {
              watchLootNotices(added);
            }
          }
        }
      });
      bodyObs.observe(document.body, { childList: true, subtree: false });
    }

    const hudTargets = [
      '#basic-silver',
      '#basic-gold',
      '#kills',
      '#hp-text',
      '#sp-text',
      '#exp-text',
      '#bot-run',
      '#bot-status',
      '#pk-mode',
      '#boot-screen',
      '.map-name',
    ];
    for (const sel of hudTargets) {
      const el = document.querySelector(sel);
      if (el && !el.__lumideskHudWatched) {
        el.__lumideskHudWatched = true;
        const obs = new MutationObserver(scheduleHudPush);
        obs.observe(el, {
          childList: true,
          characterData: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-pressed', 'hidden', 'style', 'data-state'],
        });
      }
    }
  };

  attachAll();
  // Re-check once after 1.5s in case the SPA mounts chat/log containers lazily after boot
  setTimeout(attachAll, 1500);
  setTimeout(attachAll, 4500);

  send({ type: 'hud', hud: readHudSnapshot() });
  return 'installed';
})()`;

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^0-9.-]/g, '');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function parseRatio(text: string | null): { current: number; max: number } | null {
  if (!text) return null;
  const match = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const current = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0) return null;
  return { current, max };
}

function classifyChatChannel(raw: unknown): ChatFeedItem['channel'] {
  const s = typeof raw === 'string' ? raw.toLowerCase().trim() : '';
  if (
    s === 'world' ||
    s === 'party' ||
    s === 'guild' ||
    s === 'whisper' ||
    s === 'map' ||
    s === 'trade' ||
    s === 'lfg' ||
    s === 'megaphone' ||
    s === 'system'
  ) {
    return s;
  }
  if (s.includes('pm') || s.includes('dm')) return 'whisper';
  if (s.includes('sys')) return 'system';
  return 'world';
}

function classifyLogLine(line: string, source: 'log' | 'exp'): GameFeedItem['kind'] {
  if (source === 'exp') return 'exp';
  const lower = line.toLowerCase();
  if (
    lower.includes('dead') ||
    lower.includes('died') ||
    lower.includes('ตาย') ||
    lower.includes('หลุด') ||
    lower.includes('disconnect')
  ) {
    return 'alert';
  }
  if (
    lower.includes('took') ||
    lower.includes('โดน') ||
    lower.includes('ถูกตี') ||
    lower.includes('received')
  ) {
    return 'taken';
  }
  if (
    lower.includes('crit') ||
    lower.includes('hit ') ||
    lower.includes('dmg') ||
    lower.includes('damage') ||
    lower.includes('โจมตี') ||
    lower.includes('ดาเมจ')
  ) {
    return 'attack';
  }
  if (
    lower.includes('drop') ||
    lower.includes('loot') ||
    lower.includes('picked up') ||
    lower.includes('silver') ||
    lower.includes('gold') ||
    lower.includes('เก็บ') ||
    lower.includes('ได้รับไอเทม')
  ) {
    return 'loot';
  }
  if (lower.includes('exp') || lower.includes('level') || lower.includes('เลเวล')) {
    return 'exp';
  }
  return 'other';
}

export function evaluateTelemetryAlerts(
  telemetry: GameTelemetry,
  watchedItems: Record<string, number>,
): TelemetryAlert[] {
  const alerts: TelemetryAlert[] = [];

  if (telemetry.dead) {
    alerts.push({
      id: 'alert-dead',
      severity: 'danger',
      kind: 'dead',
      message: telemetry.deathCause
        ? `Character is dead (${telemetry.deathCause})`
        : 'Character is dead',
    });
  }

  if (telemetry.attached && telemetry.inGame && !telemetry.socketConnected && telemetry.socketFrames > 0) {
    alerts.push({
      id: 'alert-ws-disconnected',
      severity: 'danger',
      kind: 'disconnected',
      message: telemetry.socketCloseCode
        ? `Game WebSocket closed (code ${telemetry.socketCloseCode})`
        : 'Game WebSocket disconnected',
    });
  }

  if (telemetry.overweight) {
    alerts.push({
      id: 'alert-overweight',
      severity: 'warn',
      kind: 'overweight',
      message: 'Character is overweight',
    });
  }

  if (telemetry.mailPending > 0) {
    alerts.push({
      id: 'alert-mail',
      severity: 'warn',
      kind: 'mail',
      message: `${telemetry.mailPending} unread in-game mail waiting`,
    });
  }

  for (const [itemName, minCount] of Object.entries(watchedItems)) {
    if (!Number.isFinite(minCount) || minCount <= 0) continue;
    if (telemetry.inventory.length === 0) continue;
    const match = telemetry.inventory.find(
      (it) =>
        it.name.toLowerCase() === itemName.toLowerCase() ||
        it.id.toLowerCase() === itemName.toLowerCase(),
    );
    const current = match?.count ?? 0;
    if (current < minCount) {
      alerts.push({
        id: `alert-item-${itemName.toLowerCase()}`,
        severity: 'warn',
        kind: 'low-item',
        message: `Low stock: ${match?.name ?? itemName} (${current} left, threshold ${minCount})`,
      });
    }
  }

  return alerts;
}

export function parseBotSettingsPayload(
  raw: Record<string, unknown>,
  prev: BotSettingsSummary | null = null,
): BotSettingsSummary {
  const next: BotSettingsSummary = prev
    ? {
      ...prev,
      targetMonsters: [...prev.targetMonsters],
      extraSummary: [...prev.extraSummary],
    }
    : {
      radius: null,
      anchorX: null,
      anchorY: null,
      attackAll: null,
      targetMonsters: [],
      reviveEnabled: null,
      reviveLimit: null,
      reviveDelaySec: null,
      repairEnabled: null,
      repairDurability: null,
      dismantleEnabled: null,
      depositEnabled: null,
      depositSlots: null,
      extraSummary: [],
      updatedAt: null,
    };

  const rangeObj =
    raw.range && typeof raw.range === 'object' && !Array.isArray(raw.range)
      ? (raw.range as Record<string, unknown>)
      : raw.botRange && typeof raw.botRange === 'object' && !Array.isArray(raw.botRange)
        ? (raw.botRange as Record<string, unknown>)
        : null;

  const radiusNum = asFiniteNumber(
    raw.radius ??
    (typeof raw.range === 'number' || typeof raw.range === 'string' ? raw.range : undefined) ??
    rangeObj?.radius ??
    rangeObj?.r,
  );
  if (radiusNum !== null && radiusNum >= 0) {
    next.radius = Math.round(radiusNum);
  }
  const ax = asFiniteNumber(raw.anchorX ?? raw.homeX ?? rangeObj?.x);
  const ay = asFiniteNumber(raw.anchorY ?? raw.homeY ?? rangeObj?.y);
  if (ax !== null && ay !== null) {
    next.anchorX = Math.round(ax);
    next.anchorY = Math.round(ay);
  }

  if (typeof raw.attackAll === 'boolean') {
    next.attackAll = raw.attackAll;
  }
  const rawTargets = raw.targetMonsters ?? raw.targetMobs ?? raw.targets ?? raw.monsters;
  if (Array.isArray(rawTargets)) {
    next.targetMonsters = rawTargets
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          return asString(rec.name) ?? asString(rec.id) ?? '';
        }
        return '';
      })
      .filter((s) => s.length > 0)
      .slice(0, 20);
  }

  if (typeof raw.revive === 'boolean') {
    next.reviveEnabled = raw.revive;
  } else if (raw.revive && typeof raw.revive === 'object' && !Array.isArray(raw.revive)) {
    const rev = raw.revive as Record<string, unknown>;
    if (typeof rev.enabled === 'boolean') next.reviveEnabled = rev.enabled;
    const lim = asFiniteNumber(rev.limit);
    if (lim !== null) next.reviveLimit = Math.round(lim);
    const del = asFiniteNumber(rev.delay ?? rev.second ?? rev.delaySec);
    if (del !== null) next.reviveDelaySec = Math.round(del);
  }
  if (typeof raw.reviveEnabled === 'boolean') next.reviveEnabled = raw.reviveEnabled;

  if (typeof raw.repair === 'boolean') {
    next.repairEnabled = raw.repair;
  } else if (raw.repair && typeof raw.repair === 'object' && !Array.isArray(raw.repair)) {
    const rep = raw.repair as Record<string, unknown>;
    if (typeof rep.enabled === 'boolean') next.repairEnabled = rep.enabled;
    const dur = asFiniteNumber(rep.durability ?? rep.threshold ?? rep.minDurability);
    if (dur !== null) next.repairDurability = Math.round(dur);
  }
  const topDur = asFiniteNumber(raw.durability);
  if (topDur !== null) {
    next.repairDurability = Math.round(topDur);
  }

  if (typeof raw.dismantle === 'boolean') {
    next.dismantleEnabled = raw.dismantle;
  } else if (raw.dismantle && typeof raw.dismantle === 'object' && !Array.isArray(raw.dismantle)) {
    const dis = raw.dismantle as Record<string, unknown>;
    if (typeof dis.enabled === 'boolean') next.dismantleEnabled = dis.enabled;
  }

  if (typeof raw.deposit === 'boolean') {
    next.depositEnabled = raw.deposit;
  } else if (raw.deposit && typeof raw.deposit === 'object' && !Array.isArray(raw.deposit)) {
    const dep = raw.deposit as Record<string, unknown>;
    if (typeof dep.enabled === 'boolean') next.depositEnabled = dep.enabled;
    const slots = asFiniteNumber(dep.slots ?? dep.freeSlots);
    if (slots !== null) next.depositSlots = Math.round(slots);
  }
  const topSlots = asFiniteNumber(raw.slots);
  if (topSlots !== null) {
    next.depositSlots = Math.round(topSlots);
  }

  const extras: string[] = [];
  const hpPot = asFiniteNumber(raw.hpPercent ?? raw.hpThreshold ?? raw.autoHp);
  if (hpPot !== null) extras.push(`HP Pot < ${Math.round(hpPot)}%`);
  const spPot = asFiniteNumber(raw.spPercent ?? raw.spThreshold ?? raw.autoSp);
  if (spPot !== null) extras.push(`SP Pot < ${Math.round(spPot)}%`);
  const mapTarget = asString(raw.map) ?? asString(raw.field) ?? asString(raw.huntMap);
  if (mapTarget) extras.push(`Map: ${mapTarget}`);
  if (typeof raw.townTrip === 'boolean') extras.push(`Town Trip: ${raw.townTrip ? 'ON' : 'OFF'}`);
  if (extras.length > 0) {
    next.extraSummary = extras;
  }

  next.updatedAt = new Date().toISOString();
  return next;
}

const TILE_PX = 32;
const FIVE_MIN_MS = 5 * 60_000;

function parseNumericLevel(levelText: string | null): number | null {
  if (!levelText) return null;
  const match = levelText.match(/(\d+)/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

function normalizeBonusPct(raw: unknown): number | null {
  const n = asFiniteNumber(raw);
  if (n === null || n < 0) return null;
  // Lumivara/LumiDash sends ratios like 0.25 (= 25%) or direct percentages like 25
  if (n > 0 && n <= 2.5) {
    return Math.round(n * 1000) / 10;
  }
  return Math.round(n * 10) / 10;
}

const KNOWN_CLASS_IDS = new Set([
  'novice',
  'swordman',
  'mage',
  'archer',
  'acolyte',
  'merchant',
  'thief',
  'mamushi',
  'nekobaku',
  'kensei',
  'ironfist',
  'necromancer',
  'king',
  'sinister',
  'templar',
  'angler',
  'harvestknight',
  'berserker',
  'battlechef',
  'mechanist',
  'spellblade',
]);

export function normalizeClassId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleaned) return null;
  if (KNOWN_CLASS_IDS.has(cleaned)) return cleaned;
  if (cleaned.includes('swordsman') || cleaned.includes('swordman')) return 'swordman';
  for (const id of KNOWN_CLASS_IDS) {
    if (cleaned.includes(id)) return id;
  }
  return null;
}

export function parsePartyPayload(
  rawParty: unknown,
  ctx: {
    selfName: string | null;
    selfLevel: number | null;
    selfField: string | null;
    selfX: number | null;
    selfY: number | null;
    nearbyPlayers: Array<{ id: string; name: string; x: number | null; y: number | null; inParty: boolean }>;
    prevInvite: PartyInviteNotice | null;
  },
): PartyInfo | null {
  if (!rawParty || typeof rawParty !== 'object') return null;
  const isArr = Array.isArray(rawParty);
  const partyObj = isArr ? null : (rawParty as Record<string, unknown>);
  const rawList = isArr
    ? (rawParty as unknown[])
    : Array.isArray(partyObj?.members)
      ? (partyObj!.members as unknown[])
      : Array.isArray(partyObj?.list)
        ? (partyObj!.list as unknown[])
        : [];

  if (rawList.length === 0) return null;

  const partyLeaderId = asString(partyObj?.leader);
  const levelGap = Math.max(1, Math.round(asFiniteNumber(partyObj?.levelGap ?? partyObj?.maxLevelGap) ?? 15));
  const shareExp = partyObj?.shareExp === false || partyObj?.expShare === false ? false : true;
  const shareLoot = Boolean(partyObj?.shareLoot ?? partyObj?.lootShare ?? partyObj?.shareItem ?? false);
  const expBonusPct = normalizeBonusPct(partyObj?.expBonus ?? partyObj?.expBonusPct);
  const dropBonusPct = normalizeBonusPct(partyObj?.dropBonus ?? partyObj?.dropBonusPct);

  const nearbyByName = new Map<string, { x: number | null; y: number | null }>();
  for (const p of ctx.nearbyPlayers) {
    if (p.inParty && p.x !== null && p.y !== null) {
      nearbyByName.set(p.name.toLowerCase(), { x: p.x, y: p.y });
    }
  }

  const members: PartyMember[] = rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 12)
    .map((m, idx) => {
      const memberId = String(m.id ?? `party-${idx}`);
      const name = asString(m.name) ?? `Member ${idx + 1}`;
      const isSelf =
        Boolean(m.self || m.isSelf) ||
        Boolean(ctx.selfName && name.toLowerCase() === ctx.selfName.toLowerCase());
      const level = asFiniteNumber(m.level ?? m.lv);
      const hp = asFiniteNumber(m.hp);
      const hpMax = asFiniteNumber(m.hpMax ?? m.maxHp);
      const hpPct =
        asFiniteNumber(m.hpPct) ??
        (hp !== null && hpMax !== null && hpMax > 0
          ? Math.max(0, Math.min(100, Math.round((hp / hpMax) * 100)))
          : null);
      const map =
        asString(m.map) ??
        asString(m.area) ??
        asString(m.mapName) ??
        asString(m.at) ??
        (isSelf ? ctx.selfField : null);
      const nearbyCoord = nearbyByName.get(name.toLowerCase());
      const x = asFiniteNumber(m.x) ?? (isSelf ? ctx.selfX : nearbyCoord?.x ?? null);
      const y = asFiniteNumber(m.y) ?? (isSelf ? ctx.selfY : nearbyCoord?.y ?? null);
      const here =
        typeof m.here === 'boolean'
          ? m.here
          : isSelf || Boolean(map && ctx.selfField && map.toLowerCase() === ctx.selfField.toLowerCase());
      const dead = Boolean(m.dead || m.isDead || (hp !== null && hp <= 0));
      const overLevelGap =
        typeof m.overLevelGap === 'boolean'
          ? m.overLevelGap
          : !isSelf &&
          ctx.selfLevel !== null &&
          level !== null &&
          Math.abs(level - ctx.selfLevel) > levelGap;
      const tilesAway =
        !isSelf && here && x !== null && y !== null && ctx.selfX !== null && ctx.selfY !== null
          ? Math.round(Math.hypot(x - ctx.selfX, y - ctx.selfY) / TILE_PX)
          : null;
      const rawClassName = asString(m.className) ?? asString(m.job) ?? asString(m.classId);
      const classId = normalizeClassId(asString(m.classId) ?? rawClassName);

      return {
        id: memberId,
        name,
        classId,
        className: rawClassName,
        level,
        hp,
        hpMax,
        hpPct,
        map,
        x,
        y,
        here,
        self: isSelf,
        leader: Boolean(m.leader || m.isLeader) || Boolean(partyLeaderId && memberId === partyLeaderId),
        dead,
        overLevelGap,
        tilesAway,
      };
    });

  return {
    shareExp,
    shareLoot,
    expBonusPct,
    dropBonusPct,
    levelGap,
    members,
    recentInvite: ctx.prevInvite,
  };
}

interface ItemUsageTrackerEntry {
  id: string;
  name: string;
  lastCount: number;
  usedTotal: number;
  gainedTotal: number;
  firstSeenAt: number;
}

export interface CdpObserverOptions {
  port: number;
  expectedOrigin: string;
  bindMarker?: string;
  navigateAfterAttachUrl?: string;
  isHeadless?: boolean;
  seedCookies?: CdpCookieParam[];
  ecoSettings?: EcoSettings;
  onUpdate: (telemetry: GameTelemetry) => void;
  onLog: (type: 'info' | 'warning' | 'error', message: string) => void;
  onTargetClosed?: () => void;
}

export class CdpTelemetryObserver {
  private readonly port: number;
  private readonly expectedOrigin: string;
  private readonly bindMarker: string | null;
  private readonly navigateAfterAttachUrl: string | null;
  private readonly isHeadless: boolean;
  private readonly seedCookies: CdpCookieParam[];
  private readonly onUpdate: (telemetry: GameTelemetry) => void;
  private readonly onLog: (type: 'info' | 'warning' | 'error', message: string) => void;
  private readonly onTargetClosed: (() => void) | null;

  private ecoSettings: EcoSettings;
  private windowHidden = false;
  private lastAutoSaverAttemptMs = 0;
  private pollTickCount = 0;
  private stopped = false;
  private ws: WebSocket | null = null;
  private targetId: string | null = null;
  private navigatedAfterAttach = false;
  private nextCmdId = 1;
  private pending = new Map<number, (result: Record<string, unknown>) => void>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private gcTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private activeSockets = new Set<string>();

  private sessionStartMs = Date.now();
  private startSilver: number | null = null;
  private startGold: number | null = null;
  private startKills: number | null = null;
  private startExp: number | null = null;
  private lastExpCurrent: number | null = null;
  private lastExpMax: number | null = null;
  private lastJobExpCurrent: number | null = null;
  private lastJobExpMax: number | null = null;
  private prevAutoPlay: boolean | null = null;

  private baseExpSamples: Array<{ at: number; gained: number }> = [];
  private totalBaseExpGained = 0;
  private jobExpSamples: Array<{ at: number; gained: number }> = [];
  private totalJobExpGained = 0;
  private guildExpSamples: Array<{ at: number; gained: number }> = [];
  private totalGuildExpGained = 0;

  private itemUsageMap = new Map<string, ItemUsageTrackerEntry>();
  private durabilityBaseline: { pct: number; at: number } | null = null;
  private latestGear: GearDurabilitySnapshot = {
    lowestPct: null,
    lowestPiece: null,
    brokenPieces: [],
    breaksInMinutes: null,
    breaksAtIso: null,
  };
  private recentPartyInvite: PartyInviteNotice | null = null;
  private partyTop: Record<string, unknown> = {};
  private partyMembersMap = new Map<string, Record<string, unknown>>();
  private partyOrder: string[] = [];
  private hasWsPartyState = false;

  private damageDealtSamples: Array<{ at: number; dmg: number }> = [];
  private totalDamageDealt = 0;
  private damageTakenSamples: Array<{ at: number; dmg: number }> = [];
  private lootMap = new Map<string, LootEntry>();
  private eventMobsMap = new Map<string, NearbyMob>();
  private wsMobs: NearbyMob[] = [];
  private hasDomKills = false;

  private telemetry: GameTelemetry;

  constructor(options: CdpObserverOptions) {
    this.port = options.port;
    this.expectedOrigin = options.expectedOrigin;
    this.bindMarker = options.bindMarker ?? null;
    this.navigateAfterAttachUrl = options.navigateAfterAttachUrl ?? null;
    this.isHeadless = Boolean(options.isHeadless);
    this.seedCookies = Array.isArray(options.seedCookies) ? options.seedCookies : [];
    this.onUpdate = options.onUpdate;
    this.onLog = options.onLog;
    this.onTargetClosed = options.onTargetClosed ?? null;
    this.ecoSettings = { ...(options.ecoSettings ?? DEFAULT_ECO_SETTINGS) };
    this.telemetry = {
      ...createEmptyTelemetry(),
      cdpPort: options.port,
    };
  }

  start(): void {
    this.sessionStartMs = Date.now();
    this.tryAttach(0);
  }

  getTargetId(): string | null {
    return this.targetId;
  }

  stop(): void {
    this.stopped = true;
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = null;
    }
    this.pending.clear();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.telemetry.attached = false;
    this.telemetry.socketConnected = false;
  }

  getSnapshot(): GameTelemetry {
    return {
      ...this.telemetry,
      botSettings: this.telemetry.botSettings
        ? {
          ...this.telemetry.botSettings,
          targetMonsters: [...this.telemetry.botSettings.targetMonsters],
          extraSummary: [...this.telemetry.botSettings.extraSummary],
        }
        : null,
      mobs: [...this.telemetry.mobs],
      players: [...this.telemetry.players],
      drops: [...this.telemetry.drops],
      loot: [...this.telemetry.loot],
      inventory: [...this.telemetry.inventory],
      statuses: [...this.telemetry.statuses],
      party: [...this.telemetry.party],
      partyInfo: this.telemetry.partyInfo
        ? {
          ...this.telemetry.partyInfo,
          members: this.telemetry.partyInfo.members.map((m) => ({ ...m })),
          recentInvite: this.telemetry.partyInfo.recentInvite
            ? { ...this.telemetry.partyInfo.recentInvite }
            : null,
        }
        : null,
      farmMeter: this.telemetry.farmMeter ? { ...this.telemetry.farmMeter } : null,
      predictions: {
        ...this.telemetry.predictions,
        gear: {
          ...this.telemetry.predictions.gear,
          brokenPieces: [...this.telemetry.predictions.gear.brokenPieces],
        },
        consumables: this.telemetry.predictions.consumables.map((c) => ({ ...c })),
      },
      gameEvents: [...this.telemetry.gameEvents],
      chatMessages: [...this.telemetry.chatMessages],
      alerts: [...this.telemetry.alerts],
    };
  }

  private emit(): void {
    if (this.stopped) return;
    this.recomputeRates();
    this.onUpdate(this.getSnapshot());
  }

  private pushFeed(kind: GameFeedItem['kind'], text: string): void {
    this.telemetry.gameEvents.unshift({
      id: crypto.randomUUID().slice(0, 8),
      timestamp: new Date().toISOString(),
      kind,
      text,
    });
    if (this.telemetry.gameEvents.length > MAX_FEED_ITEMS) {
      this.telemetry.gameEvents.length = MAX_FEED_ITEMS;
    }
  }

  private pushChat(
    channel: ChatFeedItem['channel'],
    sender: string | null,
    text: string,
  ): void {
    this.telemetry.chatMessages.unshift({
      id: crypto.randomUUID().slice(0, 8),
      timestamp: new Date().toISOString(),
      channel,
      sender,
      text,
    });
    if (this.telemetry.chatMessages.length > MAX_CHAT_ITEMS) {
      this.telemetry.chatMessages.length = MAX_CHAT_ITEMS;
    }
  }

  private computeRollingRatePerHour(
    samples: Array<{ at: number; gained: number }>,
    totalGained: number,
    now: number,
  ): number | null {
    const cutoff = now - FIVE_MIN_MS;
    while (samples.length > 0 && samples[0].at < cutoff) {
      samples.shift();
    }
    if (samples.length >= 2) {
      const spanMs = now - samples[0].at;
      if (spanMs >= 15_000) {
        const sum = samples.reduce((acc, s) => acc + s.gained, 0);
        if (sum > 0) {
          return Math.round(sum / (spanMs / 3_600_000));
        }
      }
    }
    const elapsedMs = now - this.sessionStartMs;
    if (totalGained > 0 && elapsedMs >= 5000) {
      return Math.round(totalGained / (elapsedMs / 3_600_000));
    }
    return null;
  }

  private recomputeRates(): void {
    const now = Date.now();
    const elapsedMs = now - this.sessionStartMs;
    const elapsedHours = Math.max(elapsedMs / 3_600_000, 1 / 3600);
    const elapsedSec = Math.max(elapsedMs / 1000, 1);

    if (this.telemetry.silverGained !== null && elapsedMs >= 5000) {
      this.telemetry.silverPerHour = Math.round(this.telemetry.silverGained / elapsedHours);
    }

    if (this.telemetry.killsGained !== null && this.telemetry.killsGained > 0 && elapsedMs >= 5000) {
      this.telemetry.killsPerHour = Math.round(this.telemetry.killsGained / elapsedHours);
    }

    const baseExpRate = this.computeRollingRatePerHour(
      this.baseExpSamples,
      this.totalBaseExpGained,
      now,
    );
    if (baseExpRate !== null && baseExpRate > 0) {
      this.telemetry.expPerHour = baseExpRate;
      if (this.lastExpCurrent !== null && this.lastExpMax !== null && this.lastExpMax > this.lastExpCurrent) {
        const remaining = this.lastExpMax - this.lastExpCurrent;
        this.telemetry.expEtaMinutes = Math.max(1, Math.round((remaining / baseExpRate) * 60));
      }
    }

    const jobExpRate = this.computeRollingRatePerHour(
      this.jobExpSamples,
      this.totalJobExpGained,
      now,
    );
    let jobExpEtaMinutes: number | null = null;
    if (
      jobExpRate !== null &&
      jobExpRate > 0 &&
      this.lastJobExpCurrent !== null &&
      this.lastJobExpMax !== null &&
      this.lastJobExpMax > this.lastJobExpCurrent
    ) {
      const remaining = this.lastJobExpMax - this.lastJobExpCurrent;
      jobExpEtaMinutes = Math.max(1, Math.round((remaining / jobExpRate) * 60));
    }

    const guildExpRate = this.computeRollingRatePerHour(
      this.guildExpSamples,
      this.totalGuildExpGained,
      now,
    );

    const dropSilverPerHour =
      this.telemetry.dropSilver !== null && this.telemetry.dropSilver > 0 && elapsedMs >= 5000
        ? Math.round(this.telemetry.dropSilver / elapsedHours)
        : null;

    const tenSecAgo = now - 10_000;
    this.damageDealtSamples = this.damageDealtSamples.filter((s) => s.at >= tenSecAgo);
    if (this.totalDamageDealt > 0) {
      const recentSum = this.damageDealtSamples.reduce((sum, s) => sum + s.dmg, 0);
      this.telemetry.dpsRecent = Math.round(recentSum / 10);
      this.telemetry.dpsAverage = Math.round(this.totalDamageDealt / elapsedSec);
    }

    const oneMinAgo = now - 60_000;
    this.damageTakenSamples = this.damageTakenSamples.filter((s) => s.at >= oneMinAgo);
    let takenHitsPerMinute: number | null = null;
    let takenPerHit: number | null = null;
    if (this.damageTakenSamples.length > 0) {
      const totalTaken = this.damageTakenSamples.reduce((sum, s) => sum + s.dmg, 0);
      this.telemetry.takenPerMinute = Math.round(totalTaken);
      takenHitsPerMinute = this.damageTakenSamples.length;
      takenPerHit = Math.round(totalTaken / takenHitsPerMinute);
    }

    const consumables: ItemUsageForecast[] = [];
    const invUsageByKey = new Map<string, ItemUsageForecast>();
    for (const entry of this.itemUsageMap.values()) {
      const itemElapsedMs = Math.max(now - entry.firstSeenAt, 1000);
      const itemHours = itemElapsedMs / 3_600_000;
      const isPotion = /potion|pot\b|elixir|berry|herb|ยา|ขวด/i.test(entry.name);
      const hasEnoughTime = itemElapsedMs >= 15_000;
      const usedPerHour =
        entry.usedTotal > 0 && hasEnoughTime ? Math.round((entry.usedTotal / itemHours) * 10) / 10 : null;
      const gainedPerHour =
        entry.gainedTotal > 0 && hasEnoughTime
          ? Math.round((entry.gainedTotal / itemHours) * 10) / 10
          : null;
      const netDrain =
        usedPerHour !== null ? usedPerHour - (gainedPerHour ?? 0) : null;
      const keepsUp = Boolean(usedPerHour !== null && netDrain !== null && netDrain <= 0 && entry.lastCount > 0);
      const emptyInMinutes =
        !keepsUp && netDrain !== null && netDrain > 0 && entry.lastCount > 0
          ? Math.max(1, Math.round((entry.lastCount / netDrain) * 60))
          : null;

      const forecast: ItemUsageForecast = {
        id: entry.id,
        name: entry.name,
        count: entry.lastCount,
        isPotion,
        usedSession: entry.usedTotal,
        usedPerHour,
        gainedPerHour,
        emptyInMinutes,
        keepsUp,
      };
      invUsageByKey.set(entry.name.toLowerCase(), forecast);
      if (entry.usedTotal > 0 || isPotion) {
        consumables.push(forecast);
      }
    }

    if (this.telemetry.inventory.length > 0) {
      this.telemetry.inventory = this.telemetry.inventory.map((it) => {
        const f = invUsageByKey.get(it.name.toLowerCase());
        if (!f) return it;
        return {
          ...it,
          usedSession: f.usedSession,
          usedPerHour: f.usedPerHour,
          gainedPerHour: f.gainedPerHour,
          emptyInMinutes: f.emptyInMinutes,
          keepsUp: f.keepsUp,
        };
      });
    }

    consumables.sort((a, b) => {
      if (a.count === 0 && b.count > 0) return -1;
      if (b.count === 0 && a.count > 0) return 1;
      if (a.emptyInMinutes !== null && b.emptyInMinutes !== null) {
        return a.emptyInMinutes - b.emptyInMinutes;
      }
      if (a.emptyInMinutes !== null) return -1;
      if (b.emptyInMinutes !== null) return 1;
      return b.usedSession - a.usedSession;
    });

    const gear: GearDurabilitySnapshot = {
      ...this.latestGear,
      brokenPieces: [...this.latestGear.brokenPieces],
      breaksInMinutes: null,
      breaksAtIso: null,
    };
    if (
      gear.lowestPct !== null &&
      gear.lowestPct > 0 &&
      this.durabilityBaseline !== null &&
      this.durabilityBaseline.pct - gear.lowestPct >= 0.5
    ) {
      const durHours = (now - this.durabilityBaseline.at) / 3_600_000;
      if (durHours >= 1 / 120) {
        const dropPerHour = (this.durabilityBaseline.pct - gear.lowestPct) / durHours;
        if (dropPerHour > 0) {
          const mins = Math.max(1, Math.round((gear.lowestPct / dropPerHour) * 60));
          gear.breaksInMinutes = mins;
          gear.breaksAtIso = new Date(now + mins * 60_000).toISOString();
        }
      }
    }

    const baseExpPct =
      this.lastExpCurrent !== null && this.lastExpMax !== null && this.lastExpMax > 0
        ? Math.round((this.lastExpCurrent / this.lastExpMax) * 1000) / 10
        : null;
    const jobExpPct =
      this.lastJobExpCurrent !== null && this.lastJobExpMax !== null && this.lastJobExpMax > 0
        ? Math.round((this.lastJobExpCurrent / this.lastJobExpMax) * 1000) / 10
        : null;

    this.telemetry.predictions = {
      baseExpPerHour: this.telemetry.expPerHour,
      baseExpEtaMinutes: this.telemetry.expEtaMinutes,
      baseExpPct,
      jobExpPerHour: jobExpRate,
      jobExpEtaMinutes,
      jobExpPct,
      guildExpPerHour: guildExpRate,
      silverPerHour: this.telemetry.silverPerHour,
      dropSilverPerHour,
      killsPerHour: this.telemetry.killsPerHour,
      takenPerMinute: this.telemetry.takenPerMinute,
      takenHitsPerMinute,
      takenPerHit,
      gear,
      consumables: consumables.slice(0, 12),
    };

    // Keep party tilesAway & overLevelGap fresh as self moves/levels
    if (this.telemetry.partyInfo) {
      const selfLevel = parseNumericLevel(this.telemetry.level);
      const gap = this.telemetry.partyInfo.levelGap;
      this.telemetry.partyInfo.members = this.telemetry.partyInfo.members.map((m) => {
        const overLevelGap =
          !m.self && selfLevel !== null && m.level !== null
            ? Math.abs(m.level - selfLevel) > gap
            : m.overLevelGap;
        const tilesAway =
          !m.self &&
            m.here &&
            m.x !== null &&
            m.y !== null &&
            this.telemetry.posX !== null &&
            this.telemetry.posY !== null
            ? Math.round(Math.hypot(m.x - this.telemetry.posX, m.y - this.telemetry.posY) / TILE_PX)
            : m.tilesAway;
        return { ...m, overLevelGap, tilesAway };
      });
      this.telemetry.party = this.telemetry.partyInfo.members;
    }
  }

  private async tryAttach(attempt: number): Promise<void> {
    if (this.stopped) return;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`http://127.0.0.1:${this.port}/json/list`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const targets = (await res.json()) as CdpTarget[];
      const pageTargets = targets.filter(
        (t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string',
      );

      const chosen =
        (this.targetId ? pageTargets.find((t) => t.id === this.targetId) : undefined) ??
        (this.bindMarker
          ? pageTargets.find((t) => t.url?.includes(this.bindMarker!))
          : pageTargets.find((t) => t.url?.startsWith(this.expectedOrigin)) ??
          pageTargets.find((t) => t.url && !t.url.startsWith('devtools://')) ??
          pageTargets[0]);

      if (!chosen?.webSocketDebuggerUrl) {
        throw new Error('No matching page target ready yet');
      }

      this.targetId = chosen.id;
      this.openCdpSocket(chosen.webSocketDebuggerUrl);
    } catch {
      if (this.stopped) return;
      if (attempt < 24) {
        const delay = attempt < 6 ? 350 : 750;
        this.connectTimer = setTimeout(() => {
          void this.tryAttach(attempt + 1);
        }, delay);
      } else {
        this.onLog(
          'warning',
          `Passive telemetry could not attach on 127.0.0.1:${this.port}. Session remains running without HUD readout.`,
        );
      }
    }
  }

  private async installDomObserver(): Promise<void> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    await this.sendCommand('Runtime.addBinding', { name: BINDING_NAME });
    await this.sendCommand('Runtime.evaluate', {
      expression: INSTALL_READONLY_OBSERVER_EXPRESSION,
      returnByValue: true,
    });
  }

  private openCdpSocket(wsUrl: string): void {
    if (this.stopped) return;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.addEventListener('open', async () => {
      if (this.stopped) {
        ws.close();
        return;
      }
      this.telemetry.attached = true;
      this.telemetry.lastUpdateAt = new Date().toISOString();
      this.onLog('info', `Passive CDP telemetry attached on 127.0.0.1:${this.port}.`);
      this.emit();

      await Promise.all([
        this.sendCommand('Network.enable', {
          maxTotalBufferSize: 0,
          maxResourceBufferSize: 0,
        }),
        this.sendCommand('Runtime.enable', {}),
        this.sendCommand('Page.enable', {}),
        this.sendCommand('Performance.enable', {}),
      ]);

      await this.applyAudioBlocking();
      if (this.isHeadless && this.ecoSettings.ultraEcoHeadless) {
        await this.applyHiddenViewportMetrics(true);
      }

      if (this.seedCookies.length > 0 && !this.navigatedAfterAttach) {
        await this.sendCommand('Network.setCookies', { cookies: this.seedCookies });
      }

      if (this.navigateAfterAttachUrl && !this.navigatedAfterAttach) {
        this.navigatedAfterAttach = true;
        await this.sendCommand('Page.navigate', { url: this.navigateAfterAttachUrl });
      } else {
        await this.installDomObserver();
        await this.pollHud();
      }
      void this.pollMemoryMetrics();

      this.schedulePollTimer();

      // Periodic V8 garbage collection to keep multi-account RAM lean (45s in Ultra Eco headless)
      const gcIntervalMs = this.isHeadless && this.ecoSettings.ultraEcoHeadless ? 45_000 : 60_000;
      this.gcTimer = setInterval(() => {
        void this.collectGarbage();
      }, gcIntervalMs);
    });

    ws.addEventListener('message', (event) => {
      if (this.stopped) return;
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
          result?: Record<string, unknown>;
        };
        if (typeof msg.id === 'number') {
          const resolver = this.pending.get(msg.id);
          if (resolver) {
            this.pending.delete(msg.id);
            resolver(msg.result ?? {});
          }
          return;
        }
        if (msg.method) {
          this.handleCdpEvent(msg.method, msg.params ?? {});
        }
      } catch {
        // Ignore malformed CDP messages
      }
    });

    ws.addEventListener('close', () => {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      if (this.gcTimer) {
        clearInterval(this.gcTimer);
        this.gcTimer = null;
      }
      this.pending.clear();
      this.ws = null;
      this.telemetry.attached = false;
      this.telemetry.socketConnected = false;
      this.emit();

      if (!this.stopped) {
        // Check whether this specific target was closed by the user vs simply navigated
        void this.checkTargetStillAlive();
      }
    });

    ws.addEventListener('error', () => {
      // Handled by close listener
    });
  }

  private sendCommand(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        resolve({});
        return;
      }
      const id = this.nextCmdId++;
      this.pending.set(id, resolve);
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch {
        this.pending.delete(id);
        resolve({});
      }
    });
  }

  private handleCdpEvent(method: string, params: Record<string, unknown>): void {
    // Re-install read-only observer cleanly after page load / navigation
    if (method === 'Page.loadEventFired' || method === 'Page.domContentEventFired') {
      void this.installDomObserver();
      return;
    }

    // Instant push from our read-only MutationObserver via Runtime.addBinding
    if (method === 'Runtime.bindingCalled') {
      if (params.name !== BINDING_NAME || typeof params.payload !== 'string') return;
      try {
        const msg = JSON.parse(params.payload) as BindingMessage;
        if (msg.type === 'event' && msg.text) {
          const source = msg.source === 'exp' ? 'exp' : 'log';
          this.pushFeed(classifyLogLine(msg.text, source), msg.text);
          this.extractFromGameEvent(msg.text, source);
          this.telemetry.lastUpdateAt = new Date().toISOString();
          this.emit();
        } else if (msg.type === 'loot-notice' && msg.text) {
          this.handleLootNotice(msg.text, msg.lootKind ?? 'item', msg.lootTier ?? null);
          this.telemetry.lastUpdateAt = new Date().toISOString();
          this.emit();
        } else if (msg.type === 'chat' && msg.text) {
          this.pushChat('world', null, msg.text);
          this.telemetry.lastUpdateAt = new Date().toISOString();
          this.emit();
        } else if (msg.type === 'hud' && msg.hud) {
          this.applyHudSnapshot(msg.hud);
        }
      } catch {
        // Ignore malformed binding payload
      }
      return;
    }

    if (method === 'Network.webSocketCreated') {
      const requestId = asString(params.requestId);
      const url = asString(params.url) ?? '';
      if (requestId && !url.includes('devtools')) {
        this.activeSockets.add(requestId);
        this.telemetry.socketConnected = true;
        this.telemetry.socketCloseCode = null;
        this.telemetry.socketCloseReason = null;
        this.telemetry.lastUpdateAt = new Date().toISOString();
        this.emit();
      }
      return;
    }

    if (method === 'Network.webSocketClosed') {
      const requestId = asString(params.requestId);
      if (requestId) this.activeSockets.delete(requestId);
      this.telemetry.socketConnected = this.activeSockets.size > 0;
      this.telemetry.lastUpdateAt = new Date().toISOString();
      if (!this.telemetry.socketConnected) {
        this.pushFeed('alert', 'Game WebSocket connection closed.');
      }
      this.emit();
      return;
    }

    if (method === 'Network.webSocketFrameSent') {
      const response = params.response as
        | { opcode?: number; payloadData?: string }
        | undefined;
      if (response?.opcode === 1 && typeof response.payloadData === 'string') {
        if (this.tryExtractBotSettingsFrame(response.payloadData)) {
          this.telemetry.lastUpdateAt = new Date().toISOString();
          this.emit();
        }
      }
      return;
    }

    if (method === 'Network.webSocketFrameReceived') {
      const requestId = asString(params.requestId);
      if (requestId) this.activeSockets.add(requestId);
      this.telemetry.socketConnected = true;
      this.telemetry.socketFrames += 1;
      this.telemetry.lastUpdateAt = new Date().toISOString();

      const response = params.response as
        | { opcode?: number; payloadData?: string }
        | undefined;
      if (response?.opcode === 1 && typeof response.payloadData === 'string') {
        const updated = this.tryExtractJsonFrame(response.payloadData);
        if (updated || this.telemetry.socketFrames <= 3 || this.telemetry.socketFrames % 25 === 0) {
          this.emit();
        }
      }
    }
  }

  private tryExtractBotSettingsFrame(payloadData: string): boolean {
    if (!payloadData.startsWith('{') && !payloadData.startsWith('[')) return false;
    if (
      !payloadData.includes('botSettings') &&
      !payloadData.includes('bot_settings') &&
      !payloadData.includes('botRange')
    ) {
      return false;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadData);
    } catch {
      return false;
    }
    if (!parsed || typeof parsed !== 'object') return false;

    let changed = false;
    const scan = (obj: Record<string, unknown>, depth: number) => {
      if (depth > 3) return;
      const bs = obj.botSettings ?? obj.bot_settings;
      if (bs && typeof bs === 'object' && !Array.isArray(bs)) {
        this.telemetry.botSettings = parseBotSettingsPayload(
          bs as Record<string, unknown>,
          this.telemetry.botSettings,
        );
        changed = true;
      }
      const br = obj.botRange;
      if (br && typeof br === 'object' && !Array.isArray(br)) {
        this.telemetry.botSettings = parseBotSettingsPayload(
          { botRange: br },
          this.telemetry.botSettings,
        );
        changed = true;
      }
      for (const val of Object.values(obj)) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          scan(val as Record<string, unknown>, depth + 1);
        }
      }
    };
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          scan(item as Record<string, unknown>, 0);
        }
      }
    } else {
      scan(parsed as Record<string, unknown>, 0);
    }
    return changed;
  }

  private tryExtractJsonFrame(payloadData: string): boolean {
    if (!payloadData.startsWith('{') && !payloadData.startsWith('[')) {
      return false;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadData);
    } catch {
      return false;
    }
    if (!parsed || typeof parsed !== 'object') return false;

    let changed = false;

    const inspect = (obj: Record<string, unknown>, depth: number) => {
      if (depth > 3) return;

      if ('silver' in obj) {
        const v = asFiniteNumber(obj.silver);
        if (v !== null && v !== this.telemetry.silver) {
          this.updateSilver(v);
          changed = true;
        }
      }
      if ('gold' in obj) {
        const v = asFiniteNumber(obj.gold);
        if (v !== null && v !== this.telemetry.gold) {
          this.updateGold(v);
          changed = true;
        }
      }
      if ('kills' in obj || 'monsterKills' in obj) {
        const v = asFiniteNumber(obj.kills ?? obj.monsterKills);
        if (v !== null && v !== this.telemetry.kills) {
          this.updateKills(v);
          changed = true;
        }
      }

      if ('ping' in obj || 'latency' in obj) {
        const p = asFiniteNumber(obj.ping ?? obj.latency);
        if (p !== null && p >= 0 && p < 30_000 && p !== this.telemetry.pingMs) {
          this.telemetry.pingMs = Math.round(p);
          changed = true;
        }
      }
      if ('online' in obj || 'serverOnline' in obj || 'onlineCount' in obj) {
        const o = asFiniteNumber(obj.online ?? obj.serverOnline ?? obj.onlineCount);
        if (o !== null && o >= 0 && o !== this.telemetry.serverOnline) {
          this.telemetry.serverOnline = Math.round(o);
          changed = true;
        }
      }
      if ('here' in obj || 'mapPlayers' in obj) {
        const h = asFiniteNumber(obj.here ?? obj.mapPlayers);
        if (h !== null && h >= 0 && h !== this.telemetry.mapPlayers) {
          this.telemetry.mapPlayers = Math.round(h);
          changed = true;
        }
      }
      if (obj.channel !== undefined && obj.channel !== null && typeof obj.channel !== 'object') {
        const ch = String(obj.channel).trim();
        if (ch && ch.length <= 24 && ch !== this.telemetry.channel) {
          this.telemetry.channel = ch;
          changed = true;
        }
      }
      if ('channels' in obj) {
        const c = asFiniteNumber(obj.channels);
        if (c !== null && c > 0 && c !== this.telemetry.channelsTotal) {
          this.telemetry.channelsTotal = Math.round(c);
          changed = true;
        }
      }

      const mapName = asString(obj.mapName) ?? asString(obj.area) ?? asString(obj.map);
      if (mapName && mapName !== this.telemetry.field) {
        this.telemetry.field = mapName;
        changed = true;
      }
      if ('x' in obj && 'y' in obj && !('hp' in obj && 'elite' in obj)) {
        const x = asFiniteNumber(obj.x);
        const y = asFiniteNumber(obj.y);
        if (x !== null && y !== null && (x !== this.telemetry.posX || y !== this.telemetry.posY)) {
          this.telemetry.posX = Math.round(x);
          this.telemetry.posY = Math.round(y);
          changed = true;
        }
      }

      if (typeof obj.dead === 'boolean' && obj.dead !== this.telemetry.dead) {
        this.telemetry.dead = obj.dead;
        if (obj.dead) {
          const cause = asString(obj.deathCause);
          this.telemetry.deathCause = cause;
          this.pushFeed('alert', cause ? `Character died (${cause})` : 'Character died');
        } else {
          this.telemetry.deathCause = null;
        }
        changed = true;
      }
      if ('mailPending' in obj || 'unreadMail' in obj) {
        const m = asFiniteNumber(obj.mailPending ?? obj.unreadMail);
        if (m !== null && m >= 0 && m !== this.telemetry.mailPending) {
          this.telemetry.mailPending = Math.round(m);
          changed = true;
        }
      }
      if (typeof obj.overweight === 'boolean' && obj.overweight !== this.telemetry.overweight) {
        this.telemetry.overweight = obj.overweight;
        changed = true;
      }
      if ('closeCode' in obj) {
        const cc = asFiniteNumber(obj.closeCode);
        if (cc !== null) {
          this.telemetry.socketCloseCode = Math.round(cc);
          this.telemetry.socketCloseReason = asString(obj.closeReason);
          changed = true;
        }
      }

      if ('exp' in obj && 'nextExp' in obj) {
        const cur = asFiniteNumber(obj.exp);
        const max = asFiniteNumber(obj.nextExp);
        if (cur !== null && max !== null && max > 0) {
          this.trackExp(cur, max);
          this.telemetry.expText = `${Math.round(cur).toLocaleString()} / ${Math.round(max).toLocaleString()}`;
          changed = true;
        }
      }
      if ('jobExp' in obj && ('nextJobExp' in obj || 'jobExpMax' in obj)) {
        const cur = asFiniteNumber(obj.jobExp);
        const max = asFiniteNumber(obj.nextJobExp ?? obj.jobExpMax);
        if (cur !== null && max !== null && max > 0) {
          this.trackJobExp(cur, max);
          this.telemetry.jobExpText = `${Math.round(cur).toLocaleString()} / ${Math.round(max).toLocaleString()}`;
          changed = true;
        }
      }
      if ('guildExpGain' in obj || 'guildExpGained' in obj) {
        const g = asFiniteNumber(obj.guildExpGain ?? obj.guildExpGained);
        if (g !== null && g > 0) {
          this.recordGuildExpGain(g);
          changed = true;
        }
      }
      if ('hp' in obj && 'hpMax' in obj && !('elite' in obj)) {
        const hp = asFiniteNumber(obj.hp);
        const hpMax = asFiniteNumber(obj.hpMax);
        if (hp !== null && hpMax !== null && hpMax > 0) {
          this.telemetry.hpText = `${Math.round(hp).toLocaleString()} / ${Math.round(hpMax).toLocaleString()}`;
          changed = true;
        }
      }
      if ('sp' in obj && 'spMax' in obj) {
        const sp = asFiniteNumber(obj.sp);
        const spMax = asFiniteNumber(obj.spMax);
        if (sp !== null && spMax !== null && spMax > 0) {
          this.telemetry.spText = `${Math.round(sp).toLocaleString()} / ${Math.round(spMax).toLocaleString()}`;
          changed = true;
        }
      }

      if (typeof obj.autoPlay === 'boolean' || typeof obj.botRunning === 'boolean') {
        const next = (obj.autoPlay ?? obj.botRunning) as boolean;
        if (this.telemetry.autoPlay !== next) {
          this.updateAutoPlay(next);
          changed = true;
        }
      }

      const rawBotSettings = obj.botSettings ?? obj.bot_settings;
      if (rawBotSettings && typeof rawBotSettings === 'object' && !Array.isArray(rawBotSettings)) {
        this.telemetry.botSettings = parseBotSettingsPayload(
          rawBotSettings as Record<string, unknown>,
          this.telemetry.botSettings,
        );
        changed = true;
      }

      const rawBotRange = obj.botRange;
      if (rawBotRange && typeof rawBotRange === 'object' && !Array.isArray(rawBotRange)) {
        this.telemetry.botSettings = parseBotSettingsPayload(
          { botRange: rawBotRange },
          this.telemetry.botSettings,
        );
        changed = true;
      }

      for (const mobKey of ['mobs', 'monsters', 'enemies'] as const) {
        if (mobKey in obj && (Array.isArray(obj[mobKey]) || (obj[mobKey] && typeof obj[mobKey] === 'object'))) {
          const rawList = Array.isArray(obj[mobKey])
            ? (obj[mobKey] as unknown[])
            : Object.values(obj[mobKey] as Record<string, unknown>);
          const parsedMobs: NearbyMob[] = rawList
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .slice(0, 60)
            .map((m, idx) => ({
              id: String(m.id ?? m.ref ?? `mob-${idx}`),
              name: asString(m.name) ?? asString(m.kind) ?? `Monster ${idx + 1}`,
              level: asFiniteNumber(m.level ?? m.lv),
              hp: asFiniteNumber(m.hp),
              hpMax: asFiniteNumber(m.hpMax ?? m.maxHp),
              x: asFiniteNumber(m.x),
              y: asFiniteNumber(m.y),
              elite: Boolean(m.elite || m.boss || m.isElite),
            }));
          this.wsMobs = parsedMobs.map((m) => ({ ...m, source: 'ws' }));
          this.syncMobsList();
          changed = true;
        }
      }

      if ('players' in obj && Array.isArray(obj.players)) {
        this.telemetry.players = (obj.players as unknown[])
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .slice(0, 60)
          .map((p, idx) => ({
            id: String(p.id ?? p.ref ?? `player-${idx}`),
            name: asString(p.name) ?? `Player ${idx + 1}`,
            className: asString(p.className) ?? asString(p.job) ?? asString(p.classId),
            level: asFiniteNumber(p.level ?? p.lv),
            x: asFiniteNumber(p.x),
            y: asFiniteNumber(p.y),
            inParty: Boolean(p.inParty || p.party),
          }));
        changed = true;
      }

      if ('drops' in obj && Array.isArray(obj.drops)) {
        this.telemetry.drops = (obj.drops as unknown[])
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .slice(0, 60)
          .map((d, idx) => ({
            id: String(d.id ?? d.ref ?? `drop-${idx}`),
            name: asString(d.name) ?? asString(d.item) ?? `Drop ${idx + 1}`,
            x: asFiniteNumber(d.x),
            y: asFiniteNumber(d.y),
            mine: Boolean(d.mine || d.isMine),
          }));
        changed = true;
      }

      if ('inventory' in obj && Array.isArray(obj.inventory)) {
        const nextInv: InventoryItem[] = (obj.inventory as unknown[])
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .slice(0, 120)
          .map((it, idx) => ({
            id: String(it.id ?? it.item ?? `inv-${idx}`),
            name: asString(it.name) ?? asString(it.item) ?? `Item ${idx + 1}`,
            count: Math.max(0, Math.round(asFiniteNumber(it.count ?? it.qty ?? it.amount) ?? 1)),
          }));
        this.updateInventoryUsage(nextInv);
        this.telemetry.inventory = nextInv;
        changed = true;
      }

      if ('equipment' in obj || 'gear' in obj || 'durability' in obj || 'durabilityPct' in obj) {
        if (this.tryExtractGearDurability(obj)) {
          changed = true;
        }
      }

      if ('loot' in obj && obj.loot && typeof obj.loot === 'object') {
        const entries = Array.isArray(obj.loot) ? obj.loot : [obj.loot];
        for (const raw of entries) {
          if (!raw || typeof raw !== 'object') continue;
          const l = raw as Record<string, unknown>;
          const name = asString(l.name) ?? asString(l.item);
          if (!name) continue;
          const count = Math.max(1, Math.round(asFiniteNumber(l.count ?? l.qty) ?? 1));
          const sellSilver = asFiniteNumber(l.silver ?? l.price ?? l.dropSilver);
          const key = name.toLowerCase();
          const prev = this.lootMap.get(key);
          const nextEntry: LootEntry = {
            id: String(l.id ?? key),
            name,
            count: (prev?.count ?? 0) + count,
            lastAt: new Date().toISOString(),
          };
          this.lootMap.set(key, nextEntry);
          this.telemetry.loot = Array.from(this.lootMap.values()).slice(0, 50);
          this.telemetry.dropPieces += count;
          if (sellSilver !== null) {
            this.telemetry.dropSilver = (this.telemetry.dropSilver ?? 0) + sellSilver * count;
          }
          this.pushFeed('loot', `Picked up ${name} ×${count}`);
          changed = true;
        }
      }

      for (const stKey of ['statuses', 'buffs'] as const) {
        if (stKey in obj && Array.isArray(obj[stKey])) {
          this.telemetry.statuses = (obj[stKey] as unknown[])
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .slice(0, 30)
            .map((s, idx) => ({
              id: String(s.id ?? `st-${idx}`),
              name: asString(s.name) ?? `Status ${idx + 1}`,
              kind:
                s.kind === 'debuff' || s.debuff === true
                  ? 'debuff'
                  : s.kind === 'bonus'
                    ? 'bonus'
                    : 'buff',
              label:
                asString(s.label) ??
                (asFiniteNumber(s.remainingSec) !== null
                  ? `${Math.round(asFiniteNumber(s.remainingSec)!)}s`
                  : null),
            }));
          changed = true;
        }
      }

      if ('classId' in obj && typeof obj.classId === 'string') {
        const norm = normalizeClassId(obj.classId);
        if (norm && this.telemetry.classId !== norm) {
          this.telemetry.classId = norm;
          changed = true;
        }
      }

      if ('party' in obj) {
        if (obj.party === null) {
          this.partyTop = {};
          this.partyMembersMap.clear();
          this.partyOrder = [];
          this.hasWsPartyState = true;
          if (this.telemetry.partyInfo !== null || this.telemetry.party.length > 0) {
            this.telemetry.partyInfo = null;
            this.telemetry.party = [];
            changed = true;
          }
        } else if (Array.isArray(obj.party) || (obj.party && typeof obj.party === 'object')) {
          this.hasWsPartyState = true;
          const parsedParty = parsePartyPayload(obj.party, {
            selfName: this.telemetry.characterName,
            selfLevel: parseNumericLevel(this.telemetry.level),
            selfField: this.telemetry.field,
            selfX: this.telemetry.posX,
            selfY: this.telemetry.posY,
            nearbyPlayers: this.telemetry.players,
            prevInvite: this.recentPartyInvite,
          });
          if (parsedParty) {
            this.telemetry.partyInfo = parsedParty;
            this.telemetry.party = parsedParty.members;
            const selfMember = parsedParty.members.find((m) => m.self && m.classId);
            if (selfMember?.classId) this.telemetry.classId = selfMember.classId;
            changed = true;
          } else if (
            Array.isArray(obj.party) &&
            obj.party.length === 0 &&
            (this.telemetry.partyInfo !== null || this.telemetry.party.length > 0)
          ) {
            this.telemetry.partyInfo = null;
            this.telemetry.party = [];
            changed = true;
          }
        }
      }

      if ('partyRows' in obj && obj.partyRows && typeof obj.partyRows === 'object') {
        const pr = obj.partyRows as Record<string, unknown>;
        this.hasWsPartyState = true;
        if (pr.reset) {
          this.partyTop = {};
          this.partyMembersMap.clear();
          this.partyOrder = [];
        }
        if (pr.top && typeof pr.top === 'object' && !Array.isArray(pr.top)) {
          Object.assign(this.partyTop, pr.top as Record<string, unknown>);
        }
        if (Array.isArray(pr.unset)) {
          for (const key of pr.unset) {
            if (typeof key === 'string') delete this.partyTop[key];
          }
        }
        const goneIds = new Set<string>(
          Array.isArray(pr.gone) ? pr.gone.map((id) => String(id)) : [],
        );
        for (const gid of goneIds) {
          this.partyMembersMap.delete(gid);
        }
        const nextOrder = this.partyOrder.filter((id) => !goneIds.has(id));
        if (Array.isArray(pr.members)) {
          for (const rawMem of pr.members) {
            if (!rawMem || typeof rawMem !== 'object') continue;
            const memObj = rawMem as Record<string, unknown>;
            const id = memObj.id !== undefined ? String(memObj.id) : null;
            if (!id) continue;
            if (!this.partyMembersMap.has(id)) nextOrder.push(id);
            const unsetFields = Array.isArray(memObj.u) ? memObj.u : [];
            const copy: Record<string, unknown> = { ...memObj };
            delete copy.u;
            const merged = Object.assign(this.partyMembersMap.get(id) ?? {}, copy);
            for (const f of unsetFields) {
              if (typeof f === 'string') delete merged[f];
            }
            this.partyMembersMap.set(id, merged);
          }
        }
        const explicitOrder = Array.isArray(pr.order) ? pr.order.map((id) => String(id)) : null;
        this.partyOrder = (explicitOrder ?? nextOrder).filter((id) => this.partyMembersMap.has(id));
        const assembled = {
          ...this.partyTop,
          members: this.partyOrder.map((id) => ({ ...(this.partyMembersMap.get(id) ?? {}) })),
        };
        const parsedParty = parsePartyPayload(assembled, {
          selfName: this.telemetry.characterName,
          selfLevel: parseNumericLevel(this.telemetry.level),
          selfField: this.telemetry.field,
          selfX: this.telemetry.posX,
          selfY: this.telemetry.posY,
          nearbyPlayers: this.telemetry.players,
          prevInvite: this.recentPartyInvite,
        });
        if (parsedParty) {
          this.telemetry.partyInfo = parsedParty;
          this.telemetry.party = parsedParty.members;
          const selfMember = parsedParty.members.find((m) => m.self && m.classId);
          if (selfMember?.classId) this.telemetry.classId = selfMember.classId;
          changed = true;
        } else if (this.partyOrder.length === 0) {
          this.telemetry.partyInfo = null;
          this.telemetry.party = [];
          changed = true;
        }
      }

      if (
        obj.type === 'party_invite' ||
        obj.type === 'party_request' ||
        obj.type === 'party_merge' ||
        obj.type === 'partyInvite' ||
        (obj.type === 'party' && (obj.kind === 'invite' || obj.kind === 'request' || obj.kind === 'merge'))
      ) {
        const from = asString(obj.from) ?? asString(obj.name) ?? asString(obj.sender) ?? 'Player';
        const kind: PartyInviteNotice['kind'] =
          obj.type === 'party_request' || obj.kind === 'request'
            ? 'request'
            : obj.type === 'party_merge' || obj.kind === 'merge'
              ? 'merge'
              : 'invite';
        const count = asFiniteNumber(obj.count ?? obj.members) ?? undefined;
        this.recordPartyInvite(kind, from, count);
        changed = true;
      }

      if ('damageDealt' in obj || (obj.type === 'attack' && 'damage' in obj)) {
        const dmg = asFiniteNumber(obj.damageDealt ?? obj.damage);
        if (dmg !== null && dmg > 0) {
          this.totalDamageDealt += dmg;
          this.damageDealtSamples.push({ at: Date.now(), dmg });
          const target = asString(obj.target);
          this.pushFeed(
            'attack',
            target
              ? `Hit ${target} for ${Math.round(dmg).toLocaleString()} dmg`
              : `Dealt ${Math.round(dmg).toLocaleString()} dmg`,
          );
          changed = true;
        }
      }
      if ('damageTaken' in obj || (obj.type === 'taken' && 'damage' in obj)) {
        const dmg = asFiniteNumber(obj.damageTaken ?? obj.damage);
        if (dmg !== null && dmg > 0) {
          this.damageTakenSamples.push({ at: Date.now(), dmg });
          const source = asString(obj.source) ?? asString(obj.from);
          this.pushFeed(
            'taken',
            source
              ? `Took ${Math.round(dmg).toLocaleString()} dmg from ${source}`
              : `Took ${Math.round(dmg).toLocaleString()} dmg`,
          );
          changed = true;
        }
      }

      if (obj.type === 'chat' || ('chat' in obj && obj.chat && typeof obj.chat === 'object')) {
        const chatObj =
          obj.type === 'chat' ? obj : (obj.chat as Record<string, unknown>);
        const text = asString(chatObj.text) ?? asString(chatObj.message) ?? asString(chatObj.msg);
        if (text) {
          const ch = classifyChatChannel(chatObj.channel ?? chatObj.room);
          const sender = asString(chatObj.sender) ?? asString(chatObj.from) ?? asString(chatObj.name);
          this.pushChat(ch, sender, text);
          if (ch === 'whisper') {
            this.pushFeed('alert', `Whisper from ${sender ?? 'player'}: ${text}`);
          }
          changed = true;
        }
      }

      for (const nestedKey of ['player', 'self', 'character', 'stats', 'state', 'world', 'near', 'data'] as const) {
        const child = obj[nestedKey];
        if (child && typeof child === 'object' && !Array.isArray(child)) {
          inspect(child as Record<string, unknown>, depth + 1);
        }
      }
    };

    if (Array.isArray(parsed)) {
      for (const item of parsed.slice(0, 6)) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          inspect(item as Record<string, unknown>, 0);
        }
      }
    } else {
      inspect(parsed as Record<string, unknown>, 0);
    }

    return changed;
  }

  private syncMobsList(): void {
    if (this.wsMobs.length > 0) {
      this.telemetry.mobs = this.wsMobs;
      this.telemetry.nearbyMonsters = this.wsMobs.length;
      return;
    }
    const list = Array.from(this.eventMobsMap.values()).sort((a, b) => {
      const timeDiff = Date.parse(b.lastSeenAt ?? '0') - Date.parse(a.lastSeenAt ?? '0');
      if (timeDiff !== 0) return timeDiff;
      return (b.kills ?? 0) - (a.kills ?? 0);
    });
    this.telemetry.mobs = list.slice(0, 60);
    this.telemetry.nearbyMonsters = list.length > 0 ? list.length : null;
  }

  private recordEventMob(
    rawName: string,
    baseExp: number | null,
    jobExp: number | null,
  ): void {
    const name = rawName.trim();
    if (!name || name.length > 80) return;
    const key = name.toLowerCase();
    const prev = this.eventMobsMap.get(key);
    const nextKills = (prev?.kills ?? 0) + 1;
    const nowIso = new Date().toISOString();
    this.eventMobsMap.set(key, {
      id: `evt-mob-${key.replace(/[^a-z0-9\u0E00-\u0E7F]+/g, '-')}`,
      name,
      level: prev?.level ?? null,
      hp: null,
      hpMax: null,
      x: null,
      y: null,
      elite: prev?.elite ?? /elite|boss|ราชา|บอส/i.test(name),
      kills: nextKills,
      lastBaseExp: baseExp ?? prev?.lastBaseExp ?? null,
      lastJobExp: jobExp ?? prev?.lastJobExp ?? null,
      lastSeenAt: nowIso,
      source: 'event',
    });
    this.syncMobsList();

    // If DOM #kills is unavailable or stays 0, reflect event-observed kills cleanly
    if (!this.hasDomKills) {
      const totalEventKills = Array.from(this.eventMobsMap.values()).reduce(
        (sum, m) => sum + (m.kills ?? 0),
        0,
      );
      this.updateKills(totalEventKills);
    }
  }

  private recordLootItem(
    rawName: string,
    qty: number,
    kind: 'item' | 'gear' | 'card' = 'item',
    tier: string | null = null,
    alsoPushFeed = false,
  ): void {
    const name = rawName.trim();
    if (!name || name.length > 100) return;
    const count = Math.max(1, Math.round(qty));
    const key = `${kind}:${name.toLowerCase()}`;
    const prev = this.lootMap.get(key);
    const nowIso = new Date().toISOString();
    this.lootMap.set(key, {
      id: prev?.id ?? `loot-${key.replace(/[^a-z0-9\u0E00-\u0E7F]+/g, '-')}`,
      name,
      count: (prev?.count ?? 0) + count,
      lastAt: nowIso,
      kind,
      tier: tier ?? prev?.tier ?? null,
    });
    this.telemetry.loot = Array.from(this.lootMap.values())
      .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))
      .slice(0, 60);
    this.telemetry.dropPieces += count;

    if (alsoPushFeed) {
      const prefix = kind === 'card' ? '[Card] ' : kind === 'gear' ? '[Gear] ' : '';
      this.pushFeed('loot', `${prefix}${name} ×${count}`);
    }
  }

  private handleLootNotice(
    rawText: string,
    kind: 'item' | 'gear' | 'card',
    tier: string | null,
  ): void {
    const text = rawText.trim();
    if (!text) return;

    // Official Lumivara normal item notice: "<Item Name> - <N> obtained."
    const obtainedMatch = text.match(/^(.+?)\s*-\s*([\d,]+)\s+obtained\.?$/i);
    if (obtainedMatch) {
      const qty = asFiniteNumber(obtainedMatch[2]) ?? 1;
      this.recordLootItem(obtainedMatch[1], qty, kind, tier, true);
      return;
    }

    // Card/gear notice with optional quantity suffix: "<Name> ×2" or "<Name> x2"
    const qtySuffix = text.match(/^(.+?)\s*[×x]\s*([\d,]+)$/i);
    if (qtySuffix) {
      const qty = asFiniteNumber(qtySuffix[2]) ?? 1;
      this.recordLootItem(qtySuffix[1], qty, kind, tier, true);
      return;
    }

    this.recordLootItem(text, 1, kind, tier, true);
  }

  private extractFromGameEvent(text: string, source: 'log' | 'exp'): void {
    const inviteMatch = text.match(/^(.+?)\s+(?:invited you to a party|ชวนเข้าปาร์ตี้)/i);
    if (inviteMatch) {
      this.recordPartyInvite('invite', inviteMatch[1].trim());
    }
    const reqMatch = text.match(/^(.+?)\s+(?:asked to join your party|ขอเข้าปาร์ตี้)/i);
    if (reqMatch) {
      this.recordPartyInvite('request', reqMatch[1].trim());
    }
    const mergeMatch = text.match(/^(.+?)\s+(?:asked to merge parties|ขอรวมปาร์ตี้)(?:\s*\((\d+))?/i);
    if (mergeMatch) {
      this.recordPartyInvite(
        'merge',
        mergeMatch[1].trim(),
        mergeMatch[2] ? Number(mergeMatch[2]) : undefined,
      );
    }

    // Guild EXP gain (can appear alongside Base/Job EXP in #exp-log)
    const guildExpMatch = text.match(/Guild\s*EXP\s*\+([\d,]+)/i);
    if (guildExpMatch) {
      const g = asFiniteNumber(guildExpMatch[1]);
      if (g !== null && g > 0) this.recordGuildExpGain(g);
    }

    // Lumivara #exp-log: "<Mob> · Base EXP +120 · Job EXP +80" or "<Mob> · Job EXP +80 · Guild EXP +200"
    const officialExpMatch = text.match(
      /^(.+?)\s*[·•]\s*(?:Base\s*EXP\s*\+([\d,]+)\s*[·•]\s*)?Job\s*EXP\s*\+([\d,]+)/i,
    );
    if (officialExpMatch) {
      const mobName = officialExpMatch[1].trim();
      const baseExp = officialExpMatch[2] ? asFiniteNumber(officialExpMatch[2]) : null;
      const jobExp = asFiniteNumber(officialExpMatch[3]);
      if (baseExp !== null && baseExp > 0 && this.lastExpCurrent === null) {
        this.recordBaseExpGain(baseExp);
      }
      if (jobExp !== null && jobExp > 0 && this.lastJobExpCurrent === null) {
        this.recordJobExpGain(jobExp);
      }
      this.recordEventMob(mobName, baseExp, jobExp);
      return;
    }

    // Alternate EXP line: "+420 Base EXP from Slime"
    const altExpMatch = text.match(
      /\+([\d,]+)\s*(?:Base\s*)?EXP\s+(?:from|จาก)\s+(.+?)(?:\s*[·•(]|$)/i,
    );
    if (altExpMatch) {
      const baseExp = asFiniteNumber(altExpMatch[1]);
      const mobName = altExpMatch[2].trim();
      if (baseExp !== null && baseExp > 0 && this.lastExpCurrent === null) {
        this.recordBaseExpGain(baseExp);
      }
      this.recordEventMob(mobName, baseExp, null);
      return;
    }

    // Fallback consumable usage when bag snapshots are not active ("Used Red Potion" / "ใช้ Red Potion").
    const usedItemMatch = text.match(/^(?:Used|ใช้)\s+(.+?)(?:\s*[×x]\s*([\d,]+))?\.?$/i);
    if (usedItemMatch && source === 'log' && this.telemetry.inventory.length === 0) {
      const itemName = usedItemMatch[1].trim();
      const qty = usedItemMatch[2] ? (asFiniteNumber(usedItemMatch[2]) ?? 1) : 1;
      if (itemName && itemName.length <= 60) {
        this.recordConsumableUsedEvent(itemName, qty);
      }
    }

    // Kill line in #log: "Defeated Slime" / "กำจัด Slime"
    const killLogMatch = text.match(/^(?:Defeated|Killed|กำจัด|ล้ม)\s+(.+?)(?:\s*[·•(!]|$)/i);
    if (killLogMatch && source === 'log') {
      this.recordEventMob(killLogMatch[1], null, null);
      return;
    }

    // Loot lines: "<Item> - 2 obtained." or "Picked up <Item> x1"
    const obtainedMatch = text.match(/^(.+?)\s*-\s*([\d,]+)\s+obtained\.?$/i);
    if (obtainedMatch) {
      this.recordLootItem(obtainedMatch[1], asFiniteNumber(obtainedMatch[2]) ?? 1, 'item', null, false);
      return;
    }

    const pickupMatch = text.match(
      /^(?:Picked up|Obtained|Looted|เก็บได้|เก็บ|ได้รับไอเทม|ได้รับ)\s+(.+?)(?:\s*[×x]\s*([\d,]+))?\.?$/i,
    );
    if (pickupMatch) {
      const itemPart = pickupMatch[1].trim();
      // Ignore pure EXP or Silver lines so they don't clutter item loot
      if (!/^(?:Base\s*)?EXP\b|^Job\s*EXP\b|^[\d,]+\s*(?:Silver|Gold|EXP)\b/i.test(itemPart)) {
        const qty = pickupMatch[2] ? (asFiniteNumber(pickupMatch[2]) ?? 1) : 1;
        this.recordLootItem(itemPart, qty, 'item', null, false);
      }
    }
  }

  private updateSilver(value: number): void {
    if (this.startSilver === null) this.startSilver = value;
    this.telemetry.silver = value;
    this.telemetry.silverGained = value - this.startSilver;
  }

  private updateGold(value: number): void {
    if (this.startGold === null) this.startGold = value;
    this.telemetry.gold = value;
    this.telemetry.goldGained = value - this.startGold;
  }

  private updateKills(value: number): void {
    if (this.startKills === null) this.startKills = value;
    this.telemetry.kills = value;
    this.telemetry.killsGained = value - this.startKills;
  }

  private recordBaseExpGain(gained: number): void {
    if (!Number.isFinite(gained) || gained <= 0) return;
    this.totalBaseExpGained += gained;
    this.baseExpSamples.push({ at: Date.now(), gained });
  }

  private recordJobExpGain(gained: number): void {
    if (!Number.isFinite(gained) || gained <= 0) return;
    this.totalJobExpGained += gained;
    this.jobExpSamples.push({ at: Date.now(), gained });
  }

  private recordGuildExpGain(gained: number): void {
    if (!Number.isFinite(gained) || gained <= 0) return;
    this.totalGuildExpGained += gained;
    this.guildExpSamples.push({ at: Date.now(), gained });
  }

  private recordPartyInvite(
    kind: PartyInviteNotice['kind'],
    from: string,
    count?: number,
  ): void {
    const notice: PartyInviteNotice = {
      kind,
      from,
      count,
      at: new Date().toISOString(),
    };
    this.recentPartyInvite = notice;
    if (this.telemetry.partyInfo) {
      this.telemetry.partyInfo.recentInvite = notice;
    }
    const msg =
      kind === 'request'
        ? `${from} asked to join your party.`
        : kind === 'merge'
          ? `${from} asked to merge parties${count ? ` (${count} players)` : ''}.`
          : `${from} invited you to a party.`;
    this.pushFeed('alert', msg);
  }

  private updateInventoryUsage(nextInv: InventoryItem[]): void {
    const now = Date.now();
    const seenKeys = new Set<string>();
    for (const item of nextInv) {
      const key = item.name.toLowerCase();
      seenKeys.add(key);
      const prev = this.itemUsageMap.get(key);
      if (!prev) {
        this.itemUsageMap.set(key, {
          id: item.id,
          name: item.name,
          lastCount: item.count,
          usedTotal: 0,
          gainedTotal: 0,
          firstSeenAt: now,
        });
      } else {
        const delta = item.count - prev.lastCount;
        if (delta < 0) prev.usedTotal += -delta;
        else if (delta > 0) prev.gainedTotal += delta;
        prev.lastCount = item.count;
      }
    }
    for (const [key, prev] of this.itemUsageMap.entries()) {
      if (!seenKeys.has(key) && prev.lastCount > 0) {
        prev.usedTotal += prev.lastCount;
        prev.lastCount = 0;
      }
    }
  }

  private recordConsumableUsedEvent(name: string, qty: number): void {
    const now = Date.now();
    const key = name.toLowerCase();
    const prev = this.itemUsageMap.get(key);
    if (!prev) {
      this.itemUsageMap.set(key, {
        id: `used-${key.replace(/[^a-z0-9]+/g, '-')}`,
        name,
        lastCount: 0,
        usedTotal: qty,
        gainedTotal: 0,
        firstSeenAt: now,
      });
    } else {
      prev.usedTotal += qty;
    }
  }

  private tryExtractGearDurability(obj: Record<string, unknown>): boolean {
    const pieces: Array<{ name: string; pct: number }> = [];
    const scanGearCollection = (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const entries = Array.isArray(raw)
        ? raw.map((v, i) => [String(i), v] as const)
        : Object.entries(raw as Record<string, unknown>);
      for (const [slotKey, val] of entries) {
        if (!val || typeof val !== 'object') continue;
        const item = val as Record<string, unknown>;
        const name = asString(item.name) ?? asString(item.slot) ?? slotKey;
        const pctDirect = asFiniteNumber(item.durabilityPct ?? item.wearPct);
        const cur = asFiniteNumber(item.durability ?? item.wear);
        const max = asFiniteNumber(item.maxDurability ?? item.durabilityMax ?? item.maxWear);
        let pct: number | null = null;
        if (pctDirect !== null && pctDirect >= 0 && pctDirect <= 100) {
          pct = Math.round(pctDirect * 10) / 10;
        } else if (cur !== null && max !== null && max > 0) {
          pct = Math.max(0, Math.min(100, Math.round((cur / max) * 1000) / 10));
        } else if (cur !== null && cur >= 0 && cur <= 100 && max === null) {
          pct = Math.round(cur * 10) / 10;
        }
        if (pct !== null) {
          pieces.push({ name, pct });
        }
      }
    };

    if ('equipment' in obj) scanGearCollection(obj.equipment);
    if ('gear' in obj) scanGearCollection(obj.gear);

    if (pieces.length === 0) {
      const scalarPct = asFiniteNumber(obj.durabilityPct ?? obj.durability);
      const scalarMax = asFiniteNumber(obj.maxDurability ?? obj.durabilityMax);
      if (scalarPct !== null) {
        const pct =
          scalarMax !== null && scalarMax > 0
            ? Math.max(0, Math.min(100, Math.round((scalarPct / scalarMax) * 1000) / 10))
            : scalarPct >= 0 && scalarPct <= 100
              ? Math.round(scalarPct * 10) / 10
              : null;
        if (pct !== null) {
          pieces.push({ name: asString(obj.piece) ?? 'Equipment', pct });
        }
      }
    }

    if (pieces.length === 0) return false;

    pieces.sort((a, b) => a.pct - b.pct);
    const lowest = pieces[0];
    const brokenPieces = pieces.filter((p) => p.pct <= 0).map((p) => p.name);
    const now = Date.now();

    if (
      this.durabilityBaseline === null ||
      lowest.pct > this.durabilityBaseline.pct + 1
    ) {
      // Initial reading or gear was repaired at the blacksmith -> reset baseline
      this.durabilityBaseline = { pct: lowest.pct, at: now };
    }

    this.latestGear = {
      lowestPct: lowest.pct,
      lowestPiece: lowest.name,
      brokenPieces,
      breaksInMinutes: this.latestGear.breaksInMinutes,
      breaksAtIso: this.latestGear.breaksAtIso,
    };
    return true;
  }

  private trackExp(current: number, max: number): void {
    if (this.startExp === null) {
      this.startExp = current;
    } else if (this.lastExpCurrent !== null) {
      if (current > this.lastExpCurrent) {
        this.recordBaseExpGain(current - this.lastExpCurrent);
      } else if (current < this.lastExpCurrent && this.lastExpMax !== null && this.lastExpMax > this.lastExpCurrent) {
        // Level up wrapped the EXP bar
        this.recordBaseExpGain(this.lastExpMax - this.lastExpCurrent + current);
      }
    }
    this.lastExpCurrent = current;
    this.lastExpMax = max;
  }

  private trackJobExp(current: number, max: number): void {
    if (this.lastJobExpCurrent !== null) {
      if (current > this.lastJobExpCurrent) {
        this.recordJobExpGain(current - this.lastJobExpCurrent);
      } else if (current < this.lastJobExpCurrent && this.lastJobExpMax !== null && this.lastJobExpMax > this.lastJobExpCurrent) {
        this.recordJobExpGain(this.lastJobExpMax - this.lastJobExpCurrent + current);
      }
    }
    this.lastJobExpCurrent = current;
    this.lastJobExpMax = max;
  }

  private updateAutoPlay(next: boolean): void {
    if (this.prevAutoPlay === true && next === false) {
      this.pushFeed('alert', 'Auto Play stopped.');
    }
    this.prevAutoPlay = next;
    this.telemetry.autoPlay = next;
  }

  private async checkTargetStillAlive(): Promise<void> {
    if (this.stopped) return;
    await new Promise((r) => setTimeout(r, 350));
    if (this.stopped) return;
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/json/list`);
      if (!res.ok) throw new Error('Browser CDP offline');
      const targets = (await res.json()) as CdpTarget[];
      const stillPresent = this.targetId
        ? targets.some((t) => t.id === this.targetId)
        : targets.some((t) => t.type === 'page');
      if (!stillPresent) {
        this.stopped = true;
        this.onTargetClosed?.();
        return;
      }
      // Target still exists (e.g., cross-origin process swap) -> reattach
      this.connectTimer = setTimeout(() => {
        void this.tryAttach(0);
      }, 450);
    } catch {
      this.stopped = true;
      this.onTargetClosed?.();
    }
  }

  private async runBrowserCommand(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    try {
      const verRes = await fetch(`http://127.0.0.1:${this.port}/json/version`);
      if (!verRes.ok) return null;
      const ver = (await verRes.json()) as { webSocketDebuggerUrl?: string };
      if (!ver.webSocketDebuggerUrl) return null;

      const browserWs = new WebSocket(ver.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('CDP browser WS timeout')), 2500);
        browserWs.addEventListener('open', () => {
          clearTimeout(timer);
          resolve();
        });
        browserWs.addEventListener('error', () => {
          clearTimeout(timer);
          reject(new Error('CDP browser WS error'));
        });
      });

      const result = await new Promise<Record<string, unknown>>((resolve) => {
        const timer = setTimeout(() => resolve({}), 2500);
        const onMsg = (evt: MessageEvent) => {
          try {
            const parsed = JSON.parse(String(evt.data)) as {
              id?: number;
              result?: Record<string, unknown>;
            };
            if (parsed.id === 1) {
              clearTimeout(timer);
              browserWs.removeEventListener('message', onMsg);
              resolve(parsed.result ?? {});
            }
          } catch {
            // Ignore
          }
        };
        const onClose = () => {
          clearTimeout(timer);
          browserWs.removeEventListener('message', onMsg);
          resolve({});
        };
        browserWs.addEventListener('message', onMsg);
        browserWs.addEventListener('close', onClose, { once: true });
        browserWs.send(JSON.stringify({ id: 1, method, params }));
      });
      if (browserWs.readyState === WebSocket.OPEN || browserWs.readyState === WebSocket.CONNECTING) {
        browserWs.close();
      }
      return result;
    } catch {
      return null;
    }
  }

  async closeTarget(): Promise<boolean> {
    const tid = this.targetId;
    this.stop();
    if (!tid) return false;
    const res = await this.runBrowserCommand('Target.closeTarget', { targetId: tid });
    return Boolean(res && res.success !== false);
  }

  // Use CDP Browser.close so Chromium flushes SQLite cookies/storage to disk (SIGTERM can drop recent cookies).
  async closeBrowser(): Promise<boolean> {
    this.stop();
    const res = await this.runBrowserCommand('Browser.close', {});
    return res !== null;
  }

  async collectGarbage(): Promise<boolean> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    await this.sendCommand('HeapProfiler.collectGarbage', {});
    await this.pollMemoryMetrics();
    return true;
  }

  // Read-only viewport capture that works in --headless=new without reloading.
  async captureScreenshot(options?: {
    format?: 'jpeg' | 'png';
    quality?: number;
  }): Promise<{ dataUrl: string; capturedAt: string } | null> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return null;
    }
    const format = options?.format === 'png' ? 'png' : 'jpeg';
    const params: Record<string, unknown> = { format, fromSurface: true };
    if (format === 'jpeg') {
      params.quality = Math.max(30, Math.min(95, options?.quality ?? 65));
    }
    const res = await this.sendCommand('Page.captureScreenshot', params);
    const base64 = typeof res?.data === 'string' ? res.data : null;
    if (!base64) return null;
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    return {
      dataUrl: `data:${mime};base64,${base64}`,
      capturedAt: new Date().toISOString(),
    };
  }

  private async dispatchTrustedClick(x: number, y: number): Promise<void> {
    const cx = Math.round(x);
    const cy = Math.round(y);
    await this.sendCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: cx,
      y: cy,
      button: 'none',
    });
    await this.sendCommand('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: cx,
      y: cy,
      button: 'left',
      clickCount: 1,
    });
    await this.sendCommand('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: cx,
      y: cy,
      button: 'left',
      clickCount: 1,
    });
  }

  // Clicks character slot and .char-start via trusted CDP mouse events.
  async selectCharacter(
    targetName?: string | null,
  ): Promise<{ ok: boolean; selectedName: string | null; message: string }> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, selectedName: null, message: 'Active CDP session is required.' };
    }

    const desired = typeof targetName === 'string' && targetName.trim() ? targetName.trim() : null;
    const locateExpr = `(() => {
      const card = document.querySelector('.login-card.char-select');
      if (!card || card.hidden) return { ok: false, reason: 'not-visible' };
      const st = getComputedStyle(card);
      if (st.display === 'none' || st.visibility === 'hidden') return { ok: false, reason: 'not-visible' };
      const form = card.querySelector('.char-form');
      if (form && !form.hidden) return { ok: false, reason: 'form-open' };

      const clean = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
      const slots = Array.from(card.querySelectorAll('.char-slots button.char-slot:not(.char-empty)'));
      if (slots.length === 0) return { ok: false, reason: 'no-characters' };

      const desiredLower = ${JSON.stringify(desired ? desired.toLowerCase() : null)};
      let chosen = null;
      if (desiredLower) {
        chosen = slots.find((el) => clean(el.querySelector('.char-plate strong')?.textContent).toLowerCase() === desiredLower) || null;
        if (!chosen) return { ok: false, reason: 'not-found' };
      } else {
        chosen = slots.find((el) => el.getAttribute('aria-selected') === 'true') || slots[0];
      }

      if (chosen.disabled) return { ok: false, reason: 'busy' };
      if (chosen.querySelector('.char-banned')) return { ok: false, reason: 'blocked' };

      chosen.scrollIntoView({ block: 'center', inline: 'center' });
      const slotRect = chosen.getBoundingClientRect();
      const name = clean(chosen.querySelector('.char-plate strong')?.textContent);
      const alreadySelected = chosen.getAttribute('aria-selected') === 'true';

      return {
        ok: true,
        name,
        alreadySelected,
        slotX: slotRect.left + slotRect.width / 2,
        slotY: slotRect.top + slotRect.height / 2,
      };
    })()`;

    const locRes = await this.sendCommand('Runtime.evaluate', {
      expression: locateExpr,
      returnByValue: true,
    });
    const loc = (locRes.result as {
      value?: {
        ok: boolean;
        reason?: string;
        name?: string;
        alreadySelected?: boolean;
        slotX?: number;
        slotY?: number;
      };
    } | undefined)?.value;

    if (!loc || !loc.ok || !loc.name) {
      const reasonMap: Record<string, string> = {
        'not-visible': 'Character Select screen is not currently open.',
        'form-open': 'Character create/delete form is open; skipping auto-select.',
        'no-characters': 'No characters found on this account yet.',
        'not-found': `Character "${desired ?? ''}" was not found on this account.`,
        busy: 'Character Select is currently busy.',
        blocked: 'Selected character is banned or requires a rename.',
      };
      return {
        ok: false,
        selectedName: null,
        message: reasonMap[loc?.reason ?? ''] ?? 'Could not locate character slot.',
      };
    }

    if (!loc.alreadySelected && typeof loc.slotX === 'number' && typeof loc.slotY === 'number') {
      await this.dispatchTrustedClick(loc.slotX, loc.slotY);
      await new Promise((r) => setTimeout(r, 180));
    }

    const startExpr = `(() => {
      const btn = document.querySelector('.login-card.char-select button.char-start');
      if (!btn || btn.disabled) return { ok: false };
      btn.scrollIntoView({ block: 'center', inline: 'center' });
      const rect = btn.getBoundingClientRect();
      return { ok: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`;

    const startRes = await this.sendCommand('Runtime.evaluate', {
      expression: startExpr,
      returnByValue: true,
    });
    const startBtn = (startRes.result as { value?: { ok: boolean; x?: number; y?: number } } | undefined)?.value;
    if (!startBtn || !startBtn.ok || typeof startBtn.x !== 'number' || typeof startBtn.y !== 'number') {
      return {
        ok: false,
        selectedName: loc.name,
        message: 'Start Game button is not ready yet.',
      };
    }

    await this.dispatchTrustedClick(startBtn.x, startBtn.y);
    setTimeout(() => void this.pollHud(), 600).unref();
    return {
      ok: true,
      selectedName: loc.name,
      message: `Selected "${loc.name}" and clicked Start Game.`,
    };
  }

  async pollMemoryMetrics(): Promise<void> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const res = await this.sendCommand('Performance.getMetrics', {});
    const metrics = res.metrics as Array<{ name?: string; value?: number }> | undefined;
    if (!Array.isArray(metrics)) return;

    let heapUsed: number | null = null;
    let heapTotal: number | null = null;
    let nodes: number | null = null;
    for (const m of metrics) {
      if (m.name === 'JSHeapUsedSize' && typeof m.value === 'number') {
        heapUsed = Math.round((m.value / (1024 * 1024)) * 10) / 10;
      } else if (m.name === 'JSHeapTotalSize' && typeof m.value === 'number') {
        heapTotal = Math.round((m.value / (1024 * 1024)) * 10) / 10;
      } else if (m.name === 'Nodes' && typeof m.value === 'number') {
        nodes = Math.round(m.value);
      }
    }

    if (
      heapUsed !== this.telemetry.memoryHeapMb ||
      heapTotal !== this.telemetry.memoryHeapTotalMb ||
      nodes !== this.telemetry.domNodes
    ) {
      this.telemetry.memoryHeapMb = heapUsed;
      this.telemetry.memoryHeapTotalMb = heapTotal;
      this.telemetry.domNodes = nodes;
      this.emit();
    }
  }

  // Toggles Lumivara's #hud-battery-saver display pause button (no gameplay actions).
  async enableBatterySaver(): Promise<{ ok: boolean; active: boolean; message: string }> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, active: false, message: 'Session is not attached to CDP yet.' };
    }
    const res = await this.sendCommand('Runtime.evaluate', {
      expression: `(() => {
        if (document.body?.classList?.contains('battery-saver-on')) {
          return { active: true, status: 'already-on' };
        }
        const btn = document.getElementById('hud-battery-saver');
        if (!btn) {
          return { active: false, status: 'not-in-game' };
        }
        btn.click();
        return {
          active: document.body?.classList?.contains('battery-saver-on') ?? false,
          status: 'toggled',
        };
      })()`,
      returnByValue: true,
    });
    const val = (res.result as { value?: { active?: boolean; status?: string } } | undefined)?.value;
    const active = Boolean(val?.active);
    this.telemetry.batterySaverOn = active;
    this.emit();
    if (val?.status === 'not-in-game') {
      return {
        ok: false,
        active: false,
        message: 'Battery Saver button is only available after entering the game world.',
      };
    }
    return {
      ok: true,
      active,
      message: active
        ? 'Lumivara Battery Saver enabled (reduced canvas GPU load).'
        : 'Requested Battery Saver toggle.',
    };
  }

  async controlFarmMeter(
    action: 'show' | 'toggle' | 'reset',
  ): Promise<{ ok: boolean; visible: boolean; message: string }> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, visible: false, message: 'CDP telemetry is not attached.' };
    }
    const expr = `(() => {
      const action = ${JSON.stringify(action)};
      let meter = document.getElementById('farm-meter');
      const toggleBtn = document.getElementById('farm-meter-toggle');
      if (action === 'reset') {
        const resetBtn = meter?.querySelector('.farm-meter-reset');
        if (resetBtn) {
          resetBtn.click();
          return { ok: true, visible: true, message: 'Farm Meter reset.' };
        }
        return { ok: false, visible: Boolean(meter), message: 'Open Farm Meter first before resetting.' };
      }
      if (action === 'toggle') {
        if (toggleBtn) {
          toggleBtn.click();
        } else if (meter) {
          meter.querySelector('.farm-meter-close')?.click();
        } else {
          return { ok: false, visible: false, message: 'Farm Meter toggle button not found (enter game first).' };
        }
      } else if (action === 'show') {
        if (!meter) {
          if (!toggleBtn) {
            return { ok: false, visible: false, message: 'Farm Meter button not found (enter game first).' };
          }
          toggleBtn.click();
        }
      }
      meter = document.getElementById('farm-meter');
      if (meter && !meter.classList.contains('open')) {
        const titleBtn = meter.querySelector('.farm-meter-title');
        if (titleBtn) titleBtn.click();
      }
      return {
        ok: true,
        visible: Boolean(document.getElementById('farm-meter')),
        message: document.getElementById('farm-meter')
          ? 'In-game Farm Meter synced.'
          : 'In-game Farm Meter hidden.',
      };
    })()`;
    const res = await this.sendCommand('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
    });
    const val = (res?.result as { value?: { ok?: boolean; visible?: boolean; message?: string } })?.value;
    await new Promise((r) => setTimeout(r, 150));
    await this.pollHud();
    return {
      ok: Boolean(val?.ok),
      visible: Boolean(val?.visible),
      message: val?.message ?? 'Requested Farm Meter update.',
    };
  }

  async reloadPage(): Promise<boolean> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    await this.sendCommand('Page.reload', { ignoreCache: false });
    return true;
  }

  private schedulePollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.stopped) return;
    // MutationObserver emits DOM updates instantaneously; fallback HUD poll runs every 5s visible / 10s hidden or headless.
    const intervalMs = this.windowHidden || this.isHeadless ? 10_000 : 5_000;
    this.pollTimer = setInterval(() => {
      this.pollTickCount += 1;
      void this.pollHud();
      if (this.windowHidden || this.isHeadless || this.pollTickCount % 2 === 0) {
        void this.pollMemoryMetrics();
      }
    }, intervalMs);
  }

  async exportCookies(): Promise<CdpCookieParam[]> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return [];
    }
    try {
      const res = await this.sendCommand('Storage.getCookies', {});
      const rawCookies = Array.isArray(res?.cookies) ? res.cookies : [];
      const sanitized: CdpCookieParam[] = [];
      for (const item of rawCookies) {
        if (!item || typeof item !== 'object') continue;
        const c = item as Record<string, unknown>;
        if (typeof c.name !== 'string' || typeof c.value !== 'string') continue;
        const entry: CdpCookieParam = {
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
        };
        sanitized.push(entry);
      }
      return sanitized;
    } catch {
      return [];
    }
  }

  private async applyAudioBlocking(): Promise<void> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const urls: string[] = [];
    if (this.ecoSettings.blockAudioAssets) {
      urls.push(...AUDIO_BLOCK_PATTERNS);
    }
    if (this.isHeadless && this.ecoSettings.ultraEcoHeadless) {
      urls.push(...ULTRA_ECO_MEDIA_FONT_PATTERNS);
    }
    await this.sendCommand('Network.setBlockedURLs', { urls });
  }

  private async applyHiddenViewportMetrics(hidden: boolean): Promise<void> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const ultraHeadless = this.isHeadless && this.ecoSettings.ultraEcoHeadless;
    if (hidden && (this.ecoSettings.shrinkViewportOnHide || ultraHeadless)) {
      await Promise.all([
        this.sendCommand('Emulation.setDeviceMetricsOverride', {
          width: ultraHeadless ? 320 : 360,
          height: 240,
          deviceScaleFactor: 1,
          mobile: false,
        }),
        this.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        }),
      ]);
    } else {
      await Promise.all([
        this.sendCommand('Emulation.clearDeviceMetricsOverride', {}),
        this.sendCommand('Emulation.setEmulatedMedia', { features: [] }),
      ]);
    }
  }

  async updateEcoSettings(next: EcoSettings): Promise<void> {
    this.ecoSettings = { ...next };
    await this.applyAudioBlocking();
    if (this.windowHidden) {
      await this.applyHiddenViewportMetrics(true);
    }
  }

  async setWindowVisibility(hidden: boolean): Promise<boolean> {
    if (this.stopped) return false;
    this.windowHidden = hidden;
    this.schedulePollTimer();
    try {
      let targetId = this.targetId;
      if (!targetId) {
        const listRes = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        if (listRes.ok) {
          const targets = (await listRes.json()) as CdpTarget[];
          targetId = targets.find((t) => t.type === 'page')?.id ?? null;
          this.targetId = targetId;
        }
      }
      if (!targetId) return false;

      if (!hidden) {
        await this.applyHiddenViewportMetrics(false);
      }

      const winInfo = await this.runBrowserCommand('Browser.getWindowForTarget', { targetId });
      const windowId = typeof winInfo?.windowId === 'number' ? winInfo.windowId : null;
      if (windowId !== null) {
        await this.runBrowserCommand('Browser.setWindowBounds', {
          windowId,
          bounds: { windowState: hidden ? 'minimized' : 'normal' },
        });
      }

      if (hidden) {
        await this.applyHiddenViewportMetrics(true);
        void this.collectGarbage();
      } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        await this.sendCommand('Page.bringToFront', {});
      }
      return windowId !== null;
    } catch {
      return false;
    }
  }

  private applyHudSnapshot(value: DomHudSnapshot): void {
    this.telemetry.pageUrl = value.pageUrl ?? this.telemetry.pageUrl;
    this.telemetry.pageTitle = value.pageTitle ?? this.telemetry.pageTitle;
    this.telemetry.screenState = value.screenState ?? 'unknown';
    this.telemetry.bootShown = Boolean(value.bootShown);
    this.telemetry.bootQueue = Boolean(value.bootQueue);
    this.telemetry.bootMessage = value.bootMessage ?? null;
    this.telemetry.charSelectOptions = Array.isArray(value.charSelectOptions)
      ? value.charSelectOptions
      : [];
    this.telemetry.charSelectMessage = value.charSelectMessage ?? null;
    this.telemetry.batterySaverOn = Boolean(value.batterySaverOn);

    if (value.characterName) this.telemetry.characterName = value.characterName;
    if (value.job) this.telemetry.job = value.job;
    const domClass = normalizeClassId(value.classId ?? value.job);
    if (domClass) this.telemetry.classId = domClass;
    if (value.level) this.telemetry.level = value.level;
    if (value.field) this.telemetry.field = value.field;
    this.telemetry.farmMeter = value.farmMeter ?? null;

    // DOM fallback for Party if CDP attached after initial WS partyRows.reset frame
    if (Array.isArray(value.domPartyMembers) && value.domPartyMembers.length > 0) {
      if (!this.hasWsPartyState || this.telemetry.party.length === 0) {
        const parsedDomParty = parsePartyPayload(
          { members: value.domPartyMembers },
          {
            selfName: this.telemetry.characterName,
            selfLevel: parseNumericLevel(this.telemetry.level),
            selfField: this.telemetry.field,
            selfX: this.telemetry.posX,
            selfY: this.telemetry.posY,
            nearbyPlayers: this.telemetry.players,
            prevInvite: this.recentPartyInvite,
          },
        );
        if (parsedDomParty) {
          this.telemetry.partyInfo = parsedDomParty;
          this.telemetry.party = parsedDomParty.members;
        }
      }
    } else if (!this.hasWsPartyState && this.telemetry.party.length > 0) {
      this.telemetry.partyInfo = null;
      this.telemetry.party = [];
    }
    if (value.silver !== null) this.updateSilver(value.silver);
    if (value.gold !== null) this.updateGold(value.gold);
    if (value.kills !== null) {
      if (value.kills > 0) this.hasDomKills = true;
      if (this.hasDomKills || this.eventMobsMap.size === 0) {
        this.updateKills(value.kills);
      }
    }
    if (value.autoPlay !== null) this.updateAutoPlay(value.autoPlay);
    if (value.autoStatus) this.telemetry.autoStatus = value.autoStatus;
    if (value.pkMode !== null) this.telemetry.pkMode = value.pkMode;
    if (value.chatRoom) this.telemetry.chatRoom = value.chatRoom;
    if (value.gameState) this.telemetry.gameState = value.gameState;
    if (value.unspentPoints) this.telemetry.unspentPoints = value.unspentPoints;
    if (value.statsSummary) this.telemetry.statsSummary = value.statsSummary;
    if (value.hpText) this.telemetry.hpText = value.hpText;
    if (value.spText) this.telemetry.spText = value.spText;
    if (value.expText) {
      this.telemetry.expText = value.expText;
      const ratio = parseRatio(value.expText);
      if (ratio) this.trackExp(ratio.current, ratio.max);
    }
    if (value.jobExpText) {
      this.telemetry.jobExpText = value.jobExpText;
      const jobRatio = parseRatio(value.jobExpText);
      if (jobRatio) this.trackJobExp(jobRatio.current, jobRatio.max);
    }
    if (value.weightText) {
      this.telemetry.weightText = value.weightText;
      const pctMatch = value.weightText.match(/(\d+(?:\.\d+)?)\s*%/);
      if (pctMatch && Number(pctMatch[1]) >= 90) {
        this.telemetry.overweight = true;
      }
    }

    const hasLiveSignal =
      this.telemetry.socketConnected ||
      Boolean(this.telemetry.hpText) ||
      this.telemetry.silver !== null ||
      this.telemetry.gold !== null ||
      Boolean(this.telemetry.field);
    this.telemetry.inGame =
      this.telemetry.screenState === 'in-game' && !this.telemetry.bootShown && hasLiveSignal;
    this.telemetry.lastUpdateAt = new Date().toISOString();
    this.emit();

    // Auto-enable Lumivara's display Battery Saver when entering game while hidden
    if (
      this.ecoSettings.autoBatterySaver &&
      this.windowHidden &&
      this.telemetry.inGame &&
      !this.telemetry.batterySaverOn &&
      Date.now() - this.lastAutoSaverAttemptMs > 15_000
    ) {
      this.lastAutoSaverAttemptMs = Date.now();
      void this.enableBatterySaver();
    }
  }

  private async pollHud(): Promise<void> {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const response = await this.sendCommand('Runtime.evaluate', {
      expression: READONLY_HUD_EXPRESSION,
      returnByValue: true,
    });

    const value = (response.result as { value?: DomHudSnapshot } | undefined)?.value;
    if (!value || typeof value !== 'object') return;
    this.applyHudSnapshot(value);
  }
}
