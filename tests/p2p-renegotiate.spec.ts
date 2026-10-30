import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * WebRTC-Wiederaufbau bei lebendem Signaling (Aufgabe 680, Forgejo #49).
 *
 * Nutzer-Befund: 1:1-Chat lief, dann nach einem Netz-Blip beidseitig tot —
 * jede Nachricht blieb in der lokalen Warteschlange („peer offline"), obwohl
 * beide online waren. Wurzel: Ein frischer WebRTC-Handshake startete NUR auf
 * `peer_joined`/`offer` vom Signaling. Stirbt die WebRTC-Schicht, während
 * BEIDE Signaling-Sockets still im Room verbunden bleiben, sendet der Server
 * nie wieder `peer_joined` — der Room hing für immer in 'waiting'.
 *
 * Harness wie tests/call-2ctx-e2e.spec.ts: zwei ECHTE Browser-Kontexte, echter
 * Signaling-Server-Subprozess, echtes WebRTC über Loopback (STUN-only).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768 — siehe Begruendung in call-2ctx-e2e.spec.ts.
const PORT = String(15000 + (process.pid % 3000));
const DB = `/tmp/aregoland-p2prenego-${process.pid}.db`;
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

type Party = { ctx: BrowserContext; page: Page; deviceId: string };

async function createParticipant(browser: Browser, displayName: string): Promise<Party> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  // Card 0.31: eigener Kontext = eigener Speicher, und der ist leer — ohne
  // gemerkte Sprach-Wahl käme beim Start die Sprachwahl statt der App.
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim, ersetzt den Konstruktor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/e2e-renego-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/e2e-renego-blank');
  const deviceId = await page.evaluate(async (name) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity(name);
    return id.deviceId as string;
  }, displayName);
  return { ctx, page, deviceId };
}

/** P2PManager mit geprüfter Signal-Linie verdrahten und in den Pair-Room verbinden. */
async function connectParticipant(party: Party, peerId: string, room: string): Promise<void> {
  await party.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    // Gegenseite als Kontakt hinterlegen (Empfänger-Gate für Unbekannte).
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: peerId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() },
    ]));
    const p2p = new P2PManager();
    p2p.setIdentityPayload(JSON.stringify({
      deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
    }));
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const result = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
    p2p.setSignalStore(result.store);
    if (result.bundle) p2p.setSignalBundle(result.bundle);

    const w = window as any;
    w.__received = [];
    p2p.onMessage(async (rid: string, msg: any) => { w.__received.push({ rid, text: msg.text }); { const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts'); const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`; return receiptFromWrite(saveHistory(rid, [...loadHistory(rid), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id); } }); // 1844; 2013: only the store's yes carries a receipt
    w.__p2p = p2p;
    w.__room = room;
    p2p.connect(room);
  }, { peerId, room });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitP2PConnected(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.isConnected((window as any).__room))) return true;
    await sleep(150);
  }
  return false;
}

async function waitSignalReady(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__room) === 'signal')) return true;
    await sleep(150);
  }
  return false;
}

/** Beide Teilnehmer aufsetzen, verbinden, Signal-Konvergenz abwarten. */
async function establishedPair(browser: Browser): Promise<{ a: Party; b: Party; room: string }> {
  const a = await createParticipant(browser, 'Renego A');
  const b = await createParticipant(browser, 'Renego B');
  const room = [a.deviceId, b.deviceId].sort().join(':');
  await connectParticipant(a, b.deviceId, room);
  await connectParticipant(b, a.deviceId, room);
  expect(await waitP2PConnected(a.page, 15_000)).toBe(true);
  expect(await waitP2PConnected(b.page, 15_000)).toBe(true);
  expect(await waitSignalReady(a.page, 15_000)).toBe(true);
  expect(await waitSignalReady(b.page, 15_000)).toBe(true);
  return { a, b, room };
}

/**
 * Versetzt eine Seite in den Deadlock-Zustand von Forgejo #49: WebRTC-Schicht
 * tot (teardownPeer), Status 'waiting', KEIN Wiederaufbau armiert — das
 * Signaling (WS) bleibt verbunden. Privates ist zur Laufzeit erreichbar
 * (TS-`private` ist nur Compile-Zeit), kein Produkt-Code wird geändert.
 */
async function forceDeadlockState(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as any;
    const c = w.__p2p.conns.get(w.__room);
    c.status = 'waiting'; // vor dem close, damit ch.onclose nichts armiert
    w.__p2p.teardownPeer(c);
    w.__p2p.cancelRenegotiate(c, true);
  });
}

test.describe('WebRTC-Wiederaufbau bei lebendem Signaling (680)', () => {
  test('4138: pairLineNote sagt, wo der Aufbau steht — verbunden, dann ohne pc', async ({ browser }) => {
    test.setTimeout(60_000);
    const { a, b } = await establishedPair(browser);
    const note = (p: Page) => p.evaluate(() => { const w = window as any; return w.__p2p.pairLineNote(w.__room) as Promise<string>; });
    const [atA, atB] = [await note(a.page), await note(b.page)];
    for (const n of [atA, atB]) {
      expect(n).toContain('pc connected/connected/');
      expect(n).toContain('Kanal open');
      expect(n).toMatch(/ICE-Paare .*succeeded gewählt/);
    }
    // whoever offered took the answer; the other side sent it — never both alike
    const offered = atA.includes('bot an') ? atA : atB;
    const answered = offered === atA ? atB : atA;
    expect(offered).toContain('bot an');
    expect(offered).toContain('„Answer angenommen“');
    expect(answered).toContain('antwortete');
    expect(answered).toContain('„Answer gesendet“');
    expect([atA, atB].filter((n) => n.includes('Re-Offer-Seite ja'))).toHaveLength(1);
    await forceDeadlockState(a.page);
    expect(await note(a.page)).toContain('pc keine, Kanal keiner');
    await a.ctx.close();
    await b.ctx.close();
  });

  test('Kanal-Abbruch heilt sich selbst + gestaute Nachricht kommt an', async ({ browser }) => {
    test.setTimeout(90_000);
    const { a, b } = await establishedPair(browser);

    // Netz-Blip simulieren: Kanal auf Seite A hart schließen. Beide Seiten sehen
    // den Kanal-Abbruch (SCTP-close reist in-band), die Signaling-Sockets bleiben
    // still im Room — exakt der Zustand, in dem der Chat vorher für immer hing.
    await a.page.evaluate(() => {
      const w = window as any;
      w.__p2p.conns.get(w.__room).channel.close();
    });

    // Die Renegotiation-Treppe muss die Verbindung von selbst wiederherstellen.
    expect(await waitP2PConnected(a.page, 20_000)).toBe(true);
    expect(await waitP2PConnected(b.page, 20_000)).toBe(true);
    expect(await waitSignalReady(a.page, 15_000)).toBe(true);

    // Und Nachrichten fließen wieder (A → B über die geheilte Leitung).
    const ok = await a.page.evaluate(async () => {
      const w = window as any;
      // Seit 1825p mit Ausweis — die Nachsende-Tür stellt ihn für diesen Aufruf aus.
      const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
      return resendFromQueue({ kind: 'message', roomId: w.__room, receipt: 'renego-msg-1', unackedBefore: null, via: 'delta' },
        (raum: any) => w.__p2p.send(raum, 'nach dem Blip', 'renego-msg-1'));
    });
    expect(ok).toBe(true);
    const end = Date.now() + 10_000;
    let got = false;
    while (Date.now() < end && !got) {
      got = await b.page.evaluate(() => (window as any).__received.some((m: any) => m.text === 'nach dem Blip'));
      if (!got) await sleep(200);
    }
    expect(got).toBe(true);

    await a.ctx.close();
    await b.ctx.close();
  });

  test('ensureFreshConnection weckt den Deadlock — Responder-Seite bittet per reoffer', async ({ browser }) => {
    test.setTimeout(90_000);
    const { a, b, room } = await establishedPair(browser);

    // Deadlock beidseitig erzwingen (WebRTC tot, WS lebt, nichts armiert) …
    await forceDeadlockState(a.page);
    await forceDeadlockState(b.page);
    // … evtl. vom in-band Kanal-close der Gegenseite armierte Timer wegräumen.
    await sleep(700);
    await forceDeadlockState(a.page);
    await forceDeadlockState(b.page);

    // Deadlock ist stabil: ohne Anstoß verbindet nichts (die alte Welt).
    await sleep(3_000);
    expect(await a.page.evaluate(() => (window as any).__p2p.isConnected((window as any).__room))).toBe(false);
    expect(await b.page.evaluate(() => (window as any).__p2p.isConnected((window as any).__room))).toBe(false);

    // Die RESPONDER-Seite (eigene ID ist NICHT der erste Teil der Room-ID) stößt
    // an — wie ein Sende-Versuch über den Fan-out. Sie darf nicht selbst offern,
    // sondern bittet die Gegenseite per reoffer-Stups über das Signaling.
    const initiatorId = room.split(':')[0];
    const responder = a.deviceId === initiatorId ? b : a;
    await responder.page.evaluate(() => {
      const w = window as any;
      w.__p2p.ensureFreshConnection(w.__room);
    });

    expect(await waitP2PConnected(a.page, 20_000)).toBe(true);
    expect(await waitP2PConnected(b.page, 20_000)).toBe(true);

    await a.ctx.close();
    await b.ctx.close();
  });

  test('ensureFreshConnection weckt den Deadlock — Re-Offer-Seite offeriert direkt', async ({ browser }) => {
    test.setTimeout(90_000);
    const { a, b, room } = await establishedPair(browser);

    await forceDeadlockState(a.page);
    await forceDeadlockState(b.page);
    await sleep(700);
    await forceDeadlockState(a.page);
    await forceDeadlockState(b.page);

    const initiatorId = room.split(':')[0];
    const initiator = a.deviceId === initiatorId ? a : b;
    await initiator.page.evaluate(() => {
      const w = window as any;
      w.__p2p.ensureFreshConnection(w.__room);
    });

    expect(await waitP2PConnected(a.page, 20_000)).toBe(true);
    expect(await waitP2PConnected(b.page, 20_000)).toBe(true);

    await a.ctx.close();
    await b.ctx.close();
  });

  test('Leerer Room (740): Treppe feuert NICHT ins Leere — peer_joined baut danach normal auf', async ({ browser }) => {
    test.setTimeout(90_000);
    // A verbindet allein in den Pair-Room; die Gegenseite ist offline. Vorher
    // lief hier auf jeden Sende-Anstoß die volle Renegotiate-Treppe los (Offer/
    // reoffer-Stups in den leeren Room + TURN-Allokationen ins Nichts).
    const a = await createParticipant(browser, 'Renego Solo A');
    const b = await createParticipant(browser, 'Renego Solo B');
    const room = [a.deviceId, b.deviceId].sort().join(':');
    await connectParticipant(a, b.deviceId, room);
    await sleep(1_500); // WS-Join + 'joined' (peersInRoom=0) abwarten

    // Sende-Anstoß wie ein Nachrichten-Fan-out.
    await a.page.evaluate(() => {
      const w = window as any;
      w.__p2p.ensureFreshConnection(w.__room);
    });
    await sleep(6_000); // > Stufe 1 (1 s) + Stufe 2 (3 s) — hätte try 1-2 gefeuert

    const state = await a.page.evaluate(() => {
      const w = window as any;
      const c = w.__p2p.conns.get(w.__room);
      return {
        peers: c.peersInRoom,
        attempts: c.renegotiateAttempts,
        timerArmed: !!c.renegotiateTimer,
        pcBuilt: !!c.pc,
        status: c.status,
      };
    });
    expect(state.peers).toBe(0);
    expect(state.attempts).toBe(0);      // Treppe hat nicht gefeuert
    expect(state.timerArmed).toBe(false);
    expect(state.pcBuilt).toBe(false);   // kein blinder Offer → keine TURN-Allokation
    expect(state.status).toBe('waiting');

    // Gegenseite kommt online → peer_joined übernimmt den normalen Aufbau.
    await connectParticipant(b, a.deviceId, room);
    expect(await waitP2PConnected(a.page, 20_000)).toBe(true);
    expect(await waitP2PConnected(b.page, 20_000)).toBe(true);

    await a.ctx.close();
    await b.ctx.close();
  });

  test('Abgewiesener Dritt-Joiner vergiftet weder Anwesenheit noch Verbindung', async ({ browser }) => {
    test.setTimeout(90_000);
    // Vorher-Bug: ein NIE aufgenommener Joiner (Room voll → 1008, z.B. ein
    // zweiter Tab derselben Identität) löste beim Schließen server-seitig ein
    // falsches peer_left an beide echte Mitglieder aus — die rissen ihre gesunde
    // WebRTC-Schicht ab, und der Anwesenheits-Stand kippte auf „leer" (Treppe
    // dauerhaft blockiert, Chat-Stau). Jetzt erzeugt ein abgewiesener Join gar
    // kein Event.
    //
    // ZWEI ABWEIS-WEGE, seit der Paar-Raum einen Nachweis verlangt (1378) — und
    // beide müssen dieselbe Zusage halten. Beide werden an der Tür abgewiesen
    // (`join_rejected`), OHNE die Leitung zu kappen (sie ist geteilt), und die
    // abgewiesene Leitung schließt danach selbst — gemessen wird, dass dieses
    // Schließen bei den Mitgliedern nichts auslöst:
    //
    //   * OHNE Nachweis: `proof_required`.
    //   * MIT Nachweis eines FREMDEN Geräts: `not_a_member`.
    //
    // Der zweite Tab DERSELBEN Identität, den der Kopf oben meint, lief bis 1902
    // mit Nachweis in die Voll-Prüfung und bekam `1008 Room full`. Seit 1902d
    // hat der Paar-Raum einen Platz je nachgewiesenem Gerät: diese Leitung
    // übernimmt den Platz ihres Geräts, statt abgewiesen zu werden — gemessen
    // in `tests/paar-raum-platz.spec.ts`. Mit Nachweis erreicht damit niemand
    // mehr die Voll-Prüfung eines Paar-Raums.
    const { a, b, room } = await establishedPair(browser);
    const c = await createParticipant(browser, 'Renego C');

    const abweisen = (page: Page, mitNachweis: boolean) => page.evaluate(async ({ roomId, mitNachweis }) => {
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      // 2955bs: the proof is bound to the line — built on it after open.
      const { getLineProof } = await import('/src/app/auth/ownership-proof.ts');
      return await new Promise<{ reason: string | null; closed: boolean }>((resolve) => {
        const ws = new WebSocket('/ws-signal'); // Init-Skript-Shim lenkt auf den Test-Server
        let reason: string | null = null;
        ws.onopen = async () => {
          const proof = mitNachweis ? await getLineProof(ws, loadIdentity(), 'join') : null;
          ws.send(JSON.stringify({ type: 'join', roomId, selfId: 'dritter', mux: true, ...(proof ?? {}) }));
        };
        ws.onmessage = (e) => {
          try {
            const m = JSON.parse(String(e.data));
            if (m.type === 'join_rejected' && m.room === roomId) reason = String(m.reason ?? '');
          } catch { /* egal */ }
        };
        ws.onclose = () => resolve({ reason, closed: true });
        // Die Leitung steht nach der Absage noch — dann schließt sie selbst.
        setTimeout(() => { const offen = ws.readyState === 1; ws.onclose = null; ws.close(); resolve({ reason, closed: !offen }); }, 3_000);
      });
    }, { roomId: room, mitNachweis });

    // ── Weg 1: ohne Nachweis. ─────────────────────────────────────────────────
    const ohneNachweis = await abweisen(a.page, false);
    expect(ohneNachweis.reason).toBe('proof_required');
    expect(ohneNachweis.closed).toBe(false);

    // ── Weg 2: mit dem Nachweis eines fremden Geräts. ───────────────────────
    const fremd = await abweisen(c.page, true);
    expect(fremd.reason).toBe('not_a_member');
    expect(fremd.closed).toBe(false);
    await c.ctx.close();

    // Beide echten Mitglieder: Verbindung lebt weiter, Anwesenheit bleibt 1.
    await sleep(1_500);
    for (const p of [a, b]) {
      const state = await p.page.evaluate(() => {
        const w = window as any;
        const c = w.__p2p.conns.get(w.__room);
        return { connected: w.__p2p.isConnected(w.__room), peers: c.peersInRoom };
      });
      expect(state.connected).toBe(true);
      expect(state.peers).toBe(1);
    }

    await a.ctx.close();
    await b.ctx.close();
  });
});
