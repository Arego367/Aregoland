/**
 * Der Austritt geht ueber die ECHTE LEITUNG raus (11.26, Deckblatt 1484).
 *
 * Zwei echte Browser-Kontexte (= zwei Geraete) mit echten Identitaeten ueber
 * einen ECHTEN Signaling-Server und echtes WebRTC. Die beiden Nachbar-Laeufe
 * messen bis zur Outbox — der Node-Lauf rechnerisch, der Klickpfad-Lauf in der
 * laufenden App. Hier steht die Frage dahinter: kommt das `left` beim anderen
 * Geraet an, obwohl die Gruppe beim Absender in derselben Zeile schon geloescht
 * wird?
 *
 * Dazu der Weg, den man ohne zweites Geraet gar nicht sehen kann: Ben ist beim
 * Austritt OFFLINE, das `left` wird geparkt, und der Flush reicht es beim
 * Online-Werden nach (`online`-Ereignis -> `flushAllPending`, von der App selbst
 * ausgeloest, nicht vom Test). Ohne diesen Fall waere „liegt in der Outbox" eine
 * Zusage, die niemand einloest.
 *
 * Harness woertlich aus `tests/call-2ctx-e2e.spec.ts` (eigener Port, eigene DB,
 * WS-Shim, STUN-only) — uebernommen, nicht neu erfunden (**A13**). Das Port-Band
 * 9000-10999 ist keins der schon belegten (12/15/18/21/24/27k). Verdrahtet wird
 * der Versand genau wie `dispatchGroupEvent` in `App.tsx`.
 *
 * Herkunft: gemessen und geschrieben vom Tester in der Gegenmessung zu 1484
 * (A9), danach vom Developer nachgefahren und uebernommen.
 *
 * Laeuft als:  npm run test:group-leave-fanout-wire
 */
import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768, keins der belegten (12/15/18/21/24/27k).
const PORT = String(9000 + (process.pid % 2000));
const DB = `/tmp/aregoland-1484wire-${process.pid}.db`;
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
type Geraet = { ctx: BrowserContext; page: Page; deviceId: string };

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
  await page.route('**/wire-1484-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/wire-1484-blank');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** P2PManager mit gepruefter Signal-Linie hochziehen und in den Paar-Room. */
async function verdrahte(g: Geraet, peerId: string, room: string): Promise<void> {
  await g.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peerId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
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
    w.__empfangen = [];
    // Abgelegt — seit 1844 geht eine Quittung nur auf dieses Urteil hinaus (1758m).
    p2p.onGroupEvent((rid: string, evt: any) => { w.__empfangen.push({ rid, evt }); return { filed: 'yes' }; });
    // Die Zeile aus `use-p2p-handlers.ts` (`manager.onPacketAck`), die die
    // Kreis-Warteschlangen raeumt — abgeschrieben, weil der Lauf ohne die App faehrt.
    p2p.onPacketAck(async (rid: string, ids: string[]) => {
      const { removeCirclePendingByAckIds } = await import('/src/app/lib/circle-receipt-queues.ts');
      removeCirclePendingByAckIds(rid, ids);
    });
    w.__p2p = p2p;
    w.__room = room;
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

/** Gruppe auf einem Geraet anlegen (ungebunden — kein Umzug mitten im Lauf). */
async function seed(g: Geraet, gid: string, ownerId: string, otherId: string): Promise<void> {
  await g.page.evaluate(async ({ gid, ownerId, otherId }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    saveGroupMeta({ id: gid, name: 'Leitungs-Gruppe', createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [
      { deviceId: ownerId, displayName: 'Anna', role: 'owner' },
      { deviceId: otherId, displayName: 'Ben', role: 'member' },
    ]);
  }, { gid, ownerId, otherId });
}

test('1484 Leitung: der Austritt geht ueber die echte, verschluesselte Leitung raus', async ({ browser }) => {
  // Wie im Geschwister-Lauf `device-sync-mesh-2ctx.spec.ts:103`: echtes WebRTC ueber
  // einen echten Signaling-Server braucht mehr als die 30 s aus
  // `playwright.config.ts`. Dieser Test meldet 95 s Geduld an (2x30 s `warteSignal`
  // + 15 s + 20 s) und starb unter Last AM BUDGET (30,0 s), nicht an einer
  // Zusicherung. Hausmuster (1484).
  //
  // DIE REGEL, an der dieses Budget haengt: es MUSS ueber der angemeldeten Geduld
  // liegen (95 s), sonst kann die laengste Wartung nie ablaufen — genau der
  // Defekt, den 1484 behoben hat. 90 s waeren hier schon wieder zu wenig; der
  // Fehler stand nach der ersten Reparatur kurz drin. Wer eine Wartezeit in
  // diesem Test erhoeht, rechnet die Summe neu und hebt das Budget mit.
  test.setTimeout(120_000);
  const GID = 'group-wire-1484';
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });

  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  expect(await warteSignal(a.page, 30_000), 'Anna: gepruefte Leitung steht').toBe(true);
  expect(await warteSignal(b.page, 30_000), 'Ben: gepruefte Leitung steht').toBe(true);

  await seed(a, GID, a.deviceId, b.deviceId);
  await seed(b, GID, a.deviceId, b.deviceId);

  // Aufbau-Gegenprobe: ueber DIESE Leitung kommt ueberhaupt etwas an. Ohne sie
  // hiesse ein spaeteres „nichts angekommen" gar nichts.
  await a.page.evaluate(async ({ gid, room, peer }) => {
    // Seit 1825p sendet der Gruppen-Weg nur mit Ausweis — hier von der Tür,
    // wie in App.tsx (dispatchGroupEvent, seit 1758m durch `deliver`).
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const ich = JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId;
    await deliver('group-timeline', { fromDeviceId: ich, anchors: [peer] }, {
      send: async (t: any) => {
        if (t.roomId !== room) throw new Error('Aufbau: die Tür liefert nicht den verdrahteten Raum');
        const r = await (window as any).__p2p.sendGroupEvent({
          evt: { _t: 'group_event', groupId: gid, action: 'meta_updated', groupMeta: { name: 'Probe' },
                 senderDeviceId: ich, senderName: 'Anna', ts: new Date().toISOString() },
          perMemberRoomIds: [{ deviceId: peer, room: t.room }],
        });
        return r[0]?.delivered === true;
      },
    });
  }, { gid: GID, room, peer: b.deviceId });
  await expect.poll(() => b.page.evaluate(() => (window as any).__empfangen.map((e: any) => e.evt.action)),
    { timeout: 15_000 }).toContain('meta_updated');

  // ── Der Austritt: genau die Verdrahtung aus App.tsx (onRemoveGroup) ────────
  const zustand = await a.page.evaluate(async ({ gid }) => {
    const { removeGroupForMe } = await import('/src/app/lib/group-teardown.ts');
    const { sendGroupEventToMembers, groupFanoutServed } = await import('/src/app/lib/group-fanout.ts');
    const { loadGroupMeta, loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const w = window as any;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    let lauf: Promise<void> | undefined;
    // dispatchGroupEvent aus App.tsx, Zeile fuer Zeile — seit 1758m durch die
    // Zustell-Tuer (vormerken vorab, raeumen je Ziel, wecken).
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { addGroupEventPending, removeGroupEventPending, groupEventKey } = await import('/src/app/lib/group-event-pending.ts');
    const dispatch = async (evt: any, recipients: any[]) => {
      const out = await deliver('group-timeline', { fromDeviceId: me.deviceId, anchors: recipients.map((r: any) => r.deviceId) }, {
        acknowledges: (t: any) => w.__p2p.peerSupportsGroupTimelineAck(t.roomId),
        ensure: (t: any) => w.__p2p.connect(t.roomId),
        park: (t: any, ack: string | null) => addGroupEventPending(t.roomId, t.deviceId, evt, ack),
        unpark: (t: any) => removeGroupEventPending(t.roomId, groupEventKey(evt)),
        send: async (t: any, ack: string | null) => {
          const r = await w.__p2p.sendGroupEvent({ evt: ack ? { ...evt, _ob: ack } : evt, perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
          return r[0]?.delivered === true;
        },
        wake: () => { /* Weck-Ruf: hier ohne */ },
      });
      return groupFanoutServed(recipients, out);
    };
    removeGroupForMe(gid, () => {
      lauf = sendGroupEventToMembers(
        { deviceId: me.deviceId, displayName: me.displayName },
        gid, { action: 'left', memberDeviceId: me.deviceId }, dispatch);
    });
    // SOFORT, ohne ein einziges `await`: die Gruppe muss schon weg sein.
    const sofortWeg = loadGroupMeta(gid) === null && loadGroupMembers(gid).length === 0;
    await lauf;
    return { sofortWeg };
  }, { gid: GID });
  expect(zustand.sofortWeg, 'die Raeumung hat nicht auf den Versand gewartet').toBe(true);

  // DER KERN: Ben hat den Austritt ueber die echte Leitung bekommen.
  await expect.poll(() => b.page.evaluate(() =>
    (window as any).__empfangen.filter((e: any) => e.evt.action === 'left').map((e: any) => e.evt.memberDeviceId)),
    { timeout: 20_000 }).toContain(a.deviceId);

  // Und weil Ben ihn quittiert hat, wartet bei Anna nichts mehr in der Outbox
  // (1758m: die Quittung raeumt, `pkt_ack` ueber die echte Leitung).
  await expect.poll(() => a.page.evaluate(async (r) => {
    const { loadGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
    return loadGroupEventPending(r).map((q: any) => q.key);
  }, room), { timeout: 15_000 }).not.toContain(`left:${GID}`);

  await a.ctx.close(); await b.ctx.close();
});

test('GEGENPROBE Leitung: mit dem Stand vor 1484 kommt bei Ben nichts an', async ({ browser }) => {
  // Gleiche Klasse wie der Test darueber: echtes WebRTC ueber einen echten
  // Signaling-Server. Er meldet 60 s Geduld an (2x30 s `warteSignal`) — mehr, als
  // die 30 s aus `playwright.config.ts` zulassen. Unter Last ist er selbst nicht
  // umgefallen (17,9 s), das Budget ist hier also Vorsorge, kein Befund.
  // Hausmuster, 24x im Baum (1484).
  test.setTimeout(90_000);
  const GID = 'group-wire-mutant';
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  // Denselben Mutanten wie im Klickpfad-Lauf: Empfaenger erst nach dem `await`.
  await a.page.route('**/src/app/lib/group-fanout.ts**', async (route) => {
    const antwort = await route.fetch();
    let js = await antwort.text();
    const vorher = js;
    js = js.replace(/export function sendGroupEventToMembers\(([^)]*)\)\s*\{/,
      'export async function sendGroupEventToMembers($1) {\n  await Promise.resolve();');
    if (js === vorher) throw new Error('Mutant trifft nicht');
    await route.fulfill({ response: antwort, body: js, headers: { ...antwort.headers(), 'content-type': 'application/javascript' } });
  });
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  expect(await warteSignal(a.page, 30_000)).toBe(true);
  expect(await warteSignal(b.page, 30_000)).toBe(true);
  await seed(a, GID, a.deviceId, b.deviceId);
  await seed(b, GID, a.deviceId, b.deviceId);

  await a.page.evaluate(async ({ gid }) => {
    const { removeGroupForMe } = await import('/src/app/lib/group-teardown.ts');
    const { sendGroupEventToMembers, groupFanoutServed } = await import('/src/app/lib/group-fanout.ts');
    const w = window as any;
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    let lauf: any;
    // Wie oben (1758m: durch die Zustell-Tuer).
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { addGroupEventPending, removeGroupEventPending, groupEventKey } = await import('/src/app/lib/group-event-pending.ts');
    const dispatch = async (evt: any, recipients: any[]) => {
      const out = await deliver('group-timeline', { fromDeviceId: me.deviceId, anchors: recipients.map((r: any) => r.deviceId) }, {
        acknowledges: (t: any) => w.__p2p.peerSupportsGroupTimelineAck(t.roomId),
        ensure: (t: any) => w.__p2p.connect(t.roomId),
        park: (t: any, ack: string | null) => addGroupEventPending(t.roomId, t.deviceId, evt, ack),
        unpark: (t: any) => removeGroupEventPending(t.roomId, groupEventKey(evt)),
        send: async (t: any, ack: string | null) => {
          const r = await w.__p2p.sendGroupEvent({ evt: ack ? { ...evt, _ob: ack } : evt, perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
          return r[0]?.delivered === true;
        },
        wake: () => { /* Weck-Ruf: hier ohne */ },
      });
      return groupFanoutServed(recipients, out);
    };
    removeGroupForMe(gid, () => {
      lauf = sendGroupEventToMembers(
        { deviceId: me.deviceId, displayName: me.displayName },
        gid, { action: 'left', memberDeviceId: me.deviceId }, dispatch);
    });
    await lauf;
  }, { gid: GID });

  await b.page.waitForTimeout(5000);
  const angekommen = await b.page.evaluate(() =>
    (window as any).__empfangen.filter((e: any) => e.evt.action === 'left').length);
  expect(angekommen, 'vor 1484 verliess der Austritt das Geraet nie').toBe(0);
  await a.ctx.close(); await b.ctx.close();
});

// ══ RECONNECT: das geparkte `left` wird spaeter wirklich zugestellt ═════════
//
// Punkt 3 der offenen Liste. Gemessen wird die ECHTE Kette: volle App als
// Geraet A (mit ihrem eigenen `use-p2p-handlers`, ihrem eigenen Flush), Ben
// kommt erst NACH dem Austritt online. Nichts davon ist nachgebaut — der Flush
// laeuft, weil die App ihn selbst ausloest.

/** Volle App in einem eigenen Kontext, verdrahtet auf den Test-Signaling-Server. */
async function volleApp(browser: Browser, name: string, peerId?: string): Promise<Geraet> {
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
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  const deviceId = await page.evaluate(async ({ n, peerId }) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity(n);
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    if (peerId) localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peerId, displayName: 'Ben', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
    return id.deviceId as string;
  }, { n: name, peerId });
  return { ctx, page, deviceId };
}

test('1484 Reconnect: das geparkte `left` wird spaeter zugestellt (echter Flush)', async ({ browser }) => {
  // Der teuerste Fall der Datei: zwei echte Geraete, Austritt im Offline-Zustand,
  // danach der echte Flush beim Online-Werden. Er meldet 90 s Geduld an (u. a. ein
  // `expect.poll` mit 40 s) — mehr, als die 30 s aus `playwright.config.ts`
  // ueberhaupt zulassen, die 40-s-Wartung konnte also NIE ablaufen. Budget darum
  // ueber der angemeldeten Geduld. Hausmuster, 2x im Baum (1484).
  test.setTimeout(120_000);
  const GID = 'group-reconnect-1484';
  const NAME = 'Reconnect-Gruppe';

  // Ben zuerst anlegen (nur fuer die Kennung) — verbunden wird er noch NICHT.
  const b = await createGeraet(browser, 'Ben');
  const a = await volleApp(browser, 'Anna', b.deviceId);
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });

  // Gruppe bei Anna anlegen — ungebunden und OHNE Anna als Owner, damit die
  // Kennung nicht mitten im Lauf auf eine gebundene umzieht (11.35).
  await a.page.evaluate(async ({ gid, name, ben }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: gid, name, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: ben, displayName: 'Ben', role: 'member' }]);
    savePersistedChat({ id: gid, name, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0 });
  }, { gid: GID, name: NAME, ben: b.deviceId });

  // ── Austritt ueber den ECHTEN Klickpfad, waehrend Ben nicht da ist ────────
  await a.page.goto('/');
  await a.page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await a.page.click('[data-testid="dashboard-tile-kreis"]');
  await a.page.getByRole('button', { name: new RegExp(NAME) }).first().click();
  const blatt = a.page.getByRole('dialog', { name: 'Gruppe verwalten' });
  await expect(async () => {
    await a.page.locator(`button[aria-label="Gruppe ${NAME} verwalten"]`).click();
    await expect(blatt).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await a.page.getByRole('button', { name: 'Gruppe entfernen' }).first().click();
  await a.page.getByRole('alertdialog').getByRole('button', { name: 'Gruppe entfernen' }).click();

  // Es liegt in der Outbox — und die Gruppe gibt es lokal NICHT mehr. Genau der
  // Zustand, in dem ein Flush mit einer Existenz-Pruefung nichts mehr schicken
  // wuerde.
  const outboxKeys = async () => a.page.evaluate(async (r) => {
    const { loadGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
    return loadGroupEventPending(r).map((q: any) => q.key);
  }, room);
  await expect.poll(outboxKeys, { timeout: 15_000 }).toContain(`left:${GID}`);
  expect(await a.page.evaluate(async (g) => {
    const { loadGroupMeta } = await import('/src/app/lib/menschen-group-members.ts');
    return loadGroupMeta(g);
  }, GID)).toBeNull();

  // ── Jetzt kommt Ben online ────────────────────────────────────────────────
  await verdrahte(b, a.deviceId, room);
  // Und die App wird geweckt, wie beim Zurueckkehren der Verbindung.
  await a.page.evaluate(() => window.dispatchEvent(new Event('online')));

  // DER KERN: Ben bekommt den Austritt nachgereicht ...
  await expect.poll(() => b.page.evaluate(() =>
    (window as any).__empfangen.filter((e: any) => e.evt.action === 'left').map((e: any) => e.evt.memberDeviceId)),
    { timeout: 40_000 }).toContain(a.deviceId);
  // ... und Annas Outbox ist danach leer (zugestellt = ausgetragen).
  await expect.poll(outboxKeys, { timeout: 15_000 }).not.toContain(`left:${GID}`);

  await a.ctx.close(); await b.ctx.close();
});
