import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * 1624a — Geht im Startfenster wirklich ein Paket verloren?
 * Zwei echte Browser-Kontexte, echter Signaling-Server, echte WebRTC-Leitung.
 * NUR MESSEN — nichts am Produkt.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const PORT = String(27000 + (process.pid % 2000));
const DB = `/tmp/aregoland-1624-${process.pid}.db`;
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
  const deadline = Date.now() + 15_000;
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

async function newCtx(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('[browser-error]', m.text()); });
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/e2e-1624-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/e2e-1624-blank');
  return { ctx, page };
}

/** Eine echte Identität im Kontext anlegen; gibt deviceId + rohe Identität zurück. */
async function makeIdentity(page: Page, name: string): Promise<{ deviceId: string; identity: any }> {
  return page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity(n);
    return { deviceId: id.deviceId as string, identity: JSON.parse(localStorage.getItem('aregoland_identity')!) };
  }, name);
}

const STAMP = '2026-02-01T00:00:00.000Z';

test('1624a — Startfenster: Vorlauf beim verbundenen Peer vs. Zweitgerät', async ({ browser }) => {
  test.setTimeout(180_000);

  // ── Drei Kontexte: A1 (Annas Handy), A2 (Annas PC), B (Ben, der Empfänger) ──
  const A1 = await newCtx(browser);
  const A2 = await newCtx(browser);
  const B  = await newCtx(browser);

  const a1 = await makeIdentity(A1.page, 'Anna Handy');
  const a2 = await makeIdentity(A2.page, 'Anna PC');
  const b  = await makeIdentity(B.page,  'Ben');
  console.log('IDs: A1=', a1.deviceId, ' A2=', a2.deviceId, ' B=', b.deviceId);

  // ── EIN Konto für A1+A2: gemeinsamer Konto-Schlüssel, je Gerät eigene
  //    Beglaubigung (Glied 4). Alles über die ECHTEN Funktionen. ──────────────
  const acct = await A1.page.evaluate(async () => {
    const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import('/src/app/auth/crypto.ts');
    const { ensureAccountKeyCert } = await import('/src/app/lib/account-key-cert.ts');
    const k = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    localStorage.setItem('aregoland_account_key', JSON.stringify({
      publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z',
    }));
    localStorage.removeItem('aregoland_account_key_cert');
    const cert = await ensureAccountKeyCert({ allowTouch: false });
    return { key: k, certA1: cert as string };
  });

  const certA2 = await A2.page.evaluate(async (k) => {
    const { ensureAccountKeyCert } = await import('/src/app/lib/account-key-cert.ts');
    localStorage.setItem('aregoland_account_key', JSON.stringify({
      publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z',
    }));
    localStorage.removeItem('aregoland_account_key_cert');
    return await ensureAccountKeyCert({ allowTouch: false }) as string;
  }, acct.key);

  expect(acct.certA1, 'Beglaubigung A1').toBeTruthy();
  expect(certA2, 'Beglaubigung A2').toBeTruthy();

  // Konto-Geräte-Liste (beide Geräte, je mit eigener Beglaubigung) in BEIDE
  // A-Kontexte legen + Ben als Kontakt (isRosterPeer auf der Sende-Seite).
  const roster = {
    [a1.deviceId]: { deviceId: a1.deviceId, publicKeyJwk: a1.identity.publicKeyJwk, isMain: true,  updatedAt: STAMP, accountKeyCert: acct.certA1 },
    [a2.deviceId]: { deviceId: a2.deviceId, publicKeyJwk: a2.identity.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: certA2 },
  };
  for (const [p, self] of [[A1.page, 'A1'], [A2.page, 'A2']] as const) {
    await (p as Page).evaluate(({ roster, benId }) => {
      localStorage.setItem('aregoland_account_devices', JSON.stringify(roster));
      localStorage.setItem('aregoland_account_devices_share_at', '2026-02-01T00:00:00.000Z');
      localStorage.removeItem('aregoland_account_devices_share_sig');
      localStorage.setItem('aregoland_contacts', JSON.stringify(
        [{ deviceId: benId, displayName: 'Ben', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' }],
      ));
    }, { roster, benId: b.deviceId });
    void self;
  }

  // Echte Sende-Nachrichten bauen — der ECHTE Weg, kein Nachbau.
  const msgA1 = await A1.page.evaluate(async (benId) => {
    const { buildMyDeviceRosterMessage } = await import('/src/app/lib/device-roster-share.ts');
    return await buildMyDeviceRosterMessage(benId);
  }, b.deviceId);
  const msgA2 = await A2.page.evaluate(async (benId) => {
    const { buildMyDeviceRosterMessage } = await import('/src/app/lib/device-roster-share.ts');
    return await buildMyDeviceRosterMessage(benId);
  }, b.deviceId);
  expect((msgA1 as any)?.rosterAttestation, 'A1-Beweis liegt bei').toBeTruthy();
  expect((msgA2 as any)?.rosterAttestation, 'A2-Beweis liegt bei').toBeTruthy();

  // ── Bens Welt: Kontakt A1, Gruppe mit A1 als Mitglied, Roster von A1 auf der
  //    Platte (wie aus einer FRÜHEREN Sitzung). ────────────────────────────────
  const GROUP = 'grp-1624';
  const stored = await B.page.evaluate(async ({ a1Id, msg, group, benId }) => {
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: a1Id, displayName: 'Anna', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' }],
    ));
    localStorage.setItem('aregoland_group_members', JSON.stringify({
      [group]: [
        { deviceId: benId, displayName: 'Ben',  role: 'owner'  },
        { deviceId: a1Id,  displayName: 'Anna', role: 'member' },
      ],
    }));
    const { handleIncomingDeviceRoster } = await import('/src/app/lib/device-roster-share.ts');
    const { getAttestedContactDevices } = await import('/src/app/lib/contact-device-rosters.ts');
    const saved = await handleIncomingDeviceRoster(a1Id, msg);
    return { saved, attested: getAttestedContactDevices(a1Id).map((d: any) => d.deviceId) };
  }, { a1Id: a1.deviceId, msg: msgA1, group: GROUP, benId: b.deviceId });

  console.log('VORBEDINGUNG  Roster von A1 abgelegt:', stored.saved, ' belegt:', stored.attested.length, 'Geräte');
  expect(stored.saved, 'Roster abgelegt').toBe(true);
  expect(stored.attested.sort(), 'beide Geräte belegt').toEqual([a1.deviceId, a2.deviceId].sort());

  // ── Fenster verbreitern wie bei einem Menschen mit vielen Kontakten:
  //    N weitere abgelegte Belege, die ebenfalls durchgerechnet werden.
  //    A1 kommt ZULETZT — der ungünstigste Platz in der Schleife.
  const PAD = 120;
  await B.page.evaluate(({ pad, a1Id }) => {
    const KEY = 'aregoland_contact_device_rosters';
    const store = JSON.parse(localStorage.getItem(KEY)!);
    const mine = store[a1Id];
    const next: any = {};
    for (let i = 0; i < pad; i++) next['PAD' + i] = JSON.parse(JSON.stringify(mine));
    next[a1Id] = mine;                       // zuletzt einfügen = zuletzt geprüft
    localStorage.setItem(KEY, JSON.stringify(next));
  }, { pad: PAD, a1Id: a1.deviceId });

  // ── APP-START: neu laden. Der flüchtige Topf ist damit leer, der Beleg
  //    liegt auf der Platte. Genau die Lage aus dem Befund. ───────────────────
  await B.page.reload();
  const leer = await B.page.evaluate(async (a1Id) => {
    const { getAttestedContactDevices } = await import('/src/app/lib/contact-device-rosters.ts');
    const { isSenderAccountProven } = await import('/src/app/lib/task-invitations.ts');
    return {
      belegt: getAttestedContactDevices(a1Id).length,
      provenA2ueberA1: isSenderAccountProven(a1Id, a1Id),
    };
  }, a1.deviceId);
  console.log('NACH NEUSTART  belegte Geräte für A1:', leer.belegt, '(erwartet 0 — das Fenster)');
  expect(leer.belegt, 'Topf nach Neustart leer').toBe(0);

  // ── Fenster-Breite messen (ohne Verkehr) ─────────────────────────────────
  const breite = await B.page.evaluate(async (a1Id) => {
    const { verifyStoredAttestations, getAttestedContactDevices, clearProvenAttestations } =
      await import('/src/app/lib/contact-device-rosters.ts');
    const t0 = performance.now();
    const r = await verifyStoredAttestations();
    const dt = performance.now() - t0;
    const belegt = getAttestedContactDevices(a1Id).length;
    clearProvenAttestations();               // zurück ins Fenster für die Messung
    return { dt, geprueft: r.geprueft, belegt: r.belegt, belegtA1: belegt };
  }, a1.deviceId);
  console.log(`FENSTER-BREITE ${breite.dt.toFixed(0)} ms für ${breite.geprueft} abgelegte Belege (Browser, Loopback)`);
  expect(breite.belegtA1, 'nach dem Rechnen wieder belegt').toBeGreaterThan(0);

  await B.page.reload();

  // ── Empfangs-Seite auf B verdrahten — die ECHTEN Funktionen, in der Form,
  //    die use-p2p-handlers.ts benutzt (Roster fire-and-forget). ─────────────
  await B.page.evaluate(async ({ group }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const { isRosterPeer, handleIncomingDeviceRoster } = await import('/src/app/lib/device-roster-share.ts');
    const { applyReceivedPinboardEntry } = await import('/src/app/lib/pinboard.ts');
    const { isSenderAccountProven } = await import('/src/app/lib/task-invitations.ts');
    const { getPeerIdFromRoomId } = await import('/src/app/lib/app-helpers.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const w = window as any;
    w.__log = [];
    w.__t0 = performance.now();

    const p2p = new P2PManager();
    p2p.setIdentityPayload(JSON.stringify({
      deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
    }));

    // 1:1 wie manager.onDeviceRoster in use-p2p-handlers.ts (inkl. isRosterPeer-Tor
    // und dem NICHT abgewarteten void-async).
    p2p.onDeviceRoster((roomId: string, roster: any) => {
      const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      w.__log.push({ t: performance.now() - w.__t0, ev: 'roster_empfangen', peer: peerId,
                     tor_isRosterPeer: peerId ? isRosterPeer(peerId) : false });
      if (!peerId || !isRosterPeer(peerId)) { w.__log.push({ t: performance.now() - w.__t0, ev: 'roster_VERWORFEN', peer: peerId }); return; }
      void (async () => {
        const saved = await handleIncomingDeviceRoster(peerId, roster);
        w.__log.push({ t: performance.now() - w.__t0, ev: 'roster_verrechnet', peer: peerId, saved });
      })();
    });

    // 1:1 wie manager.onPinboardPost — ohne gateIncomingShare (Zustimmungs-Gate,
    // eine andere Sache); gemessen wird die Absender-Bindung.
    p2p.onPinboardPost((roomId: string, msg: any) => {
      const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      const tor1 = !!peerId && isSenderAccountProven(msg.senderDeviceId, peerId);
      const uebernommen = tor1 ? applyReceivedPinboardEntry(msg.entry, peerId!) : false;
      w.__log.push({ t: performance.now() - w.__t0, ev: 'pinnwand', peer: peerId, id: msg.entry?.id,
                     tor1_absenderbindung: tor1, uebernommen });
    });

    p2p.onMessage((roomId: string, m: any) => {
      w.__log.push({ t: performance.now() - w.__t0, ev: 'text', roomId, text: m?.text ?? JSON.stringify(m).slice(0, 60) });
    });
    w.__p2p = p2p;
    void group;
  }, { group: GROUP });

  // Räume öffnen: B ↔ A1 und B ↔ A2 (beide Seiten müssen im Raum sein).
  const roomA1 = [a1.deviceId, b.deviceId].sort().join(':');
  const roomA2 = [a2.deviceId, b.deviceId].sort().join(':');
  await B.page.evaluate(({ r1, r2 }) => { (window as any).__p2p.connect(r1); (window as any).__p2p.connect(r2); }, { r1: roomA1, r2: roomA2 });

  for (const [p, room, id] of [[A1.page, roomA1, a1.deviceId], [A2.page, roomA2, a2.deviceId]] as const) {
    await (p as Page).evaluate(async ({ room }) => {
      const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
      const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
      const p2p = new P2PManager();
      p2p.setIdentityPayload(JSON.stringify({
        deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
      }));
      (window as any).__p2p = p2p;
      (window as any).__room = room;
      p2p.connect(room);
    }, { room });
    void id;
  }

  // Auf beide Leitungen warten.
  const bis = Date.now() + 30_000;
  let ok1 = false, ok2 = false;
  while (Date.now() < bis && !(ok1 && ok2)) {
    ok1 = await A1.page.evaluate(() => (window as any).__p2p.isConnected((window as any).__room));
    ok2 = await A2.page.evaluate(() => (window as any).__p2p.isConnected((window as any).__room));
    if (!(ok1 && ok2)) await sleep(200);
  }
  const okB = await B.page.evaluate(({ r1, r2 }) => ({
    a1: (window as any).__p2p.isConnected(r1), a2: (window as any).__p2p.isConnected(r2),
  }), { r1: roomA1, r2: roomA2 });
  console.log('LEITUNGEN  A1:', ok1, ' A2:', ok2, ' | B sieht:', JSON.stringify(okB));
  expect(ok1 && ok2, 'beide Leitungen stehen').toBe(true);
  await sleep(2500); // Schlüssel-Konvergenz

  // SONDE: trägt die Leitung überhaupt etwas? (Instrument kalibrieren)
  const sonde1 = await A1.page.evaluate(async () => await (window as any).__p2p.send((window as any).__room, 'sonde-a1'));
  const sonde2 = await A2.page.evaluate(async () => await (window as any).__p2p.send((window as any).__room, 'sonde-a2'));
  await sleep(1500);
  const sondeLog = await B.page.evaluate(() => (window as any).__log.filter((l: any) => l.ev === 'text'));
  console.log('SONDE  send() A1:', sonde1, ' A2:', sonde2, ' | bei B angekommen:', JSON.stringify(sondeLog));

  const pin = (id: string, author: string) => ({
    id, groupId: GROUP, authorDeviceId: author, authorName: 'Anna',
    text: 'Hallo Pinnwand', order: 1, createdAt: STAMP, updatedAt: STAMP,
  });

  // ═══ Die Messung: Fenster auf, dann senden ═══════════════════════════════
  // Fenster herstellen (Topf leeren) und verifyStoredAttestations NEBENHER
  // starten — genau wie App.tsx es beim Start tut.
  await B.page.evaluate(async () => {
    const m = await import('/src/app/lib/contact-device-rosters.ts');
    const w = window as any;
    m.clearProvenAttestations();
    w.__t0 = performance.now();
    w.__log = [];
    w.__fensterZu = null;
    void m.verifyStoredAttestations().then((r: any) => { w.__fensterZu = performance.now() - w.__t0; w.__vr = r; });
  });

  // TEIL 2 — der verbundene Peer A1: Roster ZUERST, dann das roster-abhängige
  // Paket, exakt wie flushAllPendingTypes es kettet.
  await A1.page.evaluate(async ({ msg, entry }) => {
    const p2p = (window as any).__p2p; const room = (window as any).__room;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const r1 = await p2p.sendDeviceRoster(room, msg);
    const r2 = await p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry });
    return { roster: r1, pin: r2 };
  }, { msg: msgA1, entry: pin('PIN-A1', a1.deviceId) }).then((r) => console.log('SENDEN A1:', JSON.stringify(r)));

  // TEIL 3 — das Zweitgerät A2: dieselbe Kette, aber A2 ist bei B KEIN Kontakt.
  // Sein `authorDeviceId` ist A1 (der Eintrag stammt vom Handy, der PC reicht
  // ihn nach) — genau der Fall, der den Beweis-Index braucht.
  await A2.page.evaluate(async ({ msg, entry }) => {
    const p2p = (window as any).__p2p; const room = (window as any).__room;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const r1 = await p2p.sendDeviceRoster(room, msg);
    const r2 = await p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry });
    return { roster: r1, pin: r2 };
  }, { msg: msgA2, entry: pin('PIN-A2', a1.deviceId) }).then((r) => console.log('SENDEN A2:', JSON.stringify(r)));

  await sleep(6000);

  const erg = await B.page.evaluate(async (group) => {
    const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts').then((m: any) => ({ loadPinboardEntries: m.loadPinboardEntries ?? m.loadPinboard ?? null }));
    const w = window as any;
    const roh = JSON.parse(localStorage.getItem('aregoland_pinboard') ?? '[]');
    void loadPinboardEntries; void group;
    return { log: w.__log, fensterZu: w.__fensterZu, vr: w.__vr, pinnwand: roh.map((e: any) => e.id) };
  }, GROUP);

  console.log('\n───── MESSPROTOKOLL (ms seit App-Start) ─────');
  for (const l of erg.log) console.log('  ' + JSON.stringify(l));
  console.log('  Fenster geschlossen nach:', erg.fensterZu, 'ms  ', JSON.stringify(erg.vr));
  console.log('  Pinnwand bei Ben:', JSON.stringify(erg.pinnwand));
  console.log('─────────────────────────────────────────────\n');

  // ═══ KALIBRIERUNG (Gegenprobe): dasselbe Paket OHNE Roster-Vorlauf, im
  //     Fenster. Sehe ich den Verlust überhaupt? ═══════════════════════════
  await B.page.evaluate(async () => {
    const m = await import('/src/app/lib/contact-device-rosters.ts');
    const w = window as any;
    m.clearProvenAttestations();
    w.__t0 = performance.now(); w.__log = [];
    localStorage.setItem('aregoland_pinboard', '[]');
  });
  await A1.page.evaluate(async ({ entry }) => {
    const p2p = (window as any).__p2p; const room = (window as any).__room;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    await p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry });
  }, { entry: pin('PIN-KAL-A1', a1.deviceId) });
  await A2.page.evaluate(async ({ entry }) => {
    const p2p = (window as any).__p2p; const room = (window as any).__room;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    await p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry });
  }, { entry: pin('PIN-KAL-A2', a1.deviceId) });
  await sleep(4000);
  const kal = await B.page.evaluate(() => ({
    log: (window as any).__log,
    pinnwand: JSON.parse(localStorage.getItem('aregoland_pinboard') ?? '[]').map((e: any) => e.id),
  }));
  console.log('\n───── KALIBRIERUNG: kein Roster-Vorlauf, Fenster offen ─────');
  for (const l of kal.log) console.log('  ' + JSON.stringify(l));
  console.log('  Pinnwand bei Ben:', JSON.stringify(kal.pinnwand));
  console.log('────────────────────────────────────────────────────────────\n');

  // ═══ GEGEN-KALIBRIERUNG: Fenster ZU, kein Vorlauf → muss durchkommen ═════
  await B.page.evaluate(async () => {
    const m = await import('/src/app/lib/contact-device-rosters.ts');
    const w = window as any;
    await m.verifyStoredAttestations();
    w.__t0 = performance.now(); w.__log = [];
    localStorage.setItem('aregoland_pinboard', '[]');
  });
  await A1.page.evaluate(async ({ entry }) => {
    const p2p = (window as any).__p2p; const room = (window as any).__room;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    await p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry });
  }, { entry: pin('PIN-ZU-A1', a1.deviceId) });
  await A2.page.evaluate(async ({ entry }) => {
    const p2p = (window as any).__p2p; const room = (window as any).__room;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    await p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry });
  }, { entry: pin('PIN-ZU-A2', a1.deviceId) });
  await sleep(4000);
  const zu = await B.page.evaluate(() => ({
    log: (window as any).__log,
    pinnwand: JSON.parse(localStorage.getItem('aregoland_pinboard') ?? '[]').map((e: any) => e.id),
  }));
  console.log('\n───── GEGEN-KALIBRIERUNG: Fenster ZU, kein Vorlauf ─────');
  for (const l of zu.log) console.log('  ' + JSON.stringify(l));
  console.log('  Pinnwand bei Ben:', JSON.stringify(zu.pinnwand));
  console.log('────────────────────────────────────────────────────────\n');

  await A1.ctx.close(); await A2.ctx.close(); await B.ctx.close();
});
