// Ein Geraet im Kopplungs-Schirm tritt keinem Konto bei, dessen Koppler den
// Kurzcode nicht kennt (Aufgabe 1301, Schritt AB).
//
// DER BEFUND (1301w/1301y). Der erste versiegelte Anker gewann — von jedem, der
// den QR gesehen hatte. Jetzt legt der Koppler einen Kurzcode IN den Anker und
// zeigt ihn nur auf seinem Schirm; das neue Geraet sammelt Anker und laesst nur
// den wirken, dessen Code der Mensch tippt.
//
// WAS DIESER LAUF FESTNAGELT:
//  1. Die Wahl `AnchorInbox.pick` in allen Lagen: leer, nur alte Anker, falscher
//     Code, richtiger Code — und das RENNEN: ein fremder Anker zuerst, der echte
//     danach, der echte wird gewaehlt.
//  2. Kein weicher Uebergang: ein Anker ohne Code wirkt nie, auch nicht neben
//     einem mit Code.
//  3. Ein gefaelschtes `from` raeumt den echten Anker nicht ab.
//  4. Der Deckel haelt, und der Code verlaesst den Sender versiegelt IM Anker
//     (Rundreise ueber die echten `decodeReceivedAccountAnchor`-Regeln).
//
// WAS ER NICHT DECKT: den Schirm selbst (Feld, Hinweis, Anzeige beim Koppler) —
// das misst der Tester am echten Ablauf (1301ac).
//
// MUTANTEN (je einer, gegen diese Datei, 1301ab):
//   M1  erster Anker gewinnt, Code egal                    -> 1b 1c 1d 2a 3a 3b rot
//   M2  Anker ohne Code wirkt neben einem mit Code          -> 3d rot
//   M3  nur alte Anker: Beitritt statt Hinweis              -> 3a 3b rot
//   M4  neuer Anker vom selben `from` ersetzt den alten     -> 4a rot
//   M5  Deckel wirft den juengsten statt den aeltesten raus -> 5b rot
//   M6  beide Laengen-Schranken weg, Praefix reicht         -> 1c 1d rot
//       (nur EINE weg bleibt gruen — `gleich` und die Vor-Pruefung tragen
//       dieselbe Laenge doppelt, das ist gleichwertig, kein Loch)
//   M7  Sender legt keinen Code in den Anker                -> 6c rot
//   M8  Decoder nimmt jeden String als Code                 -> 6f rot
//   M9  Alt-Hinweis nur, solange kein Anker mit Code da ist -> 3e rot
//   G   Umbenennung `gleich` -> `equalConst`                -> gruen
//
// Lauf: npx tsx tests/pairing-code-gate.smoke.mjs

// Buehne fuer die Rundreise (Abschnitt 6) — dieselbe wie in
// child-device-replace-anchor.smoke.mjs: Speicher, Fenster, WebSocket abgefangen.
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
class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(raw) { try { relayed.push(JSON.parse(raw)); } catch { relayed.push(raw); } }
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;
// 1951b: Vor jeder Zustellung fragt der Koppler den Server, ob ein Verwalter
// entscheidet (`requestDeviceHold`). Hier ist es ein Konto ohne — der Server sagt
// `free`. (Der Smoke, der den Halt selbst maß, fiel im Schnitt 2870a69d.)
const echterFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => (String(url) === '/identity/device-hold'
  ? new Response(JSON.stringify({ status: 'free' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  : echterFetch(url, init));

const G = await import('../src/app/lib/pairing-code-gate.ts');
const C = await import('../src/app/auth/crypto.ts');
const D = await import('../src/app/lib/device-pairing.ts');
// 3642o: the code gate runs in the core's cards module (card 2) — wait for it once.
await (await import('../src/app/lib/core/app-core.ts')).whenCards();

let rot = 0; const gefallen = [];
const halt = (n, ok, sagt) => { if (ok) console.log(`  ok   ${n}`); else { rot++; gefallen.push(n); console.error(`  FEHLT ${n}: ${sagt}`); } };

const anker = (from, eudiHash, pairCode) => ({ from, eudiHash, accountSecret: 's-' + eudiHash, guardianIds: [], ackNonce: null, pairCode });

// ── Abschnitt 0: der Code ───────────────────────────────────────────────────
const codes = new Set();
let formOk = true;
for (let i = 0; i < 2000; i++) {
  const c = G.newPairCode();
  codes.add(c);
  if (c.length !== G.PAIR_CODE_LENGTH || [...c].some((ch) => !G.PAIR_CODE_CHARSET.includes(ch))) formOk = false;
}
halt('0a Code hat Laenge und Alphabet', formOk, 'ein Code faellt aus Laenge oder Alphabet — das Feld am Ziel nimmt ihn nicht an');
halt('0b Codes sind zufaellig', codes.size > 1990, `nur ${codes.size} verschiedene aus 2000`);
halt('0c Tippen wird normalisiert', G.normalizePairCode(' ab-c d2 3x9 ') === 'ABCD23', `bekommen ${G.normalizePairCode(' ab-c d2 3x9 ')}`);

// ── Abschnitt 1: die Wahl ───────────────────────────────────────────────────
{
  const box = new G.AnchorInbox();
  halt('1a leer', box.pick('ABCDEF').kind === 'empty', 'ohne Anker gab es eine Wahl');
  box.add(anker('echt', 'H-echt', 'K7M2PQ'));
  halt('1b falscher Code: kein Beitritt', box.pick('K7M2PR').kind === 'no-match', 'ein falscher Code liess beitreten');
  halt('1c zu kurzer Code: kein Beitritt', box.pick('K7M2P').kind === 'no-match', 'ein Anfang des Codes reichte');
  halt('1d leere Eingabe: kein Beitritt', box.pick('').kind === 'no-match', 'eine leere Eingabe liess beitreten');
  const w = box.pick('k7m2pq');
  halt('1e richtiger Code: Beitritt', w.kind === 'match' && w.anchor.eudiHash === 'H-echt', `bekommen ${JSON.stringify(w)}`);
}

// ── Abschnitt 2: das Rennen ─────────────────────────────────────────────────
{
  const box = new G.AnchorInbox();
  box.add(anker('fremd', 'H-fremd', 'ZZZZZZ'));
  box.add(anker('echt', 'H-echt', 'K7M2PQ'));
  const w = box.pick('K7M2PQ');
  halt('2a fremder Anker zuerst, echter gewaehlt', w.kind === 'match' && w.anchor.eudiHash === 'H-echt', `bekommen ${JSON.stringify(w)} — der erste Anker gewinnt wieder`);
  const f = box.pick('ZZZZZZ');
  halt('2b der fremde wirkt nur mit SEINEM Code', f.kind === 'match' && f.anchor.eudiHash === 'H-fremd', 'die Wahl haengt nicht am Code');
}

// ── Abschnitt 3: kein weicher Uebergang ─────────────────────────────────────
{
  const box = new G.AnchorInbox();
  box.add(anker('alt', 'H-alt', null));
  halt('3a nur alter Anker: kein Beitritt', box.pick('ABCDEF').kind === 'only-legacy', 'ein Anker ohne Code wirkte');
  halt('3b nur alter Anker: auch ohne Eingabe nicht', box.pick('').kind === 'only-legacy', 'ein Anker ohne Code wirkte ohne Eingabe');
  halt('3c Hinweis-Lage erkannt', box.hasLegacy && box.onlyLegacy && !box.hasCoded, 'der Schirm saehe den alten Koppler nicht');
  box.add(anker('fremd', 'H-fremd', 'ZZZZZZ'));
  const w = box.pick('ABCDEF');
  halt('3d alter neben codiertem: der alte wirkt nie', w.kind === 'no-match', `bekommen ${JSON.stringify(w)}`);
  halt('3e Hinweis bleibt neben codiertem', box.hasLegacy && box.hasCoded, 'der Alt-Hinweis verschwaende, sobald ein Fremder einen Code schickt');
}

// ── Abschnitt 4: gefaelschtes from ──────────────────────────────────────────
{
  const box = new G.AnchorInbox();
  box.add(anker('echt', 'H-echt', 'K7M2PQ'));
  box.add(anker('echt', 'H-fremd', 'ZZZZZZ'));
  const w = box.pick('K7M2PQ');
  halt('4a gleicher Absender raeumt den echten nicht ab', w.kind === 'match' && w.anchor.eudiHash === 'H-echt', `bekommen ${JSON.stringify(w)}`);
}

// ── Abschnitt 5: der Deckel ─────────────────────────────────────────────────
{
  const box = new G.AnchorInbox();
  for (let i = 0; i < G.MAX_COLLECTED_ANCHORS * 3; i++) box.add(anker('f' + i, 'H' + i, G.newPairCode()));
  halt('5a Deckel haelt', box.size === G.MAX_COLLECTED_ANCHORS, `${box.size} Anker gesammelt`);
  box.add(anker('echt', 'H-echt', 'K7M2PQ'));
  const w = box.pick('K7M2PQ');
  halt('5b der juengste bleibt waehlbar', w.kind === 'match' && w.anchor.eudiHash === 'H-echt', 'ein neu eingetroffener Anker fiel dem Deckel zum Opfer');
  box.clear();
  halt('5c leeren', box.size === 0 && box.pick('K7M2PQ').kind === 'empty', 'Anker blieben nach dem Leeren liegen');
}

// ── Abschnitt 6: der Code reist versiegelt IM Anker ─────────────────────────
{
  const ident = async (name) => {
    const pair = await C.generateIdentityKeyPair();
    const deviceId = await C.deriveDeviceId(pair.publicKey);
    const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
    return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: new Date().toISOString() };
  };
  const aktiv = (i) => localStorage.setItem('aregoland_identity', JSON.stringify(i));
  // Waits for a NEW anchor on the relay, not a fixed 30 ms: under gate load the clock
  // lost (2585). New, because the relay resends each frame at +1.5/4/9 s.
  const alte = new Set();
  const bisLetzter = async () => {
    const frisch = () => relayed.findLast((m) => m?.type === 'device_add_anchor' && !alte.has(m.sealed)) ?? null;
    const bis = Date.now() + 10_000;
    while (!frisch() && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
    const m = frisch();
    if (m) alte.add(m.sealed);
    return m;
  };
  const koppler = await ident('Koppler');
  const ziel = await ident('Neues Geraet');
  const ziel2 = { deviceId: ziel.deviceId, publicKeyJwk: ziel.publicKeyJwk };

  aktiv(koppler);
  localStorage.setItem('aregoland_eudi_hash', 'e'.repeat(64));
  const code = await D.sendAccountAnchorToNewDevice(ziel2);
  const umschlag = await bisLetzter();
  halt('6a Selbst-Koppeln: Sender gibt einen Code zurueck', typeof code === 'string' && code.length === G.PAIR_CODE_LENGTH, `bekommen ${code} — der Schirm haette nichts anzuzeigen`);
  halt('6b der Code steht NICHT im Klartext am Relay', !!umschlag && !JSON.stringify(umschlag).includes(code), 'wer den Relay sieht, kennt den Code');
  aktiv(ziel);
  const offen = await D.decodeReceivedAccountAnchor(umschlag.sealed);
  halt('6c Ziel liest denselben Code aus dem Anker', offen.pairCode === code, `angezeigt ${code}, im Anker ${offen.pairCode}`);

  aktiv(koppler);
  relayed.length = 0;
  const kindCode = await D.sendChildAccountAnchorToNewDevice(ziel2, 'c'.repeat(64), [koppler.deviceId]);
  const kindUmschlag = await bisLetzter();
  aktiv(ziel);
  const kindOffen = await D.decodeReceivedAccountAnchor(kindUmschlag.sealed);
  halt('6d Kind-Ersatzgeraet: derselbe Code wie angezeigt', typeof kindCode === 'string' && kindOffen.pairCode === kindCode, `angezeigt ${kindCode}, im Anker ${kindOffen.pairCode}`);
  halt('6e zwei Kopplungen, zwei Codes', kindCode !== code, 'der Code ist nicht je Kopplung neu');

  // Ein Koppler auf altem Stand und einer mit kaputtem Code: beide kommen als
  // „ohne Code" an — und ein Anker ohne Code wird nie gewaehlt (Abschnitt 3).
  const X = await import('../src/app/lib/cross-owner-crypto.ts');
  for (const [name, feld] of [['alt', undefined], ['zu kurz', 'ABCDE'], ['fremdes Zeichen', 'ABCDE0'], ['klein', 'abcdef']]) {
    const roh = JSON.stringify({ v: 1, eudi_hash: 'a'.repeat(64), account_secret: 'x', ...(feld === undefined ? {} : { pair_code: feld }) });
    const zu = await X.encryptStringForRecipient(ziel.deviceId, ziel.publicKeyJwk, roh);
    const auf = await D.decodeReceivedAccountAnchor(zu);
    halt(`6f Anker ${name}: kein Code`, auf.pairCode === null, `bekommen ${auf.pairCode}`);
  }
}

console.log(rot === 0 ? '\nALLE HALTE GRUEN' : `\n${rot} ROT: ${gefallen.join(', ')}`);
process.exit(rot === 0 ? 0 : 1);
