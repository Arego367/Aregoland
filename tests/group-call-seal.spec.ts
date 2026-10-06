import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { webcrypto } from 'node:crypto';
// 1660: echte, selbst-zertifizierende Identitäten statt frei getippter Kennungen
// — der Anruf-Beitritt hängt seitdem an der ZUGEHÖRIGKEIT (Card 6.120), und die
// setzt einen Eigentums-Nachweis voraus (`auth_owner`, Fingerabdruck == ID).
import { makeIdentity, online } from '../signaling-server/test-child-identity.mjs';
import {
  gebundeneHausKennung, verankereHaus, publiziereAnwesenheitsListe,
} from '../signaling-server/test-space-anchor.mjs';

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
type Ident = { id: string; jwk: JsonWebKey; priv: CryptoKey; privJwk: JsonWebKey };
/** Gründer des Hauses + die zwei Teilnehmer. Stehen VOR dem Server-Start fest:
 *  die Hand-Freischaltung der FSK-Stufe liest der Server beim Hochfahren einmal
 *  ein, und ohne Stufe weist der Anker-Weg das Anlegen des Hauses ab. */
let gruender: Ident, identA: Ident, identB: Ident;
let SPACE_ID = '';
const offeneSockets: Array<{ close: () => void }> = [];

async function ident(): Promise<Ident> {
  const i = await makeIdentity();
  return { ...i, privJwk: await webcrypto.subtle.exportKey('jwk', i.priv) };
}

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  gruender = await ident();
  identA = await ident();
  identB = await ident();
  SPACE_ID = gebundeneHausKennung(gruender.id, `groupseal-${process.pid}`);
  server = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(
        Object.fromEntries([gruender, identA, identB].map((x) => [x.id, 18])),
      ),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const errOut: string[] = [];
  server.stderr?.on('data', (b) => errOut.push(String(b)));

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    let bereit = false;
    try { bereit = (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok; } catch { /* retry */ }
    if (bereit) {
      // 374: Der Gründer signiert die HTTP-Wege; der Server prüft gegen den im
      // WS-Login LIVE bewiesenen Schlüssel. Also erst online bringen, dann
      // verankern und die Anwesenheits-Liste publizieren — ohne sie kommt seit
      // 1660 niemand in den Anruf, und die Abweisung ist STILL.
      const base = `http://127.0.0.1:${PORT}`;
      for (const who of [gruender, identA, identB]) {
        offeneSockets.push(await online(Number(PORT), who));
      }
      await verankereHaus(base, SPACE_ID, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk });
      await publiziereAnwesenheitsListe(
        base, SPACE_ID, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk },
        [identA.id, identB.id],
      );
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}\n${errOut.join('')}`);
});

test.afterAll(async () => {
  for (const ws of offeneSockets) { try { ws.close(); } catch { /* egal */ } }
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
  wer: Ident,
  spaceId: string,
  ownKey: number[],
  peerKey: number[],
): Promise<{ ctx: BrowserContext; page: Page }> {
  const deviceId = wer.id;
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

  await page.evaluate(async ({ deviceId, spaceId, ownKey, peerKey, privJwk, pubJwk }) => {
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
    // 1660/202g: Eigentums-Nachweis für die WS-auth. Ohne ihn ist die
    // Geräte-Kennung frei gewählt (S17) und der Anruf-Beitritt wird abgewiesen —
    // vorher trug ihn das fail-open des Beitritts-Gates, das es nicht mehr gibt.
    const priv = await crypto.subtle.importKey(
      'jwk', privJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
    );
    // 2955bs: der alte `<id>auth<ts>`-Nachweis zählt nicht mehr. Der Nachweis
    // ist an DIESE Leitung gebunden (auth_v 3): Nonce der Leitung erfragen
    // (`auth_challenge_request`), die Identität signiert einen frischen
    // Sitzungs-Schlüssel, der Sitzungs-Schlüssel signiert Nonce + Zweck.
    const b64 = (buf: ArrayBuffer) => {
      let bin = '';
      for (const byte of new Uint8Array(buf)) bin += String.fromCharCode(byte);
      return btoa(bin);
    };
    const askNonce = (ws: WebSocket) => new Promise<string>((res, rej) => {
      const t = setTimeout(() => { ws.removeEventListener('message', on); rej(new Error('kein auth_challenge')); }, 5000);
      function on(e: MessageEvent) {
        let m: any; try { m = JSON.parse(String(e.data)); } catch { return; }
        if (m?.type !== 'auth_challenge' || typeof m.nonce !== 'string') return;
        clearTimeout(t); ws.removeEventListener('message', on); res(m.nonce);
      }
      ws.addEventListener('message', on);
      ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
    });
    const authProvider = async (ws: WebSocket) => {
      const nonce = await askNonce(ws);
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
      const timestamp = String(Date.now());
      const sig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' }, priv,
        new TextEncoder().encode(`aregoland/ws-session/v1|${deviceId}|${sessionJwk.x}|${sessionJwk.y}|${timestamp}`),
      );
      const binding = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
        new TextEncoder().encode(`aregoland/ws-bind/v1|${deviceId}|${nonce}|auth|`),
      );
      return {
        deviceId, publicKeyJwk: pubJwk, signature: b64(sig), timestamp,
        auth_v: 3, session_jwk: sessionJwk, binding: b64(binding),
      };
    };

    void mgr.join(spaceId, deviceId, 'audio', e2ee, authProvider);
  }, { deviceId, spaceId, ownKey, peerKey, privJwk: wer.privJwk as any, pubJwk: wer.jwk as any });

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
    const spaceId = SPACE_ID;   // 1660: verankertes Haus, Anwesenheits-Liste steht
    // Feste, unterschiedliche 32-Byte-Keys.
    const KEY_A = Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 0xff);
    const KEY_B = Array.from({ length: 32 }, (_, i) => (i * 13 + 5) & 0xff);

    const a = await setupParticipant(browser, identA, spaceId, KEY_A, KEY_B);
    const b = await setupParticipant(browser, identB, spaceId, KEY_B, KEY_A);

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
