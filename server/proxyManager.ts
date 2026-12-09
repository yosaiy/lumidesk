import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { ALLOWED_ORIGINS, type AllowedOrigin, type ProxyTestResult } from './types.ts';

export type ProxyProtocol = 'http' | 'https' | 'socks5' | 'socks4';

export interface ParsedProxy {
  normalizedUrl: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username: string;
  password: string;
  hasAuth: boolean;
  displayLabel: string;
  chromiumArg: string;
}

const VALID_HOST_PATTERN = /^[a-zA-Z0-9._-]+$/;
const CONTROL_OR_SPACE_PATTERN = /[\s\0-\x1f\x7f]/;

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function formatHostForUrl(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

export function parseProxyInput(raw: string | null | undefined): ParsedProxy | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.length > 512) {
    throw new Error('Proxy address is too long (max 512 characters).');
  }
  if (CONTROL_OR_SPACE_PATTERN.test(trimmed)) {
    throw new Error('Proxy address cannot contain spaces or line breaks.');
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // Support common provider paste format: host:port:username:password
    if (!candidate.includes('@') && !candidate.startsWith('[')) {
      const parts = candidate.split(':');
      if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1])) {
        const hostPart = parts[0];
        const portPart = parts[1];
        const userPart = parts[2];
        const passPart = parts.slice(3).join(':');
        candidate = `http://${encodeURIComponent(userPart)}:${encodeURIComponent(passPart)}@${hostPart}:${portPart}`;
      } else {
        candidate = `http://${candidate}`;
      }
    } else {
      candidate = `http://${candidate}`;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid proxy format. Use http://host:port, socks5://user:pass@host:port, or host:port:user:pass.');
  }

  let protocol: ProxyProtocol;
  if (parsed.protocol === 'http:') protocol = 'http';
  else if (parsed.protocol === 'https:') protocol = 'https';
  else if (parsed.protocol === 'socks5:' || parsed.protocol === 'socks5h:') protocol = 'socks5';
  else if (parsed.protocol === 'socks4:' || parsed.protocol === 'socks4a:') protocol = 'socks4';
  else {
    throw new Error(`Unsupported proxy protocol "${parsed.protocol.replace(':', '')}". Use http, https, socks5, or socks4.`);
  }

  const rawHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!rawHost || rawHost.startsWith('-')) {
    throw new Error('Invalid proxy host.');
  }
  if (!net.isIP(rawHost) && !VALID_HOST_PATTERN.test(rawHost)) {
    throw new Error('Proxy host contains unsupported characters.');
  }

  const port = parsed.port
    ? Number(parsed.port)
    : protocol === 'https'
      ? 443
      : protocol === 'http'
        ? 80
        : 1080;
  if (!isValidPort(port)) {
    throw new Error('Proxy port must be between 1 and 65535.');
  }

  let username = '';
  let password = '';
  try {
    username = parsed.username ? decodeURIComponent(parsed.username) : '';
    password = parsed.password ? decodeURIComponent(parsed.password) : '';
  } catch {
    throw new Error('Proxy credentials contain malformed percent-encoding.');
  }

  if (CONTROL_OR_SPACE_PATTERN.test(username) || CONTROL_OR_SPACE_PATTERN.test(password)) {
    throw new Error('Proxy credentials cannot contain whitespace or control characters.');
  }

  const hasAuth = username.length > 0 || password.length > 0;
  const hostForUrl = formatHostForUrl(rawHost);
  const authPrefix = hasAuth
    ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
    : '';
  const normalizedUrl = `${protocol}://${authPrefix}${hostForUrl}:${port}`;
  const displayLabel = `${protocol}://${hostForUrl}:${port}`;
  const chromiumArg = `${protocol}://${hostForUrl}:${port}`;

  return {
    normalizedUrl,
    protocol,
    host: rawHost,
    port,
    username,
    password,
    hasAuth,
    displayLabel,
    chromiumArg,
  };
}

export function getProxyDisplayInfo(raw: string | null | undefined): {
  proxyConfigured: boolean;
  proxyDisplay: string | null;
  proxyHasAuth: boolean;
  proxyProtocol: ProxyProtocol | null;
} {
  try {
    const parsed = parseProxyInput(raw);
    if (!parsed) {
      return {
        proxyConfigured: false,
        proxyDisplay: null,
        proxyHasAuth: false,
        proxyProtocol: null,
      };
    }
    return {
      proxyConfigured: true,
      proxyDisplay: parsed.displayLabel,
      proxyHasAuth: parsed.hasAuth,
      proxyProtocol: parsed.protocol,
    };
  } catch {
    return {
      proxyConfigured: false,
      proxyDisplay: null,
      proxyHasAuth: false,
      proxyProtocol: null,
    };
  }
}

class SocketByteReader {
  private readonly socket: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private ended = false;
  private err: Error | null = null;
  private waiter: (() => void) | null = null;

  constructor(socket: net.Socket) {
    this.socket = socket;
    this.socket.on('data', this.onData);
    this.socket.on('error', this.onError);
    this.socket.on('close', this.onClose);
    this.socket.on('end', this.onClose);
  }

  private onData = (chunk: Buffer) => {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    if (this.waiter) {
      const fn = this.waiter;
      this.waiter = null;
      fn();
    }
  };

  private onError = (err: Error) => {
    this.err = err;
    if (this.waiter) {
      const fn = this.waiter;
      this.waiter = null;
      fn();
    }
  };

  private onClose = () => {
    this.ended = true;
    if (this.waiter) {
      const fn = this.waiter;
      this.waiter = null;
      fn();
    }
  };

  private waitForMore(deadlineMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.err) {
        reject(this.err);
        return;
      }
      if (this.ended) {
        reject(new Error('Proxy closed connection unexpectedly.'));
        return;
      }
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
        reject(new Error('Proxy handshake timed out.'));
        return;
      }
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error('Proxy handshake timed out.'));
      }, remaining);
      timer.unref();
      this.waiter = () => {
        clearTimeout(timer);
        if (this.err) reject(this.err);
        else resolve();
      };
    });
  }

  async readExact(count: number, deadlineMs: number): Promise<Buffer> {
    while (this.buffer.length < count) {
      await this.waitForMore(deadlineMs);
    }
    const out = this.buffer.subarray(0, count);
    this.buffer = this.buffer.subarray(count);
    return out;
  }

  async readUntil(delimiter: Buffer, maxBytes: number, deadlineMs: number): Promise<Buffer> {
    while (true) {
      const idx = this.buffer.indexOf(delimiter);
      if (idx !== -1) {
        const end = idx + delimiter.length;
        const out = this.buffer.subarray(0, end);
        this.buffer = this.buffer.subarray(end);
        return out;
      }
      if (this.buffer.length > maxBytes) {
        throw new Error('Proxy response header exceeded maximum size.');
      }
      await this.waitForMore(deadlineMs);
    }
  }

  detach(): void {
    this.socket.off('data', this.onData);
    this.socket.off('error', this.onError);
    this.socket.off('close', this.onClose);
    this.socket.off('end', this.onClose);
    if (this.buffer.length > 0) {
      this.socket.unshift(this.buffer);
      this.buffer = Buffer.alloc(0);
    }
  }
}

function connectBaseSocket(proxy: ParsedProxy, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };

    const socket: net.Socket =
      proxy.protocol === 'https'
        ? tls.connect({
            host: proxy.host,
            port: proxy.port,
            servername: net.isIP(proxy.host) ? undefined : proxy.host,
          })
        : net.connect({ host: proxy.host, port: proxy.port });

    const timer = setTimeout(() => {
      finishErr(new Error(`Connection to proxy ${proxy.host}:${proxy.port} timed out.`));
    }, timeoutMs);
    timer.unref();

    const readyEvent = proxy.protocol === 'https' ? 'secureConnect' : 'connect';
    socket.once(readyEvent, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      finishErr(new Error(`Could not connect to proxy ${proxy.host}:${proxy.port}: ${err.message}`));
    });
  });
}

function socks5ReplyError(rep: number): string {
  switch (rep) {
    case 0x01:
      return 'SOCKS5 general server failure.';
    case 0x02:
      return 'SOCKS5 connection not allowed by ruleset.';
    case 0x03:
      return 'SOCKS5 network unreachable.';
    case 0x04:
      return 'SOCKS5 target host unreachable.';
    case 0x05:
      return 'SOCKS5 target connection refused.';
    case 0x06:
      return 'SOCKS5 TTL expired.';
    case 0x07:
      return 'SOCKS5 CONNECT command not supported.';
    case 0x08:
      return 'SOCKS5 address type not supported.';
    default:
      return `SOCKS5 proxy rejected request (code 0x${rep.toString(16)}).`;
  }
}

export async function openProxyTunnel(
  proxy: ParsedProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs = 8000,
): Promise<net.Socket> {
  const deadlineMs = Date.now() + timeoutMs;
  const socket = await connectBaseSocket(proxy, timeoutMs);
  const reader = new SocketByteReader(socket);

  try {
    if (proxy.protocol === 'http' || proxy.protocol === 'https') {
      const hostHeader = `${formatHostForUrl(targetHost)}:${targetPort}`;
      const lines = [
        `CONNECT ${hostHeader} HTTP/1.1`,
        `Host: ${hostHeader}`,
        'Proxy-Connection: Keep-Alive',
      ];
      if (proxy.hasAuth) {
        const token = Buffer.from(`${proxy.username}:${proxy.password}`, 'utf8').toString('base64');
        lines.push(`Proxy-Authorization: Basic ${token}`);
      }
      lines.push('', '');
      socket.write(lines.join('\r\n'));

      const headerBuf = await reader.readUntil(Buffer.from('\r\n\r\n'), 16 * 1024, deadlineMs);
      const headerText = headerBuf.toString('latin1');
      const statusLine = headerText.split('\r\n')[0] ?? '';
      const match = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/);
      const statusCode = match ? Number(match[1]) : 0;

      if (statusCode === 407) {
        throw new Error('Proxy authentication failed (HTTP 407). Check username and password.');
      }
      if (statusCode !== 200) {
        throw new Error(`Proxy refused tunnel (${statusLine || 'invalid HTTP response'}).`);
      }
      reader.detach();
      return socket;
    }

    if (proxy.protocol === 'socks5') {
      const greeting = proxy.hasAuth
        ? Buffer.from([0x05, 0x02, 0x00, 0x02])
        : Buffer.from([0x05, 0x01, 0x00]);
      socket.write(greeting);

      const methodResp = await reader.readExact(2, deadlineMs);
      if (methodResp[0] !== 0x05) {
        throw new Error('Proxy did not respond with SOCKS5.');
      }
      const chosenMethod = methodResp[1];
      if (chosenMethod === 0xff) {
        throw new Error('SOCKS5 proxy rejected authentication methods.');
      }
      if (chosenMethod === 0x02) {
        if (!proxy.hasAuth) {
          throw new Error('SOCKS5 proxy requires username and password.');
        }
        const uBuf = Buffer.from(proxy.username, 'utf8');
        const pBuf = Buffer.from(proxy.password, 'utf8');
        if (uBuf.length > 255 || pBuf.length > 255) {
          throw new Error('SOCKS5 credentials exceed 255 bytes.');
        }
        socket.write(
          Buffer.concat([
            Buffer.from([0x01, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf,
          ]),
        );
        const authResp = await reader.readExact(2, deadlineMs);
        if (authResp[1] !== 0x00) {
          throw new Error('SOCKS5 authentication failed. Check username and password.');
        }
      } else if (chosenMethod !== 0x00) {
        throw new Error(`Unsupported SOCKS5 auth method (0x${chosenMethod.toString(16)}).`);
      }

      const hostBuf = Buffer.from(targetHost, 'utf8');
      if (hostBuf.length > 255) {
        throw new Error('Target hostname exceeds SOCKS5 limit.');
      }
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(targetPort, 0);
      socket.write(
        Buffer.concat([
          Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
          hostBuf,
          portBuf,
        ]),
      );

      const repHead = await reader.readExact(4, deadlineMs);
      if (repHead[0] !== 0x05) {
        throw new Error('Invalid SOCKS5 connect reply.');
      }
      if (repHead[1] !== 0x00) {
        throw new Error(socks5ReplyError(repHead[1]));
      }
      const atyp = repHead[3];
      if (atyp === 0x01) {
        await reader.readExact(4 + 2, deadlineMs);
      } else if (atyp === 0x03) {
        const lenBuf = await reader.readExact(1, deadlineMs);
        await reader.readExact(lenBuf[0] + 2, deadlineMs);
      } else if (atyp === 0x04) {
        await reader.readExact(16 + 2, deadlineMs);
      }
      reader.detach();
      return socket;
    }

    // SOCKS4a
    const userBuf = Buffer.from(proxy.username, 'utf8');
    const hostBuf = Buffer.from(targetHost, 'utf8');
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    socket.write(
      Buffer.concat([
        Buffer.from([0x04, 0x01]),
        portBuf,
        Buffer.from([0x00, 0x00, 0x00, 0x01]),
        userBuf,
        Buffer.from([0x00]),
        hostBuf,
        Buffer.from([0x00]),
      ]),
    );
    const resp = await reader.readExact(8, deadlineMs);
    if (resp[1] !== 0x5a) {
      throw new Error(`SOCKS4 proxy rejected connection (code 0x${resp[1].toString(16)}).`);
    }
    reader.detach();
    return socket;
  } catch (err) {
    reader.detach();
    socket.destroy();
    throw err;
  }
}

async function sendHttpThroughTunnel(
  proxy: ParsedProxy,
  targetUrl: string,
  method: 'HEAD' | 'GET',
  timeoutMs: number,
): Promise<{ statusCode: number; bodyText: string }> {
  const parsedTarget = new URL(targetUrl);
  const isHttps = parsedTarget.protocol === 'https:';
  const targetPort = parsedTarget.port ? Number(parsedTarget.port) : isHttps ? 443 : 80;
  const targetHost = parsedTarget.hostname;
  const reqPath = `${parsedTarget.pathname || '/'}${parsedTarget.search || ''}`;

  const rawSocket = await openProxyTunnel(proxy, targetHost, targetPort, timeoutMs);

  return new Promise((resolve, reject) => {
    let settled = false;
    const conn: net.Socket = isHttps
      ? tls.connect({
          socket: rawSocket,
          servername: net.isIP(targetHost) ? undefined : targetHost,
        })
      : rawSocket;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      conn.destroy();
      reject(new Error(`Request to ${targetHost} via proxy timed out.`));
    }, timeoutMs);
    timer.unref();

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.destroy();
      reject(err);
    };

    conn.once('error', (err) => finishErr(new Error(`Target connection error: ${err.message}`)));

    const req = http.request(
      {
        host: targetHost,
        port: targetPort,
        path: reqPath,
        method,
        createConnection: () => conn,
        headers: {
          Host: parsedTarget.host,
          'User-Agent': 'LumiDesk/0.1',
          Accept: '*/*',
          Connection: 'close',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          if (method === 'GET' && total < 4096) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          conn.destroy();
          resolve({
            statusCode: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString('utf8').trim(),
          });
        });
      },
    );

    req.once('error', (err) => finishErr(new Error(`Target request failed: ${err.message}`)));
    req.end();
  });
}

export async function testProxyConnection(
  rawInput: string,
  targetOrigin: AllowedOrigin = ALLOWED_ORIGINS[0],
  options?: { targetUrlOverride?: string; skipExitIpLookup?: boolean; timeoutMs?: number },
): Promise<ProxyTestResult> {
  const checkedAt = new Date().toISOString();
  const startedAt = Date.now();
  const timeoutMs = options?.timeoutMs ?? 8000;

  let parsed: ParsedProxy | null;
  try {
    parsed = parseProxyInput(rawInput);
  } catch (err) {
    return {
      ok: false,
      normalizedDisplay: null,
      protocol: null,
      hasAuth: false,
      targetOrigin,
      targetReachable: false,
      targetStatusCode: null,
      exitIp: null,
      latencyMs: Date.now() - startedAt,
      checkedAt,
      message: err instanceof Error ? err.message : 'Invalid proxy format.',
      error: err instanceof Error ? err.message : 'Invalid proxy format.',
    };
  }

  if (!parsed) {
    return {
      ok: false,
      normalizedDisplay: null,
      protocol: null,
      hasAuth: false,
      targetOrigin,
      targetReachable: false,
      targetStatusCode: null,
      exitIp: null,
      latencyMs: Date.now() - startedAt,
      checkedAt,
      message: 'Paste a proxy address first.',
      error: 'Empty proxy input.',
    };
  }

  const targetUrl = options?.targetUrlOverride ?? targetOrigin;
  try {
    const targetRes = await sendHttpThroughTunnel(parsed, targetUrl, 'HEAD', timeoutMs);
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const targetReachable = targetRes.statusCode >= 200 && targetRes.statusCode < 500;

    let exitIp: string | null = null;
    if (!options?.skipExitIpLookup) {
      try {
        const ipRes = await sendHttpThroughTunnel(
          parsed,
          'https://api.ipify.org/?format=text',
          'GET',
          3500,
        );
        if (ipRes.statusCode === 200 && net.isIP(ipRes.bodyText)) {
          exitIp = ipRes.bodyText;
        }
      } catch {
        // Best-effort exit IP lookup; do not fail proxy test if ipify is blocked
      }
    }

    const blockedHint =
      targetRes.statusCode === 403 || targetRes.statusCode === 429
        ? ` (game returned HTTP ${targetRes.statusCode}; this IP may be rate-limited or blocked)`
        : '';

    return {
      ok: targetReachable && targetRes.statusCode !== 403 && targetRes.statusCode !== 429,
      normalizedDisplay: parsed.displayLabel,
      protocol: parsed.protocol,
      hasAuth: parsed.hasAuth,
      targetOrigin,
      targetReachable,
      targetStatusCode: targetRes.statusCode,
      exitIp,
      latencyMs,
      checkedAt,
      message:
        targetRes.statusCode === 403 || targetRes.statusCode === 429
          ? `Proxy connected (${latencyMs} ms), but ${new URL(targetUrl).hostname} returned HTTP ${targetRes.statusCode}.${blockedHint}`
          : `Proxy reachable in ${latencyMs} ms (${new URL(targetUrl).hostname} HTTP ${targetRes.statusCode}).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Proxy test failed.';
    return {
      ok: false,
      normalizedDisplay: parsed.displayLabel,
      protocol: parsed.protocol,
      hasAuth: parsed.hasAuth,
      targetOrigin,
      targetReachable: false,
      targetStatusCode: null,
      exitIp: null,
      latencyMs: Math.max(1, Date.now() - startedAt),
      checkedAt,
      message: msg,
      error: msg,
    };
  }
}

interface ActiveBridge {
  proxy: ParsedProxy;
  server: http.Server;
  port: number;
}

/**
 * Localhost-only HTTP/CONNECT bridge for proxies with username/password credentials.
 * Chromium's --proxy-server CLI flag does not support inline auth credentials,
 * so authenticated HTTP/HTTPS/SOCKS5 proxies are bridged cleanly on 127.0.0.1.
 */
export class LocalProxyBridgeManager {
  private bridges = new Map<string, ActiveBridge>();

  async resolveChromiumProxy(rawProxyUrl: string | null | undefined): Promise<{
    proxyServerArg: string;
    bypassListArg: string;
    displayLabel: string;
    viaLocalBridge: boolean;
  } | null> {
    const parsed = parseProxyInput(rawProxyUrl);
    if (!parsed) return null;

    if (!parsed.hasAuth) {
      return {
        proxyServerArg: parsed.chromiumArg,
        bypassListArg: '127.0.0.1;localhost',
        displayLabel: parsed.displayLabel,
        viaLocalBridge: false,
      };
    }

    const existing = this.bridges.get(parsed.normalizedUrl);
    if (existing) {
      return {
        proxyServerArg: `http://127.0.0.1:${existing.port}`,
        bypassListArg: '127.0.0.1;localhost',
        displayLabel: parsed.displayLabel,
        viaLocalBridge: true,
      };
    }

    const bridge = await this.createBridge(parsed);
    this.bridges.set(parsed.normalizedUrl, bridge);
    return {
      proxyServerArg: `http://127.0.0.1:${bridge.port}`,
      bypassListArg: '127.0.0.1;localhost',
      displayLabel: parsed.displayLabel,
      viaLocalBridge: true,
    };
  }

  private async createBridge(proxy: ParsedProxy): Promise<ActiveBridge> {
    const server = http.createServer((clientReq, clientRes) => {
      void this.handleHttpRequest(proxy, clientReq, clientRes);
    });

    server.on('connect', (req, clientSocket, head) => {
      void this.handleConnect(proxy, req, clientSocket as net.Socket, head);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Failed to bind local proxy auth bridge.');
    }

    return { proxy, server, port: addr.port };
  }

  private async handleConnect(
    proxy: ParsedProxy,
    req: http.IncomingMessage,
    clientSocket: net.Socket,
    head: Buffer,
  ): Promise<void> {
    const authority = req.url ?? '';
    const lastColon = authority.lastIndexOf(':');
    const targetHost =
      lastColon > 0 ? authority.slice(0, lastColon).replace(/^\[|\]$/g, '') : authority;
    const targetPort = lastColon > 0 ? Number(authority.slice(lastColon + 1)) : 443;

    if (!targetHost || !isValidPort(targetPort)) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }

    try {
      const upstream = await openProxyTunnel(proxy, targetHost, targetPort, 12_000);
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) {
        upstream.write(head);
      }

      const cleanup = () => {
        clientSocket.destroy();
        upstream.destroy();
      };
      clientSocket.on('error', cleanup);
      upstream.on('error', cleanup);
      clientSocket.on('close', () => upstream.destroy());
      upstream.on('close', () => clientSocket.destroy());

      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    } catch {
      if (!clientSocket.destroyed) {
        clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      }
    }
  }

  private async handleHttpRequest(
    proxy: ParsedProxy,
    clientReq: http.IncomingMessage,
    clientRes: http.ServerResponse,
  ): Promise<void> {
    try {
      const targetUrl = new URL(clientReq.url ?? 'http://localhost/');
      const targetHost = targetUrl.hostname;
      const targetPort = targetUrl.port
        ? Number(targetUrl.port)
        : targetUrl.protocol === 'https:'
          ? 443
          : 80;

      const forwardHeaders: Record<string, string | string[] | undefined> = {
        ...clientReq.headers,
      };
      delete forwardHeaders['proxy-connection'];
      delete forwardHeaders['proxy-authorization'];

      if (proxy.protocol === 'http' || proxy.protocol === 'https') {
        if (proxy.hasAuth) {
          const token = Buffer.from(`${proxy.username}:${proxy.password}`, 'utf8').toString('base64');
          forwardHeaders['proxy-authorization'] = `Basic ${token}`;
        }
        const upstreamSocket = await connectBaseSocket(proxy, 12_000);
        const upstreamReq = http.request(
          {
            host: proxy.host,
            port: proxy.port,
            method: clientReq.method,
            path: clientReq.url,
            headers: forwardHeaders,
            createConnection: () => upstreamSocket,
          },
          (upstreamRes) => {
            clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
            upstreamRes.pipe(clientRes);
          },
        );
        upstreamReq.on('error', () => {
          if (!clientRes.headersSent) {
            clientRes.writeHead(502);
            clientRes.end('Bad Gateway');
          }
        });
        clientReq.pipe(upstreamReq);
        return;
      }

      // SOCKS upstream for plain HTTP request
      const tunnel = await openProxyTunnel(proxy, targetHost, targetPort, 12_000);
      const upstreamReq = http.request(
        {
          host: targetHost,
          port: targetPort,
          method: clientReq.method,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          headers: forwardHeaders,
          createConnection: () => tunnel,
        },
        (upstreamRes) => {
          clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(clientRes);
        },
      );
      upstreamReq.on('error', () => {
        if (!clientRes.headersSent) {
          clientRes.writeHead(502);
          clientRes.end('Bad Gateway');
        }
      });
      clientReq.pipe(upstreamReq);
    } catch {
      if (!clientRes.headersSent) {
        clientRes.writeHead(502);
        clientRes.end('Bad Gateway');
      }
    }
  }

  async pruneUnused(activeProxyUrls: Set<string>): Promise<void> {
    const toClose: Array<[string, ActiveBridge]> = [];
    for (const [key, bridge] of this.bridges.entries()) {
      if (!activeProxyUrls.has(key)) {
        toClose.push([key, bridge]);
      }
    }
    for (const [key, bridge] of toClose) {
      this.bridges.delete(key);
      await new Promise<void>((resolve) => bridge.server.close(() => resolve()));
    }
  }

  async closeAll(): Promise<void> {
    const entries = [...this.bridges.values()];
    this.bridges.clear();
    await Promise.all(
      entries.map((bridge) => new Promise<void>((resolve) => bridge.server.close(() => resolve()))),
    );
  }
}
