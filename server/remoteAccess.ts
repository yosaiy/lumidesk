import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import { verifyRemotePin, type AccountStore } from './store.ts';
import type { RemoteAccessInfo } from './types.ts';

const REMOTE_COOKIE_NAME = 'lumidesk_remote';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const RATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;

interface RateLimitBucket {
  failures: number;
  resetAtMs: number;
}

export function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const iface of entries) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      urls.push(`http://${iface.address}:${port}`);
    }
  }
  // Prefer Tailscale (100.x) and standard private LAN (192.168.x / 10.x) cleanly sorted
  return Array.from(new Set(urls)).sort();
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function signRemoteToken(secret: string, nowMs = Date.now()): string {
  const exp = nowMs + TOKEN_TTL_MS;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyRemoteToken(token: string, secret: string, nowMs = Date.now()): boolean {
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= nowMs || !nonce || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${expStr}.${nonce}`).digest('hex');
  try {
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export class RemoteAccessController {
  private readonly store: AccountStore;
  private readonly handler: (req: IncomingMessage, res: ServerResponse, isRemoteListener: boolean) => void;
  private remoteServer: http.Server | null = null;
  private listeningPort: number | null = null;
  private lastError: string | null = null;
  private rateBuckets = new Map<string, RateLimitBucket>();

  constructor(
    store: AccountStore,
    handler: (req: IncomingMessage, res: ServerResponse, isRemoteListener: boolean) => void,
  ) {
    this.store = store;
    this.handler = handler;
  }

  getInfo(): RemoteAccessInfo {
    const cfg = this.store.getRemoteSettings();
    const activePort = this.listeningPort ?? cfg.port;
    return {
      enabled: cfg.enabled,
      listening: this.remoteServer !== null && this.listeningPort !== null,
      port: activePort,
      readOnly: cfg.readOnly,
      hasPin: Boolean(cfg.pinHash),
      urls: this.listeningPort !== null ? getLanUrls(activePort) : [],
      error: this.lastError,
    };
  }

  isAuthenticated(req: IncomingMessage): boolean {
    const cfg = this.store.getRemoteSettings();
    if (!cfg.pinHash) return false;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (verifyRemoteToken(token, cfg.sessionSecret)) return true;
    }

    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieToken = cookies[REMOTE_COOKIE_NAME];
    if (cookieToken && verifyRemoteToken(cookieToken, cfg.sessionSecret)) return true;

    return false;
  }

  attemptLogin(
    req: IncomingMessage,
    res: ServerResponse,
    pin: string,
  ): { ok: boolean; status: number; message: string; token?: string; readOnly?: boolean } {
    const ip = req.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    const bucket = this.rateBuckets.get(ip);
    if (bucket && bucket.resetAtMs > now && bucket.failures >= MAX_FAILED_ATTEMPTS) {
      const waitSec = Math.ceil((bucket.resetAtMs - now) / 1000);
      return {
        ok: false,
        status: 429,
        message: `Too many failed PIN attempts. Try again in ${waitSec}s.`,
      };
    }

    const cfg = this.store.getRemoteSettings();
    if (!cfg.pinHash) {
      return { ok: false, status: 400, message: 'No remote access PIN is configured.' };
    }

    if (!verifyRemotePin(pin.trim(), cfg.pinSalt, cfg.pinHash)) {
      const nextBucket: RateLimitBucket =
        bucket && bucket.resetAtMs > now
          ? { failures: bucket.failures + 1, resetAtMs: bucket.resetAtMs }
          : { failures: 1, resetAtMs: now + RATE_WINDOW_MS };
      this.rateBuckets.set(ip, nextBucket);
      return { ok: false, status: 401, message: 'Incorrect PIN.' };
    }

    this.rateBuckets.delete(ip);
    const token = signRemoteToken(cfg.sessionSecret, now);
    res.setHeader(
      'Set-Cookie',
      `${REMOTE_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`,
    );
    return {
      ok: true,
      status: 200,
      message: 'Authenticated.',
      token,
      readOnly: cfg.readOnly,
    };
  }

  logout(res: ServerResponse): void {
    res.setHeader(
      'Set-Cookie',
      `${REMOTE_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    );
  }

  async syncListener(): Promise<RemoteAccessInfo> {
    const cfg = this.store.getRemoteSettings();
    if (!cfg.enabled || !cfg.pinHash) {
      await this.stop();
      this.lastError = null;
      return this.getInfo();
    }

    if (this.remoteServer && this.listeningPort === cfg.port) {
      this.lastError = null;
      return this.getInfo();
    }

    await this.stop();

    const srv = http.createServer((req, res) => {
      this.handler(req, res, true);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(cfg.port, '0.0.0.0', () => {
          srv.off('error', reject);
          resolve();
        });
      });
      const addr = srv.address();
      this.remoteServer = srv;
      this.listeningPort = typeof addr === 'object' && addr ? addr.port : cfg.port;
      this.lastError = null;
    } catch (err: unknown) {
      this.remoteServer = null;
      this.listeningPort = null;
      this.lastError = err instanceof Error ? err.message : 'Failed to bind LAN listener';
      try {
        srv.close();
      } catch {
        // Ignore
      }
    }

    return this.getInfo();
  }

  async stop(): Promise<void> {
    if (!this.remoteServer) return;
    const srv = this.remoteServer;
    this.remoteServer = null;
    this.listeningPort = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}
