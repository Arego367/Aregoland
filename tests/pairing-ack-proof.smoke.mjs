// Die Kopplungs-Bestaetigung traegt einen Beweis, den nur das echte Zielgeraet
// fuehren kann (Aufgabe 1301, Schritt U).
//
// DER BEFUND (1301r). `device_add_anchor_ack` und `nest_pair_anchor_ack` kommen
// ueber den offenen Relay; bis hierher reichte die ERWARTETE Kennung in `from`,
// um dem Menschen „Kopplung geklappt" zu melden. Das Loch war eng (Kennung des
// gerade gekoppelten Geraets UND 20 s bzw. 120 s Fenster), aber eine falsche
// Erfolgsmeldung ist P16.
//
// DER BAU. Das koppelnde Geraet legt `ack_nonce` IN den versiegelten Anker; nur
// das Ziel kann ihn oeffnen und schickt HMAC(nonce, domain|koppler|ziel) zurueck.
//
// FESTGENAGELT (1301aq), seit der Beweis im eingebauten Buendel der zuletzt
// veroeffentlichten Releases gemessen ist: nur noch ein Beweis zu einer hier
// gemerkten Zahl meldet Erfolg.
//
// WAS DIESER LAUF FESTNAGELT:
//  1. Das Urteil `judgeAck`: echter Beweis → annehmen; falscher, fremde Zahl,
//     anderer Koppler, andere Domaene, FEHLENDER Beweis, UNBEKANNTE Zahl →
//     verwerfen. Dazu der zweite Versuch an dasselbe Ziel (beide Zahlen gelten)
//     und der Deckel `MAX_NONCES_PER_TARGET`.
//  2. App und Nest-Knoten rechnen DENSELBEN Wert. Der Knoten ist Node-Code in
//     `daemon/`, die App TypeScript im Browser; weichen sie ab, verwirft die App
//     jede echte Nest-Bestaetigung — und meldet eine gelungene Kopplung als
//     gescheitert.
//  3. Die ECHTEN Warter (`waitForAccountAnchorAck`, `waitForNestPairAck`):
//     nur ein echter Beweis meldet Erfolg.
//  4. (1989m) Die BESTAETIGTE Kopplung schreibt das neue Geraet in die EIGENE
//     Konto-Liste, aus dem selbst gescannten Schluessel — und nur sie: ohne
//     gueltigen Beweis wird nichts eingetragen, und eine Kennung, die nicht der
//     Fingerabdruck ihres Schluessels ist, kommt gar nicht erst hinein. Daran
//     haengt, ob ein Vermittler die Zahl in der Kind→Verwalter-Quittung
//     kleinrechnen kann (Deckblatt 1989, Card 4.38).
//
// MUTANTEN (1301aq, je einer, jeder an SEINEM Halt):
//   fehlender Beweis → annehmen                  -> 1a 3c 3f rot
//   unbekannte Zahl → annehmen                   -> 1g rot
//   nur die juengste Zahl geprueft               -> 1h rot
//   kein Deckel je Ziel                          -> 1j rot
//   Vergleich immer wahr                         -> 1c rot (und weitere)
//   HMAC-Schluessel ohne die Zahl                -> 1d rot
//   Koppler nicht mitgebunden                    -> 1e rot
//   Umbenennung des Urteils samt Aufrufern       -> gruen
//   (1989m) kein Koppel-Eintrag                   -> 3g rot
//   (1989m) Eintrag VOR dem Urteil                -> 3h rot
//   (1989m) Eintrag an der Selbst-Zertifizierung
//           vorbei                                -> 3i rot
//
// WAS ER NICHT DECKT: dass die Gegenseite den Beweis wirklich MITSCHICKT
// (OnboardingScreen, ShowThisDeviceCodePanel, der Nest-Daemon). Das misst der
// Tester am echten Ablauf.
//
// Lauf: npx tsx tests/pairing-ack-proof.smoke.mjs

let speicher = {};
globalThis.localStorage = { getItem: (k) => (k in speicher ? speicher[k] : null), setItem: (k, v) => { speicher[k] = String(v); }, removeItem: (k) => { delete speicher[k]; }, clear: () => { speicher = {}; } };
const fenster = new EventTarget();
globalThis.window = fenster;
globalThis.addEventListener = fenster.addEventListener.bind(fenster);
globalThis.removeEventListener = fenster.removeEventListener.bind(fenster);
globalThis.dispatchEvent = fenster.dispatchEvent.bind(fenster);

const P = await import('../src/app/lib/pairing-ack-proof.ts');
const D = await import('../daemon/nest/account-crypto.js');

let rot = 0; const gefallen = [];
const halt = (n, ok, sagt) => { if (ok) console.log(`  ok   ${n}`); else { rot++; gefallen.push(n); console.error(`  FEHLT ${n}: ${sagt}`); } };

const KOPPLER = 'aa11bb22cc33dd44ee55ff66';     // App-Geraet, Hex-Form
const ZIEL = 'AC-0123-4567-89AB-CDEF-0123-4567'; // Ziel in AC-Form
const nonce = P.newAckNonce();

// ── Abschnitt 0: die Buehne ─────────────────────────────────────────────────
const echt = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, nonce, KOPPLER, ZIEL);
halt('0a ein Beweis entsteht', typeof echt === 'string' && echt.length >= 40, `bekommen ${echt}`);

// ── Abschnitt 1: das Urteil ─────────────────────────────────────────────────
P.rememberAckNonce('device', ZIEL, nonce);
halt('1a ohne Beweis: VERWERFEN (festgenagelt, 1301aq)', (await P.judgeAck('device', KOPPLER, ZIEL, null)) === 'reject', 'eine Bestaetigung ohne Beweis kam durch — die Uebergangsregel steht noch');
halt('1b richtiger Beweis: annehmen', (await P.judgeAck('device', KOPPLER, ZIEL, echt)) === 'accept', 'der echte Beweis wurde verworfen');
halt('1c falscher Beweis: VERWERFEN', (await P.judgeAck('device', KOPPLER, ZIEL, echt.slice(0, -2) + 'AA')) === 'reject', 'ein gefaelschter Beweis kam durch');
const fremdNonce = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, P.newAckNonce(), KOPPLER, ZIEL);
halt('1d Beweis mit fremder Zahl: VERWERFEN', (await P.judgeAck('device', KOPPLER, ZIEL, fremdNonce)) === 'reject', 'ein Beweis ohne die Zahl aus dem Anker kam durch — genau das, was ein Fremder bauen kann');
const andererKoppler = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, nonce, 'ffffffffffffffffffffffff', ZIEL);
halt('1e Beweis fuer einen anderen Koppler: VERWERFEN', (await P.judgeAck('device', KOPPLER, ZIEL, andererKoppler)) === 'reject', 'der Beweis bindet den Koppler nicht');
const andereDomaene = await P.ackProof(P.NEST_PAIR_ACK_DOMAIN, nonce, KOPPLER, ZIEL);
halt('1f Nest-Beweis gilt nicht fuer die Geraete-Kopplung', (await P.judgeAck('device', KOPPLER, ZIEL, andereDomaene)) === 'reject', 'die Domaene trennt die zwei Wege nicht');
P.forgetAckNonce('device', ZIEL);
halt('1g Zahl unbekannt: VERWERFEN (im Zweifel der sichere Zustand)', (await P.judgeAck('device', KOPPLER, ZIEL, echt)) === 'reject', 'ohne gemerkte Zahl wurde angenommen — geprueft wurde dabei nichts');

// Zweiter Versuch an dasselbe Ziel: beide Zahlen bleiben pruefbar, bis zum Deckel.
const z1 = P.newAckNonce(), z2 = P.newAckNonce();
P.rememberAckNonce('device', ZIEL, z1); P.rememberAckNonce('device', ZIEL, z2);
const beweis1 = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, z1, KOPPLER, ZIEL);
const beweis2 = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, z2, KOPPLER, ZIEL);
halt('1h zweiter Versuch: Beweis zur ERSTEN Zahl gilt', (await P.judgeAck('device', KOPPLER, ZIEL, beweis1)) === 'accept', 'der Mensch tippte den Code des ersten Versuchs — die gelungene Kopplung stuende als unbestaetigt da');
halt('1i zweiter Versuch: Beweis zur zweiten Zahl gilt', (await P.judgeAck('device', KOPPLER, ZIEL, beweis2)) === 'accept', 'der juengste Versuch wurde verworfen');
for (let i = 0; i < P.MAX_NONCES_PER_TARGET; i++) P.rememberAckNonce('device', ZIEL, P.newAckNonce());
halt('1j Deckel: eine laengst ueberholte Zahl gilt nicht mehr', (await P.judgeAck('device', KOPPLER, ZIEL, beweis1)) === 'reject', `nach ${P.MAX_NONCES_PER_TARGET} neueren Versuchen galt die erste Zahl noch — der Speicher waechst ohne Grenze`);
P.forgetAckNonce('device', ZIEL);

// ── Abschnitt 2: App und Nest-Knoten rechnen dasselbe ───────────────────────
const n2 = P.newAckNonce();
// 2a fragt mit SCHON NORMALISIERTEN Kennungen — sonst stuerbe ein Mutant, der
// nur die Normalisierung bricht, schon hier und 2b bliebe unbelegt.
const ZIEL_HEX = ZIEL.replace(/^AC-/, '').replace(/-/g, '').toLowerCase();
const app = await P.ackProof(P.NEST_PAIR_ACK_DOMAIN, n2, KOPPLER, ZIEL);
const knoten = await D.nestAckProof(n2, KOPPLER, ZIEL_HEX);
halt('2a App und Knoten: gleicher Wert', app === knoten, `App ${app} / Knoten ${knoten} — sonst verwirft die App jede echte Nest-Bestaetigung`);
const knotenHex = await D.nestAckProof(n2, 'AC-AA11-BB22-CC33-DD44-EE55-FF66', ZIEL);
halt('2b Schreibweise der Kennung egal', knotenHex === app, 'App (Hex) und Knoten (AC-Form) schreiben dieselbe Kennung verschieden — der Beweis muss das aushalten');
halt('2c Domaene stimmt ueberein', D.NEST_PAIR_ACK_DOMAIN === P.NEST_PAIR_ACK_DOMAIN, `${D.NEST_PAIR_ACK_DOMAIN} / ${P.NEST_PAIR_ACK_DOMAIN}`);

// ── Abschnitt 3: die echten Warter ──────────────────────────────────────────
const { waitForAccountAnchorAck, DEVICE_ADD_ACK_EVENT } = await import('../src/app/lib/device-pairing.ts');
const { waitForNestPairAck, NEST_PAIR_ACK_EVENT } = await import('../src/app/lib/nest-pairing.ts');
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: KOPPLER, displayName: 'K' }));
async function warte(fn, ev, kind, domain, proofArt) {
  const n = P.newAckNonce(); P.rememberAckNonce(kind, ZIEL, n);
  const p = fn(ZIEL, 400);
  let proof = null;
  if (proofArt === 'echt') proof = await P.ackProof(domain, n, KOPPLER, ZIEL);
  if (proofArt === 'falsch') proof = await P.ackProof(domain, P.newAckNonce(), KOPPLER, ZIEL);
  fenster.dispatchEvent(new CustomEvent(ev, { detail: { from: ZIEL, proof } }));
  return p;
}
halt('3a Geraet: falscher Beweis meldet keinen Erfolg', (await warte(waitForAccountAnchorAck, DEVICE_ADD_ACK_EVENT, 'device', P.DEVICE_ADD_ACK_DOMAIN, 'falsch')) === false, 'der Warter meldete Erfolg auf einen gefaelschten Beweis');
halt('3b Geraet: echter Beweis meldet Erfolg', (await warte(waitForAccountAnchorAck, DEVICE_ADD_ACK_EVENT, 'device', P.DEVICE_ADD_ACK_DOMAIN, 'echt')) === true, 'eine echte Bestaetigung wurde nicht angenommen');
halt('3c Geraet: ohne Beweis meldet KEINEN Erfolg (1301aq)', (await warte(waitForAccountAnchorAck, DEVICE_ADD_ACK_EVENT, 'device', P.DEVICE_ADD_ACK_DOMAIN, 'ohne')) === false, 'der Warter meldete Erfolg ohne Beweis');
// ── Abschnitt 3g/3h (1989m): die bestaetigte Kopplung schreibt das neue Geraet
// in die EIGENE Konto-Liste. Das ist der Grund, aus dem ein Vermittler die Zahl
// in der Kind→Verwalter-Quittung nicht mehr kleinrechnen kann (Deckblatt 1989):
// die eigene Liste wird nie subtrahiert, und sie entsteht hier aus dem selbst
// gescannten, per Fingerabdruck geprueften Schluessel — nicht aus einer Antwort.
{
  const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
  const { getAccountRoster } = await import('../src/app/lib/account-devices.ts');
  const paar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', paar.publicKey);
  const neuId = await deriveDeviceIdFromJwk(jwk);
  const gegenstand = { deviceId: neuId, publicKeyJwk: jwk };

  async function koppeln(proofArt) {
    speicher['aregoland_account_devices'] = JSON.stringify({});
    const n = P.newAckNonce(); P.rememberAckNonce('device', neuId, n);
    const p = waitForAccountAnchorAck(gegenstand, 400);
    let proof = null;
    if (proofArt === 'echt') proof = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, n, KOPPLER, neuId);
    if (proofArt === 'falsch') proof = await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, P.newAckNonce(), KOPPLER, neuId);
    fenster.dispatchEvent(new CustomEvent(DEVICE_ADD_ACK_EVENT, { detail: { from: neuId, proof } }));
    const ergebnis = await p;
    await new Promise((r) => setTimeout(r, 120));   // der Eintrag entsteht asynchron
    return { ergebnis, imRoster: getAccountRoster().some((d) => d.deviceId === neuId) };
  }

  const mitBeweis = await koppeln('echt');
  halt('3g bestaetigte Kopplung: das neue Geraet steht in der eigenen Konto-Liste',
       mitBeweis.ergebnis === true && mitBeweis.imRoster,
       'die Liste blieb leer — dann haengt die Zahl in der Quittung wieder allein an der Server-Antwort (1989)');
  const ohneBeweis = await koppeln('falsch');
  halt('3h ohne gueltigen Beweis: NICHTS wird eingetragen',
       ohneBeweis.ergebnis === false && !ohneBeweis.imRoster,
       'ein Geraet, dessen Kopplung nie bestaetigt wurde, stuende in der eigenen Liste');
  // 3i: und der Eintrag selbst glaubt nichts. Die Kennung MUSS der Fingerabdruck
  // des Schluessels sein — sonst koennte hier ein fremdes Geraet in die eigene
  // Konto-Liste, und die Liste ist genau das, was der Server nicht anfassen kann.
  // Der QR-Weg prueft das schon beim Scannen; gemessen wird es trotzdem HIER,
  // sonst haette die Funktion eine Zusage, die sie nicht selbst haelt.
  {
    const { recordPairedAccountDevice, getAccountRoster: liste } = await import('../src/app/lib/account-devices.ts');
    speicher['aregoland_account_devices'] = JSON.stringify({});
    const fremd = 'ffffffffffffffffffffffff';
    const angenommen = await recordPairedAccountDevice(fremd, gegenstand.publicKeyJwk);
    halt('3i eine Kennung, die nicht zum Schluessel gehoert: NICHT eintragen',
         angenommen === false && !liste().some((d) => d.deviceId === fremd),
         'ein fremdes Geraet kam in die eigene Konto-Liste');
    const echtId = await recordPairedAccountDevice(gegenstand.deviceId, gegenstand.publicKeyJwk);
    halt('3i Gegenprobe: das selbst-zertifizierende Paar kommt hinein',
         echtId === true && liste().some((d) => d.deviceId === gegenstand.deviceId),
         'die Pruefung weist auch das echte Paar ab');
  }
  speicher['aregoland_account_devices'] = JSON.stringify({});
}

halt('3d Nest: falscher Beweis meldet keinen Erfolg', (await warte(waitForNestPairAck, NEST_PAIR_ACK_EVENT, 'nest', P.NEST_PAIR_ACK_DOMAIN, 'falsch')) === false, 'der Nest-Warter meldete Erfolg auf einen gefaelschten Beweis');
halt('3e Nest: echter Beweis meldet Erfolg', (await warte(waitForNestPairAck, NEST_PAIR_ACK_EVENT, 'nest', P.NEST_PAIR_ACK_DOMAIN, 'echt')) === true, 'eine echte Nest-Bestaetigung wurde nicht angenommen');
halt('3f Nest: ohne Beweis meldet KEINEN Erfolg (1301aq)', (await warte(waitForNestPairAck, NEST_PAIR_ACK_EVENT, 'nest', P.NEST_PAIR_ACK_DOMAIN, 'ohne')) === false, 'der Nest-Warter meldete Erfolg ohne Beweis');

console.log();
if (rot) { console.error(`✗ pairing-ack-proof: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`); process.exit(1); }
console.log('✓ pairing-ack-proof: nur ein echter Beweis meldet Erfolg — ein gefaelschter und ein fehlender nicht.');
process.exit(0);
