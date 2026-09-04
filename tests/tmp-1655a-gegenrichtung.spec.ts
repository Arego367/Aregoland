/**
 * TEMPORÄRER PRÜFLAUF — Deckblatt 1655 Schritt A (Gegenrichtung).
 *
 * Frage: Kommt ein Kreis-Bereichs-Eintrag, den ein ANDERES Mitglied anlegt, auf
 * MEINEM zweiten Gerät an?
 *
 * Drei echte Browser-Kontexte:
 *   A1 = Anna-Handy (mein erstes Gerät, nur Quelle der Konto-Geräte-Liste)
 *   A2 = Anna-PC    (mein zweites Gerät — der EMPFÄNGER, um den es geht)
 *   B  = Ben        (das andere Mitglied — der ABSENDER)
 *
 * Harness wörtlich aus tests/group-leave-fanout-wire.spec.ts (A13).
 * Nicht zum Einchecken — Instrument des Prüfers.
 */
import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band, keins der belegten (9/12/15/18/21/24/27k).
const PORT = String(30000 + (process.pid % 2000));
const DB = `/tmp/aregoland-1655a-${process.pid}.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;
const GID = 'group-1655-kreis';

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
type Geraet = { ctx: BrowserContext; page: Page; deviceId: string; pub: JsonWebKey };

async function createGeraet(browser: Browser, name: string): Promise<Geraet> {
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
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/1655-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/1655-blank');
  const info = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity(n);
    return { deviceId: id.deviceId as string, pub: id.publicKeyJwk as JsonWebKey };
  }, name);
  return { ctx, page, deviceId: info.deviceId, pub: info.pub };
}

/** Die Konto-Geräte-Liste EINES Kontos auf einem seiner Geräte hinterlegen. */
async function setzeKontoListe(g: Geraet, devices: Array<{ deviceId: string; pub: JsonWebKey; isMain: boolean }>): Promise<void> {
  await g.page.evaluate((ds) => {
    const now = new Date().toISOString();
    const map: Record<string, unknown> = {};
    for (const d of ds) {
      map[d.deviceId] = {
        deviceId: d.deviceId, publicKeyJwk: d.pub, isMain: d.isMain, updatedAt: now,
        name: d.isMain ? 'Handy' : 'PC', platform: 'web', profileAt: now,
      };
    }
    localStorage.setItem('aregoland_account_devices', JSON.stringify(map));
    localStorage.setItem('aregoland_account_devices_share_at', now);
  }, devices);
}

/** Die Gruppe auf einem Gerät hinterlegen — Mitglieder sind A1 (Gründerin) und Ben. */
async function seedGruppe(g: Geraet, a1: string, ben: string): Promise<void> {
  await g.page.evaluate(async ({ gid, a1, ben }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: gid, name: 'Kreis 1655', createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [
      { deviceId: a1, displayName: 'Anna', role: 'owner' },
      { deviceId: ben, displayName: 'Ben', role: 'member' },
    ]);
    savePersistedChat({
      id: gid, name: 'Kreis 1655', avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
  }, { gid: GID, a1, ben });
}

/** GENAU die Formel aus KreisScreen.tsx:636-644 (groupMemberDevicesById). */
async function fanout(g: Geraet): Promise<string[]> {
  return g.page.evaluate(async (gid) => {
    const { buildPersonIndex } = await import('/src/app/lib/person-identity.ts');
    const { loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const personIndex = buildPersonIndex({
      provenOnly: false,
      claimsOk: 'Kreis-Karte: reine Anzeige — eine falsche Faltung ist ärgerlich, nicht gefährlich',
    });
    const devicesOfPerson = (id: string): string[] => {
      const out = new Set<string>([id]);
      for (const d of personIndex.devicesOf(id)) out.add(d.deviceId);
      return Array.from(out);
    };
    const devices = new Set<string>();
    for (const m of loadGroupMembers(gid)) for (const d of devicesOfPerson(m.deviceId)) devices.add(d);
    return Array.from(devices);
  }, GID);
}

test('1655A-1 Fanout bei Ben: ist mein Zweitgeraet Ziel?', async ({ browser }) => {
  test.setTimeout(120_000);
  const a1 = await createGeraet(browser, 'Anna Handy');
  const a2 = await createGeraet(browser, 'Anna PC');
  const ben = await createGeraet(browser, 'Ben');

  // Anna fuehrt BEIDE Geraete in ihrer Konto-Liste (= verknuepftes Zweitgeraet).
  await setzeKontoListe(a1, [
    { deviceId: a1.deviceId, pub: a1.pub, isMain: true },
    { deviceId: a2.deviceId, pub: a2.pub, isMain: false },
  ]);

  // Bens Seite: Anna-Handy ist sein Kontakt, die Gruppe kennt er.
  await ben.page.evaluate((peer) => {
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peer, displayName: 'Anna', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
  }, a1.deviceId);
  await seedGruppe(ben, a1.deviceId, ben.deviceId);

  // NEGATIV-KONTROLLE zuerst: OHNE Annas Geraete-Liste.
  const ohne = await fanout(ben);

  // Jetzt reist Annas Liste ueber die ECHTEN Wege: erzeugt von Anna-Handy,
  // aufgenommen von Ben.
  const msg = await a1.page.evaluate(async (peer) => {
    const { buildMyDeviceRosterMessage } = await import('/src/app/lib/device-roster-share.ts');
    return JSON.parse(JSON.stringify(await buildMyDeviceRosterMessage(peer)));
  }, ben.deviceId);
  expect(msg, 'Anna-Handy baut ueberhaupt eine Geraete-Liste').not.toBeNull();
  const angenommen = await ben.page.evaluate(async ({ von, msg }) => {
    const { handleIncomingDeviceRoster } = await import('/src/app/lib/device-roster-share.ts');
    return handleIncomingDeviceRoster(von, msg as never);
  }, { von: a1.deviceId, msg });

  const mit = await fanout(ben);

  console.log('### 1655A-1 ###');
  console.log('A1(Anna-Handy) =', a1.deviceId);
  console.log('A2(Anna-PC)    =', a2.deviceId);
  console.log('B (Ben)        =', ben.deviceId);
  console.log('Liste enthaelt :', msg.devices.map((d: { deviceId: string }) => d.deviceId).join(', '));
  console.log('Liste signiert :', { geraet: !!msg.signature, konto: !!msg.accountSignature, beweis: !!msg.rosterAttestation });
  console.log('von Ben angenommen:', angenommen);
  console.log('Fanout OHNE Liste :', ohne.length, ohne.join(', '));
  console.log('Fanout MIT  Liste :', mit.length, mit.join(', '));
  console.log('A2 im Fanout OHNE :', ohne.includes(a2.deviceId));
  console.log('A2 im Fanout MIT  :', mit.includes(a2.deviceId));

  await a1.ctx.close(); await a2.ctx.close(); await ben.ctx.close();
});

/** P2PManager mit geprüfter Signal-Linie hochziehen (aus group-leave-fanout-wire). */
async function verdrahte(g: Geraet, peerId: string, room: string): Promise<void> {
  await g.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const alte = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    if (!alte.some((c: { deviceId: string }) => c.deviceId === peerId)) {
      alte.push({ deviceId: peerId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() });
      localStorage.setItem('aregoland_contacts', JSON.stringify(alte));
    }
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
    w.__roh = [];
    w.__p2p = p2p;
    w.__room = room;
    // Der ECHTE Empfangs-Zweig, Zeile fuer Zeile aus
    // src/app/hooks/use-p2p-handlers.ts (manager.onPinboardPost).
    const { getPeerIdFromRoomId } = await import('/src/app/lib/app-helpers.ts');
    const { isSenderAccountProven } = await import('/src/app/lib/task-invitations.ts');
    const { gateIncomingShare } = await import('/src/app/lib/share-consent.ts');
    const { applyReceivedPinboardEntry } = await import('/src/app/lib/pinboard.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    // Die Zustimm-Handler ('pinboard' → isKnown/apply) haengen als Modul-Rumpf in
    // use-p2p-handlers.ts. Ohne dieses Modul kennt share-consent.ts sie nicht.
    await import('/src/app/hooks/use-p2p-handlers.ts');
    p2p.onPinboardPost((roomId: string, msg: any) => {
      w.__roh.push({ roomId, msg });
      try {
      if (!msg?.entry) { w.__tor = 'kein entry'; return; }
      const me = loadIdentity();
      if (!me) { w.__tor = 'keine identitaet'; return; }
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) { w.__tor = 'absender nicht konto-gebunden'; return; }
      const g = gateIncomingShare({ kind: 'pinboard', objectId: msg.entry.groupId, fromDeviceId: msg.senderDeviceId, peerId, title: '', payload: { items: [{ entry: msg.entry, peerId }] } });
      w.__tor = `gate=${g}`;
      if (g !== 'apply') return;
      applyReceivedPinboardEntry(msg.entry, peerId);
      } catch (err) { w.__fehler = String(err); }
    });
    p2p.connect(room);
  }, { peerId, room });
}

async function warteSignal(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__room) === 'signal')) return true;
    await sleep(150);
  }
  return false;
}

test('1655A-2 Leitung: kommt Bens Pinnwand-Eintrag auf Anna-PC an?', async ({ browser }) => {
  test.setTimeout(180_000);
  const a1 = await createGeraet(browser, 'Anna Handy');
  const a2 = await createGeraet(browser, 'Anna PC');
  const ben = await createGeraet(browser, 'Ben');

  // Beide Anna-Geraete kennen ihre Konto-Liste (verknuepft), Ben kennt die Gruppe.
  const kontoListe = [
    { deviceId: a1.deviceId, pub: a1.pub, isMain: true },
    { deviceId: a2.deviceId, pub: a2.pub, isMain: false },
  ];
  await setzeKontoListe(a1, kontoListe);
  await setzeKontoListe(a2, kontoListe);
  await ben.page.evaluate((peer) => {
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peer, displayName: 'Anna', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
  }, a1.deviceId);
  await seedGruppe(ben, a1.deviceId, ben.deviceId);
  // Anna-PC kennt die Gruppe ueber den Gruppen-Topf (initGroupSync, App.tsx:1311).
  await seedGruppe(a2, a1.deviceId, ben.deviceId);

  // Annas Geraete-Liste reist zu Ben (echte Erzeuger-/Aufnahme-Wege).
  const msg = await a1.page.evaluate(async (peer) => {
    const { buildMyDeviceRosterMessage } = await import('/src/app/lib/device-roster-share.ts');
    return JSON.parse(JSON.stringify(await buildMyDeviceRosterMessage(peer)));
  }, ben.deviceId);
  await ben.page.evaluate(async ({ von, msg }) => {
    const { handleIncomingDeviceRoster } = await import('/src/app/lib/device-roster-share.ts');
    return handleIncomingDeviceRoster(von, msg as never);
  }, { von: a1.deviceId, msg });

  const ziele = await fanout(ben);
  console.log('### 1655A-2 ###');
  console.log('Bens Fanout:', ziele.length, ziele.join(', '));
  console.log('A2 ist Ziel:', ziele.includes(a2.deviceId));

  // Leitung Ben <-> Anna-PC — genau der Raum, den onSendPinboard ableitet.
  const room = await ben.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: ben.deviceId, y: a2.deviceId });
  await verdrahte(ben, a2.deviceId, room);
  await verdrahte(a2, ben.deviceId, room);
  expect(await warteSignal(ben.page, 40_000), 'Ben: geprüfte Leitung steht').toBe(true);
  expect(await warteSignal(a2.page, 40_000), 'Anna-PC: geprüfte Leitung steht').toBe(true);

  // Ben legt den Eintrag an und faechert ihn — Sende-Zeilen woertlich aus
  // use-calendar-sync-outbox.ts (onSendPinboard, Zeile 894-908).
  const gesendet = await ben.page.evaluate(async ({ gid, ziele }) => {
    const w = window as any;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const eintrag = {
      id: 'pin-1655-a', groupId: gid, authorDeviceId: me.deviceId, authorName: 'Ben',
      text: 'Ben pinnt etwas an', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const msg = { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry: eintrag };
    const out: Record<string, boolean> = {};
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    for (const target of ziele) {
      if (!target || target === me.deviceId) continue;
      const roomId = await deriveRoomId(me.deviceId, target);
      w.__p2p.connect(roomId);
      out[target] = await w.__p2p.sendPinboard(roomId, msg);
    }
    return out;
  }, { gid: GID, ziele });
  console.log('Sende-Ergebnis je Ziel:', JSON.stringify(gesendet));

  // Ist der Eintrag auf Anna-PC?
  let angekommen: any = null;
  for (let i = 0; i < 40; i++) {
    angekommen = await a2.page.evaluate(async (gid) => {
      const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
      const { loadPendingShares } = await import('/src/app/lib/share-consent.ts');
      const w = window as any;
      return {
        roh: w.__roh?.length ?? 0,
        tor: w.__tor ?? null,
        fehler: w.__fehler ?? null,
        eintraege: loadPinboardEntries(gid).map((e: { id: string }) => e.id),
        wartend: loadPendingShares().map((s: { id: string; kind: string }) => `${s.kind}:${s.id}`),
      };
    }, GID);
    if (angekommen.roh > 0) break;
    await sleep(500);
  }
  console.log('Auf Anna-PC:', JSON.stringify(angekommen));

  // Und wenn Anna auf dem PC zustimmt?
  const nachZustimmung = await a2.page.evaluate(async (gid) => {
    const { loadPendingShares, acceptPendingShare } = await import('/src/app/lib/share-consent.ts');
    const offen = loadPendingShares();
    for (const s of offen) acceptPendingShare(s.id);
    const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
    return { angenommen: offen.length, eintraege: loadPinboardEntries(gid).map((e: { id: string }) => e.id) };
  }, GID);
  console.log('Nach Zustimmung auf Anna-PC:', JSON.stringify(nachZustimmung));

  await a1.ctx.close(); await a2.ctx.close(); await ben.ctx.close();
});

/** Alle SECHS Bereiche auf einer Leitung — Empfangs-Zweige woertlich aus use-p2p-handlers.ts. */
async function verdrahteAlle(g: Geraet, room: string, peerId: string): Promise<void> {
  await g.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const alte = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    if (!alte.some((c: { deviceId: string }) => c.deviceId === peerId)) {
      alte.push({ deviceId: peerId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() });
      localStorage.setItem('aregoland_contacts', JSON.stringify(alte));
    }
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
    w.__p2p = p2p; w.__room = room; w.__roh = {}; w.__tor = {}; w.__fehler = {};

    await import('/src/app/hooks/use-p2p-handlers.ts'); // registriert die Zustimm-Handler
    const { getPeerIdFromRoomId } = await import('/src/app/lib/app-helpers.ts');
    const { isSenderAccountProven } = await import('/src/app/lib/task-invitations.ts');
    const { gateIncomingShare } = await import('/src/app/lib/share-consent.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { applyReceivedPinboardEntry } = await import('/src/app/lib/pinboard.ts');
    const { applyReceivedBringList, isBringSenderMember } = await import('/src/app/lib/bring-list.ts');
    const { applyReceivedPoll, isPollSenderMember } = await import('/src/app/lib/poll.ts');
    const { applyReceivedTimetablePlan, isTimetableSenderMember } = await import('/src/app/lib/group-timetable.ts');
    const { applyReceivedCostItem, isCostSenderMember } = await import('/src/app/lib/cost-split.ts');
    const { applyReceivedBudgetItem, isBudgetSenderMember } = await import('/src/app/lib/group-budget.ts');
    const peer = (roomId: string) => getPeerIdFromRoomId(roomId, loadIdentity()!.deviceId);

    p2p.onPinboardPost((rid: string, m: any) => { try {
      w.__roh.pinboard = (w.__roh.pinboard ?? 0) + 1;
      const p = peer(rid); if (!p || !isSenderAccountProven(m.senderDeviceId, p)) { w.__tor.pinboard = 'absender'; return; }
      const gr = gateIncomingShare({ kind: 'pinboard', objectId: m.entry.groupId, fromDeviceId: m.senderDeviceId, peerId: p, title: '', payload: { items: [{ entry: m.entry, peerId: p }] } });
      w.__tor.pinboard = `gate=${gr}`; if (gr !== 'apply') return;
      applyReceivedPinboardEntry(m.entry, p);
    } catch (e) { w.__fehler.pinboard = String(e); } });

    p2p.onBringList((rid: string, m: any) => { try {
      w.__roh.bring = (w.__roh.bring ?? 0) + 1;
      const p = peer(rid); if (!p || !isSenderAccountProven(m.senderDeviceId, p)) { w.__tor.bring = 'absender'; return; }
      if (!isBringSenderMember(m.list.groupId, m.senderDeviceId)) { w.__tor.bring = 'kein mitglied'; return; }
      const gr = gateIncomingShare({ kind: 'bring_list', objectId: m.list.id, fromDeviceId: m.senderDeviceId, peerId: p, title: m.list.title, payload: { list: m.list } });
      w.__tor.bring = `gate=${gr}`; if (gr !== 'apply') return;
      applyReceivedBringList(m.list);
    } catch (e) { w.__fehler.bring = String(e); } });

    p2p.onPoll((rid: string, m: any) => { try {
      w.__roh.poll = (w.__roh.poll ?? 0) + 1;
      const p = peer(rid); if (!p || !isSenderAccountProven(m.senderDeviceId, p)) { w.__tor.poll = 'absender'; return; }
      if (!isPollSenderMember(m.poll.groupId, m.senderDeviceId)) { w.__tor.poll = 'kein mitglied'; return; }
      const gr = gateIncomingShare({ kind: 'poll', objectId: m.poll.id, fromDeviceId: m.senderDeviceId, peerId: p, title: m.poll.question, payload: { poll: m.poll } });
      w.__tor.poll = `gate=${gr}`; if (gr !== 'apply') return;
      applyReceivedPoll(m.poll);
    } catch (e) { w.__fehler.poll = String(e); } });

    p2p.onTimetablePlan((rid: string, m: any) => { try {
      w.__roh.timetable = (w.__roh.timetable ?? 0) + 1;
      const p = peer(rid); if (!p || !isSenderAccountProven(m.senderDeviceId, p)) { w.__tor.timetable = 'absender'; return; }
      if (!isTimetableSenderMember(m.plan.groupId, m.senderDeviceId)) { w.__tor.timetable = 'kein mitglied'; return; }
      const gr = gateIncomingShare({ kind: 'timetable', objectId: m.plan.id, fromDeviceId: m.senderDeviceId, peerId: p, title: m.plan.name, payload: { plan: m.plan } });
      w.__tor.timetable = `gate=${gr}`; if (gr !== 'apply') return;
      applyReceivedTimetablePlan(m.plan);
    } catch (e) { w.__fehler.timetable = String(e); } });

    p2p.onCostItem((rid: string, m: any) => { try {
      w.__roh.cost = (w.__roh.cost ?? 0) + 1;
      const p = peer(rid); if (!p || !isSenderAccountProven(m.senderDeviceId, p)) { w.__tor.cost = 'absender'; return; }
      if (!isCostSenderMember(m.item.groupId, m.senderDeviceId)) { w.__tor.cost = 'kein mitglied'; return; }
      const gr = gateIncomingShare({ kind: 'cost', objectId: m.item.groupId, fromDeviceId: m.senderDeviceId, peerId: p, title: '', payload: { items: [{ kind: m.kind, item: m.item }] } });
      w.__tor.cost = `gate=${gr}`; if (gr !== 'apply') return;
      applyReceivedCostItem(m.kind, m.item);
    } catch (e) { w.__fehler.cost = String(e); } });

    p2p.onBudgetItem((rid: string, m: any) => { try {
      w.__roh.budget = (w.__roh.budget ?? 0) + 1;
      const p = peer(rid); if (!p || !isSenderAccountProven(m.senderDeviceId, p)) { w.__tor.budget = 'absender'; return; }
      if (!isBudgetSenderMember(m.item.groupId, m.senderDeviceId)) { w.__tor.budget = 'kein mitglied'; return; }
      const gr = gateIncomingShare({ kind: 'budget', objectId: m.item.groupId, fromDeviceId: m.senderDeviceId, peerId: p, title: '', payload: { items: [{ kind: m.kind, item: m.item, senderDeviceId: m.senderDeviceId }] } });
      w.__tor.budget = `gate=${gr}`; if (gr !== 'apply') return;
      applyReceivedBudgetItem(m.kind, m.item, m.senderDeviceId);
    } catch (e) { w.__fehler.budget = String(e); } });

    p2p.connect(room);
  }, { peerId, room });
}

test('1655A-3 Alle sechs Bereiche: kommt Bens Eintrag auf Anna-PC an?', async ({ browser }) => {
  test.setTimeout(180_000);
  const a1 = await createGeraet(browser, 'Anna Handy');
  const a2 = await createGeraet(browser, 'Anna PC');
  const ben = await createGeraet(browser, 'Ben');
  const kontoListe = [
    { deviceId: a1.deviceId, pub: a1.pub, isMain: true },
    { deviceId: a2.deviceId, pub: a2.pub, isMain: false },
  ];
  await setzeKontoListe(a1, kontoListe);
  await setzeKontoListe(a2, kontoListe);
  await ben.page.evaluate((peer) => {
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peer, displayName: 'Anna', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
  }, a1.deviceId);
  await seedGruppe(ben, a1.deviceId, ben.deviceId);
  await seedGruppe(a2, a1.deviceId, ben.deviceId);
  const msg = await a1.page.evaluate(async (peer) => {
    const { buildMyDeviceRosterMessage } = await import('/src/app/lib/device-roster-share.ts');
    return JSON.parse(JSON.stringify(await buildMyDeviceRosterMessage(peer)));
  }, ben.deviceId);
  await ben.page.evaluate(async ({ von, msg }) => {
    const { handleIncomingDeviceRoster } = await import('/src/app/lib/device-roster-share.ts');
    return handleIncomingDeviceRoster(von, msg as never);
  }, { von: a1.deviceId, msg });

  const room = await ben.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: ben.deviceId, y: a2.deviceId });
  await verdrahteAlle(ben, room, a2.deviceId);
  await verdrahteAlle(a2, room, ben.deviceId);
  expect(await warteSignal(ben.page, 40_000), 'Ben: geprüfte Leitung').toBe(true);
  expect(await warteSignal(a2.page, 40_000), 'Anna-PC: geprüfte Leitung').toBe(true);

  const gesendet = await ben.page.evaluate(async ({ gid, room }) => {
    const w = window as any;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const now = new Date().toISOString();
    const D = me.deviceId;
    const out: Record<string, boolean> = {};
    out.pinboard = await w.__p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: D, entry: { id: 'pin-1655', groupId: gid, authorDeviceId: D, authorName: 'Ben', text: 'Ben pinnt', createdAt: now, updatedAt: now } });
    out.bring = await w.__p2p.sendBringList(room, { _t: 'bring_list_post', senderDeviceId: D, list: { id: 'bring-1655', groupId: gid, title: 'Grillfest', titleUpdatedAt: now, items: [{ id: 'i1', label: 'Salat', updatedAt: now }], createdBy: D, createdAt: now } });
    out.poll = await w.__p2p.sendPoll(room, { _t: 'poll_post', senderDeviceId: D, poll: { id: 'poll-1655', groupId: gid, question: 'Wann?', options: [{ id: 'o1', label: 'Samstag' }, { id: 'o2', label: 'Sonntag' }], multi: false, votes: [{ voterDeviceId: D, voterName: 'Ben', optionIds: ['o1'], updatedAt: now }], createdBy: D, createdAt: now, updatedAt: now } });
    out.timetable = await w.__p2p.sendTimetablePlan(room, { _t: 'timetable_plan', senderDeviceId: D, plan: { id: 'tt-1655', groupId: gid, name: 'Emi 5b', nameUpdatedAt: now, source: 'manual', alternating: false, settingsUpdatedAt: now, slots: [{ id: 's1', from: '08:00', to: '08:45', updatedAt: now }], lessons: [{ id: 'l1', slotId: 's1', day: 1, subject: 'Mathe', updatedAt: now }] } });
    out.cost = await w.__p2p.sendCostItem(room, { _t: 'cost_item', senderDeviceId: D, kind: 'expense', item: { id: 'cost-1655', groupId: gid, createdBy: D, createdAt: now, updatedAt: now, note: 'Kohle', amountCents: 1250, payerDeviceId: D, payerName: 'Ben', participants: [{ deviceId: D, name: 'Ben' }], splitMode: 'equal' } });
    out.budget = await w.__p2p.sendBudgetItem(room, { _t: 'budget_item', senderDeviceId: D, kind: 'config', item: { groupId: gid, memberDeviceId: D, updatedAt: now, amountCents: 2000, rhythm: 'monthly', dayOfMonth: 1, startDate: now.slice(0, 10), active: true } });
    return out;
  }, { gid: GID, room });
  console.log('### 1655A-3 ###');
  console.log('Bens Sende-Ergebnis:', JSON.stringify(gesendet));

  let stand: any = null;
  for (let i = 0; i < 40; i++) {
    stand = await a2.page.evaluate(async (gid) => {
      const w = window as any;
      const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
      const { loadBringLists } = await import('/src/app/lib/bring-list.ts');
      const { loadPolls } = await import('/src/app/lib/poll.ts');
      const { loadTimetablePlans } = await import('/src/app/lib/group-timetable.ts');
      const { loadExpenses } = await import('/src/app/lib/cost-split.ts');
      const { listBudgetConfigs } = await import('/src/app/lib/group-budget.ts');
      const { loadPendingShares } = await import('/src/app/lib/share-consent.ts');
      return {
        roh: w.__roh, tor: w.__tor, fehler: w.__fehler,
        inhalt: {
          pinboard: loadPinboardEntries(gid).length, bring: loadBringLists(gid).length,
          poll: loadPolls(gid).length, timetable: loadTimetablePlans(gid).length,
          cost: loadExpenses(gid).length, budget: listBudgetConfigs(gid).length,
        },
        wartend: loadPendingShares().map((s: { kind: string }) => s.kind),
      };
    }, GID);
    if (Object.keys(stand.roh).length >= 6) break;
    await sleep(500);
  }
  console.log('Auf Anna-PC angekommen (roh):', JSON.stringify(stand.roh));
  console.log('Tor-Ergebnis            :', JSON.stringify(stand.tor));
  console.log('Fehler                  :', JSON.stringify(stand.fehler));
  console.log('Inhalt VOR Zustimmung   :', JSON.stringify(stand.inhalt));
  console.log('Wartet auf Zustimmung   :', JSON.stringify(stand.wartend));

  const nach = await a2.page.evaluate(async (gid) => {
    const { loadPendingShares, acceptPendingShare } = await import('/src/app/lib/share-consent.ts');
    const offen = loadPendingShares();
    for (const s of offen) acceptPendingShare(s.id);
    const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
    const { loadBringLists } = await import('/src/app/lib/bring-list.ts');
    const { loadPolls } = await import('/src/app/lib/poll.ts');
    const { loadTimetablePlans } = await import('/src/app/lib/group-timetable.ts');
    const { loadExpenses } = await import('/src/app/lib/cost-split.ts');
    const { listBudgetConfigs } = await import('/src/app/lib/group-budget.ts');
    return {
      angenommen: offen.length,
      inhalt: {
        pinboard: loadPinboardEntries(gid).length, bring: loadBringLists(gid).length,
        poll: loadPolls(gid).length, timetable: loadTimetablePlans(gid).length,
        cost: loadExpenses(gid).length, budget: listBudgetConfigs(gid).length,
      },
    };
  }, GID);
  console.log('NACH Zustimmung         :', JSON.stringify(nach));

  await a1.ctx.close(); await a2.ctx.close(); await ben.ctx.close();
});

test('1655A-4 GRENZE: Zweitgeraet frisch verknuepft, Liste noch nicht bei Ben', async ({ browser }) => {
  test.setTimeout(180_000);
  const a1 = await createGeraet(browser, 'Anna Handy');
  const a2 = await createGeraet(browser, 'Anna PC');
  const ben = await createGeraet(browser, 'Ben');
  // Anna hat gerade eben ihren PC verknuepft — bei ihr stehen beide Geraete.
  const kontoListe = [
    { deviceId: a1.deviceId, pub: a1.pub, isMain: true },
    { deviceId: a2.deviceId, pub: a2.pub, isMain: false },
  ];
  await setzeKontoListe(a1, kontoListe);
  await setzeKontoListe(a2, kontoListe);
  await ben.page.evaluate((peer) => {
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peer, displayName: 'Anna', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
  }, a1.deviceId);
  await seedGruppe(ben, a1.deviceId, ben.deviceId);
  await seedGruppe(a2, a1.deviceId, ben.deviceId);
  // ── UNTERSCHIED ZU 1655A-3: die Liste reist NICHT zu Ben. ──

  const ziele = await fanout(ben);
  console.log('### 1655A-4 (Grenze) ###');
  console.log('Bens Fanout:', ziele.length, ziele.join(', '));
  console.log('A2 ist Ziel:', ziele.includes(a2.deviceId));

  const room = await ben.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: ben.deviceId, y: a2.deviceId });
  await verdrahteAlle(ben, room, a2.deviceId);
  await verdrahteAlle(a2, room, ben.deviceId);
  expect(await warteSignal(ben.page, 40_000), 'Ben: geprüfte Leitung').toBe(true);
  expect(await warteSignal(a2.page, 40_000), 'Anna-PC: geprüfte Leitung').toBe(true);

  // Ben faechert ueber SEINEN Fanout — Schleife woertlich aus onSendPinboard
  // (use-calendar-sync-outbox.ts:898-907): jedes Ziel, Raum abgeleitet, senden.
  const gesendet = await ben.page.evaluate(async ({ gid, ziele }) => {
    const w = window as any;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const now = new Date().toISOString();
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    const msg = { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry: { id: 'pin-1655-grenze', groupId: gid, authorDeviceId: me.deviceId, authorName: 'Ben', text: 'Ben pinnt', createdAt: now, updatedAt: now } };
    const out: Record<string, boolean> = {};
    for (const target of ziele) {
      if (!target || target === me.deviceId) continue;
      const roomId = await deriveRoomId(me.deviceId, target);
      w.__p2p.connect(roomId);
      out[target] = await w.__p2p.sendPinboard(roomId, msg);
    }
    return out;
  }, { gid: GID, ziele });
  console.log('Bens Sendungen (ueber den Fanout):', JSON.stringify(gesendet));

  await sleep(6000);
  const stand = await a2.page.evaluate(async (gid) => {
    const w = window as any;
    const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
    const { loadPendingShares } = await import('/src/app/lib/share-consent.ts');
    return { roh: w.__roh, eintraege: loadPinboardEntries(gid).length, wartend: loadPendingShares().length };
  }, GID);
  console.log('Auf Anna-PC:', JSON.stringify(stand));

  // POSITIV-KONTROLLE: die Leitung selbst traegt sehr wohl — direkt in den Raum
  // gesendet kommt dasselbe Paket an. Ohne sie hiesse „nichts angekommen" nichts.
  await ben.page.evaluate(async ({ gid, room }) => {
    const w = window as any;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const now = new Date().toISOString();
    await w.__p2p.sendPinboard(room, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry: { id: 'pin-1655-kontrolle', groupId: gid, authorDeviceId: me.deviceId, authorName: 'Ben', text: 'Kontrolle', createdAt: now, updatedAt: now } });
  }, { gid: GID, room });
  let kontrolle: any = null;
  for (let i = 0; i < 20; i++) {
    kontrolle = await a2.page.evaluate(() => ({ roh: (window as any).__roh }));
    if (kontrolle.roh.pinboard) break;
    await sleep(500);
  }
  console.log('Positiv-Kontrolle (direkt in den Raum):', JSON.stringify(kontrolle));

  await a1.ctx.close(); await a2.ctx.close(); await ben.ctx.close();
});
