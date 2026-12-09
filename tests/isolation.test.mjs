import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { AccountStore } from '../server/store.ts';
import { detectInstalledBrowsers } from '../server/browserLauncher.ts';
import {
  evaluateTelemetryAlerts,
  parseBotSettingsPayload,
  parsePartyPayload,
} from '../server/cdpObserver.ts';
import { FarmReportStore, getThreeHourBlockBounds } from '../server/farmReport.ts';
import { createEmptyTelemetry } from '../server/types.ts';
import { createCompanionServer } from '../server/index.ts';
import { detectHeadlessShell } from '../server/headlessShell.ts';
import {
  LocalProxyBridgeManager,
  parseProxyInput,
  testProxyConnection,
} from '../server/proxyManager.ts';

function runBrowserDumpDom(binPath, profileDir, url) {
  return new Promise((resolve, reject) => {
    execFile(
      binPath,
      [
        `--user-data-dir=${profileDir}`,
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--virtual-time-budget=3000',
        '--dump-dom',
        url,
      ],
      { timeout: 15000 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`Browser dump failed: ${err.message}\n${stderr}`));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

test('AccountStore persists accounts atomically across restarts and validates origins/IDs', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-store-'));
  try {
    const store1 = new AccountStore(tmpDir);
    await store1.init();

    const alpha = await store1.create('Main Knight', 'https://lumivaraonline.com');
    const beta = await store1.create('Alt Farmer', 'https://dev.cointh.com');

    await assert.rejects(
      () => store1.create('Bad Origin', 'https://example.com'),
      /Unsupported target origin/,
    );
    assert.throws(() => store1.getProfileDir('../escape'), /Invalid account ID/);

    await store1.update(beta.id, { name: 'Alt Merchant' });

    // Reload from disk in a brand-new AccountStore instance
    const store2 = new AccountStore(tmpDir);
    await store2.init();
    const loaded = store2.list();
    assert.equal(loaded.length, 2);
    assert.equal(loaded.find((a) => a.id === alpha.id)?.name, 'Main Knight');
    assert.equal(loaded.find((a) => a.id === beta.id)?.name, 'Alt Merchant');

    await store2.remove(alpha.id, true);
    assert.equal(store2.list().length, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Isolated Chromium --user-data-dir profiles enforce strict cookie/localStorage isolation and persistence', async (t) => {
  const browsers = await detectInstalledBrowsers();
  if (browsers.length === 0) {
    t.skip('No local Chromium browser installed');
    return;
  }
  const browser = browsers[0];
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-iso-'));

  // Minimal local echo server testing real browser cookies + localStorage
  const echoServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/set') {
      const user = url.searchParams.get('user') ?? 'unknown';
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': `lumi_session=${encodeURIComponent(user)}; Path=/; Max-Age=3600; SameSite=Lax`,
      });
      res.end(`<!doctype html><html><body><script>
        localStorage.setItem('lumi_account', ${JSON.stringify(user)});
        document.body.textContent = 'SET:' + ${JSON.stringify(user)};
      </script></body></html>`);
      return;
    }

    const cookieHeader = req.headers.cookie ?? '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body><pre id="out"></pre><script>
      const state = {
        httpCookie: ${JSON.stringify(cookieHeader)},
        docCookie: document.cookie,
        localStorage: localStorage.getItem('lumi_account')
      };
      document.getElementById('out').textContent = JSON.stringify(state);
    </script></body></html>`);
  });

  await new Promise((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
  const { port } = echoServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const store = new AccountStore(tmpDir);
    await store.init();

    const accA = await store.create('Account A', 'https://lumivaraonline.com');
    const accB = await store.create('Account B', 'https://lumivaraonline.com');
    const profileA = store.getProfileDir(accA.id);
    const profileB = store.getProfileDir(accB.id);

    // 1. Sign in / store distinct session state in Profile A and Profile B
    await runBrowserDumpDom(browser.executablePath, profileA, `${baseUrl}/set?user=ALPHA_USER`);
    await runBrowserDumpDom(browser.executablePath, profileB, `${baseUrl}/set?user=BETA_USER`);

    // 2. Relaunch fresh browser processes pointing to the same profiles to test persistence + isolation
    const readA = await runBrowserDumpDom(browser.executablePath, profileA, `${baseUrl}/read`);
    const readB = await runBrowserDumpDom(browser.executablePath, profileB, `${baseUrl}/read`);

    const matchA = readA.match(/<pre id="out">([\s\S]*?)<\/pre>/);
    const matchB = readB.match(/<pre id="out">([\s\S]*?)<\/pre>/);
    assert.ok(matchA, 'Profile A output present');
    assert.ok(matchB, 'Profile B output present');

    const stateA = JSON.parse(matchA[1]);
    const stateB = JSON.parse(matchB[1]);

    // Persistence verified
    assert.equal(stateA.localStorage, 'ALPHA_USER');
    assert.match(stateA.httpCookie, /lumi_session=ALPHA_USER/);
    assert.equal(stateB.localStorage, 'BETA_USER');
    assert.match(stateB.httpCookie, /lumi_session=BETA_USER/);

    // Isolation verified (zero cross-account bleed)
    assert.doesNotMatch(stateA.httpCookie, /BETA_USER/);
    assert.doesNotMatch(stateB.httpCookie, /ALPHA_USER/);
    assert.equal(await store.hasPersistedProfile(accA.id), true);
    assert.equal(await store.hasPersistedProfile(accB.id), true);

    // 3. Clearing Profile A signs out only Account A, leaving Account B intact
    await store.clearProfile(accA.id);
    const readAAfterClear = await runBrowserDumpDom(
      browser.executablePath,
      profileA,
      `${baseUrl}/read`,
    );
    const stateAAfterClear = JSON.parse(
      readAAfterClear.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1],
    );
    assert.equal(stateAAfterClear.localStorage, null);
    assert.equal(stateAAfterClear.httpCookie, '');

    const readBAfterClearA = await runBrowserDumpDom(
      browser.executablePath,
      profileB,
      `${baseUrl}/read`,
    );
    const stateBAfterClearA = JSON.parse(
      readBAfterClearA.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1],
    );
    assert.equal(stateBAfterClearA.localStorage, 'BETA_USER');
  } finally {
    await new Promise((resolve) => echoServer.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Companion HTTP + SSE API manages account CRUD, real origin probe, and isolated session lifecycle', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-api-'));
  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  const api = `http://127.0.0.1:${handle.port}`;

  try {
    // Health check
    const healthRes = await fetch(`${api}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'local-companion');
    assert.equal(health.engineArchitecture, 'shared-multi-profile');

    // Origin probe (allowlisted vs rejected)
    const badProbe = await fetch(`${api}/api/origin-probe?origin=https://example.com`);
    assert.equal(badProbe.status, 400);

    const probeRes = await fetch(
      `${api}/api/origin-probe?origin=${encodeURIComponent('https://lumivaraonline.com')}`,
    );
    assert.equal(probeRes.status, 200);
    const probe = await probeRes.json();
    assert.equal(probe.origin, 'https://lumivaraonline.com');
    assert.equal(probe.frameBlocked, true);
    if (probe.reachable) {
      assert.equal(probe.xFrameOptions?.toUpperCase(), 'DENY');
    }

    // Create two accounts
    const c1 = await fetch(`${api}/api/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Account One', origin: 'https://lumivaraonline.com' }),
    }).then((r) => r.json());

    const c2 = await fetch(`${api}/api/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Account Two', origin: 'https://lumivaraonline.com' }),
    }).then((r) => r.json());

    assert.ok(c1.account.id);
    assert.ok(c2.account.id);
    assert.notEqual(c1.account.profileDir, c2.account.profileDir);

    // Launch Account One in headless isolated mode through SessionManager to verify live PID & status
    if (health.browsers.length > 0) {
      // Subscribe to SSE stream to verify real-time updates
      const sseController = new AbortController();
      const sseRes = await fetch(`${api}/api/events`, { signal: sseController.signal });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') ?? '', /text\/event-stream/);
      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();

      const readNextSseSnapshot = async () => {
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) throw new Error('SSE closed prematurely');
          buffer += decoder.decode(value, { stream: true });
          const idx = buffer.indexOf('\n\n');
          if (idx !== -1) {
            const frame = buffer.slice(0, idx);
            const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
            if (dataLine) return JSON.parse(dataLine.slice(6)).accounts;
            buffer = buffer.slice(idx + 2);
          }
        }
      };

      const initialSse = await readNextSseSnapshot();
      assert.equal(initialSse.length, 2);

      const launched = await handle.sessions.launch(
        c1.account,
        handle.store.getProfileDir(c1.account.id),
        { urlOverride: 'about:blank', headless: true },
      );
      assert.equal(launched.launched, true);
      assert.ok(launched.pid > 0);

      // Verify SSE pushes active status live
      const afterLaunchSse = await readNextSseSnapshot();
      assert.equal(afterLaunchSse.find((a) => a.id === c1.account.id)?.status, 'active');

      // Simulate dashboard page reload: close old SSE connection and open a fresh one
      sseController.abort();
      const sseController2 = new AbortController();
      const sseRes2 = await fetch(`${api}/api/events`, { signal: sseController2.signal });
      const reader2 = sseRes2.body.getReader();
      let buf2 = '';
      while (!buf2.includes('\n\n')) {
        const { value } = await reader2.read();
        buf2 += decoder.decode(value, { stream: true });
      }
      const reloadLine = buf2.split('\n').find((l) => l.startsWith('data: '));
      const reloadedAccounts = JSON.parse(reloadLine.slice(6)).accounts;
      const activeAfterReload = reloadedAccounts.find((a) => a.id === c1.account.id);
      assert.equal(activeAfterReload.status, 'active');
      assert.equal(activeAfterReload.pid, launched.pid);
      assert.equal(reloadedAccounts.find((a) => a.id === c2.account.id)?.status, 'disconnected');
      sseController2.abort();

      // Disconnect Account One
      const disc = await fetch(`${api}/api/accounts/${c1.account.id}/disconnect`, {
        method: 'POST',
      }).then((r) => r.json());
      assert.equal(disc.disconnected, true);
      assert.equal(disc.account.status, 'disconnected');

      // Reconnect Account One via API (using headless test override via SessionManager.reconnect)
      const reconnected = await handle.sessions.launch(
        c1.account,
        handle.store.getProfileDir(c1.account.id),
        { urlOverride: 'about:blank', headless: true },
      );
      assert.equal(reconnected.launched, true);
      assert.ok(reconnected.pid > 0);
      await fetch(`${api}/api/accounts/${c1.account.id}/disconnect`, { method: 'POST' });
    }

    // Verify production frontend index.html is served cleanly
    const htmlRes = await fetch(`${api}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /LumiDesk/);

    // Rename Account Two
    const renamed = await fetch(`${api}/api/accounts/${c2.account.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Account Two Renamed' }),
    }).then((r) => r.json());
    assert.equal(renamed.account.name, 'Account Two Renamed');

    // Delete both accounts
    const del1 = await fetch(`${api}/api/accounts/${c1.account.id}?purgeProfile=true`, {
      method: 'DELETE',
    }).then((r) => r.json());
    const del2 = await fetch(`${api}/api/accounts/${c2.account.id}?purgeProfile=true`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(del1.deleted, true);
    assert.equal(del2.deleted, true);

    const finalList = await fetch(`${api}/api/accounts`).then((r) => r.json());
    assert.equal(finalList.accounts.length, 0);
  } finally {
    await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Headless mode with passive CDP telemetry reads Silver, Gold, Monsters, Field, Auto Play, and Vitals in real time', async (t) => {
  const browsers = await detectInstalledBrowsers();
  if (browsers.length === 0) {
    t.skip('No local Chromium browser installed');
    return;
  }

  // Local test page mimicking Lumivara Online's verified public HUD DOM selectors
  const hudServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Lumivara Online</title></head><body>
      <div id="boot-screen" hidden><span id="boot-message"></span></div>
      <div class="identity"><h2>KnightZero</h2></div>
      <b id="basic-silver">12,500</b>
      <b id="basic-gold">45</b>
      <b id="level">Lv.42</b>
      <span id="basic-job">Knight · Job Lv.21</span>
      <b id="hp-text">850 / 1000</b>
      <b id="sp-text">220 / 300</b>
      <b id="exp-text">4500 / 10000</b>
      <div id="basic-job-exp">Job EXP 300 / 900</div>
      <div id="basic-weight">35%</div>
      <span id="points">12</span>
      <p id="state">Farming</p>
      <span id="kills" hidden>128</span>
      <div class="map-name"><small>LUMIVARA ONLINE</small>VERDANT FOREST <span>02</span></div>
      <strong id="bot-status">กำลังทำงาน</strong>
      <button id="bot-run" aria-pressed="true">Auto Play</button>
      <button id="pk-mode" aria-pressed="false">PK</button>
      <button id="hud-battery-saver" onclick="document.body.classList.add('battery-saver-on')">Saver</button>
      <select data-chat-room><option value="th" selected>TH</option></select>
      <div id="exp-log"><p>Green Slime · Base EXP +120 · Job EXP +80</p></div>
      <div id="log"><p>Picked up Red Potion x3</p></div>
      <div id="player-chat-panel"><div id="chat-lines"><p>[World] Alice: Party at Verdant 02?</p></div></div>
      <script>
        // Simulate official Lumivara #exp-log repeat + lazy #loot-notices popup
        setTimeout(() => {
          const expLog = document.getElementById('exp-log');
          const p = document.createElement('p');
          p.textContent = 'Green Slime · Base EXP +120 · Job EXP +80';
          expLog.appendChild(p);

          const notices = document.createElement('div');
          notices.id = 'loot-notices';
          const n = document.createElement('div');
          n.className = 'loot-notice';
          n.innerHTML = '<span>Sticky Mucus - 2 obtained.</span>';
          notices.appendChild(n);
          document.body.appendChild(notices);
        }, 500);
      </script>
    </body></html>`);
  });

  await new Promise((resolve) => hudServer.listen(0, '127.0.0.1', resolve));
  const { port: hudPort } = hudServer.address();
  const hudUrl = `http://127.0.0.1:${hudPort}/`;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-cdp-'));
  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  const api = `http://127.0.0.1:${handle.port}`;

  try {
    // Verify live /api/game-version endpoint against Lumivara's public /version.json
    const verRes = await fetch(
      `${api}/api/game-version?origin=${encodeURIComponent('https://lumivaraonline.com')}`,
    );
    assert.equal(verRes.status, 200);
    const ver = await verRes.json();
    assert.equal(ver.origin, 'https://lumivaraonline.com');
    assert.ok(ver.checkedAt);

    const account = await handle.store.create('Headless Knight', 'https://lumivaraonline.com');

    // Verify item-watch persistence + low-item alert evaluation
    const watchRes = await fetch(`${api}/api/accounts/${account.id}/item-watch`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemName: 'Red Potion', minCount: 20 }),
    });
    assert.equal(watchRes.status, 200);
    const watchedAccount = (await watchRes.json()).account;
    assert.equal(watchedAccount.watchedItems['Red Potion'], 20);

    const sampleTel = {
      ...createEmptyTelemetry(),
      inventory: [{ id: 'red-pot', name: 'Red Potion', count: 5 }],
      mailPending: 2,
    };
    const alerts = evaluateTelemetryAlerts(sampleTel, watchedAccount.watchedItems);
    assert.ok(alerts.some((a) => a.kind === 'low-item' && a.message.includes('Red Potion')));
    assert.ok(alerts.some((a) => a.kind === 'mail'));

    const launched = await handle.sessions.launch(
      account,
      handle.store.getProfileDir(account.id),
      { launchMode: 'headless', urlOverride: hudUrl },
    );
    assert.equal(launched.launched, true);
    assert.equal(launched.launchMode, 'headless');
    assert.ok(launched.pid > 0);

    // Wait up to 8s for passive CDP observer + live MutationObserver duplicate event & loot notice
    let runtime = handle.sessions.getRuntime(account.id);
    const deadline = Date.now() + 8000;
    while (
      Date.now() < deadline &&
      (runtime.telemetry.silver === null ||
        runtime.telemetry.gameEvents.filter((e) => e.text.includes('Green Slime')).length < 2 ||
        !runtime.telemetry.loot.some((l) => l.name === 'Sticky Mucus'))
    ) {
      await new Promise((r) => setTimeout(r, 150));
      runtime = handle.sessions.getRuntime(account.id);
    }

    assert.equal(runtime.status, 'active');
    assert.equal(runtime.launchMode, 'headless');
    assert.equal(runtime.telemetry.attached, true);
    assert.equal(runtime.telemetry.inGame, true);
    assert.equal(runtime.telemetry.characterName, 'KnightZero');
    assert.equal(runtime.telemetry.level, 'Lv.42');
    assert.equal(runtime.telemetry.job, 'Knight · Job Lv.21');
    assert.equal(runtime.telemetry.silver, 12500);
    assert.equal(runtime.telemetry.gold, 45);
    assert.equal(runtime.telemetry.kills, 128);
    assert.equal(runtime.telemetry.field, 'VERDANT FOREST 02');
    assert.equal(runtime.telemetry.autoPlay, true);
    assert.equal(runtime.telemetry.autoStatus, 'กำลังทำงาน');
    assert.equal(runtime.telemetry.pkMode, false);
    assert.equal(runtime.telemetry.chatRoom, 'th');
    assert.equal(runtime.telemetry.unspentPoints, '12');
    assert.equal(runtime.telemetry.hpText, '850 / 1000');
    assert.equal(runtime.telemetry.spText, '220 / 300');
    assert.equal(runtime.telemetry.expText, '4500 / 10000');
    assert.equal(
      runtime.telemetry.gameEvents.filter((e) => e.text.includes('Green Slime')).length,
      2,
      'Both identical consecutive EXP events must be captured without dropping duplicates',
    );
    const slimeMob = runtime.telemetry.mobs.find((m) => m.name === 'Green Slime');
    assert.ok(slimeMob, 'Green Slime should populate Monsters tab from #exp-log');
    assert.equal(slimeMob.kills, 2);
    assert.equal(slimeMob.lastBaseExp, 120);
    assert.equal(slimeMob.lastJobExp, 80);

    const mucusLoot = runtime.telemetry.loot.find((l) => l.name === 'Sticky Mucus');
    const potionLoot = runtime.telemetry.loot.find((l) => l.name === 'Red Potion');
    assert.ok(mucusLoot, 'Sticky Mucus from #loot-notices should populate Loot tab');
    assert.equal(mucusLoot.count, 2);
    assert.ok(potionLoot, 'Red Potion from #log should populate Loot tab');
    assert.equal(potionLoot.count, 3);
    assert.ok(runtime.telemetry.chatMessages.some((c) => c.text.includes('Alice')));

    // Verify real RAM telemetry (CDP Performance.getMetrics JS heap + OS process tree RSS)
    assert.ok(
      typeof runtime.telemetry.memoryHeapMb === 'number' && runtime.telemetry.memoryHeapMb > 0,
      `Expected memoryHeapMb > 0, got ${runtime.telemetry.memoryHeapMb}`,
    );
    await handle.sessions.refreshOsMemory();
    const accountsWithRam = await fetch(`${api}/api/accounts`).then((r) => r.json());
    const activeAccountRam = accountsWithRam.accounts.find((a) => a.id === account.id);
    assert.ok(
      typeof activeAccountRam?.memoryRssMb === 'number' && activeAccountRam.memoryRssMb > 0,
      `Expected OS RSS > 0 MB for active session, got ${activeAccountRam?.memoryRssMb}`,
    );
    const activeProfileSummary = accountsWithRam.profiles.find((p) => p.id === account.profileId);
    assert.ok(
      activeProfileSummary && activeProfileSummary.totalRssMb > 0 && activeProfileSummary.totalHeapMb > 0,
      'Profile summary must aggregate real RAM (RSS + JS Heap) from member accounts',
    );

    // Verify Battery Saver toggle + Heap GC endpoints
    assert.equal(runtime.telemetry.batterySaverOn, false);
    const saverRes = await fetch(`${api}/api/accounts/${account.id}/battery-saver`, {
      method: 'POST',
    });
    assert.equal(saverRes.status, 200);
    const saverBody = await saverRes.json();
    assert.equal(saverBody.ok, true);
    assert.equal(saverBody.active, true);
    assert.equal(saverBody.account.telemetry.batterySaverOn, true);

    const gcRes = await fetch(`${api}/api/accounts/${account.id}/gc`, { method: 'POST' });
    assert.equal(gcRes.status, 200);
    const gcBody = await gcRes.json();
    assert.equal(gcBody.ok, true);

    // Delete active headless profile directly via DELETE /api/accounts/:id and verify full isolated storage purge
    const profileDir = handle.store.getProfileDir(account.id);
    assert.equal(await handle.store.profileExists(account.id), true);

    const delRes = await fetch(`${api}/api/accounts/${account.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.deleted, true);
    assert.equal(delBody.purgedProfile, true);
    assert.equal(delBody.profileDeleted, true);
    assert.equal(await handle.store.profileExists(account.id), false);
    await assert.rejects(() => fs.access(profileDir), { code: 'ENOENT' });

    const afterDelete = handle.sessions.getRuntime(account.id);
    assert.equal(afterDelete.status, 'disconnected');
    assert.equal(afterDelete.telemetry.attached, false);
  } finally {
    await handle.close();
    await new Promise((resolve) => hudServer.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Profile CRUD supports creating 1 Profile with 3 isolated accounts at once and full storage purge on delete', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-profile-trio-'));
  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  const api = `http://127.0.0.1:${handle.port}`;

  try {
    // Create 1 Profile containing 3 accounts simultaneously
    const createRes = await fetch(`${api}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Farming Trio',
        accounts: [
          { name: 'Main Tank', origin: 'https://lumivaraonline.com' },
          { name: 'Support Priest', origin: 'https://lumivaraonline.com' },
          { name: 'DPS Archer', origin: 'https://lumivaraonline.com' },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.profile.name, 'Farming Trio');
    assert.equal(created.createdAccountIds.length, 3);

    const profileId = created.profile.id;
    const dirs = created.createdAccountIds.map((id) => handle.store.getProfileDir(id));
    assert.equal(new Set(dirs).size, 3, 'All 3 accounts must have distinct isolated profile directories');

    // Create dummy persisted state in all 3 isolated directories to verify full recursive purge
    for (const dir of dirs) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'Preferences'), '{"test":true}', 'utf8');
    }

    // Rename Profile
    const renameRes = await fetch(`${api}/api/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Boss Trio' }),
    });
    assert.equal(renameRes.status, 200);
    const renamed = await renameRes.json();
    assert.equal(renamed.profile.name, 'Boss Trio');

    // Verify GET /api/profiles summary reflects all 3 accounts
    const listRes = await fetch(`${api}/api/profiles`).then((r) => r.json());
    const found = listRes.profiles.find((p) => p.id === profileId);
    assert.ok(found);
    assert.equal(found.name, 'Boss Trio');
    assert.equal(found.accountCount, 3);

    // Delete Profile and verify all 3 accounts + all 3 isolated directories are purged
    const delRes = await fetch(`${api}/api/profiles/${profileId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.deleted, true);
    assert.equal(delBody.deletedAccountIds.length, 3);
    assert.equal(delBody.purgedStorage, true);

    for (const dir of dirs) {
      await assert.rejects(() => fs.access(dir), { code: 'ENOENT' });
    }

    const afterList = await fetch(`${api}/api/profiles`).then((r) => r.json());
    assert.equal(afterList.profiles.some((p) => p.id === profileId), false);
  } finally {
    await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Eco settings default to enabled, update via PATCH /api/eco-settings, and persist across restarts', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-eco-settings-'));
  let handle = await createCompanionServer({ port: 0, dataDir: tmpDir });

  try {
    const api = `http://127.0.0.1:${handle.port}`;
    const initial = await fetch(`${api}/api/eco-settings`).then((r) => r.json());
    assert.deepEqual(initial.ecoSettings, {
      useHeadlessShell: true,
      ultraEcoHeadless: true,
      blockAudioAssets: true,
      shrinkViewportOnHide: true,
      autoBatterySaver: true,
      lowRamEngine: true,
      autoHeadlessAfterLogin: true,
      autoSelectCharacter: true,
    });

    const patchRes = await fetch(`${api}/api/eco-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        useHeadlessShell: false,
        ultraEcoHeadless: false,
        blockAudioAssets: false,
        autoBatterySaver: false,
        autoHeadlessAfterLogin: false,
        autoSelectCharacter: false,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.deepEqual(patched.ecoSettings, {
      useHeadlessShell: false,
      ultraEcoHeadless: false,
      blockAudioAssets: false,
      shrinkViewportOnHide: true,
      autoBatterySaver: false,
      lowRamEngine: true,
      autoHeadlessAfterLogin: false,
      autoSelectCharacter: false,
    });

    // Restart server against the same dataDir and verify persistence
    await handle.close();
    handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
    const api2 = `http://127.0.0.1:${handle.port}`;
    const reloaded = await fetch(`${api2}/api/accounts`).then((r) => r.json());
    assert.deepEqual(reloaded.ecoSettings, {
      useHeadlessShell: false,
      ultraEcoHeadless: false,
      blockAudioAssets: false,
      shrinkViewportOnHide: true,
      autoBatterySaver: false,
      lowRamEngine: true,
      autoHeadlessAfterLogin: false,
      autoSelectCharacter: false,
    });
  } finally {
    await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('parseBotSettingsPayload extracts read-only Auto Play summary fields and merges partial updates', () => {
  const parsed = parseBotSettingsPayload({
    botRange: { radius: 42, x: 180, y: 95 },
    attackAll: false,
    targetMonsters: ['Green Slime', { name: 'Skeleton Archer' }],
    revive: { enabled: true, limit: 3, delay: 10 },
    repair: { enabled: true, durability: 20 },
    dismantle: { enabled: true },
    deposit: { enabled: true, slots: 5 },
    hpPercent: 65,
    map: 'Payon Cave 1F',
  });

  assert.equal(parsed.radius, 42);
  assert.equal(parsed.anchorX, 180);
  assert.equal(parsed.anchorY, 95);
  assert.equal(parsed.attackAll, false);
  assert.deepEqual(parsed.targetMonsters, ['Green Slime', 'Skeleton Archer']);
  assert.equal(parsed.reviveEnabled, true);
  assert.equal(parsed.reviveLimit, 3);
  assert.equal(parsed.reviveDelaySec, 10);
  assert.equal(parsed.repairEnabled, true);
  assert.equal(parsed.repairDurability, 20);
  assert.equal(parsed.dismantleEnabled, true);
  assert.equal(parsed.depositEnabled, true);
  assert.equal(parsed.depositSlots, 5);
  assert.ok(parsed.extraSummary.includes('HP Pot < 65%'));
  assert.ok(parsed.extraSummary.includes('Map: Payon Cave 1F'));
  assert.ok(parsed.updatedAt);

  // Partial update preserves previous fields while updating radius & attackAll
  const merged = parseBotSettingsPayload({ radius: 60, attackAll: true }, parsed);
  assert.equal(merged.radius, 60);
  assert.equal(merged.attackAll, true);
  assert.equal(merged.reviveEnabled, true);
  assert.equal(merged.repairDurability, 20);
});

test('parsePartyPayload computes bonuses, level-gap warnings, and tile distances accurately', () => {
  const party = parsePartyPayload(
    {
      shareExp: true,
      shareLoot: true,
      expBonus: 0.25,
      dropBonus: 0.1,
      levelGap: 15,
      members: [
        { id: 'm1', name: 'HeroKnight', className: 'Swordsman', level: 50, hp: 900, hpMax: 1000, leader: true, map: 'Payon Field' },
        { id: 'm2', name: 'HealerCat', className: 'Cleric', level: 48, hp: 500, hpMax: 800, x: 420, y: 200, map: 'Payon Field' },
        { id: 'm3', name: 'LowbieAlt', className: 'Novice', level: 20, hp: 0, hpMax: 200, map: 'Prontera' },
      ],
    },
    {
      selfName: 'HeroKnight',
      selfLevel: 50,
      selfField: 'Payon Field',
      selfX: 100,
      selfY: 200,
      nearbyPlayers: [],
      prevInvite: null,
    },
  );

  assert.ok(party);
  assert.equal(party.shareExp, true);
  assert.equal(party.shareLoot, true);
  assert.equal(party.expBonusPct, 25);
  assert.equal(party.dropBonusPct, 10);
  assert.equal(party.members.length, 3);
  assert.equal(party.members[0].self, true);
  assert.equal(party.members[0].leader, true);
  assert.equal(party.members[1].tilesAway, 10); // (420 - 100) / 32 = 10 tiles
  assert.equal(party.members[1].overLevelGap, false);
  assert.equal(party.members[2].overLevelGap, true);
  assert.equal(party.members[2].dead, true);
  assert.equal(party.members[2].here, false);
});

test('FarmReportStore aggregates 3-hour deltas, handles level-up EXP wraparound, persists, and serves /api/reports', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-reports-'));
  let handle = null;
  try {
    const store = new FarmReportStore(tmpDir);
    await store.init();

    const t0 = new Date(2026, 11, 4, 13, 10, 0).getTime();
    const bounds = getThreeHourBlockBounds(t0);
    assert.equal(bounds.hoursLabel, '12:00–15:00');

    const makeAcc = (overrides) => {
      const { telemetry: telOverrides, ...restOverrides } = overrides;
      const tel = {
        ...createEmptyTelemetry(),
        inGame: true,
        socketConnected: true,
        characterName: 'MainChar',
        field: 'Glast Heim',
        silver: 1000,
        kills: 10,
        dropSilver: 500,
        dropPieces: 3,
        expText: '90 / 100',
        ...(telOverrides ?? {}),
      };
      return {
        id: 'acc-1',
        profileId: 'prof-1',
        name: 'Account 1',
        origin: 'https://lumivaraonline.com',
        watchedItems: {},
        createdAt: new Date(t0).toISOString(),
        updatedAt: new Date(t0).toISOString(),
        status: 'active',
        launchMode: 'window',
        windowHidden: false,
        pid: 1234,
        browserName: 'Chrome',
        profileDir: '/tmp/p1',
        hasPersistedProfile: true,
        connectedAt: new Date(t0).toISOString(),
        lastDisconnectedAt: null,
        lastExitCode: null,
        memoryRssMb: 120,
        ...restOverrides,
        telemetry: tel,
        events: [],
      };
    };

    store.recordSample([makeAcc({})], t0);
    store.recordSample(
      [
        makeAcc({
          telemetry: {
            silver: 2500,
            kills: 35,
            dropSilver: 1400,
            dropPieces: 9,
            expText: '20 / 100', // Wrapped past 100% -> +30% EXP
            loot: [{ id: 'c1', name: 'Moss Mushroom Card', count: 1, lastAt: new Date(t0 + 30_000).toISOString(), kind: 'card' }],
          },
        }),
      ],
      t0 + 30_000,
    );
    await store.flush();

    // Reload from disk
    const reloaded = new FarmReportStore(tmpDir);
    await reloaded.init();
    const blocks = reloaded.getBlocks('prof-1');
    const block = blocks.find((b) => b.fromMs === bounds.fromMs);
    assert.ok(block);
    assert.equal(block.totals.totalKills, 25);
    assert.equal(block.totals.totalSilverDelta, 1500);
    assert.equal(block.totals.totalDropSilver, 900);
    assert.equal(block.accounts[0].expPercentDelta, 30);
    assert.equal(block.accounts[0].playedMs, 30_000);
    assert.equal(block.accounts[0].notableLoot[0].name, 'Moss Mushroom Card');

    // Verify GET /api/reports endpoint
    handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
    const res = await fetch(`http://127.0.0.1:${handle.port}/api/reports`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.blocks));
    assert.ok(body.blocks.length >= 1);
  } finally {
    if (handle) await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Switching Window -> Headless -> Window preserves HttpOnly cookies via graceful CDP close and Default profile', async (t) => {
  const browsers = await detectInstalledBrowsers();
  if (browsers.length === 0) {
    t.skip('No local Chromium browser installed');
    return;
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-cookie-switch-'));
  const observed = [];
  const cookieServer = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url === '/login') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'lumi_auth=GMAIL_SESSION_OK; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax',
      });
      res.end('<!doctype html><html><body>Logged in</body></html>');
      return;
    }
    observed.push({ url: req.url, cookie: req.headers.cookie ?? '' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body>Read</body></html>');
  });

  await new Promise((resolve) => cookieServer.listen(0, '127.0.0.1', resolve));
  const { port: cookiePort } = cookieServer.address();
  const baseUrl = `http://127.0.0.1:${cookiePort}`;

  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  try {
    const acc = await handle.store.create('Cookie Switch Test', 'https://lumivaraonline.com');
    const profileDir = handle.store.getProfileDir(acc.id);

    // Simulate a legacy Local State with stale profile.last_used != "Default"
    await fs.mkdir(path.join(profileDir, 'Default'), { recursive: true });
    await fs.writeFile(
      path.join(profileDir, 'Local State'),
      JSON.stringify({ profile: { last_used: acc.id } }),
      'utf8',
    );

    // 1. Login in Window mode
    await handle.sessions.launch(acc, profileDir, {
      launchMode: 'window',
      urlOverride: `${baseUrl}/login`,
    });
    await new Promise((r) => setTimeout(r, 2200));

    // 2. Switch live to Headless mode (must gracefully flush cookies and reuse Default profile)
    await handle.sessions.launch(acc, profileDir, {
      launchMode: 'headless',
      urlOverride: `${baseUrl}/check-headless`,
    });
    for (let i = 0; i < 30; i++) {
      if (observed.some((entry) => entry.url === '/check-headless')) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    const headlessHit = observed.find((entry) => entry.url === '/check-headless');
    assert.ok(headlessHit, 'Headless mode requested /check-headless');
    assert.match(headlessHit.cookie, /lumi_auth=GMAIL_SESSION_OK/);

    // 3. Switch back to Window mode and verify cookie is still intact
    await handle.sessions.launch(acc, profileDir, {
      launchMode: 'window',
      urlOverride: `${baseUrl}/check-window`,
    });
    for (let i = 0; i < 30; i++) {
      if (observed.some((entry) => entry.url === '/check-window')) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    const windowHit = observed.find((entry) => entry.url === '/check-window');
    assert.ok(windowHit, 'Window mode requested /check-window');
    assert.match(windowHit.cookie, /lumi_auth=GMAIL_SESSION_OK/);
  } finally {
    await handle.close();
    cookieServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Live Peek screenshot captures real JPEG data URL from headless CDP session', async (t) => {
  const browsers = await detectInstalledBrowsers();
  if (browsers.length === 0) {
    t.skip('No local Chromium browser installed');
    return;
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-peek-'));
  const pageServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body style="background:#1a1d24;color:#e8b454;font:24px sans-serif"><h1>Headless Live Peek</h1></body></html>');
  });
  await new Promise((resolve) => pageServer.listen(0, '127.0.0.1', resolve));
  const { port: pagePort } = pageServer.address();

  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  try {
    const api = `http://127.0.0.1:${handle.port}`;
    const acc = await handle.store.create('Peek Test', 'https://lumivaraonline.com');
    await handle.sessions.launch(acc, handle.store.getProfileDir(acc.id), {
      launchMode: 'headless',
      urlOverride: `http://127.0.0.1:${pagePort}/`,
    });

    // Wait for CDP observer to attach
    for (let i = 0; i < 40; i++) {
      if (handle.sessions.getRuntime(acc.id).telemetry.attached) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    const res = await fetch(`${api}/api/accounts/${acc.id}/screenshot?format=jpeg&quality=65`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.match(body.dataUrl, /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{100,}$/);
    assert.equal(body.launchMode, 'headless');
  } finally {
    await handle.close();
    pageServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Alert settings, Watchdog/Auto-GC settings, and PIN-protected Remote LAN listener work end-to-end', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-ops-'));
  let handle = await createCompanionServer({ port: 0, dataDir: tmpDir });

  try {
    const api = `http://127.0.0.1:${handle.port}`;

    // 1. Alert settings update + persistence
    const alertPatch = await fetch(`${api}/api/alert-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cooldownSeconds: 90,
        soundAlerts: true,
        notifyRareLoot: true,
        notifyThreeHourReport: false,
      }),
    });
    assert.equal(alertPatch.status, 200);
    const alertSnap = await alertPatch.json();
    assert.equal(alertSnap.alertSettings.cooldownSeconds, 90);
    assert.equal(alertSnap.alertSettings.soundAlerts, true);
    assert.equal(alertSnap.alertSettings.notifyThreeHourReport, false);

    // 2. Watchdog + Auto-GC settings update
    const wdPatch = await fetch(`${api}/api/watchdog-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wsDisconnectGraceSec: 45,
        autoGcIntervalMin: 15,
        autoGcHeapThresholdMb: 300,
        autoReloadOnGameUpdate: true,
      }),
    });
    assert.equal(wdPatch.status, 200);
    const wdSnap = await wdPatch.json();
    assert.equal(wdSnap.watchdogSettings.wsDisconnectGraceSec, 45);
    assert.equal(wdSnap.watchdogSettings.autoGcIntervalMin, 15);
    assert.equal(wdSnap.watchdogSettings.autoGcHeapThresholdMb, 300);
    assert.equal(wdSnap.watchdogSettings.autoReloadOnGameUpdate, true);

    // 3. Remote LAN listener requires PIN before enabling
    const badEnable = await fetch(`${api}/api/remote-access`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(badEnable.status, 400);

    // Enable remote listener on a random high port in read-only mode with PIN
    const remotePort = 24000 + Math.floor(Math.random() * 10000);
    const enableRes = await fetch(`${api}/api/remote-access`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        port: remotePort,
        readOnly: true,
        pin: '258099',
      }),
    });
    assert.equal(enableRes.status, 200);
    const enableSnap = await enableRes.json();
    assert.equal(enableSnap.remoteAccess.listening, true);
    assert.equal(enableSnap.remoteAccess.port, remotePort);
    assert.equal(enableSnap.remoteAccess.readOnly, true);
    assert.equal(enableSnap.remoteAccess.hasPin, true);

    const remoteApi = `http://127.0.0.1:${remotePort}`;

    // Unauthenticated remote request must be blocked with 401
    const unauth = await fetch(`${remoteApi}/api/accounts`);
    assert.equal(unauth.status, 401);

    // Wrong PIN must be rejected with 401
    const wrongPin = await fetch(`${remoteApi}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '000000' }),
    });
    assert.equal(wrongPin.status, 401);

    // Correct PIN succeeds and returns Bearer token + Set-Cookie
    const okLogin = await fetch(`${remoteApi}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '258099' }),
    });
    assert.equal(okLogin.status, 200);
    const loginBody = await okLogin.json();
    assert.equal(loginBody.ok, true);
    assert.ok(typeof loginBody.token === 'string' && loginBody.token.length > 20);

    // Authenticated GET works
    const authedGet = await fetch(`${remoteApi}/api/accounts`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(authedGet.status, 200);

    // Read-only mode blocks mutations with 403
    const blockedPost = await fetch(`${remoteApi}/api/accounts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({ name: 'Should Fail' }),
    });
    assert.equal(blockedPost.status, 403);

    // Disable remote listener cleanly
    const disableRes = await fetch(`${api}/api/remote-access`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(disableRes.status, 200);
    const disableSnap = await disableRes.json();
    assert.equal(disableSnap.remoteAccess.listening, false);
  } finally {
    await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Headless Character Select extracts character list and auto-enters preferred character via trusted CDP clicks', async (t) => {
  const browsers = await detectInstalledBrowsers();
  if (browsers.length === 0) {
    t.skip('No local Chromium browser installed');
    return;
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-charselect-'));
  let enteredChar = null;
  let clickWasTrusted = false;

  const mockServer = http.createServer((req, res) => {
    if (req.url?.startsWith('/entered')) {
      const u = new URL(req.url, 'http://127.0.0.1');
      enteredChar = u.searchParams.get('name');
      clickWasTrusted = u.searchParams.get('trusted') === 'true';
      res.writeHead(200);
      res.end('ok');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <div id="login-root">
        <section class="login-card char-select">
          <div class="char-slots" role="listbox">
            <button type="button" role="option" class="char-slot" aria-selected="true">
              <span class="char-level">Lv.55</span>
              <span class="char-portrait"></span>
              <span class="char-plate"><strong>AltMerchant</strong></span>
              <span class="char-line">Merchant</span>
              <small>Town</small>
            </button>
            <button type="button" role="option" class="char-slot" aria-selected="false">
              <span class="char-level">Lv.88</span>
              <span class="char-portrait"></span>
              <span class="char-plate"><strong>MainKnight</strong></span>
              <span class="char-line">Knight</span>
              <small>Prontera Field</small>
            </button>
          </div>
          <div class="char-actions">
            <button type="button" class="char-start">Start Game</button>
          </div>
          <form class="char-form" hidden></form>
          <p class="char-message"></p>
        </section>
      </div>
      <div id="hud" hidden>
        <div class="identity"><h2></h2></div>
        <div class="map-name">Prontera Field</div>
        <b id="basic-silver">50000</b>
        <button id="bot-run" aria-pressed="true"></button>
      </div>
      <script>
        let selected = 'AltMerchant';
        const slots = Array.from(document.querySelectorAll('.char-slot'));
        slots.forEach((slot) => {
          slot.addEventListener('click', () => {
            slots.forEach((s) => s.setAttribute('aria-selected', String(s === slot)));
            selected = slot.querySelector('.char-plate strong').textContent.trim();
          });
        });
        document.querySelector('.char-start').addEventListener('click', (ev) => {
          document.querySelector('.login-card.char-select').hidden = true;
          document.getElementById('hud').hidden = false;
          document.querySelector('.identity h2').textContent = selected;
          fetch('/entered?name=' + encodeURIComponent(selected) + '&trusted=' + String(Boolean(ev.isTrusted)));
        });
      </script>
    </body></html>`);
  });

  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const { port: mockPort } = mockServer.address();

  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  try {
    const acc = await handle.store.create('Char Auto Test', 'https://lumivaraonline.com');
    const updatedAcc = await handle.store.update(acc.id, { preferredCharacter: 'MainKnight' });

    await handle.sessions.launch(updatedAcc, handle.store.getProfileDir(acc.id), {
      launchMode: 'headless',
      urlOverride: `http://127.0.0.1:${mockPort}/`,
    });

    // Wait for Auto-Enter to detect MainKnight on Character Select and click Start Game
    for (let i = 0; i < 60; i++) {
      if (enteredChar) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    assert.equal(enteredChar, 'MainKnight');
    assert.equal(clickWasTrusted, true);

    // Wait briefly for HUD to reflect in-game state
    for (let i = 0; i < 20; i++) {
      const rt = handle.sessions.getRuntime(acc.id);
      if (rt.telemetry.screenState === 'in-game' && rt.telemetry.characterName === 'MainKnight') {
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    const finalRt = handle.sessions.getRuntime(acc.id);
    assert.equal(finalRt.telemetry.screenState, 'in-game');
    assert.equal(finalRt.telemetry.characterName, 'MainKnight');
  } finally {
    await handle.close();
    mockServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('parseProxyInput normalizes HTTP/SOCKS formats and rejects unsafe inputs', () => {
  assert.equal(parseProxyInput(''), null);
  assert.equal(parseProxyInput('   '), null);
  assert.equal(parseProxyInput(null), null);

  const p1 = parseProxyInput('proxy.example.com:8080');
  assert.equal(p1.protocol, 'http');
  assert.equal(p1.displayLabel, 'http://proxy.example.com:8080');
  assert.equal(p1.hasAuth, false);

  const p2 = parseProxyInput('proxy.example.com:8080:alice:s3cr:et');
  assert.equal(p2.protocol, 'http');
  assert.equal(p2.username, 'alice');
  assert.equal(p2.password, 's3cr:et');
  assert.equal(p2.hasAuth, true);
  assert.equal(p2.displayLabel, 'http://proxy.example.com:8080');

  const p3 = parseProxyInput('socks5h://bob:pw123@127.0.0.1:1080');
  assert.equal(p3.protocol, 'socks5');
  assert.equal(p3.hasAuth, true);
  assert.equal(p3.displayLabel, 'socks5://127.0.0.1:1080');

  assert.throws(() => parseProxyInput('ftp://proxy.example.com:21'), /Unsupported proxy protocol/);
  assert.throws(() => parseProxyInput('http://--bad-flag:8080'), /Invalid proxy host/);
  assert.throws(() => parseProxyInput('http://proxy.example.com:99999'), /Invalid proxy format|Proxy port/);
  assert.throws(() => parseProxyInput('http://proxy.example.com:8080\nfoo'), /spaces or line breaks/);
});

test('testProxyConnection and LocalProxyBridgeManager tunnel authenticated HTTP CONNECT and SOCKS5 proxies', async () => {
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(req.method === 'HEAD' ? undefined : 'TARGET-OK');
  });
  await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = targetServer.address().port;

  // Local HTTP CONNECT proxy requiring Basic auth (alice:secret)
  const expectedAuth = `Basic ${Buffer.from('alice:secret').toString('base64')}`;
  const httpProxy = http.createServer((_req, res) => {
    res.writeHead(405);
    res.end();
  });
  httpProxy.on('connect', (req, clientSocket, head) => {
    if (req.headers['proxy-authorization'] !== expectedAuth) {
      clientSocket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
      return;
    }
    const [host, portStr] = (req.url ?? '').split(':');
    const upstream = net.connect(Number(portStr), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });
  await new Promise((resolve) => httpProxy.listen(0, '127.0.0.1', resolve));
  const httpProxyPort = httpProxy.address().port;

  // Minimal local SOCKS5 proxy requiring RFC 1929 auth (bob:pass)
  const socks5Proxy = net.createServer((socket) => {
    let stage = 0;
    let buf = Buffer.alloc(0);
    let upstream = null;
    socket.on('data', (chunk) => {
      if (stage === 3 && upstream) {
        upstream.write(chunk);
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0 && buf.length >= 2) {
        const nMethods = buf[1];
        if (buf.length < 2 + nMethods) return;
        const methods = buf.subarray(2, 2 + nMethods);
        buf = buf.subarray(2 + nMethods);
        if (!methods.includes(0x02)) {
          socket.end(Buffer.from([0x05, 0xff]));
          return;
        }
        socket.write(Buffer.from([0x05, 0x02]));
        stage = 1;
      }
      if (stage === 1 && buf.length >= 2) {
        const ulen = buf[1];
        if (buf.length < 2 + ulen + 1) return;
        const plen = buf[2 + ulen];
        if (buf.length < 3 + ulen + plen) return;
        const user = buf.subarray(2, 2 + ulen).toString('utf8');
        const pass = buf.subarray(3 + ulen, 3 + ulen + plen).toString('utf8');
        buf = buf.subarray(3 + ulen + plen);
        if (user !== 'bob' || pass !== 'pass') {
          socket.end(Buffer.from([0x01, 0x01]));
          return;
        }
        socket.write(Buffer.from([0x01, 0x00]));
        stage = 2;
      }
      if (stage === 2 && buf.length >= 5) {
        const atyp = buf[3];
        if (atyp !== 0x03) {
          socket.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          return;
        }
        const hostLen = buf[4];
        if (buf.length < 5 + hostLen + 2) return;
        const host = buf.subarray(5, 5 + hostLen).toString('utf8');
        const port = buf.readUInt16BE(5 + hostLen);
        const rest = buf.subarray(5 + hostLen + 2);
        buf = Buffer.alloc(0);
        stage = 3;
        upstream = net.connect(port, host, () => {
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          if (rest.length > 0) upstream.write(rest);
          upstream.pipe(socket);
        });
        upstream.on('error', () => socket.destroy());
      }
    });
    socket.on('error', () => upstream?.destroy());
    socket.on('close', () => upstream?.destroy());
  });
  await new Promise((resolve) => socks5Proxy.listen(0, '127.0.0.1', resolve));
  const socks5Port = socks5Proxy.address().port;

  const bridges = new LocalProxyBridgeManager();
  try {
    // 1. Authenticated HTTP proxy test succeeds and bad password fails with 407
    const okHttp = await testProxyConnection(
      `127.0.0.1:${httpProxyPort}:alice:secret`,
      'https://lumivaraonline.com',
      { targetUrlOverride: `http://127.0.0.1:${targetPort}/`, skipExitIpLookup: true },
    );
    assert.equal(okHttp.ok, true);
    assert.equal(okHttp.targetStatusCode, 200);
    assert.equal(okHttp.normalizedDisplay, `http://127.0.0.1:${httpProxyPort}`);

    const badHttp = await testProxyConnection(
      `127.0.0.1:${httpProxyPort}:alice:wrong`,
      'https://lumivaraonline.com',
      { targetUrlOverride: `http://127.0.0.1:${targetPort}/`, skipExitIpLookup: true },
    );
    assert.equal(badHttp.ok, false);
    assert.match(badHttp.message, /407/);

    // 2. Authenticated SOCKS5 proxy test succeeds and bad credentials fail
    const okSocks = await testProxyConnection(
      `socks5://bob:pass@127.0.0.1:${socks5Port}`,
      'https://lumivaraonline.com',
      { targetUrlOverride: `http://127.0.0.1:${targetPort}/`, skipExitIpLookup: true },
    );
    assert.equal(okSocks.ok, true);
    assert.equal(okSocks.targetStatusCode, 200);
    assert.equal(okSocks.protocol, 'socks5');

    const badSocks = await testProxyConnection(
      `socks5://bob:bad@127.0.0.1:${socks5Port}`,
      'https://lumivaraonline.com',
      { targetUrlOverride: `http://127.0.0.1:${targetPort}/`, skipExitIpLookup: true },
    );
    assert.equal(badSocks.ok, false);
    assert.match(badSocks.message, /SOCKS5 authentication failed/);

    // 3. LocalProxyBridgeManager bridges authenticated SOCKS5 to an unauthenticated local HTTP proxy
    const bridged = await bridges.resolveChromiumProxy(`socks5://bob:pass@127.0.0.1:${socks5Port}`);
    assert.ok(bridged);
    assert.equal(bridged.viaLocalBridge, true);
    assert.equal(bridged.displayLabel, `socks5://127.0.0.1:${socks5Port}`);
    const viaBridge = await testProxyConnection(
      bridged.proxyServerArg,
      'https://lumivaraonline.com',
      { targetUrlOverride: `http://127.0.0.1:${targetPort}/`, skipExitIpLookup: true },
    );
    assert.equal(viaBridge.ok, true);
    assert.equal(viaBridge.targetStatusCode, 200);
  } finally {
    await bridges.closeAll();
    httpProxy.close();
    socks5Proxy.close();
    targetServer.close();
  }
});

test('Companion API persists optional profile proxy and exposes POST /api/proxy/test', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-proxy-api-'));
  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  try {
    const createRes = await fetch(`${baseUrl}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Proxy Squad',
        proxyUrl: '127.0.0.1:8888:user1:pass1',
        accounts: [{ name: 'Slot A', origin: 'https://lumivaraonline.com' }],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.profile.proxyConfigured, true);
    assert.equal(created.profile.proxyDisplay, 'http://127.0.0.1:8888');
    assert.equal(created.profile.proxyHasAuth, true);

    // Update proxy to null (Direct)
    const clearRes = await fetch(`${baseUrl}/api/profiles/${created.profile.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxyUrl: null }),
    });
    assert.equal(clearRes.status, 200);
    const cleared = await clearRes.json();
    assert.equal(cleared.profile.proxyConfigured, false);
    assert.equal(cleared.profile.proxyDisplay, null);

    // Invalid proxy test returns structured failure payload (not 500)
    const testRes = await fetch(`${baseUrl}/api/proxy/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxyUrl: 'ftp://invalid:21', origin: 'https://lumivaraonline.com' }),
    });
    assert.equal(testRes.status, 200);
    const testBody = await testRes.json();
    assert.equal(testBody.ok, false);
    assert.match(testBody.message, /Unsupported proxy protocol/);
  } finally {
    await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Headless Shell + Ultra Eco (--disable-gpu) launches with real telemetry and preserves Eco settings', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-shell-eco-'));
  const shellInfo = await detectHeadlessShell(tmpDir);
  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(typeof health.headlessShell?.installed, 'boolean');
    assert.equal(health.headlessShell.installed, shellInfo.installed);

    // Toggle Ultra Eco and Headless Shell via PATCH /api/eco-settings
    const patchRes = await fetch(`${baseUrl}/api/eco-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useHeadlessShell: true, ultraEcoHeadless: true }),
    });
    assert.equal(patchRes.status, 200);
    const snap = await patchRes.json();
    assert.equal(snap.ecoSettings.useHeadlessShell, true);
    assert.equal(snap.ecoSettings.ultraEcoHeadless, true);

    if (!shellInfo.installed) {
      t.skip('chrome-headless-shell not installed on this machine');
      return;
    }

    const mockGame = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div class="identity"><h2>EcoRunner</h2></div>
        <div class="map-name">Payon Field</div>
        <b id="basic-silver">12345</b>
      </body></html>`);
    });
    await new Promise((r) => mockGame.listen(0, '127.0.0.1', r));
    const gamePort = mockGame.address().port;

    try {
      const acc = await handle.store.create('Eco Shell Slot', 'https://lumivaraonline.com');
      const launched = await handle.sessions.launch(acc, handle.store.getProfileDir(acc.id), {
        launchMode: 'headless',
        urlOverride: `http://127.0.0.1:${gamePort}/`,
      });
      assert.equal(launched.launched, true);
      assert.equal(launched.browserName, 'Headless Shell (Ultra Eco)');

      let observedChar = null;
      for (let i = 0; i < 40; i++) {
        const rt = handle.sessions.getRuntime(acc.id);
        if (rt.telemetry.attached && rt.telemetry.characterName === 'EcoRunner') {
          observedChar = rt.telemetry.characterName;
          break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.equal(observedChar, 'EcoRunner');
    } finally {
      mockGame.close();
    }
  } finally {
    await handle.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Farm Meter DOM sync + control endpoint and Party DOM fallback + leader/classId work end-to-end', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumidesk-fm-party-'));
  const mockGame = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <div class="identity"><h2>HeroKnight</h2></div>
      <div id="level">Lv. 62</div>
      <div id="basic-job">Harvest Knight</div>
      <div class="map-name">Prontera Field</div>
      <b id="basic-silver">98000</b>
      <button id="bot-run" aria-pressed="true"></button>
      <button id="farm-meter-toggle" type="button"></button>
      <section id="party-panel">
        <ul>
          <li class="party-member self" title="HeroKnight · Harvest Knight — HP 900 / 1000">
            <i class="party-hp" data-hp="p1" style="width:90%"></i>
            <span class="party-face" style="background-image:url(/ui/class-window/char-harvestknight.webp)"></span>
            <span class="party-who"><b><span class="party-crown">♛</span> HeroKnight</b><small><span class="party-job">Harvest Knight</span> · Lv.62</small></span>
          </li>
          <li class="party-member" title="HealerAco · Acolyte — HP 450 / 500">
            <i class="party-hp" data-hp="p2" style="width:90%"></i>
            <span class="party-face" style="background-image:url(/ui/class-window/char-acolyte.webp)"></span>
            <span class="party-who"><b>HealerAco</b><small><span class="party-job">Acolyte</span> · Lv.60</small></span>
          </li>
        </ul>
      </section>
      <script>
        let resetCount = 0;
        function mountMeter() {
          if (document.getElementById('farm-meter')) return;
          const s = document.createElement('section');
          s.id = 'farm-meter';
          s.className = 'running';
          s.innerHTML =
            '<button class="farm-meter-title" aria-expanded="false"></button>' +
            '<span data-k="time">' + (resetCount ? '0:00' : '12:34') + '</span>' +
            '<button class="farm-meter-reset"></button>' +
            '<button class="farm-meter-close"></button>' +
            '<span data-k="silverTotal">' + (resetCount ? '0' : '45.2K') + '</span>' +
            '<span data-k="silverRate">' + (resetCount ? '0' : '3.6K') + '</span>' +
            '<span data-k="expLabel">EXP</span>' +
            '<span data-k="expTotal">120K</span><small data-k="expShare">(+12.4%)</small><span data-k="expRate">9.6K</span>' +
            '<span data-k="dpsTotal">850K</span><span data-k="dpsRate">1.1K</span>' +
            '<span data-k="killsTotal">94</span><span data-k="killsRate">7.5</span>' +
            '<dd data-k="job">4.2K</dd><dd data-k="eta">~1h 15m</dd><dd data-k="recent">1.3K</dd><dd data-k="best">4,210</dd><dd data-k="crit">28%</dd>';
          s.querySelector('.farm-meter-title').addEventListener('click', () => s.classList.toggle('open'));
          s.querySelector('.farm-meter-reset').addEventListener('click', () => {
            resetCount += 1;
            s.querySelector('[data-k="time"]').textContent = '0:00';
            s.querySelector('[data-k="silverTotal"]').textContent = '0';
          });
          s.querySelector('.farm-meter-close').addEventListener('click', () => s.remove());
          document.body.append(s);
        }
        document.getElementById('farm-meter-toggle').addEventListener('click', () => {
          const cur = document.getElementById('farm-meter');
          if (cur) cur.remove(); else mountMeter();
        });
      </script>
    </body></html>`);
  });
  await new Promise((r) => mockGame.listen(0, '127.0.0.1', r));
  const gamePort = mockGame.address().port;

  const handle = await createCompanionServer({ port: 0, dataDir: tmpDir });
  const api = `http://127.0.0.1:${handle.port}`;
  try {
    // Also unit-test parsePartyPayload with Lumivara's leader ID + classId + away `at`
    const parsed = parsePartyPayload(
      {
        leader: 'u1',
        shareExp: true,
        shareLoot: true,
        expBonus: 0.15,
        dropBonus: 0.1,
        members: [
          { id: 'u1', name: 'HeroKnight', classId: 'harvestknight', level: 62, hp: 900, maxHp: 1000, here: true },
          { id: 'u2', name: 'HealerAco', classId: 'acolyte', level: 60, here: false, at: 'Payon Cave' },
        ],
      },
      { selfName: 'HeroKnight', selfLevel: 62, selfField: 'Prontera Field', selfX: null, selfY: null, nearbyPlayers: [], prevInvite: null },
    );
    assert.ok(parsed);
    assert.equal(parsed.members[0].leader, true);
    assert.equal(parsed.members[0].classId, 'harvestknight');
    assert.equal(parsed.members[1].map, 'Payon Cave');
    assert.equal(parsed.members[1].classId, 'acolyte');

    const acc = await handle.store.create('Meter Party Slot', 'https://lumivaraonline.com');
    await handle.sessions.launch(acc, handle.store.getProfileDir(acc.id), {
      launchMode: 'headless',
      urlOverride: `http://127.0.0.1:${gamePort}/`,
    });

    // Wait for DOM HUD + Party DOM fallback
    let rt = null;
    for (let i = 0; i < 40; i++) {
      const cur = handle.sessions.getRuntime(acc.id);
      if (cur.telemetry.attached && cur.telemetry.party.length === 2) {
        rt = cur;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(rt, 'Expected DOM party fallback to populate 2 members');
    assert.equal(rt.telemetry.classId, 'harvestknight');
    assert.equal(rt.telemetry.party[0].leader, true);
    assert.equal(rt.telemetry.party[1].classId, 'acolyte');
    assert.equal(rt.telemetry.farmMeter, null);

    // Sync (show) In-Game Farm Meter via POST /api/accounts/:id/farm-meter
    const showRes = await fetch(`${api}/api/accounts/${acc.id}/farm-meter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'show' }),
    });
    assert.equal(showRes.status, 200);
    const showBody = await showRes.json();
    assert.equal(showBody.ok, true);
    assert.equal(showBody.visible, true);
    assert.equal(showBody.account.telemetry.farmMeter.timeText, '12:34');
    assert.equal(showBody.account.telemetry.farmMeter.silverRate, '3.6K');
    assert.equal(showBody.account.telemetry.farmMeter.bestHit, '4,210');
    assert.equal(showBody.account.telemetry.farmMeter.critPct, '28%');

    // Reset Farm Meter
    const resetRes = await fetch(`${api}/api/accounts/${acc.id}/farm-meter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset' }),
    });
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.ok, true);
    assert.equal(resetBody.account.telemetry.farmMeter.timeText, '0:00');
  } finally {
    await handle.close();
    mockGame.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
