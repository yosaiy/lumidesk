import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { HeadlessShellInfo } from './types.ts';

const execFileAsync = promisify(execFile);

const CFT_MANIFEST_URL =
  'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json';

function getPlatformTag(): string {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  }
  if (process.platform === 'win32') {
    return process.arch === 'ia32' ? 'win32' : 'win64';
  }
  return 'linux64';
}

function getBinaryName(): string {
  return process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function parseVersionFromPath(filePath: string): string | null {
  const match = filePath.match(/(\d+\.\d+\.\d+\.\d+)/);
  return match ? match[1] : null;
}

function compareVersionsDesc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return db - da;
  }
  return 0;
}

async function findBinariesUnder(rootDir: string, maxDepth = 5): Promise<string[]> {
  const binaryName = getBinaryName();
  const found: string[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === binaryName) {
        if (await isExecutable(full)) {
          found.push(full);
        }
      } else if (entry.isDirectory()) {
        await walk(full, depth + 1);
      }
    }
  }

  await walk(rootDir, 0);
  return found;
}

export async function detectHeadlessShell(dataDir: string): Promise<HeadlessShellInfo> {
  const platformTag = getPlatformTag();
  const envPath = process.env.LUMIDESK_HEADLESS_SHELL_PATH?.trim();
  if (envPath && (await isExecutable(envPath))) {
    return {
      installed: true,
      executablePath: envPath,
      version: parseVersionFromPath(envPath),
      source: 'env',
      platformTag,
    };
  }

  const managedRoot = path.join(path.resolve(dataDir), 'engines', 'chrome-headless-shell');
  const managedBins = await findBinariesUnder(managedRoot, 5);
  if (managedBins.length > 0) {
    managedBins.sort((a, b) => compareVersionsDesc(parseVersionFromPath(a), parseVersionFromPath(b)));
    return {
      installed: true,
      executablePath: managedBins[0],
      version: parseVersionFromPath(managedBins[0]),
      source: 'managed',
      platformTag,
    };
  }

  const home = os.homedir();
  const cacheRoots = [
    path.join(home, '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell'),
    path.join(home, '.cache', 'puppeteer', 'chrome-headless-shell'),
    path.join(home, '.cache', 'ms-playwright'),
  ];

  const cachedBins: string[] = [];
  for (const root of cacheRoots) {
    const bins = await findBinariesUnder(root, 5);
    cachedBins.push(...bins);
  }
  if (cachedBins.length > 0) {
    cachedBins.sort((a, b) => compareVersionsDesc(parseVersionFromPath(a), parseVersionFromPath(b)));
    return {
      installed: true,
      executablePath: cachedBins[0],
      version: parseVersionFromPath(cachedBins[0]),
      source: 'cache',
      platformTag,
    };
  }

  const systemCandidates =
    process.platform === 'darwin'
      ? [
          '/opt/homebrew/bin/chrome-headless-shell',
          '/usr/local/bin/chrome-headless-shell',
        ]
      : process.platform === 'linux'
        ? [
            '/usr/bin/chrome-headless-shell',
            '/usr/local/bin/chrome-headless-shell',
          ]
        : [];

  for (const candidate of systemCandidates) {
    if (await isExecutable(candidate)) {
      return {
        installed: true,
        executablePath: candidate,
        version: parseVersionFromPath(candidate),
        source: 'system',
        platformTag,
      };
    }
  }

  return {
    installed: false,
    executablePath: null,
    version: null,
    source: null,
    platformTag,
  };
}

let activeInstallPromise: Promise<HeadlessShellInfo> | null = null;

export async function installHeadlessShell(dataDir: string): Promise<HeadlessShellInfo> {
  if (activeInstallPromise) return activeInstallPromise;

  const promise: Promise<HeadlessShellInfo> = (async (): Promise<HeadlessShellInfo> => {
    const platformTag = getPlatformTag();
    const res = await fetch(CFT_MANIFEST_URL, {
      headers: { 'User-Agent': 'LumiDesk/0.1' },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Chrome for Testing manifest (HTTP ${res.status}).`);
    }
    const manifest = (await res.json()) as {
      channels?: {
        Stable?: {
          version?: string;
          downloads?: {
            'chrome-headless-shell'?: Array<{ platform: string; url: string }>;
          };
        };
      };
    };

    const stable = manifest.channels?.Stable;
    const version = stable?.version;
    const downloadEntry = stable?.downloads?.['chrome-headless-shell']?.find(
      (item) => item.platform === platformTag,
    );
    if (!version || !downloadEntry?.url) {
      throw new Error(`No official chrome-headless-shell build found for ${platformTag}.`);
    }

    const enginesDir = path.join(path.resolve(dataDir), 'engines', 'chrome-headless-shell');
    const targetDir = path.join(enginesDir, `${platformTag}-${version}`);
    await fs.mkdir(enginesDir, { recursive: true });

    const existing = await findBinariesUnder(targetDir, 4);
    if (existing.length > 0) {
      return {
        installed: true,
        executablePath: existing[0],
        version,
        source: 'managed',
        platformTag,
      };
    }

    const tmpZip = path.join(enginesDir, `download-${Date.now()}.zip`);
    try {
      const zipRes = await fetch(downloadEntry.url, {
        headers: { 'User-Agent': 'LumiDesk/0.1' },
      });
      if (!zipRes.ok) {
        throw new Error(`Download failed (HTTP ${zipRes.status}).`);
      }
      const arrBuf = await zipRes.arrayBuffer();
      await fs.writeFile(tmpZip, Buffer.from(arrBuf));

      await fs.mkdir(targetDir, { recursive: true });
      if (process.platform === 'win32') {
        await execFileAsync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${tmpZip.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`,
        ]);
      } else {
        await execFileAsync('unzip', ['-q', '-o', tmpZip, '-d', targetDir]);
      }

      const installedBins = await findBinariesUnder(targetDir, 4);
      if (installedBins.length === 0) {
        throw new Error('Archive extracted, but chrome-headless-shell binary was not found.');
      }
      if (process.platform !== 'win32') {
        await fs.chmod(installedBins[0], 0o755);
      }

      return {
        installed: true,
        executablePath: installedBins[0],
        version,
        source: 'managed',
        platformTag,
      };
    } finally {
      await fs.rm(tmpZip, { force: true }).catch(() => {});
    }
  })().finally(() => {
    activeInstallPromise = null;
  });

  activeInstallPromise = promise;
  return promise;
}
