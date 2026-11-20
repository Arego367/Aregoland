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
 * 5133 — a group call between a device whose frame transforms work and the
 * Linux app, whose WebKit (WebKitGTK, GStreamer backend) has the API with stub
 * backends: the worker never sees a frame (src/app/lib/frame-e2ee.ts).
 *
 * Two real browser contexts with a real SpaceCallManager each over a REAL
 * signaling-server subprocess (as group-call-seal.spec.ts, 448bs). B carries the
 * Linux app's user agent, so its manager counts its transforms as dead: it marks
 * every SDP it seals, and the pair runs without the frame layer in both
 * directions. Asserted: the mark never stands in plain text on the wire (the SDP
 * stays sealed), both managers hold the pair as plain with no decrypt worker on
 * either side and none on B, and sound flows both ways (decoded audio energy
 * on both, hardly any concealed samples).
 * Before 5133 A encrypted toward B and dropped B's plain frames: no sound.
 * Second test (5133, the answering side): WebKitGTK raises no `ontrack` there;
 * both contexts ignore `ontrack` and must still hear each other — the call
 * takes the receivers' tracks itself (`adoptUnannouncedTracks`).
 * Counter-check: tests/mutants/tests/group-call-plain-frames.spec.ts.patch.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768 — siehe Begruendung in call-2ctx-e2e.spec.ts.
const PORT = String(27000 + (process.pid % 3000));
const DB = `/tmp/aregoland-plainframes-${process.pid}.db`;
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
  SPACE_ID = gebundeneHausKennung(gruender.id, `plainframes-${process.pid}`);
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
  userAgent?: string,
  noOntrack = false,
): Promise<{ ctx: BrowserContext; page: Page }> {
  const deviceId = wer.id;
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true, ...(userAgent ? { userAgent } : {}) });
  // Card 0.31: eigener Kontext = eigener Speicher, und der ist leer — ohne
  // gemerkte Sprach-Wahl käme beim Start die Sprachwahl statt der App.
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  // 5133: as WebKitGTK on the answering side — `ontrack` is never raised.
  if (noOntrack) {
    await ctx.addInitScript(() => {
      Object.defineProperty(RTCPeerConnection.prototype, 'ontrack', { configurable: true, get: () => null, set: () => {} });
    });
  }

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
  await page.route('**/e2e-plainframes-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/e2e-plainframes-blank');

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

/** The Linux app's WebKitGTK user agent (no Chrome in it). */
const LINUX_WEBKIT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

/** What the manager holds for its one peer, and the audio it decoded from it. */
async function peerLook(page: Page) {
  return page.evaluate(async () => {
    const mgr = (window as any).__mgr;
    const peer = [...mgr.meshPeers.values()][0];
    if (!peer) return null;
    // Played out, or Chrome decodes nothing: the peer's stream on an <audio>.
    const w = window as any;
    if (!w.__out) {
      w.__out = document.createElement('audio');
      w.__out.autoplay = true;
      document.body.appendChild(w.__out);
    }
    const stream = (w.__participants as Array<{ stream: MediaStream | null }>).find((x) => x.stream)?.stream ?? null;
    if (stream && w.__out.srcObject !== stream) { w.__out.srcObject = stream; void w.__out.play().catch(() => {}); }
    let energy = 0, bytes = 0, samples = 0, concealed = 0;
    (await peer.pc.getStats()).forEach((r: any) => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') {
        energy += r.totalAudioEnergy ?? 0; bytes += r.bytesReceived ?? 0;
        samples += r.totalSamplesReceived ?? 0; concealed += r.concealedSamples ?? 0;
      }
    });
    return {
      plain: peer.plainFrames === true,
      enc: peer.encryptWorkers.length as number,
      dec: peer.decryptWorkers.length as number,
      transforms: peer.pc.getReceivers().filter((r: any) => !!r.transform).length as number,
      energy,
      bytes,
      samples,
      concealed,
    };
  });
}

test.describe('Gruppen-Anruf mit der Linux-App: ohne Frame-Schicht (5133)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('Chrome ↔ Linux-WebKit: Paar ohne Frame-Schicht, Ton in beide Richtungen, SDP bleibt versiegelt', async ({ browser }) => {
    const spaceId = SPACE_ID;
    const KEY_A = Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 0xff);
    const KEY_B = Array.from({ length: 32 }, (_, i) => (i * 13 + 5) & 0xff);

    const a = await setupParticipant(browser, identA, spaceId, KEY_A, KEY_B);
    const b = await setupParticipant(browser, identB, spaceId, KEY_B, KEY_A, LINUX_WEBKIT_UA);

    try {
      expect(await waitPeerStream(a.page, 45_000), 'A sieht B').toBe(true);
      expect(await waitPeerStream(b.page, 45_000), 'B sieht A').toBe(true);

      // Sound: decoded energy rises on both sides (Chrome's fake microphone beeps).
      let la = await peerLook(a.page), lb = await peerLook(b.page);
      const end = Date.now() + 30_000;
      while (Date.now() < end && !((la?.energy ?? 0) > 0.01 && (lb?.energy ?? 0) > 0.01)) {
        await sleep(500);
        la = await peerLook(a.page); lb = await peerLook(b.page);
      }
      expect(la, 'A hat den Peer B').not.toBeNull();
      expect(lb, 'B hat den Peer A').not.toBeNull();
      expect(la!.plain, 'A hält das Paar mit B ohne Frame-Schicht').toBe(true);
      expect(lb!.plain, 'B hält das Paar mit A ohne Frame-Schicht').toBe(true);
      expect(la!.dec, 'A setzt keinen Entschlüsseler auf Bs Spur').toBe(0);
      expect(la!.transforms, 'kein Empfangs-Transform bei A').toBe(0);
      expect(lb!.enc + lb!.dec, 'B (Linux) setzt keinen Worker').toBe(0);
      expect(la!.bytes, 'A empfängt Audio von B').toBeGreaterThan(0);
      expect(lb!.bytes, 'B empfängt Audio von A').toBeGreaterThan(0);
      expect(la!.energy, 'A hört B (dekodierte Energie)').toBeGreaterThan(0.01);
      expect(lb!.energy, 'B hört A (dekodierte Energie)').toBeGreaterThan(0.01);
      // Frames the receiver cannot decode are concealed: still encrypted ones
      // (measured with the mark taken away: 55 % at B). Chrome's fake beep packs
      // small frames that slip through a decrypt worker unchecked (card 0, e2ee-worker
      // finding 3), so the energy alone cannot tell.
      expect(la!.concealed / Math.max(1, la!.samples), 'A: kaum verdeckte Samples').toBeLessThan(0.2);
      expect(lb!.concealed / Math.max(1, lb!.samples), 'B: kaum verdeckte Samples').toBeLessThan(0.2);

      // The mark travels only inside the sealed SDP: nothing in plain text on the wire.
      for (const p of [a.page, b.page]) {
        const wire = await p.evaluate(() => ((window as any).__wsFrames as string[]) ?? []);
        expect(wire.some((f) => f.includes('x-arego-frames')), 'Markierung nie im Klartext').toBe(false);
        expect(wire.some((f) => { try { const m = JSON.parse(f); return m.type === 'space_call_sdp' && typeof m.sdp === 'string'; } catch { return false; } }), 'kein Klartext-SDP').toBe(false);
      }
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  test('Ohne ontrack (wie WebKitGTK als Antwortender): der Anruf nimmt die Spuren selbst, Ton in beide Richtungen', async ({ browser }) => {
    const spaceId = SPACE_ID;
    const KEY_A = Array.from({ length: 32 }, (_, i) => (i * 5 + 3) & 0xff);
    const KEY_B = Array.from({ length: 32 }, (_, i) => (i * 11 + 7) & 0xff);
    const a = await setupParticipant(browser, identA, spaceId, KEY_A, KEY_B, undefined, true);
    const b = await setupParticipant(browser, identB, spaceId, KEY_B, KEY_A, LINUX_WEBKIT_UA, true);
    try {
      expect(await waitPeerStream(a.page, 45_000), 'A hat Bs Spur ohne ontrack').toBe(true);
      expect(await waitPeerStream(b.page, 45_000), 'B hat As Spur ohne ontrack').toBe(true);
      let la = await peerLook(a.page), lb = await peerLook(b.page);
      const end = Date.now() + 30_000;
      while (Date.now() < end && !((la?.energy ?? 0) > 0.01 && (lb?.energy ?? 0) > 0.01)) {
        await sleep(500);
        la = await peerLook(a.page); lb = await peerLook(b.page);
      }
      expect(la!.energy, 'A hört B').toBeGreaterThan(0.01);
      expect(lb!.energy, 'B hört A').toBeGreaterThan(0.01);
      expect(la!.concealed / Math.max(1, la!.samples), 'A: kaum verdeckte Samples').toBeLessThan(0.2);
      expect(lb!.concealed / Math.max(1, lb!.samples), 'B: kaum verdeckte Samples').toBeLessThan(0.2);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });
});
