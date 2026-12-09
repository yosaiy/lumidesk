import type {
  AccountWithSession,
  AlertSettings,
  FarmReportBlock,
  TelemetryAlert,
} from './types.ts';

export interface ChannelDeliveryResult {
  enabled: boolean;
  ok: boolean;
  message: string;
}

export interface TestAlertResult {
  telegram: ChannelDeliveryResult;
  discord: ChannelDeliveryResult;
}

const DISCORD_WEBHOOK_RE =
  /^https:\/\/(discord\.com|discordapp\.com|canary\.discord\.com|ptb\.discord\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;

function isValidDiscordWebhook(url: string): boolean {
  return DISCORD_WEBHOOK_RE.test(url.trim());
}

function isValidTelegramConfig(token: string, chatId: string): boolean {
  return /^\d+:[A-Za-z0-9_-]{20,}$/.test(token.trim()) && /^-?\d+$/.test(chatId.trim());
}

const numFmt = new Intl.NumberFormat('en-US');

export class NotificationDispatcher {
  private readonly getSettings: () => AlertSettings;
  private cooldownMap = new Map<string, number>();
  private seenLootCounts = new Map<string, Map<string, number>>();
  private seenWhisperIds = new Map<string, Set<string>>();
  private seededAccounts = new Set<string>();
  private lastSentReportFromMs: number | null = null;
  private seededReport = false;

  constructor(getSettings: () => AlertSettings) {
    this.getSettings = getSettings;
  }

  private canSend(key: string, cooldownSec: number, nowMs = Date.now()): boolean {
    const last = this.cooldownMap.get(key) ?? 0;
    if (nowMs - last < cooldownSec * 1000) return false;
    this.cooldownMap.set(key, nowMs);
    return true;
  }

  private async sendTelegram(settings: AlertSettings, text: string): Promise<ChannelDeliveryResult> {
    if (!settings.telegramEnabled) {
      return { enabled: false, ok: true, message: 'Telegram disabled' };
    }
    if (!isValidTelegramConfig(settings.telegramBotToken, settings.telegramChatId)) {
      return { enabled: true, ok: false, message: 'Invalid Telegram Bot Token or Chat ID.' };
    }
    try {
      const endpoint = `https://api.telegram.org/bot${settings.telegramBotToken.trim()}/sendMessage`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: settings.telegramChatId.trim(),
          text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return {
          enabled: true,
          ok: false,
          message: `Telegram HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
        };
      }
      return { enabled: true, ok: true, message: 'Sent to Telegram.' };
    } catch (err: unknown) {
      return {
        enabled: true,
        ok: false,
        message: err instanceof Error ? err.message : 'Telegram request failed',
      };
    }
  }

  private async sendDiscord(
    settings: AlertSettings,
    title: string,
    description: string,
    color = 0xd99b38,
  ): Promise<ChannelDeliveryResult> {
    if (!settings.discordEnabled) {
      return { enabled: false, ok: true, message: 'Discord disabled' };
    }
    if (!isValidDiscordWebhook(settings.discordWebhookUrl)) {
      return {
        enabled: true,
        ok: false,
        message: 'Invalid Discord Webhook URL (must start with https://discord.com/api/webhooks/...).',
      };
    }
    try {
      const res = await fetch(settings.discordWebhookUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'LumiDesk',
          embeds: [
            {
              title,
              description,
              color,
              timestamp: new Date().toISOString(),
            },
          ],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return {
          enabled: true,
          ok: false,
          message: `Discord HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
        };
      }
      return { enabled: true, ok: true, message: 'Sent to Discord.' };
    } catch (err: unknown) {
      return {
        enabled: true,
        ok: false,
        message: err instanceof Error ? err.message : 'Discord request failed',
      };
    }
  }

  async dispatch(title: string, body: string, severity: 'info' | 'warn' | 'danger' | 'loot' = 'info'): Promise<void> {
    const settings = this.getSettings();
    if (!settings.telegramEnabled && !settings.discordEnabled) return;
    const emoji =
      severity === 'danger'
        ? '🚨'
        : severity === 'warn'
          ? '⚠️'
          : severity === 'loot'
            ? '✨'
            : '📊';
    const color =
      severity === 'danger'
        ? 0xe05252
        : severity === 'warn'
          ? 0xe8b454
          : severity === 'loot'
            ? 0x34c77b
            : 0x4b9ce2;
    const tgText = `${emoji} ${title}\n${body}`;
    await Promise.allSettled([
      this.sendTelegram(settings, tgText),
      this.sendDiscord(settings, `${emoji} ${title}`, body, color),
    ]);
  }

  async sendTest(): Promise<TestAlertResult> {
    const settings = this.getSettings();
    const msg = `LumiDesk alert connection verified at ${new Date().toLocaleTimeString()}.`;
    const [telegram, discord] = await Promise.all([
      this.sendTelegram(settings, `✅ LumiDesk Test Alert\n${msg}`),
      this.sendDiscord(settings, '✅ LumiDesk Test Alert', msg, 0x34c77b),
    ]);
    return { telegram, discord };
  }

  private isAlertKindEnabled(settings: AlertSettings, kind: TelemetryAlert['kind']): boolean {
    switch (kind) {
      case 'dead':
        return settings.notifyDead;
      case 'disconnected':
        return settings.notifyDisconnected;
      case 'auto-stopped':
        return settings.notifyAutoStopped;
      case 'low-item':
        return settings.notifyLowItem;
      case 'overweight':
        return settings.notifyOverweight;
      default:
        return false;
    }
  }

  processAccounts(accounts: AccountWithSession[], nowMs = Date.now()): void {
    const settings = this.getSettings();
    const externalEnabled = settings.telegramEnabled || settings.discordEnabled;

    for (const acc of accounts) {
      const t = acc.telemetry;
      const label = t.characterName ? `${acc.name} (${t.characterName})` : acc.name;
      const isSeeded = this.seededAccounts.has(acc.id);

      if (externalEnabled && acc.status === 'active') {
        for (const alert of t.alerts) {
          if (!this.isAlertKindEnabled(settings, alert.kind)) continue;
          const key = `${acc.id}:alert:${alert.id}`;
          if (this.canSend(key, settings.cooldownSeconds, nowMs)) {
            const loc = t.field ? `Map: ${t.field}` : `Origin: ${acc.origin}`;
            void this.dispatch(
              `${label} — ${alert.kind.toUpperCase()}`,
              `${alert.message}\n${loc}`,
              alert.severity === 'danger' ? 'danger' : 'warn',
            );
          }
        }
      }

      let lootMap = this.seenLootCounts.get(acc.id);
      if (!lootMap) {
        lootMap = new Map<string, number>();
        this.seenLootCounts.set(acc.id, lootMap);
      }
      for (const item of t.loot) {
        if (item.kind !== 'card' && item.kind !== 'gear') continue;
        const prev = lootMap.get(item.id) ?? 0;
        if (item.count > prev) {
          lootMap.set(item.id, item.count);
          if (isSeeded && externalEnabled && settings.notifyRareLoot) {
            const delta = item.count - prev;
            const kindLabel = item.kind === 'card' ? 'CARD DROP' : 'RARE GEAR';
            const tierStr = item.tier ? ` [${item.tier}]` : '';
            void this.dispatch(
              `${label} — ${kindLabel}`,
              `Obtained ${item.name}${tierStr} x${delta} (session total: ${item.count})${t.field ? `\nMap: ${t.field}` : ''}`,
              'loot',
            );
          }
        }
      }

      let whisperSet = this.seenWhisperIds.get(acc.id);
      if (!whisperSet) {
        whisperSet = new Set<string>();
        this.seenWhisperIds.set(acc.id, whisperSet);
      }
      for (const msg of t.chatMessages) {
        if (msg.channel !== 'whisper') continue;
        if (!whisperSet.has(msg.id)) {
          whisperSet.add(msg.id);
          if (whisperSet.size > 200) {
            const first = whisperSet.values().next().value;
            if (first) whisperSet.delete(first);
          }
          if (isSeeded && externalEnabled && settings.notifyWhisper) {
            const key = `${acc.id}:whisper:${msg.sender ?? 'unknown'}`;
            if (this.canSend(key, Math.min(30, settings.cooldownSeconds), nowMs)) {
              void this.dispatch(
                `${label} — Whisper`,
                `${msg.sender ?? 'Player'}: ${msg.text}`,
                'warn',
              );
            }
          }
        }
      }

      this.seededAccounts.add(acc.id);
    }
  }

  processThreeHourReports(blocks: FarmReportBlock[]): void {
    const settings = this.getSettings();
    const finished = blocks
      .filter((b) => !b.going && b.totals.totalPlayedMs > 0)
      .sort((a, b) => b.fromMs - a.fromMs);
    const latest = finished[0];
    if (!latest) return;

    if (!this.seededReport) {
      this.seededReport = true;
      this.lastSentReportFromMs = latest.fromMs;
      return;
    }

    if (this.lastSentReportFromMs === latest.fromMs) return;
    this.lastSentReportFromMs = latest.fromMs;

    if (!settings.notifyThreeHourReport || (!settings.telegramEnabled && !settings.discordEnabled)) {
      return;
    }

    const lines = [
      `Window: ${latest.hoursLabel}`,
      `Total Kills: ${numFmt.format(latest.totals.totalKills)} | Silver: +${numFmt.format(latest.totals.totalSilverDelta)} | Deaths: ${latest.totals.totalDeaths}`,
    ];
    for (const row of latest.accounts.slice(0, 6)) {
      const name = row.characterName ? `${row.accountName} (${row.characterName})` : row.accountName;
      const expStr = row.expPercentDelta !== null ? ` | EXP +${row.expPercentDelta.toFixed(1)}%` : '';
      lines.push(
        `• ${name}: ${numFmt.format(row.kills)} kills, +${numFmt.format(row.silverDelta)}s${expStr}${row.deaths > 0 ? `, ${row.deaths} deaths` : ''}`,
      );
    }
    void this.dispatch('3-Hour Farm Report', lines.join('\n'), 'info');
  }
}
