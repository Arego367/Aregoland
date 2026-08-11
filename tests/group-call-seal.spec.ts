import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * 448bs — Gruppen-Anruf: SDP/ICE versiegelt über den Server.
 *
 * Aras (448bp/br): der Server soll auch beim Gruppen-Anruf reiner Vermittler sein
 * und die Aufbau-Zettel (SDP/ICE mit IP/Port) NICHT mehr im Klartext sehen. Dieser
 * Test fährt ZWEI echte Browser-Kontexte mit je einem echten SpaceCallManager über
 * einen ECHTEN Signaling-Server-Subprozess. Jeder Teilnehmer bekommt einen Stub-
 * E2EE-Adapter mit festen Call-Sender-Keys (eigener Key zum Versiegeln, Key des
 * anderen zum Entsiegeln) — so wird der Verteilungs-Pfad umgangen und EXAKT die
 * neue Versiegelung von SDP/ICE geprüft: Versiegeln → Server reicht nur den
 * unlesbaren Block durch → Entsiegeln → Mesh-PC verbindet, Medien fließen.
 *
 * Zusätzlich (Kern-Beweis): Der Server-Subprozess loggt jede space_call_sdp/ice-
 * Weiterleitung NICHT — stattdessen prüfen wir clientseitig, dass die WS-Pakete
 * KEIN Klartext-`sdp`/`candidate`, sondern nur `sealedSdp`/`sealedCandidate`
 * tragen (der Server sieht also nie eine IP).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768 — siehe Begruendung in call-2ctx-e2e.spec.ts.
const PORT = String(24000 + (process.pid % 3000));
const DB = `/tmp/aregoland-groupseal-${process.pid}.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

let server: ChildProcess;

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const errOut: string[] = [];
  server.stderr?.on('data', (b) => errOut.push(String(b)));

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}\n${errOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ein echter Teilnehmer: eigener Browser-Kontext, eigener SpaceCallManager, in den
 * Space-Call verbunden. Der Stub-E2EE liefert den eigenen Key (versiegeln) und den
 * Key des anderen (entsiegeln). `window.__wsFrames` sammelt JEDES gesendete WS-
 * Paket, damit der Test prüfen kann, dass nie Klartext-SDP/ICE rausgeht.
 */
async function setupParticipant(
  browser: Browser,
  deviceId: string,
  spaceId: string,
  ownKey: number[],
  peerKey: number[],
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true });
  // Card 0.31: eigener Kontext = eigener Speicher, und der ist leer — ohne
  // gemerkte Sprach-Wahl käme beim Start die Sprachwahl statt der App.
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));

  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    const frames: string[] = [];
    (window as any).__wsFrames = frames;
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
      send(data: any) {
        try { if (typeof data === 'string') frames.push(data); } catch { /* egal */ }
        super.send(data);
      }
    };
  }, WS_BASE);

  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/e2e-groupseal-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/e2e-groupseal-blank');

  await page.evaluate(async ({ deviceId, spaceId, ownKey, peerKey }) => {
    const { SpaceCallManager } = await import('/src/app/lib/space-call-manager.ts');

    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId, displayName: deviceId, createdAt: new Date().toISOString() }));

    const own = new Uint8Array(ownKey);
    const peer = new Uint8Array(peerKey);
    // Stub-E2EE: feste Sender-Keys, keine echte Verteilung — prüft NUR die
    // Versiegelung von SDP/ICE, nicht den Verteilungs-Pfad (6.24).
    const e2ee = {
      loadOwnKey: async () => own,
      loadPeerKey: async (_pid: string) => peer,
      distribute: async () => {},
      rotateAndDistribute: async () => {},
      subscribeKeyChanges: (_h: any) => () => {},
    };

    const w = window as any;
    w.__participants = [];
    const mgr = new SpaceCallManager({
      onStateChange: () => {},
      onParticipantsChange: (p: any) => { w.__participants = p; },
      onLocalStream: () => {},
      onError: (e: string) => { w.__err = e; },
      onModeratorsChange: () => {},
      onKicked: () => {},
      onMutedByModerator: () => {},
      onScreenShareChange: () => {},
      onReconnectingChange: () => {},
    });
    w.__mgr = mgr;
    void mgr.join(spaceId, deviceId, 'audio', e2ee);
  }, { deviceId, spaceId, ownKey, peerKey });

  return { ctx, page };
}

/** Wartet, bis der Manager den Peer mit fließendem Medien-Stream sieht (= Mesh-PC
 *  verbunden = versiegeltes SDP/ICE hat den ganzen Weg geschafft). */
async function waitPeerStream(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await page.evaluate(() => {
      const p = (window as any).__participants as Array<{ stream: unknown }>;
      return Array.isArray(p) && p.some((x) => x.stream != null);
    });
    if (ok) return true;
    await sleep(200);
  }
  return false;
}

test.describe('Gruppen-Anruf: SDP/ICE versiegelt über den Server (448bs)', () => {
  test.describe.configure({ timeout: 90_000 });

  test('Zwei Teilnehmer: Mesh verbindet über versiegelte SDP/ICE — Server sieht nur unlesbare Blöcke', async ({ browser }) => {
    const spaceId = `gs-${process.pid}`;
    // Feste, unterschiedliche 32-Byte-Keys.
    const KEY_A = Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 0xff);
    const KEY_B = Array.from({ length: 32 }, (_, i) => (i * 13 + 5) & 0xff);

    const a = await setupParticipant(browser, 'GS-AAA', spaceId, KEY_A, KEY_B);
    const b = await setupParticipant(browser, 'GS-BBB', spaceId, KEY_B, KEY_A);

    try {
      // KERN: beide sehen den jeweils anderen mit fließendem Stream — das geht nur,
      // wenn die versiegelten SDP/ICE über den Server zugestellt UND beim Empfänger
      // mit dem Sender-Key des Absenders entsiegelt wurden.
      expect(await waitPeerStream(a.page, 45_000), 'A sieht B (Mesh über versiegelte SDP/ICE)').toBe(true);
      expect(await waitPeerStream(b.page, 45_000), 'B sieht A (Mesh über versiegelte SDP/ICE)').toBe(true);

      // BEWEIS Versiegelung: in KEINEM gesendeten space_call_sdp/ice-Paket steht
      // Klartext-`sdp`/`candidate` — nur `sealedSdp`/`sealedCandidate`. Der Server
      // bekommt also nie eine IP zu sehen.
      const leak = await a.page.evaluate(() => {
        const frames = ((window as any).__wsFrames as string[]) ?? [];
        const bad: string[] = [];
        for (const f of frames) {
          let m: any; try { m = JSON.parse(f); } catch { continue; }
          if (m.type === 'space_call_sdp') {
            if (typeof m.sdp === 'string') bad.push('sdp-klartext');
            if (!m.sealedSdp) bad.push('kein-sealedSdp');
          }
          if (m.type === 'space_call_ice') {
            if (m.candidate) bad.push('candidate-klartext');
            if (!m.sealedCandidate) bad.push('kein-sealedCandidate');
          }
        }
        const sealedCount = frames.filter((f) => { try { const m = JSON.parse(f); return m.sealedSdp || m.sealedCandidate; } catch { return false; } }).length;
        return { bad, sealedCount };
      });
      expect(leak.sealedCount, 'mindestens ein versiegeltes SDP/ICE wurde gesendet').toBeGreaterThan(0);
      expect(leak.bad, 'kein Klartext-SDP/ICE in irgendeinem gesendeten Paket').toEqual([]);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });
});
