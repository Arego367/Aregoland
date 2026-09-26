// Ein weiteres Gerät eines Kindes unter 12 bekommt vor dem Ja des Verwalters
// NICHTS vom Konto (1951b, `2 Account Module.md` 2.7.10).
//
// Den Halt am Server misst `signaling-server/child-device-hold.smoke.mjs`. Der
// Server sieht den Konto-Anker aber nie — ob er das neue Gerät erreicht,
// entscheidet allein das sendende Gerät. Genau das misst dieser Lauf, an den
// echten Sende-Funktionen:
//
//  1. Server sagt `pending`: `sendAccountAnchorToNewDevice` wirft
//     `DeviceHeldError`, KEIN `device_add_anchor` geht hinaus; das Ziel ist
//     gemerkt; das neue Gerät bekommt einen versiegelten Hinweis, der nur die
//     Namen der Verwalter trägt — weder Anker noch Konto-Geheimnis.
//  2. Keine Antwort (Netz weg) und eine Fehl-Antwort (500): es wirft, und es
//     geht nichts hinaus (S10).                                   [Gegenprobe]
//  3. Server sagt `approved`: der Anker geht hinaus.             [Gegenprobe]
//  4. Nest-Speicher, `pending`: kein `nest_pair_anchor`, nichts gemerkt.
//  5. Das wartende Gerät: der Hinweis wird nur übernommen, wenn der Server
//     bestätigt, dass es wartet; sagt er später `none`, ist der Hinweis mit den
//     Namen wieder weg.
//
// MUTANTEN (je einer, gegen device-pairing.ts / device-hold.ts):
//   M1  `await requestDeviceHold(target)` in sendAccountAnchorToNewDevice gestrichen -> 1a-1e 2a 2b rot
//   M2  requestDeviceHold wirft bei `pending` nicht                                 -> 1a 1b 4a 4b rot
//   M3  acceptDeviceHoldNotice fragt den Server nicht                                -> 5a 5c rot
//
// Lauf: npx tsx tests/device-hold-sender.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
const lauscher = new Map();
globalThis.addEventListener = (t, fn) => { if (!lauscher.has(t)) lauscher.set(t, new Set()); lauscher.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { lauscher.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of lauscher.get(ev.type) ?? []) fn(ev); return true; };
const relayed = [];
const lines = new Set();
class FakeWebSocket {
  constructor() {
    this.readyState = 0;
    lines.add(this);
    setTimeout(() => { if (this.readyState !== 0) return; this.readyState = 1; this.onopen?.(); }, 0);
  }
  send(raw) { try { relayed.push(JSON.parse(raw)); } catch { relayed.push(raw); } }
  close() { this.readyState = 3; lines.delete(this); }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

// Der Server, wie er für diesen Lauf antwortet.
let holdAnswer = 'pending';
const holdCalls = [];
globalThis.fetch = async (url, init) => {
  if (String(url) === '/identity/device-hold') {
    holdCalls.push(JSON.parse(init.body));
    if (holdAnswer === 'offline') throw new TypeError('Failed to fetch');
    if (holdAnswer === 'broken') return new Response('{}', { status: 500 });
    return new Response(JSON.stringify({ status: holdAnswer }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  throw new TypeError('offline');
};

const C = await import('../src/app/auth/crypto.ts');
const D = await import('../src/app/lib/device-pairing.ts');
const H = await import('../src/app/lib/device-hold.ts');
const N = await import('../src/app/lib/nest-pairing.ts');
const X = await import('../src/app/lib/cross-owner-crypto.ts');

let rot = 0; const gefallen = [];
const halt = (n, ok, sagt) => { if (ok) console.log(`  ok   ${n}`); else { rot++; gefallen.push(n); console.error(`  FEHLT ${n}: ${sagt}`); } };
const settle = () => new Promise((r) => setTimeout(r, 40));
const sent = (type) => relayed.filter((m) => m?.type === type);
// Every section starts with its own sender (2591): relayToInbox resends a
// notice at +1.5/4/9 s over its own line, so an earlier section's resend could
// land in a later section's window. Closing the earlier lines drops those
// resends at relayToInbox's own OPEN check; this section counts only itself.
const neuerAbschnitt = () => {
  for (const ws of [...lines]) ws.close();
  relayed.length = 0;
};
// Waits for a frame on the relay, not a fixed 40 ms: under gate load the clock lost (2585).
const bisGesendet = async (type) => {
  const bis = Date.now() + 10_000;
  while (!sent(type).length && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
};

const ident = async (name) => {
  const pair = await C.generateIdentityKeyPair();
  const deviceId = await C.deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
  return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: new Date().toISOString() };
};

const kind = await ident('Mia');
const papa = await ident('Tom');
const neu = await ident('Neues Geraet');
const ANKER = 'e'.repeat(64);
const GEHEIMNIS_MARKE = 'aregoland_account_secret';
const aktiv = (i, extra = {}) => localStorage.setItem('aregoland_identity', JSON.stringify({ ...i, ...extra }));
aktiv(kind, { is_child: true, guardians: [papa.deviceId] });
localStorage.setItem('aregoland_eudi_hash', ANKER);
localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: papa.deviceId, displayName: 'Papa Tom' }]));
const ziel = { deviceId: neu.deviceId, publicKeyJwk: neu.publicKeyJwk };

// ── 1: pending ──────────────────────────────────────────────────────────────
{
  holdAnswer = 'pending';
  neuerAbschnitt();
  let fehler = null;
  try { await D.sendAccountAnchorToNewDevice(ziel); } catch (e) { fehler = e; }
  await bisGesendet('device_hold_notice');
  // Fixed wait on purpose: absence check (1b) — no anchor may follow the notice in this window.
  await settle();
  halt('1a pending wirft DeviceHeldError', fehler instanceof H.DeviceHeldError, `bekommen ${fehler}`);
  halt('1b kein Anker geht hinaus', sent('device_add_anchor').length === 0, `${sent('device_add_anchor').length} Anker-Rahmen`);
  halt('1c die Frage ging an den Server, vom Kind-Gerät, für das Ziel',
    holdCalls.some((c) => c.action === 'request' && c.device_id === kind.deviceId && c.new_device_id === neu.deviceId && c.signature),
    JSON.stringify(holdCalls));
  halt('1d das Ziel ist gemerkt', H.loadSentDeviceHolds().some((h) => h.target.deviceId === neu.deviceId), 'nicht gemerkt');
  const hinweis = sent('device_hold_notice')[0];
  halt('1e das neue Gerät bekommt einen Hinweis', !!hinweis && typeof hinweis.sealed === 'string', 'kein Hinweis');
  if (hinweis) {
    const klar = await X.decryptStringFromSender(neu.privateKeyJwk, neu.deviceId, hinweis.sealed);
    const obj = JSON.parse(klar);
    halt('1f der Hinweis trägt den Namen, nicht die Kennung', obj.guardian_names?.[0] === 'Papa Tom' && !klar.includes(papa.deviceId), klar);
    const geheimnis = localStorage.getItem(GEHEIMNIS_MARKE);
    halt('1g kein Anker und kein Konto-Geheimnis im Hinweis', !klar.includes(ANKER) && (!geheimnis || !klar.includes(geheimnis)), klar);
    halt('1h der Hinweis ist versiegelt', !hinweis.sealed.includes('Papa Tom'), 'Klartext im Rahmen');
  }
}

// ── 1i: mein Spitzname für den Verwalter bleibt hier (1727al) ───────────────
// Der scharfe Fall braucht BEIDES: meinen lokalen Spitznamen UND den Namen im
// Kontaktspeicher — mit nur einem von beiden misst er die Reihenfolge nicht
// (0.1.60). Der Hinweis geht hinaus, also die Sende-Kaskade (0.84).
// Mutant: `accountGuardianShareableNames()` im Hinweis durch `accountGuardianNames()` ersetzt -> 1i rot.
{
  localStorage.setItem('aregoland_contact_notes', JSON.stringify({ [papa.deviceId]: { nickname: 'Bärchen-Papa' } }));
  holdAnswer = 'pending';
  neuerAbschnitt();
  try { await D.sendAccountAnchorToNewDevice(ziel); } catch { /* erwartet: DeviceHeldError */ }
  await bisGesendet('device_hold_notice');
  const hinweis = sent('device_hold_notice')[0];
  const klar = hinweis ? await X.decryptStringFromSender(neu.privateKeyJwk, neu.deviceId, hinweis.sealed) : '';
  halt('1i der Hinweis trägt den Kontakt-Namen, nie meinen Spitznamen',
    !!hinweis && JSON.parse(klar).guardian_names?.[0] === 'Papa Tom' && !klar.includes('Bärchen-Papa'), klar || 'kein Hinweis');
  halt('1j Gegenprobe: angezeigt wird hier weiter mein Spitzname',
    H.accountGuardianNames()[0] === 'Bärchen-Papa', JSON.stringify(H.accountGuardianNames()));
  localStorage.removeItem('aregoland_contact_notes');
}

// ── 2: keine Antwort ────────────────────────────────────────────────────────
for (const [nr, antwort] of [['2a', 'offline'], ['2b', 'broken']]) {
  holdAnswer = antwort;
  neuerAbschnitt();
  let fehler = null;
  try { await D.sendAccountAnchorToNewDevice(ziel); } catch (e) { fehler = e; }
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await settle();
  halt(`${nr} ${antwort}: es wirft und nichts geht hinaus`, !!fehler && relayed.length === 0, `Fehler ${fehler}, ${relayed.length} Rahmen`);
}

// ── 3: approved ─────────────────────────────────────────────────────────────
{
  holdAnswer = 'approved';
  neuerAbschnitt();
  let code = null;
  try { code = await D.sendAccountAnchorToNewDevice(ziel); } catch (e) { code = null; }
  await bisGesendet('device_add_anchor');
  halt('3a nach dem Ja geht der Anker hinaus', !!code && sent('device_add_anchor').length > 0, `Code ${code}, ${sent('device_add_anchor').length} Anker`);
}

// ── 4: Nest ─────────────────────────────────────────────────────────────────
{
  holdAnswer = 'pending';
  neuerAbschnitt();
  store.delete('aregoland_device_holds_sent');
  const nest = await ident('Nest');
  let fehler = null;
  try { await N.sendNestPairAnchor({ deviceId: nest.deviceId, publicKeyJwk: nest.publicKeyJwk }, 'CODEAA'); } catch (e) { fehler = e; }
  // Fixed wait on purpose: absence check — no Nest anchor may go out in this window.
  await settle();
  halt('4a Nest pending wirft DeviceHeldError', fehler instanceof H.DeviceHeldError, `bekommen ${fehler}`);
  halt('4b kein Nest-Anker geht hinaus', sent('nest_pair_anchor').length === 0 && relayed.length === 0, `${relayed.length} Rahmen`);
  halt('4c ein Nest wird nicht gemerkt', H.loadSentDeviceHolds().length === 0, 'gemerkt');
}

// ── 5: das wartende Gerät ───────────────────────────────────────────────────
{
  const sealed = await X.encryptStringForRecipient(neu.deviceId, neu.publicKeyJwk, JSON.stringify({ v: 1, guardian_names: ['Papa Tom'] }));
  aktiv(neu);
  store.delete('aregoland_device_hold_waiting');

  holdAnswer = 'none';
  await H.acceptDeviceHoldNotice(sealed);
  halt('5a ohne Bestätigung des Servers bleibt der Hinweis draußen', H.loadDeviceHoldWaiting() === null, 'übernommen');

  holdAnswer = 'pending';
  holdCalls.length = 0;
  await H.acceptDeviceHoldNotice(sealed);
  const w = H.loadDeviceHoldWaiting();
  halt('5b bestätigt: der Hinweis steht mit Namen', w?.guardianNames?.[0] === 'Papa Tom' && w.approved === false, JSON.stringify(w));
  halt('5c gefragt hat das Gerät selbst, mit seinem Namen',
    holdCalls.some((c) => c.action === 'status' && c.device_id === neu.deviceId && c.new_device_id === neu.deviceId && typeof c.device_name === 'string'),
    JSON.stringify(holdCalls));

  holdAnswer = 'approved';
  await H.refreshOwnDeviceHold();
  halt('5d freigegeben: der Hinweis sagt es', H.loadDeviceHoldWaiting()?.approved === true, JSON.stringify(H.loadDeviceHoldWaiting()));

  holdAnswer = 'none';
  const s = await H.refreshOwnDeviceHold();
  halt('5e nicht freigegeben: die Namen sind vom Gerät', s === 'none' && H.loadDeviceHoldWaiting() === null && !String(localStorage.getItem('aregoland_device_hold_waiting') ?? '').includes('Papa'),
    String(localStorage.getItem('aregoland_device_hold_waiting')));
}

if (rot) {
  console.error(`✗ device-hold-sender: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`);
  process.exit(1);
}
console.log('\nALLE HALTE GRUEN');
