/**
 * Fragen statt neu senden — über die ECHTE Leitung (Deckblatt 1816, Card 0.69).
 *
 * Zwei echte Browser-Kontexte (= zwei Geräte) mit echten Identitäten über einen
 * ECHTEN Signaling-Server und echtes WebRTC, auf der geprüften Signal-Linie.
 * Der Node-Lauf daneben (er maß Spalte, Buchhaltung und den echten
 * Aufgaben-Flush ohne Leitung) fiel im Schnitt 2870a69d; hier steht, was nur zwischen zwei
 * Geräten zu sehen ist:
 *
 *  1) Beide melden die Fähigkeit im Handshake, und die Frage kommt über den
 *     echten Empfangs-Zweig an.
 *  2) EINE VERLORENE QUITTUNG: Gerät B hat eine Aufgabe bekommen, seine
 *     Quittung ging nicht mehr hinaus. Der ECHTE Aufgaben-Flush auf A fragt, B
 *     antwortet aus seinem Quittungs-Gedächtnis — und die Aufgabe geht NICHT
 *     noch einmal über die Leitung. Gegenprobe im selben Zug: eine zweite
 *     Aufgabe, die B nie bekam, geht raus.
 *  3) DIE DATEI: sie geht live zu B, Bs Quittung geht verloren, A hält sie
 *     noch in der Warteschlange. Gemessen wird, was die Frage auf der Leitung
 *     kostet, gegen das, was die Übertragung gekostet hat — beides an den
 *     verschlüsselten Rahmen, die wirklich hinausgehen. Und P9 an der Leitung:
 *     B leert vor der Frage den Chat — die Antwort ist trotzdem „quittiert",
 *     sie hängt nicht an dem, was B danach getan hat. Gegenprobe: eine Datei,
 *     die B nie bekam, heißt „fehlt".
 *  4) DER BLOCKIERTE: blockiert B das Gerät A, kommt die Frage bei B gar nicht
 *     erst an — B antwortet nicht, A räumt nichts und sendet nach Ablauf der
 *     Uhr wie vorher. Kein Nein, kein Unterschied zu „keine Antwort".
 *
 * Harness wörtlich aus `tests/group-leave-fanout-wire.spec.ts` (eigene DB,
 * WS-Shim, STUN-only), übernommen, nicht neu erfunden (**A13**). Der Port wird
 * VERGEBEN (`signaling-server/test-port.mjs`), nicht ausgedacht.
 *
 * Laeuft als:  npx playwright test tests/delivery-ask-wire.spec.ts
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
const DB = `/tmp/aregoland-1816wire-${process.pid}.db`;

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
  await page.route('**/wire-1816-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/wire-1816-blank');
  const deviceId = await page.evaluate(async (n) => {
    // The day card (tasks) lives in the cards module, which loads after the
    // start module — wait for it as the app's start does, before any task is parked.
    await (await import('/src/app/lib/core/app-core.ts')).whenCards();
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/**
 * P2PManager mit geprüfter Signal-Linie hochziehen und in den Paar-Room — und die
 * Anschlüsse so verdrahten, wie `use-p2p-handlers.ts` sie verdrahtet: die zwei
 * Quittungs-Räumwege. Dazu ein Messfühler an den verschlüsselten Rahmen, die
 * wirklich hinausgehen (je Umschlag-Typ), und ein Zähler, wie oft die Leitung
 * eine Antwort überhaupt versucht.
 */
async function verdrahte(g: Geraet, peerId: string, room: string): Promise<void> {
  await g.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const chats = await import('/src/app/lib/chats.ts');
    const tasks = await import('/src/app/lib/task-invitations.ts');
    const cal = await import('/src/app/lib/calendar-invitations.ts');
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
    // Die Räumwege — Zeile für Zeile wie im Hook (`onDeliveryAck`/`onPacketAck`).
    p2p.onDeliveryAck((r: string, ids: string[]) => {
      chats.removePendingMessages(r, ids);
      return chats.removePendingFiles(r, ids);
    });
    p2p.onPacketAck((r: string, ids: string[]) => {
      tasks.removeTaskPendingByAckIds(r, ids);
      cal.removeCalendarPendingByAckIds(r, ids);
    });
    // Empfangene Nachrichten/Dateien mitschreiben.
    w.__nachrichten = [] as string[];
    // 1844: der Empfangs-Handler sagt beim Zurueckkommen, ob abgelegt ist —
    // sonst geht keine Quittung hinaus. Hier legt er in `w.__nachrichten` ab.
    // 2013: filed through the real history store — only the store's yes carries a receipt.
    p2p.onMessage(async (_r: string, msg: any) => { if (msg.senderMsgId) w.__nachrichten.push(msg.senderMsgId); { const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts'); const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`; return receiptFromWrite(saveHistory(_r, [...loadHistory(_r), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id); } });
    // Wie oft versucht die Leitung eine Antwort? Gezählt VOR ihrem Block-Riegel —
    // der Messfühler dafür, ob eine Frage den Empfangs-Zweig überhaupt erreicht.
    w.__antwortVersuche = 0;
    const origHave = (p2p as any).sendDeliveryHave.bind(p2p);
    (p2p as any).sendDeliveryHave = (...args: unknown[]) => { w.__antwortVersuche++; return origHave(...args); };
    // Empfangene Aufgaben mitschreiben (die Quittung schickt die Leitung selbst).
    w.__aufgaben = [] as string[];
    p2p.onTaskInvite((_r: string, msg: any) => { w.__aufgaben.push(msg.taskId); return { filed: 'yes' }; }); // 1844
    // Messfühler: jeder verschlüsselte Rahmen, der hinausgeht, je Umschlag-Typ.
    // `encryptForConn` ist die eine Stelle, durch die jeder Rahmen läuft.
    w.__rahmen = [] as Array<{ typ: string; bytes: number }>;
    w.__verlierePktAck = 0;
    w.__verliereMsgAck = 0;
    const orig = (p2p as any).encryptForConn.bind(p2p);
    (p2p as any).encryptForConn = async (c: any, text: string, typ?: string) => {
      if (typ === 'pkt_ack' && w.__verlierePktAck > 0) {
        w.__verlierePktAck--;
        throw new Error('Test: diese Quittung geht verloren');
      }
      if (typ === 'msg_ack' && w.__verliereMsgAck > 0) {
        w.__verliereMsgAck--;
        throw new Error('Test: diese Quittung geht verloren');
      }
      const out = await orig(c, text, typ);
      // Seit dem schlanken Umschlag (Card 0.70) kommt auf der geprüften Linie ein
      // Binär-Rahmen heraus — gezählt werden dann seine Bytes.
      w.__rahmen.push({ typ: typ ?? 'chat', bytes: typeof out === 'string' ? out.length : out.byteLength });
      return out;
    };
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

async function warteFaehigkeit(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.peerSupportsHaveAsk((window as any).__room))) return true;
    await sleep(150);
  }
  return false;
}

const rahmenSeit = (page: Page, von: number) =>
  page.evaluate((v) => (window as any).__rahmen.slice(v) as Array<{ typ: string; bytes: number }>, von);
const rahmenStand = (page: Page) => page.evaluate(() => (window as any).__rahmen.length as number);

async function aufbau(browser: Browser) {
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  expect(await warteSignal(a.page, 30_000), 'Anna: geprüfte Leitung steht').toBe(true);
  expect(await warteSignal(b.page, 30_000), 'Ben: geprüfte Leitung steht').toBe(true);
  return { a, b, room };
}

test('1816 Leitung: eine verlorene Quittung wird erfragt statt die Aufgabe noch einmal zu schicken', async ({ browser }) => {
  // Budget über der angemeldeten Geduld — Hausmuster aus 1484. Nachgerechnet
  // bis zum `});` und in die Helfer hinein: 2×30 s `warteSignal` (in `aufbau`)
  // + 15 s `warteFaehigkeit` + vier `expect.poll` à 15 s + 0,5 s Pause + höchstens
  // 5 s für die Frage im Flush (`ASK_TIMEOUT_MS`) = 140,5 s.
  test.setTimeout(150_000);
  const { a, b, room } = await aufbau(browser);

  // 1) Beide melden die Fähigkeit.
  expect(await warteFaehigkeit(a.page, 15_000), 'Anna weiß: Ben versteht die Frage').toBe(true);
  expect(await b.page.evaluate(() => (window as any).__p2p.peerSupportsHaveAsk((window as any).__room)),
    'Ben weiß: Anna versteht die Frage').toBe(true);

  // 2) Die Aufgabe geht LIVE hinaus, wie die Tür sie schickt — vorgemerkt mit
  //    Quittungs-Kennung, dann gesendet. Bens Quittung geht verloren.
  await b.page.evaluate(() => { (window as any).__verlierePktAck = 1; });
  await a.page.evaluate(async ({ room, peer }) => {
    const tasks = await import('/src/app/lib/task-invitations.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const msg = { _t: 'task_invite', taskId: 't-da', senderDeviceId: me.deviceId, senderName: 'Anna',
      task: { id: 't-da', title: 'Da' }, members: [], _ob: 'ob-t-da' };
    tasks.addTaskPending(room, { kind: 'task_invite', taskId: 't-da', msg, ackId: 'ob-t-da' } as any);
    // Seit 1825p sendet dieser Weg nur mit Ausweis. Die Nachsende-Tür stellt
    // ihn für genau diesen Aufruf aus; an der Leitung ändert das nichts.
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    await resendFromQueue({ kind: 'task', roomId: room, receipt: 'ob-t-da', unackedBefore: null, via: 'delta' },
      (raum) => (window as any).__p2p.sendTaskInvite(raum, msg));
    void peer;
  }, { room, peer: b.deviceId });
  // Aufbau-Gegenprobe: sie ist bei Ben WIRKLICH angekommen. Ohne sie hieße
  // „nicht noch einmal geschickt" gar nichts.
  await expect.poll(() => b.page.evaluate(() => (window as any).__aufgaben), { timeout: 15_000 }).toContain('t-da');
  // Die Quittung geht erst hinaus, wenn der Handler sein Urteil gesprochen hat
  // (1844, `ackWhenFiled`) — also NACH dem Mitschreiben oben. Einmal gelesen
  // wäre das ein Wettlauf; darum gepollt.
  await expect.poll(() => b.page.evaluate(() => (window as any).__verlierePktAck),
    { message: 'Bens Quittung ist verloren gegangen', timeout: 15_000 }).toBe(0);
  await sleep(500);
  expect(await a.page.evaluate((r) => import('/src/app/lib/task-invitations.ts').then((t) => t.loadTaskPending(r).map((i: any) => i.taskId)), room),
    'Vorbedingung: bei Anna liegt die Aufgabe noch (keine Quittung)').toContain('t-da');

  // Eine zweite Aufgabe, die Ben NIE bekam — liegt nur in Annas Warteschlange.
  await a.page.evaluate(async (room) => {
    const tasks = await import('/src/app/lib/task-invitations.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const msg = { _t: 'task_invite', taskId: 't-fehlt', senderDeviceId: me.deviceId, senderName: 'Anna',
      task: { id: 't-fehlt', title: 'Fehlt' }, members: [], _ob: 'ob-t-fehlt' };
    tasks.addTaskPending(room, { kind: 'task_invite', taskId: 't-fehlt', msg, ackId: 'ob-t-fehlt' } as any);
  }, room);

  // Der ECHTE Aufgaben-Flush — derselbe, den der Hook beim Wiederverbinden ruft.
  const vorher = await rahmenStand(a.page);
  await a.page.evaluate(async (room) => {
    const tasks = await import('/src/app/lib/task-invitations.ts');
    await tasks.flushTaskPendingQueue((window as any).__p2p, room);
  }, room);
  const raus = await rahmenSeit(a.page, vorher);
  const typen = raus.map((r) => r.typ);
  expect(typen, 'Anna hat gefragt').toContain('delivery_have_request');
  // Welche Aufgaben gingen wirklich hinaus? Ben schreibt jede mit.
  await expect.poll(() => b.page.evaluate(() => (window as any).__aufgaben), { timeout: 15_000 }).toContain('t-fehlt');
  const beiBen = await b.page.evaluate(() => (window as any).__aufgaben as string[]);
  expect(beiBen.filter((t) => t === 't-da').length, 'die schon angekommene Aufgabe kam NICHT noch einmal').toBe(1);
  expect(typen.filter((t) => t === 'task_invite').length, 'genau EINE Aufgabe ging hinaus — die fehlende').toBe(1);
  // Und Annas Warteschlange: `t-da` ist über die Antwort geräumt, `t-fehlt`
  // über Bens Quittung, die diesmal ankommt.
  await expect.poll(() => a.page.evaluate((r) => import('/src/app/lib/task-invitations.ts')
    .then((t) => t.loadTaskPending(r).map((i: any) => i.taskId)), room), { timeout: 15_000 }).toEqual([]);

  await a.ctx.close(); await b.ctx.close();
});

test('1816 Leitung: eine Datei, die schon da ist, kostet eine Frage statt der ganzen Datei', async ({ browser }) => {
  // 2×30 s `warteSignal` + 15 s Fähigkeit + 15 s Poll auf den Empfang + 15 s Poll
  // auf die verlorene Quittung + höchstens 5 s Wiederaufnahme-Punkt
  // (`FILE_RESUME_TIMEOUT_MS`) + höchstens 5 s Frage = 115 s, dazu die
  // Übertragung von 1 MiB über die Loopback-Leitung.
  test.setTimeout(150_000);
  const { a, b, room } = await aufbau(browser);
  expect(await warteFaehigkeit(a.page, 15_000)).toBe(true);

  // Eine Datei von 1 MiB (zufällige Bytes — komprimiert sich nicht weg). Anna
  // merkt sie vor, wie die Tür es gegenüber einer quittungsfähigen Gegenseite
  // tut, und schickt sie live. Bens Quittung geht verloren.
  const GROESSE = 1024 * 1024;
  await b.page.evaluate(() => { (window as any).__verliereMsgAck = 1; });
  const aVorDatei = await rahmenStand(a.page);
  await a.page.evaluate(async ({ room, groesse }) => {
    const chats = await import('/src/app/lib/chats.ts');
    const bytes = new Uint8Array(groesse);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(i + 65536, bytes.length)));
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const b64 = btoa(bin);
    await chats.savePendingFile(room, { msgId: 'f-da', fileData: b64, fileName: 'da.jpg', fileMime: 'image/jpeg' });
    await chats.savePendingFile(room, { msgId: 'f-nie', fileData: b64.slice(0, 4000), fileName: 'nie.jpg', fileMime: 'image/jpeg' });
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    // Seit 1825p sendet dieser Weg nur mit Ausweis. Die Nachsende-Tür stellt
    // ihn für genau diesen Aufruf aus; an der Leitung ändert das nichts.
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    await resendFromQueue({ kind: 'file', roomId: room, receipt: 'f-da', unackedBefore: null, via: 'delta' },
      (raum) => (window as any).__p2p.sendFile(raum, blob, 'da.jpg', 'image/jpeg', 'f-da'));
  }, { room, groesse: GROESSE });
  const datei = (await rahmenSeit(a.page, aVorDatei)).filter((r) => r.typ === 'file');
  // Aufbau-Gegenprobe: die Datei ist bei Ben WIRKLICH angekommen, und seine
  // Quittung ist WIRKLICH verlorengegangen.
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('f-da');
  // Die Datei-Quittung kommt NACH dem Mitschreiben: erst das Urteil des
  // Handlers (1844), dann auf `msg_ack` noch der nachgeladene Spiegel-Abgleich
  // (1818, `chatMirrorSpreads`). Einmal gelesen war das ein Wettlauf, den ein
  // kalter Vite-Modulgraph oder ein zweiter Worker verlor; darum gepollt.
  await expect.poll(() => b.page.evaluate(() => (window as any).__verliereMsgAck),
    { message: 'Bens Quittung ist verloren gegangen', timeout: 15_000 }).toBe(0);
  await sleep(500);
  const vorFrage = await a.page.evaluate((r) => import('/src/app/lib/chats.ts')
    .then((c) => c.loadPendingFiles(r)).then((l: any[]) => l.map((f) => f.msgId)), room);
  expect(vorFrage, 'Vorbedingung: bei Anna liegen beide noch (keine Quittung)').toEqual(expect.arrayContaining(['f-da', 'f-nie']));

  // P9 AN DER LEITUNG: Ben leert den Chat, BEVOR gefragt wird. Die Antwort sagt,
  // was die Quittung gesagt hätte — nicht, was Ben danach getan hat.
  await b.page.evaluate(async (room) => {
    const chats = await import('/src/app/lib/chats.ts');
    chats.clearChatLocal(room);
  }, room);

  // Die Frage — dieselbe, die der Text-/Datei-Flush im Hook vor dem Lesen stellt.
  const aVor = await rahmenStand(a.page);
  const bVor = await rahmenStand(b.page);
  const ergebnis = await a.page.evaluate(async (room) => {
    const { askBeforeResend } = await import('/src/app/lib/delivery-ask.ts');
    return askBeforeResend((window as any).__p2p, room);
  }, room);
  expect(ergebnis?.answered, 'Ben hat geantwortet').toBe(true);
  expect(ergebnis?.have, 'die übertragene Datei zählt als quittiert — auch nach dem Leeren des Chats').toBe(1);
  const frage = (await rahmenSeit(a.page, aVor)).filter((r) => r.typ === 'delivery_have_request');
  const antwort = (await rahmenSeit(b.page, bVor)).filter((r) => r.typ === 'delivery_have');
  expect(frage.length, 'genau eine Frage').toBe(1);
  expect(antwort.length, 'genau eine Antwort').toBe(1);
  const warteschlange = await a.page.evaluate((r) => import('/src/app/lib/chats.ts')
    .then((c) => c.loadPendingFiles(r)).then((l: any[]) => l.map((f) => f.msgId)), room);
  expect(warteschlange, 'die übertragene Datei ist geräumt').not.toContain('f-da');
  expect(warteschlange, 'GEGENPROBE: die Datei, die Ben nie bekam, bleibt liegen').toContain('f-nie');

  const frageBytes = frage[0].bytes + antwort[0].bytes;
  const dateiBytes = datei.reduce((s, r) => s + r.bytes, 0);
  console.log(`[1816 Messung] Frage+Antwort: ${frageBytes} Byte in 2 Rahmen · Übertragung derselben 1-MiB-Datei: ${dateiBytes} Byte in ${datei.length} Rahmen`);
  expect(dateiBytes, 'Anker: die Übertragung wurde wirklich gemessen (mehr als die Datei selbst)').toBeGreaterThan(GROESSE);
  expect(frageBytes * 100, 'die Frage kostet weniger als ein Hundertstel der Datei').toBeLessThan(dateiBytes);

  await a.ctx.close(); await b.ctx.close();
});

test('1816 Leitung: wer blockiert ist, bekommt auf die Frage GAR KEINE Antwort', async ({ browser }) => {
  // 2×30 s `warteSignal` + 15 s Fähigkeit + zwei Fragen à höchstens 5 s (die
  // zweite läuft mit Absicht in die Uhr) + 2,5 s Drossel-Frist = 87,5 s.
  test.setTimeout(150_000);
  const { a, b, room } = await aufbau(browser);
  expect(await warteFaehigkeit(a.page, 15_000)).toBe(true);

  // Aufbau-Gegenprobe VOR dem Block: dieselbe Frage bekommt eine Antwort.
  await a.page.evaluate(async (room) => {
    const tasks = await import('/src/app/lib/task-invitations.ts');
    const chats = await import('/src/app/lib/chats.ts');
    tasks.addTaskPending(room, { kind: 'task_invite', taskId: 't-probe', msg: { _t: 'task_invite', taskId: 't-probe' }, ackId: 'ob-probe' } as any);
    chats.savePendingMessage(room, 'm-probe', 'hi');
  }, room);
  const versucheOffen = await b.page.evaluate(() => (window as any).__antwortVersuche as number);
  const offen = await a.page.evaluate(async (room) => {
    const { askBeforeResend } = await import('/src/app/lib/delivery-ask.ts');
    return askBeforeResend((window as any).__p2p, room);
  }, room);
  expect(offen?.answered, 'Gegenprobe: ohne Block antwortet Ben').toBe(true);
  expect(await b.page.evaluate(() => (window as any).__antwortVersuche as number),
    'Gegenprobe: ohne Block erreicht die Frage Bens Antwort-Weg — der Messfühler unten kann sich bewegen').toBeGreaterThan(versucheOffen);
  // Die Antwort-Drossel (höchstens eine Antwort je Raum in 2 s) abwarten. Ohne
  // das verschluckte sie die zweite Frage, und der Messfühler unten sähe einen
  // durchgebrochenen Empfang gar nicht: der Mutant „Block-Riegel im Empfang
  // ausgebaut" blieb so 0/3 grün, nachdem die Drossel dazukam.
  await sleep(2_500);

  // Ben blockiert Anna. Bei Anna liegen eine neue Aufgabe und eine Nachricht.
  // Der Messfühler ist `__antwortVersuche`: er zählt VOR dem Block-Riegel der
  // Antwort. Käme die Frage durch den Empfangs-Riegel, stiege er — auch wenn der
  // zweite Riegel die Antwort dann noch verschluckt. (In der ersten Fassung
  // hing der Fühler an einer Verlaufs-Abfrage, die bei Tür-Kennungen gar nicht
  // lief; der Mutant „Block-Riegel im Empfang ausgebaut" blieb damit grün.)
  await b.page.evaluate((anna) => localStorage.setItem('aregoland_blocked', JSON.stringify([anna])), a.deviceId);
  await a.page.evaluate(async (room) => {
    const tasks = await import('/src/app/lib/task-invitations.ts');
    const chats = await import('/src/app/lib/chats.ts');
    tasks.addTaskPending(room, { kind: 'task_invite', taskId: 't-block', msg: { _t: 'task_invite', taskId: 't-block' }, ackId: 'ob-block' } as any);
    chats.savePendingMessage(room, 'm-block', 'hallo');
  }, room);
  const bVor = await rahmenStand(b.page);
  const versucheVor = await b.page.evaluate(() => (window as any).__antwortVersuche as number);
  const zu = await a.page.evaluate(async (room) => {
    const { askBeforeResend } = await import('/src/app/lib/delivery-ask.ts');
    return askBeforeResend((window as any).__p2p, room);
  }, room);
  expect(zu?.answered, 'keine Antwort an den Blockierten').toBe(false);
  expect(zu && !zu.answered ? zu.why : null, 'die Uhr ist abgelaufen — dasselbe Bild wie ein Gerät, das schweigt').toBe('timeout');
  const bRaus = (await rahmenSeit(b.page, bVor)).map((r) => r.typ);
  expect(bRaus, 'Ben hat nichts zurückgeschickt').not.toContain('delivery_have');
  expect(await b.page.evaluate(() => (window as any).__antwortVersuche as number), 'die Frage hat Bens Antwort-Weg gar nicht erst erreicht').toBe(versucheVor);
  expect(await a.page.evaluate((r) => import('/src/app/lib/task-invitations.ts')
    .then((t) => t.loadTaskPending(r).map((i: any) => i.taskId)), room), 'bei Anna ist nichts geräumt').toContain('t-block');

  await a.ctx.close(); await b.ctx.close();
});
