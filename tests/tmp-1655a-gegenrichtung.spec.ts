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
