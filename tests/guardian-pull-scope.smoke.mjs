// Der Kind-holt-ab-Weg schickt nur dorthin, wohin es ohnehin sollte
// (Aufgabe 1301, Schritt W).
//
// DIE FRAGE. `child_pull_contact_revokes` und `child_pull_guardian_settings`
// kommen ueber den offenen Inbox-Relay — jeder kann sie schicken, mit frei
// gewaehlter `child_id`. Beide Zweige tragen keinen Absender-Nachweis. In 1301s
// stand dazu „fuer eine fremde Kennung liegt dort vermutlich nichts", und das
// ist keine Einordnung. Dieser Lauf misst es.
//
// WAS GEMESSEN WIRD, gegen die ECHTEN Funktionen (`flushGuardianDeliveries`,
// `flushPendingContactRevokes`) mit einem mitschreibenden WebSocket:
//
//  1. Eine FREMDE Kennung loest keinen einzigen Versand aus.
//  2. Die Kennung eines echten Kindes loest nur Versand an DIESES Kind aus, und
//     nur mit Paketen, die ohnehin fuer dieses Kind bestimmt waren.
//  3. Der Fall, den ein Angreifer probieren wuerde: `child_id: ""`. Der Zweig
//     prueft nur `typeof === 'string'`, und `flush…("")` faellt in den
//     Kein-Filter-Zweig — es werden ALLE Kinder bedient. Zugesichert wird darum
//     die Eigenschaft, auf die es ankommt: jedes Paket geht an genau das Kind,
//     fuer das es gehalten wird, und an sonst niemanden. Mehr als ein erneuter
//     Versand an die Richtigen ist damit nicht zu erreichen.
//
// WARUM DAS `none` TRAEGT UND KEIN RIEGEL NOETIG IST: nichts aus dem Rahmen
// wird geglaubt ausser der Auswahl, WESSEN Pakete neu geschickt werden, und die
// Pakete gehen ueber `inbox:<Kind>` — seit 1315 hoert dort nur zu, wer die
// Kennung nachgewiesen hat. Der Absender der Aufforderung erfaehrt nichts.
//
// UND DIE GEGENRICHTUNG (1301f): genau diesen Weg braucht die eigene App — ein
// Kind holt so seine gehaltenen Zustellungen ab. Abschnitt 2 ist darum nicht
// nur die Angriffs-, sondern auch die Funktions-Probe: fuer das echte Kind MUSS
// etwas hinausgehen.
//
// Lauf: npx tsx tests/guardian-pull-scope.smoke.mjs

let speicher = {};
globalThis.localStorage = {
  getItem: (k) => (k in speicher ? speicher[k] : null),
  setItem: (k, v) => { speicher[k] = String(v); },
  removeItem: (k) => { delete speicher[k]; },
  clear: () => { speicher = {}; },
};
globalThis.location = { protocol: 'https:', host: 'test.invalid', hostname: 'test.invalid', origin: 'https://test.invalid', href: 'https://test.invalid/' };
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;

// Mitschreibender WebSocket: merkt sich pro Leitung den beigetretenen Raum und
// die gesendeten Rahmen.
const leitungen = [];
class FakeWs {
  static OPEN = 1;
  constructor(url) {
    this.url = url; this.readyState = 1; this.raum = null; this.gesendet = [];
    leitungen.push(this);
    setTimeout(() => this.onopen && this.onopen(), 0);
  }
  send(text) {
    const m = JSON.parse(text);
    if (m.type === 'join') this.raum = m.roomId; else this.gesendet.push(m);
  }
  close() {}
}
globalThis.WebSocket = FakeWs;
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

const { flushGuardianDeliveries, GUARDIAN_DELIVERY_KEY } = await import('../src/app/lib/guardian-delivery-outbox.ts');
const { flushPendingContactRevokes, PENDING_CONTACT_REVOKES_KEY } = await import('../src/app/lib/contact-grants.ts');

let rot = 0; const gefallen = [];
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++; gefallen.push(name); console.error(`  FEHLT ${name}: ${sagt}`);
}

const KIND_A = 'AC-KI-ND-AA-01', KIND_B = 'AC-KI-ND-BB-02', FREMD = 'AC-FR-EM-DE-99';
const paar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const VERWALTER = {
  deviceId: 'AC-VE-RW-AL-01', keyType: 'jwk',
  privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
};

function buehne() {
  speicher = {};
  localStorage.setItem('aregoland_identity', JSON.stringify(VERWALTER));
  // 3356c: a kind without a signature of its own — an unsigned SETTING is
  // stale since then and is rebuilt instead of resent; the pull's scope is
  // the same for every kind.
  localStorage.setItem(GUARDIAN_DELIVERY_KEY, JSON.stringify([
    { childId: KIND_A, key: 'audit:stub', message: { type: 'guardian_audit_note', child_id: KIND_A, marke: 'fuer-A' }, createdAt: Date.now() },
    { childId: KIND_B, key: 'audit:stub', message: { type: 'guardian_audit_note', child_id: KIND_B, marke: 'fuer-B' }, createdAt: Date.now() },
  ]));
  localStorage.setItem(PENDING_CONTACT_REVOKES_KEY, JSON.stringify([
    { childId: KIND_A, contactId: 'AC-KO-NT-AK-01', createdAt: Date.now() },
    { childId: KIND_B, contactId: 'AC-KO-NT-AK-02', createdAt: Date.now() },
  ]));
  leitungen.length = 0;
}
// Wohin ging was? Liefert [{raum, pakete:[…]}] je Leitung.
// Auf den Versand WARTEN statt eine feste Zeit (2467by): unter der Last des
// Riegels (sechs Läufe nebeneinander) reichten 30 ms nicht — der Lauf war von
// Hand dreimal grün und im Riegel an 0a rot.
// Waits until `erwartet` lines carry a packet (limit 10 s), not only the first
// one plus a fixed 30 ms: under gate load the second child's send lost (2585).
async function versand(erwartet) {
  const mitPaket = () => leitungen.filter((l) => l.gesendet.length > 0).length;
  const bis = Date.now() + 10_000;
  while (mitPaket() < erwartet && Date.now() < bis) await warte(10);
  // Fixed wait on purpose: absence check — no further send may arrive in this window.
  await warte(erwartet === 0 ? 2000 : 30);
  return leitungen.map((l) => ({ raum: l.raum, pakete: l.gesendet }));
}
const nurAn = (v, kind) => v.length > 0 && v.every((x) => x.raum === `inbox:${kind}` && x.pakete.every((p) => (p.child_id ?? p.childId) === kind));

// ── Abschnitt 0: Die Buehne steht ───────────────────────────────────────────
// Ohne Anker waeren 1a/2a trivial gruen: kaeme gar nichts heraus, weil der
// WebSocket-Stub nicht greift, hiesse „fremde Kennung sendet nichts" gar nichts.
buehne(); await flushGuardianDeliveries(KIND_A);
const v0 = await versand(1);
// Der Anker fragt NUR, ob ueberhaupt ein Versand zu sehen ist — nicht wohin.
// Das Wohin messen 1b/1c; stuende es auch hier, stuerben Mutanten am Anker
// statt an ihrem eigenen Halt, und die Halte dahinter blieben unbelegt
// (gemessen: der erste Anlauf prueffte hier „genau eine Leitung nach A", und
// zwei Mutanten starben an 0a).
halt('0a der Stub sieht einen echten Versand', v0.length >= 1 && v0.some((x) => x.pakete.length >= 1),
  `erwartet mindestens einen Versand, gesehen ${JSON.stringify(v0)} — ohne ihn misst kein Halt darunter etwas`);

// ── Abschnitt 1: gehaltene Zustellungen ─────────────────────────────────────
buehne(); await flushGuardianDeliveries(FREMD);
const v1 = await versand(0);
halt('1a fremde Kennung: keine Zustellung', v1.length === 0, `eine fremde Kennung loeste ${v1.length} Versand aus: ${JSON.stringify(v1)}`);

buehne(); await flushGuardianDeliveries(KIND_A);
const v1b = await versand(1);
halt('1b echtes Kind: nur an dieses Kind', nurAn(v1b, KIND_A), `gesehen ${JSON.stringify(v1b)}`);

buehne(); await flushGuardianDeliveries('');
const v1c = await versand(2);
const allesRichtig1 = v1c.length === 2 && v1c.every((x) => x.pakete.every((p) => `inbox:${p.child_id}` === x.raum));
halt('1c leere Kennung: jedes Paket nur an sein eigenes Kind', allesRichtig1,
  `bei child_id "" ging etwas an ein Kind, fuer das es nicht bestimmt war: ${JSON.stringify(v1c)}`);

// ── Abschnitt 2: vorgemerkte Kontakt-Widerrufe ──────────────────────────────
buehne(); await flushPendingContactRevokes(FREMD);
const v2 = await versand(0);
halt('2a fremde Kennung: kein Widerruf', v2.length === 0, `eine fremde Kennung loeste ${v2.length} Versand aus`);

buehne(); await flushPendingContactRevokes(KIND_A);
const v2b = await versand(1);
halt('2b echtes Kind: nur an dieses Kind', v2b.length === 1 && v2b[0].raum === `inbox:${KIND_A}`,
  `gesehen ${JSON.stringify(v2b.map((x) => x.raum))} — die eigene App braucht genau diesen Versand (1301f)`);

buehne(); await flushPendingContactRevokes('');
const v2c = await versand(2);
const raeume2 = v2c.map((x) => x.raum).sort();
halt('2c leere Kennung: nur an die eigenen Kinder', JSON.stringify(raeume2) === JSON.stringify([`inbox:${KIND_A}`, `inbox:${KIND_B}`]),
  `bei child_id "" gingen Widerrufe an: ${JSON.stringify(raeume2)}`);

console.log();
if (rot) { console.error(`✗ guardian-pull-scope: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`); process.exit(1); }
console.log('✓ guardian-pull-scope: eine Aufforderung von aussen schickt nur, was ohnehin fuer genau dieses Kind bestimmt war.');
process.exit(0);
