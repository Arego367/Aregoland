/**
 * Was ein Foto und ein Text am Datenkanal WIRKLICH kosten (Deckblatt 1835).
 *
 * Zwei echte Browser-Kontexte (= zwei Geräte) mit echten Identitäten über einen
 * ECHTEN Signaling-Server und echtes WebRTC, auf der geprüften Signal-Linie.
 * Gezählt wird an der Stelle, an der die Bytes den Browser verlassen:
 *
 *  - ein Messfühler an `RTCDataChannel.prototype.send` (Zeichenketten in UTF-8
 *    gezählt — so gehen sie über die Leitung), und daneben
 *  - der Browser-eigene Zähler `getStats()` → `data-channel.bytesSent`.
 *
 * Die zwei Zähler sind unabhängig voneinander; sie müssen übereinstimmen.
 *
 * GEGENPROBE: ein Aufbau, der sicher eine bekannte Zahl Bytes überträgt — 100 000
 * rohe Bytes direkt auf denselben Kanal. Beide Zähler müssen genau 100 000 mehr
 * zeigen. Ohne sie hieße eine kleine Zahl unten auch „der Fühler zählt nicht".
 *
 * Harness aus `tests/delivery-ask-wire.spec.ts` (eigene DB, WS-Shim, STUN-only),
 * übernommen, nicht neu erfunden (**A13**).
 *
 * Laeuft als:  npx playwright test tests/wire-envelope.spec.ts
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
const DB = `/tmp/aregoland-1835wire-${process.pid}.db`;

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
  // Der Messfühler am Datenkanal: jedes `send` auf dem Chat-Kanal, in Bytes.
  await ctx.addInitScript(() => {
    const w = window as any;
    w.__wire = { frames: 0, bytes: 0, binary: 0 };
    const orig = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: any) {
      if (this.label === 'chat') {
        let bytes: number;
        if (typeof data === 'string') bytes = new TextEncoder().encode(data).length;
        else if (data instanceof Blob) bytes = data.size;
        else bytes = data.byteLength;
        w.__wire.frames++;
        w.__wire.bytes += bytes;
        if (typeof data !== 'string') w.__wire.binary++;
      }
      return orig.call(this, data);
    } as typeof orig;
  });
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/wire-1835-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/wire-1835-blank');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/**
 * `alt: true` spielt ein Gerät aus der Zeit vor dem schlanken Umschlag: seine
 * Vorstellung sagt ihn nicht an. So ein Gerät läse einen Binär-Rahmen nicht und
 * würde ihn still verwerfen — es darf also keinen bekommen.
 */
async function verdrahte(g: Geraet, peerId: string, room: string, alt = false): Promise<void> {
  await g.page.evaluate(async ({ peerId, room, alt }) => {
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
    // `__schweigtId`: die Vorstellung geht gar nicht hinaus — das Fenster nach
    // einem Wiederverbinden, in dem die Gegenseite sich noch nicht neu vorgestellt hat.
    w.__schweigtId = false;
    const origRelay = (p2p as any).encryptForRelay.bind(p2p);
    (p2p as any).encryptForRelay = (c: unknown, text: string, typ?: string) => {
      if (typ === 'id' && w.__schweigtId) throw new Error('Test: diese Vorstellung bleibt aus');
      if (typ === 'id' && alt) {
        // Genau die Felder, die eine Vorstellung vor dem schlanken Umschlag trug
        // (Stand vor Deckblatt 1835). Eine Positivliste statt „das neue Feld
        // löschen": benennt jemand das neue Feld um, bleibt dieses Gerät alt.
        const ALT = ['deviceId', 'displayName', 'publicKeyJwk', 'signalCapable', 'signalBundle',
          'mlsKeyPackages', 'mlsKeyPackage', 'deliveryCapable', 'haveCapable'];
        const o = JSON.parse(text);
        text = JSON.stringify(Object.fromEntries(Object.entries(o).filter(([k]) => ALT.includes(k))));
      }
      return origRelay(c, text, typ);
    };
    // Empfangenes mitschreiben — bei einer Datei ihr SHA-256, damit „kam an"
    // auch „kam unverändert an" heißt.
    w.__empfangen = [] as Array<{ id: string; text: string; size: number; sha: string }>;
    p2p.onMessage(async (_r: string, msg: any) => {
      const eintrag = { id: msg.senderMsgId ?? '', text: msg.text ?? '', size: 0, sha: '' };
      if (msg.fileBlob) {
        void msg.fileBlob.arrayBuffer().then((buf: ArrayBuffer) => crypto.subtle.digest('SHA-256', buf))
          .then((h: ArrayBuffer) => {
            eintrag.sha = Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
            eintrag.size = msg.fileBlob.size;
            w.__empfangen.push(eintrag);
          });
      } else {
        w.__empfangen.push(eintrag);
      }
      // 1844/2013: filed through the real history store — only the store's yes carries a receipt.
      { const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts'); const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`; return receiptFromWrite(saveHistory(_r, [...loadHistory(_r), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id); }
    });
    w.__p2p = p2p;
    w.__room = room;
    p2p.connect(room);
  }, { peerId, room, alt });
}

async function warteSignal(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__room) === 'signal')) return true;
    await sleep(150);
  }
  return false;
}

/** Die Vorstellung der Gegenseite ist da — sie trägt jede Fähigkeit auf einmal. */
async function warteVorstellung(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.peerSupportsHaveAsk((window as any).__room))) return true;
    await sleep(150);
  }
  return false;
}

type Stand = { frames: number; bytes: number; binary: number; statsBytes: number; statsMessages: number };

/** Beide Zähler auf einmal ablesen. */
async function stand(page: Page): Promise<Stand> {
  return page.evaluate(async () => {
    const w = window as any;
    const pc: RTCPeerConnection = w.__p2p.conns.get(w.__room).pc;
    let statsBytes = -1;
    let statsMessages = -1;
    (await pc.getStats()).forEach((s: any) => {
      if (s.type === 'data-channel' && s.label === 'chat') { statsBytes = s.bytesSent; statsMessages = s.messagesSent; }
    });
    return { ...w.__wire, statsBytes, statsMessages };
  });
}

/** Wartet, bis der Browser-Zähler den Fühler eingeholt hat (er läuft beim Puffern nach). */
async function standRuhig(page: Page, vorher: Stand): Promise<Stand> {
  const end = Date.now() + 10_000;
  let s = await stand(page);
  while (Date.now() < end && s.statsBytes - vorher.statsBytes !== s.bytes - vorher.bytes) {
    await sleep(100);
    s = await stand(page);
  }
  return s;
}

async function aufbau(browser: Browser, benAlt = false) {
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room, benAlt);
  expect(await warteSignal(a.page, 30_000), 'Anna: geprüfte Leitung steht').toBe(true);
  expect(await warteSignal(b.page, 30_000), 'Ben: geprüfte Leitung steht').toBe(true);
  expect(await warteVorstellung(a.page, 15_000), 'Anna kennt Bens Vorstellung').toBe(true);
  expect(await warteVorstellung(b.page, 15_000), 'Ben kennt Annas Vorstellung').toBe(true);
  return { a, b, room };
}

const FOTO = 1024 * 1024;
const TEXT = 1000;
const TEXT_INHALT = 'Hallo Ben, wie geht es dir heute? Wir sehen uns morgen im Park. '.repeat(20).slice(0, TEXT);

async function messe(a: Geraet, b: Geraet, room: string) {
  // GEGENPROBE: 100 000 bekannte Bytes, roh auf denselben Kanal.
  const g0 = await stand(a.page);
  await a.page.evaluate(() => {
    const w = window as any;
    w.__p2p.conns.get(w.__room).channel.send(new Uint8Array(100_000));
  });
  const g1 = await standRuhig(a.page, g0);

  // Text bekannter Länge — Fließtext mit Leerzeichen. Eine lange Kette
  // gleicher Buchstaben wäre selbst gültiges Base64 und würde als Bytes
  // getragen; gemessen wäre dann kein Text.
  const t0 = await stand(a.page);
  await a.page.evaluate(async ({ room, text }) => {
    // Seit 1825p sendet dieser Weg nur mit Ausweis. Die Nachsende-Tür stellt
    // ihn für genau diesen Aufruf aus; an der Leitung ändert das nichts.
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    await resendFromQueue({ kind: 'message', roomId: room, receipt: 'm-1835', unackedBefore: null, via: 'delta' },
      (raum) => (window as any).__p2p.send(raum, text, 'm-1835'));
  }, { room, text: TEXT_INHALT });
  await expect.poll(() => b.page.evaluate(() => (window as any).__empfangen.find((e: any) => e.id === 'm-1835')?.text ?? ''),
    { timeout: 15_000 }).toBe(TEXT_INHALT);
  const t1 = await standRuhig(a.page, t0);

  // Foto bekannter Größe — zufällige Bytes, sie komprimieren sich nicht weg.
  const f0 = await stand(a.page);
  const gesendetSha = await a.page.evaluate(async ({ room, groesse }) => {
    const bytes = new Uint8Array(groesse);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(i + 65536, bytes.length)));
    const h = await crypto.subtle.digest('SHA-256', bytes);
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    // Seit 1825p sendet dieser Weg nur mit Ausweis. Die Nachsende-Tür stellt
    // ihn für genau diesen Aufruf aus; an der Leitung ändert das nichts.
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    await resendFromQueue({ kind: 'file', roomId: room, receipt: 'f-1835', unackedBefore: null, via: 'delta' },
      (raum) => (window as any).__p2p.sendFile(raum, blob, 'foto.jpg', 'image/jpeg', 'f-1835'));
    return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
  }, { room, groesse: FOTO });
  await expect.poll(() => b.page.evaluate(() => (window as any).__empfangen.find((e: any) => e.id === 'f-1835')?.size ?? 0),
    { timeout: 30_000 }).toBe(FOTO);
  const empfangenSha = await b.page.evaluate(() => (window as any).__empfangen.find((e: any) => e.id === 'f-1835')?.sha ?? '');
  const f1 = await standRuhig(a.page, f0);

  const d = (x: Stand, y: Stand) => ({
    frames: y.frames - x.frames, bytes: y.bytes - x.bytes, binary: y.binary - x.binary,
    statsBytes: y.statsBytes - x.statsBytes, statsMessages: y.statsMessages - x.statsMessages,
  });
  return { gegenprobe: d(g0, g1), text: d(t0, t1), foto: d(f0, f1), gesendetSha, empfangenSha };
}

/** Gemeinsame Anker: beide Zähler stimmen, und der Inhalt kam unverändert an. */
function pruefeMessung(m: Awaited<ReturnType<typeof messe>>) {
  expect(m.gegenprobe.bytes, 'Gegenprobe: der Fühler zählt 100 000 rohe Bytes als 100 000').toBe(100_000);
  expect(m.gegenprobe.statsBytes, 'Gegenprobe: der Browser-Zähler auch').toBe(100_000);
  expect(m.text.statsBytes, 'Fühler und Browser-Zähler stimmen beim Text überein').toBe(m.text.bytes);
  expect(m.foto.statsBytes, 'Fühler und Browser-Zähler stimmen beim Foto überein').toBe(m.foto.bytes);
  expect(m.gesendetSha.length, 'Anker: der Absender hat eine Prüfsumme').toBe(64);
  expect(m.empfangenSha, 'das Foto kam Byte für Byte unverändert an').toBe(m.gesendetSha);
  // Gleich viele Stücke wie vorher: gestückelt wird unverändert, nur schlanker verpackt.
  expect(m.foto.frames, '1 Kopf + 100 Stücke').toBe(101);
}

test('1835 Leitung: ein Foto kostet auf der Leitung ungefähr das Foto', async ({ browser }) => {
  // 2×30 s `warteSignal` + 2×15 s Vorstellung + 3×10 s `standRuhig` + 15 s Text
  // + 30 s Foto = 165 s, dazu die Übertragung über die Loopback-Leitung.
  test.setTimeout(200_000);
  const { a, b, room } = await aufbau(browser);
  const m = await messe(a, b, room);
  console.log(`[1835 Messung] Gegenprobe: ${JSON.stringify(m.gegenprobe)}`);
  console.log(`[1835 Messung] Text ${TEXT} Zeichen: ${JSON.stringify(m.text)} → Faktor ${(m.text.bytes / TEXT).toFixed(3)}`);
  console.log(`[1835 Messung] Foto ${FOTO} Byte: ${JSON.stringify(m.foto)} → Faktor ${(m.foto.bytes / FOTO).toFixed(3)}`);
  pruefeMessung(m);

  expect(m.foto.binary, 'jedes Stück ging als Binär-Rahmen').toBe(101);
  expect(m.text.binary, 'der Text ging als Binär-Rahmen').toBe(1);
  expect(m.foto.bytes, 'Anker: zufällige Bytes werden nicht kleiner').toBeGreaterThan(FOTO);
  expect(m.foto.bytes, 'das Foto kostet höchstens 5 % mehr als das Foto').toBeLessThanOrEqual(FOTO * 1.05);
  expect(m.text.bytes, 'Anker: der Text wird nicht kleiner').toBeGreaterThan(TEXT);
  expect(m.text.bytes, 'der Text kostet höchstens 250 Byte mehr als der Text').toBeLessThanOrEqual(TEXT + 250);

  await a.ctx.close(); await b.ctx.close();
});

test('1835 Leitung: ein Gerät, das den Umschlag nicht ansagt, bekommt das alte Format', async ({ browser }) => {
  // Budget wie oben, dazu ein Text in die Gegenrichtung (15 s).
  test.setTimeout(220_000);
  const { a, b, room } = await aufbau(browser, true);
  const m = await messe(a, b, room);
  console.log(`[1835 Messung, altes Gerät] Text: ${JSON.stringify(m.text)} · Foto: ${JSON.stringify(m.foto)} → Faktor ${(m.foto.bytes / FOTO).toFixed(3)}`);
  pruefeMessung(m);

  expect(m.text.binary + m.foto.binary, 'an Ben ging KEIN einziger Binär-Rahmen').toBe(0);
  expect(m.text.frames, 'der Text ging trotzdem hinaus').toBe(1);

  // Die Gegenrichtung: Ben (neue Fassung) sieht Annas Ansage und schickt ihr den
  // schlanken Umschlag — Anna liest ihn, das alte Format liest Ben weiter.
  const b0 = await stand(b.page);
  await b.page.evaluate(async (room) => {
    // Seit 1825p sendet dieser Weg nur mit Ausweis. Die Nachsende-Tür stellt
    // ihn für genau diesen Aufruf aus; an der Leitung ändert das nichts.
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    await resendFromQueue({ kind: 'message', roomId: room, receipt: 'm-ben', unackedBefore: null, via: 'delta' },
      (raum) => (window as any).__p2p.send(raum, 'Hallo Anna, alles gut bei mir.', 'm-ben'));
  }, room);
  await expect.poll(() => a.page.evaluate(() => (window as any).__empfangen.find((e: any) => e.id === 'm-ben')?.text ?? ''),
    { timeout: 15_000 }).toBe('Hallo Anna, alles gut bei mir.');
  const b1 = await stand(b.page);
  expect(b1.binary - b0.binary, 'Ben schickt Anna den schlanken Umschlag').toBe(1);

  await a.ctx.close(); await b.ctx.close();
});

test('1835 Leitung: nach einem Abriss gilt die alte Ansage nicht mehr', async ({ browser }) => {
  // 2×30 s `warteSignal` + 2×15 s Vorstellung + 15 s Text + 30 s Wiederaufbau
  // + 15 s Text = 150 s.
  test.setTimeout(190_000);
  const { a, b, room } = await aufbau(browser);
  const sende = async (text: string, id: string) => {
    const s0 = await stand(a.page);
    await a.page.evaluate(async ({ room, text, id }) => {
      // Seit 1825p mit Ausweis — die Nachsende-Tür stellt ihn für diesen Aufruf aus.
      const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
      await resendFromQueue({ kind: 'message', roomId: room, receipt: id, unackedBefore: null, via: 'delta' },
        (raum) => (window as any).__p2p.send(raum, text, id));
    }, { room, text, id });
    await expect.poll(() => b.page.evaluate((id) => (window as any).__empfangen.find((e: any) => e.id === id)?.text ?? '', id),
      { timeout: 15_000 }).toBe(text);
    const s1 = await stand(a.page);
    return { frames: s1.frames - s0.frames, binary: s1.binary - s0.binary };
  };

  // Aufbau-Gegenprobe: vor dem Abriss geht der schlanke Umschlag hinaus.
  const vorher = await sende('Vor dem Abriss.', 'm-vor');
  expect(vorher.binary, 'vor dem Abriss: Binär-Rahmen').toBe(1);

  // Ben stellt sich nach dem Wiederverbinden nicht vor (vielleicht fährt er
  // inzwischen eine ältere Fassung). Annas Kanal reißt, die Leitung heilt sich.
  await b.page.evaluate(() => { (window as any).__schweigtId = true; });
  await a.page.evaluate(() => {
    const w = window as any;
    w.__p2p.conns.get(w.__room).channel.close();
  });
  await expect.poll(() => a.page.evaluate(() => {
    const w = window as any;
    return w.__p2p.isConnected(w.__room) && w.__p2p.conns.get(w.__room).channel?.readyState === 'open';
  }), { timeout: 30_000 }).toBe(true);
  expect(await b.page.evaluate(() => (window as any).__p2p.peerSupportsHaveAsk((window as any).__room)),
    'Anker: Ben hat Annas neue Vorstellung, Anna hat keine von Ben').toBe(true);
  expect(await a.page.evaluate(() => (window as any).__p2p.peerSupportsHaveAsk((window as any).__room)),
    'Anker: Anna hat nach dem Abriss wirklich keine Vorstellung von Ben').toBe(false);

  const nachher = await sende('Nach dem Abriss.', 'm-nach');
  expect(nachher.frames, 'der Text ging hinaus').toBe(1);
  expect(nachher.binary, 'ohne neue Vorstellung: altes Format').toBe(0);

  await a.ctx.close(); await b.ctx.close();
});
