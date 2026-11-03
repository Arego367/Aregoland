import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { webcrypto } from 'node:crypto';

// 2002 — Die vier Verwalter-Zweige durch ws.onmessage, im echten Browser.
//
// Gemessen in 1859b: child_profile_sync, child_profile_self_edit,
// contact_reverse und der AL-ID-Wechsel sind am Server und auf Modul-Ebene
// gruen, aber kein Pruefstand fuehrt sie durch ws.onmessage -> Riegel -> Zweig.
// Genau das tut dieser Lauf: zwei echte Browser-Kontexte, ein echter
// Signaling-Server, eine echte Verwalter-Verknuepfung ueber /child-link, und
// danach dieselben Wege in beide Richtungen -- der echte und der des Fremden
// auf dem rohen Relay.

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const PORT = String(24000 + (process.pid % 3000));
const DB = `/tmp/vz-${process.pid}.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;
const WS_URL = `${WS_BASE}/ws-signal`;
const HTTP_BASE = `http://127.0.0.1:${PORT}`;

const { subtle } = webcrypto as unknown as { subtle: SubtleCrypto };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let server: ChildProcess;
const serverOut: string[] = [];

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (b) => serverOut.push(String(b)));
  server.stderr?.on('data', (b) => serverOut.push(String(b)));
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${HTTP_BASE}/api/health`)).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error(`signaling server not ready on ${PORT}\n${serverOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
});

// Jeder relative Signaling-Aufruf der App geht an UNSEREN Server, nicht an vite.
//
// Ein URL-PRAEDIKAT, kein Glob. Das Glob mit Stern-Stern-Schraegstrich vor
// "contact-request" hat hier den Start der App zerlegt: der dynamische Import
// von /src/main-app.tsx kam als 404 zurueck und die App montierte nie. Ein
// Praedikat sagt genau, welche Pfade unsere sind, und kann nicht daran vorbei.
const SIGNALING_PREFIXES = [
  '/identity/', '/child-link', '/api/', '/push/', '/version', '/sym-pairing/',
  '/contact-request', '/eudi/', '/spaces/', '/whoami',
  '/fsk/', '/child-settings', '/child-profile', '/child-unlink',
];
const isSignalingPath = (p: string) =>
  !p.startsWith('/src/') && !p.startsWith('/@') && !p.startsWith('/node_modules/')
  && SIGNALING_PREFIXES.some((pre) => p === pre || p.startsWith(pre));

type Device = {
  ctx: BrowserContext; page: Page; label: string;
  deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey;
  priv: CryptoKey;
};

async function makeDevice(browser: Browser, label: string, baseURL: string): Promise<Device> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        const u = typeof url === 'string' && url.includes('/ws-signal') ? `${wsBase}/ws-signal` : url;
        super(u as string, protocols);
      }
    };
  }, WS_BASE);
  await ctx.route((u) => isSignalingPath(u.pathname), async (route) => {
    const u = new URL(route.request().url());
    try {
      const resp = await route.fetch({ url: `${HTTP_BASE}${u.pathname}${u.search}` });
      await route.fulfill({ response: resp });
    } catch { await route.abort(); }
  });
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  if (process.env.VZ_VERBOSE) {
    page.on('console', (m) => console.log(`      (${label}) [${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => console.log(`      (${label}) [pageerror] ${e.message}`));
  }
  await page.goto(baseURL);
  const id = await page.evaluate(async (name) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const i = await createIdentity(name);
    // 3412a: the start waits for the privacy consent before the identity goes
    // into the app — no WS login, no /whoami before it. A device of this rig
    // has given it, as a person past the welcome screen has (3900av).
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    return { deviceId: i.deviceId, publicKeyJwk: i.publicKeyJwk, privateKeyJwk: i.privateKeyJwk };
  }, label);
  const priv = await subtle.importKey('jwk', id.privateKeyJwk as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  await page.reload();
  return { ctx, page, label, ...id, priv } as Device;
}

/** Die Inbox-Leitung der App steht. */
async function waitOnline(d: Device): Promise<void> {
  await expect.poll(() => d.page.evaluate(() => {
    const ws = (window as any).__aregolandWs as WebSocket | null;
    return ws ? ws.readyState : -1;
  }), { timeout: 30_000, message: `${d.label}: inbox socket` }).toBe(1);
}

/**
 * Die Leitung kappen und auf die neue warten. Noetig, weil der Server die
 * Rollen-Felder der Sitzung (is_child, guardians) beim `auth` aus seiner
 * Datenbank liest -- eine Leitung von VOR der Verknuepfung kennt sie nicht.
 */
async function reconnect(d: Device): Promise<void> {
  await d.page.evaluate(() => {
    const ws = (window as any).__aregolandWs as WebSocket | null;
    if (ws) ws.close();
  });
  await sleep(300);
  await waitOnline(d);
  await sleep(1200);
}

/**
 * Ein stiller Mithoerer an der Leitung der App -- er ERSETZT ws.onmessage nicht,
 * er haengt sich daneben. Damit laesst sich beweisen, dass der Relay wirklich
 * offen ist: eine tote Leitung darf nicht als geschlossene Tuer durchgehen.
 */
async function armRelayWatch(d: Device): Promise<void> {
  await d.page.evaluate(() => {
    const w = window as any;
    w.__vzSeen = [];
    w.__aregolandWs.addEventListener('message', (e: MessageEvent) => {
      try { w.__vzSeen.push(String(e.data)); } catch {}
    });
  });
}

/** Die rohen Rahmen dieses Typs, die ohne Beglaubigung ankamen. */
async function relayed(d: Device, type: string): Promise<number> {
  return d.page.evaluate((t) => {
    const seen: string[] = (window as any).__vzSeen ?? [];
    return seen.filter((f) => {
      if (/,"srv":"[0-9a-f]{64}"\}$/.test(f)) return false;
      try { return JSON.parse(f).type === t; } catch { return false; }
    }).length;
  }, type);
}

async function sign(priv: CryptoKey, data: string): Promise<string> {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

async function post(path: string, body: unknown): Promise<{ status: number; json: any }> {
  const r = await fetch(`${HTTP_BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

/** Das Kind-Verknuepfungs-Ticket (1357): sechs Zufallsbytes als Hex. */
function makeLinkTicket(): string {
  const b = new Uint8Array(6);
  webcrypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Eine rohe Leitung ohne jede Anmeldung -- der Fremde auf dem Relay. */
class RawLine {
  ws!: WebSocket;
  async open(): Promise<this> {
    this.ws = new WebSocket(WS_URL);
    await new Promise<void>((res, rej) => {
      this.ws.addEventListener('open', () => res(), { once: true });
      this.ws.addEventListener('error', () => rej(new Error('raw ws error')), { once: true });
    });
    return this;
  }
  join(roomId: string) { this.ws.send(JSON.stringify({ type: 'join', roomId })); }
  send(obj: unknown) { this.ws.send(JSON.stringify(obj)); }
  close() { try { this.ws.close(); } catch {} }
}

type Check = { name: string; ok: boolean; detail?: string };

test('Verwalter-Zweige durch ws.onmessage -> Riegel -> Zweig', async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail = '') => {
    checks.push({ name, ok, detail });
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` -- ${detail}`}`);
  };

  const guardian = await makeDevice(browser, 'guardian', baseURL!);
  const child = await makeDevice(browser, 'child', baseURL!);
  const stranger = await makeDevice(browser, 'stranger', baseURL!);
  await waitOnline(guardian);
  await waitOnline(child);
  await waitOnline(stranger);
  console.log(`  guardian ${guardian.deviceId}`);
  console.log(`  child    ${child.deviceId}`);
  console.log(`  stranger ${stranger.deviceId}`);

  // Der Verwalter ist ein BESTAETIGTES Konto -- ohne das entscheidet er fuer
  // niemanden (denyIfGuardianUnconfirmed im Server). Gesetzt wird die Stufe auf
  // dem Weg, den die App dafuer hat; in der Entwicklungsphase waehlt jeder
  // selbst, und ein Konto ohne Verwalter darf das auch.
  const adult = await guardian.page.evaluate(async () => {
    const { setOwnFskLevel } = await import('/src/app/lib/fsk-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    return setOwnFskLevel(loadIdentity()!, 18);
  });
  check('S0 the guardian is a confirmed adult account', (adult as any)?.ok === true, JSON.stringify(adult));
  await reconnect(guardian);

  // ── Aufbau: der Verwalter kennt sein Kind, das Kind hat den Verwalter bezeugt.
  // Beides ist der lokale Stand, den die Verknuepfung in der Oberflaeche
  // hinterlaesst; ohne ihn verwirft die App die Verknuepfung selbst (834/1301e),
  // und der Riegel kaeme nie an die Reihe.
  await guardian.page.evaluate(async (c) => {
    const { saveLinkedChildrenFromServer } = await import('/src/app/lib/guardian-children.ts');
    saveLinkedChildrenFromServer([{ child_id: c.id, display_name: 'Lini', fsk_stufe: 0 }]);
  }, { id: child.deviceId });
  await child.page.evaluate(async (g) => {
    const { addGuardianAnchor } = await import('/src/app/lib/guardian-anchors.ts');
    addGuardianAnchor(g);
  }, guardian.deviceId);

  // ── Die echte Verknuepfung: POST /child-link mit beiden Unterschriften.
  const ticket = makeLinkTicket();
  const childTs = new Date().toISOString();
  const guardianTs = new Date().toISOString();
  const link = await post('/child-link', {
    child_id: child.deviceId,
    parent_id: guardian.deviceId,
    child_public_key_jwk: child.publicKeyJwk,
    signature: await sign(child.priv, child.deviceId + 'child_link' + guardian.deviceId + childTs + '.' + ticket),
    timestamp: childTs,
    link_ticket: ticket,
    guardian_signature: await sign(guardian.priv,
      guardian.deviceId + 'child_link_confirm' + child.deviceId + childTs + guardianTs),
    guardian_timestamp: guardianTs,
    guardian_public_key_jwk: guardian.publicKeyJwk,
  });
  check('S1 /child-link established the guardian pair', link.status === 200, `status ${link.status} ${JSON.stringify(link.json)}`);

  // Der `child_linked`-Push des Servers laeuft jetzt bei BEIDEN durch den
  // echten Zweig: das Kind wird zum Kind-Konto, der Verwalter schickt seine
  // Karte ueber die eigene, nachgewiesene Leitung (contact_reverse).
  await sleep(4000);

  const childIsChild = await child.page.evaluate(() => {
    const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    return { is_child: id.is_child === true, guardians: id.guardians ?? [] };
  });
  check('S2 the child account carries its guardian locally',
    childIsChild.is_child && childIsChild.guardians.includes(guardian.deviceId),
    JSON.stringify(childIsChild));

  // ── A  contact_reverse: die Verwalter-Karte kommt beim Kind an.
  const contactsOf = (d: Device) => d.page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'); } catch { return []; }
  });
  await expect.poll(async () => (await contactsOf(child)).some((c: any) => c.deviceId === guardian.deviceId),
    { timeout: 30_000, message: 'contact_reverse at the child' }).toBe(true);
  const childSideOfGuardian = () => child.page.evaluate(async (gid) => {
    const { isContactVerwalterApproved } = await import('/src/app/lib/child-lock.ts');
    const { loadPersistedChats } = await import('/src/app/lib/chats.ts');
    const contacts = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    const c = contacts.find((x: any) => x.deviceId === gid) ?? null;
    return {
      key: c?.publicKeyJwk?.x ?? null,
      approved: isContactVerwalterApproved(gid),
      chat: loadPersistedChats().some((ch: any) => ch.id === gid),
    };
  }, guardian.deviceId);
  const aState = await childSideOfGuardian();
  check('A1 contact_reverse: the guardian arrives at the child as an approved family contact',
    aState.key === (guardian.publicKeyJwk as any).x && aState.approved && aState.chat,
    JSON.stringify(aState));

  // Beide Leitungen neu aufbauen: die Sitzung des Kindes traegt is_child und
  // seine Verwalter erst ab dem `auth` NACH der Verknuepfung.
  await reconnect(child);
  await reconnect(guardian);

  // ── B  child_profile_sync: der Verwalter setzt das Kind-Profil.
  const profileAt = new Date().toISOString();
  const bSent = await guardian.page.evaluate(async (arg) => {
    const { encryptGuardianSettingPayload } = await import('/src/app/lib/guardian-settings-crypto.ts');
    const { sendChildProfileDelivery } = await import('/src/app/lib/guardian-delivery-outbox.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const cipher = await encryptGuardianSettingPayload(arg.childId, arg.childKey,
      JSON.stringify({ firstName: 'Lini', lastName: 'Echt', updatedAt: arg.at }));
    sendChildProfileDelivery({ childId: arg.childId, from: me.deviceId, encryptedProfile: cipher, updatedAt: arg.at });
    return cipher;
  }, { childId: child.deviceId, childKey: child.publicKeyJwk, at: profileAt });

  const childProfile = () => child.page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('aregoland_profile') ?? '{}'); } catch { return {}; }
  });
  await expect.poll(async () => (await childProfile()).firstName,
    { timeout: 30_000, message: 'child_profile_sync at the child' }).toBe('Lini');
  check('B1 child_profile_sync: the guardian profile arrives at the child', true);

  // ── C  child_profile_self_edit: das Kind meldet seinen Spitznamen.
  // 2941cl: der Klartext-Rahmen an den Server ist weg; das Kind schickt seine
  // eigene Änderung verschlossen über `guardian_relay` (`sendChildProfileEditLive`),
  // und der Verwalter glaubt den Spitznamen nur, wenn er „Spitzname selbst
  // ändern" erlaubt hat (2943 D3, am Server gefragt). Beides auf dem Weg der App.
  const allowed = await guardian.page.evaluate(async (cid) => {
    const { postChildSwitches } = await import('/src/app/lib/child-switches-send.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const r = await postChildSwitches(loadIdentity()!, cid, { nickname_self_edit: true });
    return r.status;
  }, child.deviceId);
  check('C0 the guardian allows the nickname self-edit', allowed === 200, `status ${allowed}`);
  const cSent = await child.page.evaluate(async () => {
    const { sendChildProfileEditLive } = await import('/src/app/lib/guardian-relay-outbox.ts');
    return sendChildProfileEditLive('Kiwi');
  });
  check('C0b the child sends its own edit sealed to every guardian device', cSent === true, String(cSent));
  const childProfileAtGuardian = () => guardian.page.evaluate((cid) => {
    try {
      const all = JSON.parse(localStorage.getItem('aregoland_child_profiles') ?? '{}');
      return all[cid] ?? null;
    } catch { return null; }
  }, child.deviceId);
  await expect.poll(async () => (await childProfileAtGuardian())?.nickname,
    { timeout: 30_000, message: 'child_profile_self_edit at the guardian' }).toBe('Kiwi');
  check('C1 child_profile_self_edit: the nickname arrives at the guardian', true);

  // ── ANGRIFF: derselbe Zustand, dieselbe Sitzung, ein Fremder auf dem rohen
  // Relay. Jede geschlossene Tuer steht neben einer offenen im selben Lauf.
  await armRelayWatch(child);
  await armRelayWatch(guardian);
  // EINE rohe Leitung JE Ziel-Raum. Mit einer einzigen Leitung und zwei `join`
  // kam nur beim zuletzt betretenen Raum etwas an -- drei der vier Angriffe
  // waren dann gruen, ohne dass das Opfer je etwas empfangen haette.
  const rawChild = await new RawLine().open();
  rawChild.join(`inbox:${child.deviceId}`);
  const rawGuardian = await new RawLine().open();
  rawGuardian.join(`inbox:${guardian.deviceId}`);
  await sleep(400);

  // D  contact_reverse an den ERWACHSENEN. Der Fremde traegt eine ECHTE,
  //    selbst-zertifizierende Identitaet -- die ID-zu-Schluessel-Bindung (454r)
  //    haelt ihn also nicht auf; der Riegel ist die einzige Tuer.
  const strangerCard = await stranger.page.evaluate(async () => {
    const { createSharePayload, encodePayload } = await import('/src/app/auth/share.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    return encodePayload(createSharePayload(loadIdentity()!, 24 * 60 * 60 * 1000));
  });
  rawGuardian.send({ type: 'contact_reverse', payload: strangerCard, family: true });
  await sleep(2500);
  const gContacts = await contactsOf(guardian);
  // 2943 (step C): `contact_reverse` is a type only the server builds — the
  // server drops a client's raw frame of it, so it never reaches the victim
  // (the browser's bolt is the second door, as for G0). D1 stays the proof.
  check('D0 the server does not relay this type from a client -- nothing reaches the adult',
    (await relayed(guardian, 'contact_reverse')) === 0);
  check('D1 relay: a stranger with a real identity leaves no contact at the adult',
    !gContacts.some((c: any) => c.deviceId === stranger.deviceId),
    JSON.stringify(gContacts.map((c: any) => c.deviceId)));

  // D2 die offene Tuer daneben: die ECHTE Karte des Kindes auf demselben Weg
  //    -- ueber die nachgewiesene Leitung des Kindes an den Server.
  await child.page.evaluate(async (gid) => {
    const { createSharePayload, encodePayload } = await import('/src/app/auth/share.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const payload = encodePayload(createSharePayload(loadIdentity()!, 24 * 60 * 60 * 1000));
    (window as any).__aregolandWs.send(JSON.stringify({ type: 'contact_reverse', target_id: gid, payload }));
  }, guardian.deviceId);
  await expect.poll(async () => (await contactsOf(guardian)).some((c: any) => c.deviceId === child.deviceId),
    { timeout: 20_000, message: 'real contact_reverse at the guardian' }).toBe(true);
  check('D2 the same door is open for the real child card', true);

  // E  contact_reverse an das KIND, mit der ECHTEN Verwalter-Karte. Alles
  //    ausser der Beglaubigung ist echt: Familien-Flag, eingetragener Verwalter,
  //    selbst-zertifizierender Schluessel, frische Nonce. Damit misst der
  //    Versuch den Riegel und nichts davor.
  await child.page.evaluate(async (gid) => {
    const { unmarkVerwalterApproved } = await import('/src/app/lib/child-lock.ts');
    const contacts = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    localStorage.setItem('aregoland_contacts', JSON.stringify(contacts.filter((c: any) => c.deviceId !== gid)));
    const chats = JSON.parse(localStorage.getItem('aregoland_chats') ?? '[]');
    localStorage.setItem('aregoland_chats', JSON.stringify(chats.filter((c: any) => c.id !== gid)));
    unmarkVerwalterApproved(gid);
  }, guardian.deviceId);
  const clearedState = await childSideOfGuardian();
  check('E0 the child really starts this round without the guardian',
    !clearedState.key && !clearedState.approved && !clearedState.chat, JSON.stringify(clearedState));
  const guardianCard = await guardian.page.evaluate(async () => {
    const { createSharePayload, encodePayload } = await import('/src/app/auth/share.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    return encodePayload(createSharePayload(loadIdentity()!, 24 * 60 * 60 * 1000));
  });
  rawChild.send({ type: 'contact_reverse', payload: guardianCard, family: true });
  await sleep(2500);
  check('E0b the server does not relay this type from a client -- nothing reaches the child',
    (await relayed(child, 'contact_reverse')) === 0);
  const afterRelay = await childSideOfGuardian();
  check('E1 relay: even the real guardian card is not taken without attestation',
    !afterRelay.key && !afterRelay.approved && !afterRelay.chat, JSON.stringify(afterRelay));

  // E2 offene Tuer: derselbe Rahmen ueber die nachgewiesene Leitung des
  //    Verwalters an den Server -- der baut ihn und beglaubigt ihn.
  await guardian.page.evaluate(async (cid) => {
    const { createSharePayload, encodePayload } = await import('/src/app/auth/share.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const payload = encodePayload(createSharePayload(loadIdentity()!, 24 * 60 * 60 * 1000));
    (window as any).__aregolandWs.send(JSON.stringify({ type: 'contact_reverse', target_id: cid, payload }));
  }, child.deviceId);
  await expect.poll(async () => (await childSideOfGuardian()).approved,
    { timeout: 20_000, message: 'real guardian contact_reverse at the child' }).toBe(true);
  const afterReal = await childSideOfGuardian();
  check('E2 the same door is open for the attested guardian card',
    afterReal.key === (guardian.publicKeyJwk as any).x && afterReal.approved && afterReal.chat,
    JSON.stringify(afterReal));

  // F  child_profile_sync ueber den Relay. Das Profil ist FUER DAS KIND
  //    verschluesselt (vom Verwalter-Geraet selbst) -- die Entschluesselung
  //    haelt den Rahmen also nicht auf.
  const fakeCipher = await guardian.page.evaluate(async (arg) => {
    const { encryptGuardianSettingPayload } = await import('/src/app/lib/guardian-settings-crypto.ts');
    return encryptGuardianSettingPayload(arg.childId, arg.childKey,
      JSON.stringify({ firstName: 'Relay', lastName: 'Fremd', updatedAt: new Date().toISOString() }));
  }, { childId: child.deviceId, childKey: child.publicKeyJwk });
  rawChild.send({ type: 'child_profile_sync', child_id: child.deviceId, from: guardian.deviceId, encrypted_profile: fakeCipher });
  await sleep(2500);
  check('F0 the relay is open: the child really received the unattested profile frame',
    (await relayed(child, 'child_profile_sync')) >= 1);
  check('F1 relay: a readable child profile does not reach the child profile',
    (await childProfile()).firstName === 'Lini', JSON.stringify(await childProfile()));

  // F2 offene Tuer: derselbe Inhalt ueber den echten Weg.
  const at2 = new Date().toISOString();
  await guardian.page.evaluate(async (arg) => {
    const { encryptGuardianSettingPayload } = await import('/src/app/lib/guardian-settings-crypto.ts');
    const { sendChildProfileDelivery } = await import('/src/app/lib/guardian-delivery-outbox.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const cipher = await encryptGuardianSettingPayload(arg.childId, arg.childKey,
      JSON.stringify({ firstName: 'Zweit', lastName: 'Echt', updatedAt: arg.at }));
    sendChildProfileDelivery({ childId: arg.childId, from: me.deviceId, encryptedProfile: cipher, updatedAt: arg.at });
  }, { childId: child.deviceId, childKey: child.publicKeyJwk, at: at2 });
  await expect.poll(async () => (await childProfile()).firstName,
    { timeout: 20_000, message: 'second real child_profile_sync' }).toBe('Zweit');
  check('F2 the same door is open for the attested profile', true);

  // G  child_profile_self_edit ueber den Relay -- mit der ECHTEN Kind-Kennung,
  //    damit isMyChild beim Verwalter nicht vorher zuschlaegt.
  // Gemessen wird, ob das WORT des Fremden ankommt -- nicht, ob der Eintrag
  // still steht. Er steht nicht still: das Kind meldet seinen Profil-Stand
  // unterschrieben an seine Verwalter zurueck (child-guardian-state.ts), und
  // dieser Rueckweg laeuft waehrend des Angriffs weiter. Ein Vergleich auf
  // Gleichheit haette darum den echten Weg fuer den Angriff gehalten.
  rawGuardian.send({ type: 'child_profile_self_edit', child_id: child.deviceId, profile: { nickname: 'Relay' }, fsk_stufe: 0 });
  await sleep(2500);
  // Hier ist die Tuer eine Etage TIEFER zu, und das ist eine Messung, keine
  // Ausrede: der Server faengt `child_profile_self_edit` an seinem eigenen Zweig
  // ab (server.js: ohne nachgewiesene Kind-Sitzung ein blankes `return`) und
  // laesst ihn gar nicht erst in den blinden Relay fallen. Der Rahmen erreicht
  // das Opfer also NIE -- der Riegel im Browser ist fuer diesen Typ der zweite
  // Riegel, nicht der erste. Belegt ist das durch die Zeile daneben: derselbe
  // Aufbau reicht `contact_reverse` und `child_profile_sync` sehr wohl durch.
  check('G0 the server does not relay this type at all -- nothing reaches the guardian',
    (await relayed(guardian, 'child_profile_self_edit')) === 0);
  const gAfter = JSON.stringify(await childProfileAtGuardian());
  check('G1 so no word of the stranger stands at the guardian',
    !gAfter.includes('Relay'), gAfter);

  // G2 offene Tuer: derselbe Rahmen aus der nachgewiesenen Kind-Sitzung.
  // (2941cl: sealed through `guardian_relay`, as in C.)
  await child.page.evaluate(async () => {
    const { sendChildProfileEditLive } = await import('/src/app/lib/guardian-relay-outbox.ts');
    return sendChildProfileEditLive('Kiwi2');
  });
  await expect.poll(async () => (await childProfileAtGuardian())?.nickname,
    { timeout: 20_000, message: 'second real self-edit' }).toBe('Kiwi2');
  check('G2 the same door is open for the attested self-edit', true);

  rawChild.close();
  rawGuardian.close();

  // ── H  Der AL-ID-Wechsel des Kindes: ab 12 ohne Hinweis, die Kind-Liste des
  //    Verwalters zieht ihn nach (3023).
  //    Zuletzt, weil er beim Kind Stufe 12 braucht -- und ab 12 aendert nur noch
  //    das Kind selbst sein Profil (987), was Zweig B oben ausschliessen wuerde.
  // 2990: Die 12 setzt das KIND selbst — der Verwalter setzt nur 0 oder 6, und
  // ab 12 schaltet ein betreutes Kind selbst frei (der Platz des EUDI-
  // Nachweises). Gefahren wird darum der echte Weg der Stufen-Wahl, dieselbe
  // Funktion, die FskLevelChoice ruft.
  const fskSet = await child.page.evaluate(async () => {
    const { setOwnFskLevel } = await import('/src/app/lib/fsk-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    return setOwnFskLevel(loadIdentity()!, 12);
  });
  check('H-1 the child unlocked level 12 itself on the real path',
    (fskSet as any)?.ok === true, JSON.stringify(fskSet));
  await sleep(1500);
  await reconnect(child);
  // Die AL-ID entsteht nicht beim Anmelden, sondern beim Nachfragen mit
  // Eigentuemer-Nachweis -- genau das tut die App, wenn der Mensch sein Profil
  // oeffnet (ProfileScreen, buildWhoamiUrl). Ohne diesen Schritt hat das Konto
  // nichts zu wechseln, und der Wechsel antwortet ehrlich mit `no_al_id`.
  const alIdBefore = await child.page.evaluate(async () => {
    const { buildWhoamiUrl, loadIdentity, saveAlId } = await import('/src/app/auth/identity.ts');
    const r = await fetch(await buildWhoamiUrl(loadIdentity()!));
    const j = await r.json().catch(() => null);
    if (j?.al_id) saveAlId(j.al_id);
    return j?.al_id ?? null;
  });
  check('H0 the child has an AL-ID to change', !!alIdBefore, String(alIdBefore));
  // Die rohe Antwort mitlesen: der Client faltet 403 und 404 beide auf
  // `no_al_id` zusammen, und dann steht im Befund ein Grund, den der Server nie
  // genannt hat.
  const alRaw = await child.page.evaluate(async () => {
    const { signAlIdChange, loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const { signature, timestamp } = await signAlIdChange(me);
    const r = await fetch('/identity/change-al-id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: me.deviceId, signature, timestamp, public_key_jwk: me.publicKeyJwk }),
    });
    return { status: r.status, body: await r.text() };
  });
  const alIdRes: any = alRaw.status === 200 ? { ok: true, alId: JSON.parse(alRaw.body).al_id } : { ok: false };
  check('H1 the child really changed its AL-ID', alIdRes.ok === true, JSON.stringify(alRaw));
  if (alIdRes.ok) {
    const neu = alIdRes.alId as string;
    // 3023 (Aras 3022 Q27): from 12 no notice about the child goes to a
    // guardian — not even the one about its new AL-ID (and the change itself
    // needs 12). The guardian's child list takes the new AL-ID at its next login.
    await sleep(3000);
    const told = await guardian.page.getByText(new RegExp(`AL-ID ${neu}`)).count();
    check('H2 from 12 the guardian is not told about the child\'s new AL-ID', told === 0, `${told} notices`);
    await reconnect(guardian);
    await expect.poll(() => guardian.page.evaluate((cid) => {
      try {
        const rows = JSON.parse(localStorage.getItem('aregoland_linked_children') ?? '[]');
        return rows.find((r: any) => r.childId === cid)?.alId ?? null;
      } catch { return null; }
    }, child.deviceId), { timeout: 20_000, message: 'the new AL-ID in the guardian\'s child list' }).toBe(neu);
    check('H3 the guardian\'s child list carries the new AL-ID after its next login', true);
  }

  await guardian.ctx.close();
  await child.ctx.close();
  await stranger.ctx.close();

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n  ${checks.length - failed.length} ok, ${failed.length} failed`);
  expect(failed.map((f) => `${f.name} -- ${f.detail}`)).toEqual([]);
});
