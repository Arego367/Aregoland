/**
 * Circle fan-out killed mid-way, over the real wire (Card 0.57, 1846 — P16).
 *
 * 16 members, all online with a verified Signal line, one 1-MB photo through
 * `deliver("group-file")` with the wiring from `App.tsx` `sendP2PFile`. Once
 * 4 / 8 / 12 members have the photo, the sender page is navigated away —
 * JavaScript gone, storage kept. Then it counts what arrived and what is
 * queued: every member that was not reached must have its entry.
 *
 * The kill waits for arrivals, not for seconds (2598): on the build server the
 * fan-out went from 12 to all 16 members inside 9 s, and a kill after the end
 * measures nothing.
 *
 * What no other run measures: the circle receipt really comes back over the
 * wire. The run without a kill counts 16 receipts from 16 real browser
 * contexts over a real signaling server, and the queue drains to empty.
 *
 * Since 1758h the same holds towards members WITHOUT circle receipts (an app
 * before 1758, `acknowledges: () => false`): they are parked upfront as well,
 * and the door clears their entry once the line took the bytes. Measured in
 * 1846d before that change: kill after 6 s, queue 0, lost 12 and 11.
 *
 * Counter-check built in: the same kill with `park` switched off must LOSE
 * members — proof that the counter can go down as well. (Until 1758h the
 * counter-check was the old peer itself; it no longer loses anything.)
 *
 * Not driven, copied: the two lines from `use-p2p-handlers.ts`
 * (`onDeliveryAck` → `removePendingFiles`), because this run sends without
 * the full app. If that handler changes, change them here too.
 *
 * Connects are staggered (`staggerConnects`), as on cold start in `App.tsx`.
 * As a burst, 1 of 16 lines came up (1847) — without the stagger this run
 * measures nothing, and it looks like a broken setup, not a known defect.
 *
 * ON DEMAND, not in the gate: 17 browser contexts per probe, 6 probes,
 * ~6 min. The rows themselves are held in the gate by
 * `tests/kreis-haltbarkeit.smoke.mjs`.
 *
 * Harness from `tests/group-leave-fanout-wire.spec.ts` (own DB, WS shim,
 * STUN only); the port is ALLOCATED (`signaling-server/test-port.mjs`).
 *
 * Runs as:  npm run test:kreis-abschuss-wire
 */
import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-1846-${process.pid}.db`;
const MITGLIEDER = 16;

let server: ChildProcess;
let WS_BASE = '';

test.beforeAll(async () => {
  const PORT = String(await smokePort(__filename));
  WS_BASE = `ws://127.0.0.1:${PORT}`;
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
  await page.route('**/blank-1846', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-1846');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** P2PManager hochziehen und in die genannten Paar-Räume. */
async function verdrahte(g: Geraet, peers: Array<{ deviceId: string; room: string }>): Promise<void> {
  await g.page.evaluate(async (peers) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      peers.map((p, i) => ({ deviceId: p.deviceId, displayName: `Peer${i}`, publicKeyJwk: {}, addedAt: new Date().toISOString() }))));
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
    w.__dateien = [];
    w.__acks = [];
    // „Abgelegt" — seit 1844 geht eine Quittung nur auf dieses Urteil hinaus. Ein
    // Handler ohne Rueckgabe gilt als „noch nicht abgelegt", und dann kommt keine
    // Quittung zurueck: die Probe ohne Abschuss blieb damit bei 16 Eintraegen
    // stehen (gefahren in 1758h, bevor diese Zeile das Urteil zurueckgab).
    // 2013: filed through the real history store — only the store's yes carries a receipt.
    p2p.onGroupMessage(async (rid: string, msg: any) => { w.__dateien.push({ rid, id: msg.senderMsgId }); { const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts'); const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`; return receiptFromWrite(saveHistory(msg.groupId, [...loadHistory(msg.groupId), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id); } });
    // Genau die zwei Zeilen aus `use-p2p-handlers.ts` (`manager.onDeliveryAck`),
    // die für die Datei-Warteschlange zählen — abgeschrieben, weil dieser Lauf
    // den Versand ohne die volle App fährt.
    p2p.onDeliveryAck(async (rid: string, ids: string[]) => {
      w.__acks.push({ rid, ids });
      const { removePendingFiles } = await import('/src/app/lib/chats.ts');
      return await removePendingFiles(rid, ids);
    });
    w.__p2p = p2p;
    w.__raeume = peers.map((p) => p.room);
    // Wie der Kaltstart in `App.tsx`: gestaffelt, nicht als Schub — ein Schub
    // von sechzehn Aufbauten laesst die meisten Leitungen nie hochkommen (1847).
    const { staggerConnects } = await import('/src/app/lib/connect-stagger.ts');
    staggerConnects(w.__raeume, (r: string) => p2p.connect(r));
  }, peers);
}

async function warteSignalAlle(page: Page, ms: number): Promise<number> {
  const end = Date.now() + ms;
  let n = 0;
  while (Date.now() < end) {
    n = await page.evaluate(() => (window as any).__raeume
      .filter((r: string) => (window as any).__p2p.getCallChannelSecurity(r) === 'signal').length);
    if (n === (await page.evaluate(() => (window as any).__raeume.length))) return n;
    await sleep(200);
  }
  return n;
}

/** Ein Kreis mit 16 Mitgliedern beim Absender. */
async function seedKreis(page: Page, gid: string, mitglieder: string[]): Promise<void> {
  await page.evaluate(async ({ gid, mitglieder }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    saveGroupMeta({ id: gid, name: 'Abschuss-Kreis', createdAt: new Date().toISOString() });
    saveGroupMembers(gid, mitglieder.map((d, i) => ({ deviceId: d, displayName: `Mitglied ${i + 1}`, role: 'member' as const })));
  }, { gid, mitglieder });
}

/**
 * Der Versand, Zeile für Zeile aus `App.tsx` `sendP2PFile` (Gruppen-Zweig).
 * Startet und kehrt SOFORT zurück — der Abschuss trifft ihn mitten im Lauf.
 */
async function starteVersand(
  page: Page,
  gid: string,
  msgId: string,
  { quittiert = true, ohnePark = false }: { quittiert?: boolean; ohnePark?: boolean } = {},
): Promise<void> {
  await page.evaluate(({ gid, msgId, quittiert, ohnePark }) => {
    const w = window as any;
    w.__fertig = false;
    w.__out = null;
    void (async () => {
      const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
      const { loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
      const { buildGroupRecipients } = await import('/src/app/lib/app-helpers.ts');
      const { savePendingFile, removePendingFiles } = await import('/src/app/lib/chats.ts');
      const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
      const members = loadGroupMembers(gid);
      const recipients = buildGroupRecipients(me.deviceId, members);
      // 1 MB, wie die Messung in 1829/1846.
      const blob = new Blob([new Uint8Array(1024 * 1024)], { type: 'image/jpeg' });
      const gruppe = {
        groupId: gid, msgId, fileData: blob, fileName: 'foto.jpg', fileMime: 'image/jpeg',
        senderDeviceId: me.deviceId, senderName: me.displayName, members,
      };
      // Der grosse Anhang geht ueber den Medien-Verweis in die Warteschlange —
      // wie in App.tsx, wenn `mediaId` gesetzt ist.
      const geparkt = { mediaId: `media-${msgId}`, fileName: 'foto.jpg', fileMime: 'image/jpeg', groupId: gid };
      // `quittiert: false` stellt eine Gegenseite VOR 1758 nach: sie quittiert
      // Kreis-Inhalte nicht. Seit 1758h wird sie trotzdem vorab vorgemerkt, und
      // die Tuer traegt ihren Eintrag nach gelungenem Senden wieder aus.
      // `ohnePark` ist die Gegenprobe: ohne Vormerken MUSS der Verlust wieder
      // auftreten, sonst misst dieser Lauf nichts.
      const kreisQuittiert = (t: any) => quittiert && w.__p2p.peerSupportsGroupAck(t.roomId);
      w.__out = await deliver('group-file',
        { fromDeviceId: me.deviceId, anchors: recipients.map((r: any) => r.deviceId), receiptId: msgId },
        {
          acknowledges: kreisQuittiert,
          send: async (t: any) => {
            const r = await w.__p2p.sendGroupFile({ ...gruppe, perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
            return r[0]?.delivered === true;
          },
          park: async (t: any) => {
            if (ohnePark) return false;
            await savePendingFile(t.roomId, { msgId, ...geparkt });
            return true;
          },
          unpark: async (t: any) => { await removePendingFiles(t.roomId, [msgId]); },
          wake: () => { /* Weck-Ruf: hier ohne Server */ },
        });
      w.__fertig = true;
    })();
  }, { gid, msgId, quittiert, ohnePark });
}

/** Was nach dem Abschuss im Speicher liegt — von einer FRISCHEN Seite gelesen. */
async function zaehleWarteschlange(page: Page, raeume: string[], msgId: string) {
  return page.evaluate(async ({ raeume, msgId }) => {
    const { getRoomsWithPending, loadPendingFiles } = await import('/src/app/lib/chats.ts');
    const jeRaum: boolean[] = [];
    for (const r of raeume) {
      const f = await loadPendingFiles(r);
      jeRaum.push(f.some((x: any) => x.msgId === msgId));
    }
    const rooms = await getRoomsWithPending();
    return { jeRaum, roomsWithPending: rooms.filter((r: string) => raeume.includes(r)).length };
  }, { raeume, msgId });
}

async function baueAufbau(browser: Browser, tag: string) {
  const a = await createGeraet(browser, `Absender-${tag}`);
  const empfaenger: Geraet[] = [];
  for (let i = 0; i < MITGLIEDER; i++) empfaenger.push(await createGeraet(browser, `M${i + 1}-${tag}`));
  const raeume = await a.page.evaluate(async ({ me, ids }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return ids.map((x: string) => deriveRoomId(me, x));
  }, { me: a.deviceId, ids: empfaenger.map((e) => e.deviceId) });
  for (let i = 0; i < MITGLIEDER; i++) await verdrahte(empfaenger[i], [{ deviceId: a.deviceId, room: raeume[i] }]);
  await verdrahte(a, empfaenger.map((e, i) => ({ deviceId: e.deviceId, room: raeume[i] })));
  const bereit = await warteSignalAlle(a.page, 120_000);
  expect(bereit, 'alle 16 Leitungen stehen geprueft').toBe(MITGLIEDER);
  await seedKreis(a.page, `group-kreis-1846-${tag}` /* 2013: a storable circle id — the receipt now hangs on the real store */, empfaenger.map((e) => e.deviceId));
  return { a, empfaenger, raeume, gid: `group-kreis-1846-${tag}` };
}

/** Je Mitglied: hat es das Foto vollstaendig bekommen? */
async function angekommenJeMitglied(empfaenger: Geraet[], msgId: string): Promise<boolean[]> {
  const out: boolean[] = [];
  for (const e of empfaenger) {
    const ids = await e.page.evaluate(() => (window as any).__dateien.map((d: any) => d.id));
    out.push(ids.filter((x: string) => x === msgId).length >= 1);
  }
  return out;
}

/**
 * DER ABSCHUSS, sobald `schon` Mitglieder das Foto haben: das JavaScript ist
 * weg, der Speicher bleibt. Nach Ankuenften statt nach Sekunden — sonst trifft
 * er auf schneller Maschine ein fertiges Auffaechern (2598).
 */
async function abschussNach(a: Geraet, empfaenger: Geraet[], msgId: string, schon: number): Promise<void> {
  await expect.poll(async () => (await angekommenJeMitglied(empfaenger, msgId)).filter(Boolean).length,
    { timeout: 120_000, intervals: [100], message: `${schon} Mitglieder haben das Foto` }).toBeGreaterThanOrEqual(schon);
  await a.page.goto('/blank-1846');
  await sleep(1000);
}

for (const schon of [4, 8, 12]) {
  test(`1846 Abschuss nach ${schon} von 16: kein Mitglied ohne Eintrag`, async ({ browser }) => {
    test.setTimeout(300_000);
    const tag = `n${schon}`;
    const msgId = `msg-1846-${tag}`;
    const { a, empfaenger, raeume, gid } = await baueAufbau(browser, tag);

    await starteVersand(a.page, gid, msgId);
    await abschussNach(a, empfaenger, msgId, schon);

    const angekommen = await angekommenJeMitglied(empfaenger, msgId);
    const { jeRaum, roomsWithPending } = await zaehleWarteschlange(a.page, raeume, msgId);
    const nAn = angekommen.filter(Boolean).length;
    const nQueue = jeRaum.filter(Boolean).length;
    // Wer das Foto NICHT bekommen hat und auch keinen Eintrag hat, bekommt es nie.
    const verloren = angekommen.map((an, i) => (!an && !jeRaum[i] ? i + 1 : 0)).filter(Boolean);
    // eslint-disable-next-line no-console
    console.log(`1846 | Abschuss nach ${schon} von 16: angekommen=${nAn} Warteschlange=${nQueue} verloren=${verloren.length} (getRoomsWithPending=${roomsWithPending}) von ${MITGLIEDER}`);

    expect(nAn, 'der Abschuss kam mitten im Auffaechern').toBeLessThan(MITGLIEDER);
    expect(verloren, 'jedes nicht erreichte Mitglied steht in der Warteschlange').toEqual([]);
    expect(nAn + nQueue, 'jedes Mitglied ist entweder versorgt oder vorgemerkt').toBeGreaterThanOrEqual(MITGLIEDER);

    await a.ctx.close();
    for (const e of empfaenger) await e.ctx.close();
  });
}

test('1846 Gegenprobe ohne Abschuss: alle 16 genau einmal, Warteschlange danach leer', async ({ browser }) => {
  test.setTimeout(300_000);
  const tag = 'ganz';
  const msgId = 'msg-1846-ganz';
  const { a, empfaenger, raeume, gid } = await baueAufbau(browser, tag);

  await starteVersand(a.page, gid, msgId);
  await expect.poll(() => a.page.evaluate(() => (window as any).__fertig === true), { timeout: 180_000 }).toBe(true);

  const doppelt: number[] = [];
  for (const e of empfaenger) {
    const ids = await e.page.evaluate(() => (window as any).__dateien.map((d: any) => d.id));
    doppelt.push(ids.filter((x: string) => x === msgId).length);
  }
  // eslint-disable-next-line no-console
  console.log(`1846 | ohne Abschuss: je Mitglied angekommen = ${JSON.stringify(doppelt)}`);
  expect(doppelt, 'jedes der 16 Mitglieder hat das Foto GENAU EINMAL').toEqual(new Array(MITGLIEDER).fill(1));

  // Und die Warteschlange laeuft wieder leer — die Quittung raeumt sie.
  await expect.poll(async () => (await zaehleWarteschlange(a.page, raeume, msgId)).jeRaum.filter(Boolean).length,
    { timeout: 60_000, message: 'Warteschlange laeuft nach den Quittungen leer' }).toBe(0);
  const acks = await a.page.evaluate(() => (window as any).__acks.length);
  // eslint-disable-next-line no-console
  console.log(`1846 | Quittungen ueber die Leitung zurueck: ${acks}`);
  expect(acks, 'die Kreis-Quittung kommt ueber die echte Leitung zurueck').toBeGreaterThanOrEqual(MITGLIEDER);

  await a.ctx.close();
  for (const e of empfaenger) await e.ctx.close();
});

test('1758h Gegenseite ohne Kreis-Quittung, Abschuss nach 8 von 16: kein Mitglied ohne Eintrag', async ({ browser }) => {
  // Die Messung aus 1846d, nach dem Umbau neu gefahren. Vorher merkte die Zeile
  // eine Gegenseite ohne Kreis-Quittung erst nach einem Fehlschlag vor, und die
  // Mitglieder hinter dem Abschuss standen nirgends (verloren 12 bzw. 11).
  test.setTimeout(300_000);
  const tag = 'alt';
  const msgId = 'msg-1758h-alt';
  const { a, empfaenger, raeume, gid } = await baueAufbau(browser, tag);

  await starteVersand(a.page, gid, msgId, { quittiert: false });
  await abschussNach(a, empfaenger, msgId, 8);

  const angekommen = await angekommenJeMitglied(empfaenger, msgId);
  const { jeRaum, roomsWithPending } = await zaehleWarteschlange(a.page, raeume, msgId);
  const nAn = angekommen.filter(Boolean).length;
  const nQueue = jeRaum.filter(Boolean).length;
  const verloren = angekommen.map((an, i) => (!an && !jeRaum[i] ? i + 1 : 0)).filter(Boolean);
  // eslint-disable-next-line no-console
  console.log(`1758h | ohne Kreis-Quittung, Abschuss nach 8 von 16: angekommen=${nAn} Warteschlange=${nQueue} verloren=${verloren.length} (getRoomsWithPending=${roomsWithPending}) von ${MITGLIEDER}`);
  expect(nAn, 'der Abschuss kam mitten im Auffaechern').toBeLessThan(MITGLIEDER);
  expect(verloren, 'jedes nicht erreichte Mitglied steht in der Warteschlange').toEqual([]);

  await a.ctx.close();
  for (const e of empfaenger) await e.ctx.close();
});

test('1758h Gegenseite ohne Kreis-Quittung, ohne Abschuss: alle 16 genau einmal, Warteschlange sofort leer', async ({ browser }) => {
  // Die andere Richtung: vorab vorgemerkt darf nicht heissen, dass das Foto
  // liegen bleibt und bei jedem Verbinden noch einmal hinausgeht — gegenueber
  // einer Gegenseite, die nie quittiert, raeumt die Tuer selbst.
  test.setTimeout(300_000);
  const tag = 'alt-ganz';
  const msgId = 'msg-1758h-alt-ganz';
  const { a, empfaenger, raeume, gid } = await baueAufbau(browser, tag);

  await starteVersand(a.page, gid, msgId, { quittiert: false });
  await expect.poll(() => a.page.evaluate(() => (window as any).__fertig === true), { timeout: 180_000 }).toBe(true);

  const je: number[] = [];
  for (const e of empfaenger) {
    const ids = await e.page.evaluate(() => (window as any).__dateien.map((d: any) => d.id));
    je.push(ids.filter((x: string) => x === msgId).length);
  }
  const { jeRaum } = await zaehleWarteschlange(a.page, raeume, msgId);
  // eslint-disable-next-line no-console
  console.log(`1758h | ohne Kreis-Quittung, ohne Abschuss: je Mitglied angekommen = ${JSON.stringify(je)}, Warteschlange=${jeRaum.filter(Boolean).length}`);
  expect(je, 'jedes der 16 Mitglieder hat das Foto GENAU EINMAL').toEqual(new Array(MITGLIEDER).fill(1));
  expect(jeRaum.filter(Boolean).length, 'die Tuer hat jeden Eintrag nach dem Senden ausgetragen').toBe(0);

  await a.ctx.close();
  for (const e of empfaenger) await e.ctx.close();
});

test('1846 GEGENPROBE: ohne Vormerken faellt der Eintrag weg — der Zaehler kann also runter', async ({ browser }) => {
  // Der Zaehler oben muss auch NACH UNTEN koennen, sonst ist „kein Mitglied ohne
  // Eintrag" keine Messung. Bis 1758h war die Gegenseite ohne Kreis-Quittung
  // selbst diese Gegenprobe; sie verliert seitdem nichts mehr. Jetzt schaltet
  // der Lauf das Vormerken ab (`park` sagt „nichts vorgemerkt").
  test.setTimeout(300_000);
  const tag = 'ohne-park';
  const msgId = 'msg-1846-ohne-park';
  const { a, empfaenger, raeume, gid } = await baueAufbau(browser, tag);

  await starteVersand(a.page, gid, msgId, { ohnePark: true });
  await abschussNach(a, empfaenger, msgId, 8);

  const angekommen = await angekommenJeMitglied(empfaenger, msgId);
  const { jeRaum, roomsWithPending } = await zaehleWarteschlange(a.page, raeume, msgId);
  const nAn = angekommen.filter(Boolean).length;
  const nQueue = jeRaum.filter(Boolean).length;
  const verloren = angekommen.map((an, i) => (!an && !jeRaum[i] ? i + 1 : 0)).filter(Boolean);
  // eslint-disable-next-line no-console
  console.log(`1846 | GEGENPROBE (ohne Vormerken, Abschuss nach 8 von 16): angekommen=${nAn} Warteschlange=${nQueue} verloren=${verloren.length} (getRoomsWithPending=${roomsWithPending}) von ${MITGLIEDER}`);
  expect(verloren.length, 'ohne Vormerken geht der Rest verloren — der Zaehler kann also runter').toBeGreaterThan(0);

  await a.ctx.close();
  for (const e of empfaenger) await e.ctx.close();
});
