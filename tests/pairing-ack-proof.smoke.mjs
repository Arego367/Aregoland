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
//  4. (1989m/1989s) Die BESTAETIGTE Kopplung schreibt das neue Geraet in die
//     EIGENE Konto-Liste — und zwar unter der Kennung, mit der es dem Konto
//     WIRKLICH beitritt, nicht unter der aus dem QR. Die Buehne modelliert
//     darum den Tausch, den `addThisDeviceToEudi` vornimmt: das neue Geraet hat
//     ZWEI echte Identitaeten, die auf seinem Schirm und die, mit der es
//     beitritt. Ohne das ist ein Fehler, der genau in diesem Unterschied lebt,
//     unsichtbar — er war es (1989s). Gefahren werden BEIDE Haelften: der echte
//     Sender (`sendAccountAnchorAck` ueber eine WebSocket-Attrappe) baut den
//     Rahmen, der echte Warter nimmt ihn an. Daran haengt, ob ein Vermittler die
//     Zahl in der Kind→Verwalter-Quittung kleinrechnen kann (Deckblatt 1989,
//     Card 4.38).
//  5. (1989y) Und die VERDRAHTUNG dazwischen. Der Rahmen geht durch dieselbe
//     Abbildung wie in der App (`deviceAddAckDetail`) statt roh ins Ereignis —
//     weil genau dort das Feld verloren ging: der Inbox-Listener baute die
//     Antwort aus einer Weiss-Liste mit zwei Schluesseln, und das dritte Feld
//     fiel im letzten Schritt vor dem Code heraus, der es braucht. Beide
//     Haelften stimmten einzeln, und kein Lauf sah es. Dazu die Bindung der
//     genannten Kennung an das Geraet, dem sie gehoert (Besitz-Nachweis mit dem
//     genannten Schluessel): wer die Zahl hat, darf sonst eine FREMDE,
//     oeffentliche Kennung nennen, und das Kind verschloesse seine Meldungen
//     dafuer.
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
//   (1989m) Eintrag an der Selbst-Zertifizierung
//           vorbei                                -> 3i rot
//   (1989s) die GESCANNTE Kennung eintragen
//           (der Stand von 1989m, Befund 1989s)   -> 5 Halte rot
//   (1989s) der Sender schickt die beigetretene
//           Kennung nicht mit                     -> 3g rot
//   (1989s) ihr Beweis wird nicht geprueft        -> 3j rot
//   (1989y) die Abbildung wirft `joined` weg
//           (die Weiss-Liste des Listeners)       -> 4 Halte rot
//   (1989y) der Besitz-Nachweis wird nicht
//           geprueft                              -> 3n 3o rot
//   (1989y) der Sender leistet ihn nicht          -> 3 Halte rot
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

// 1989s: Die Attrappen, die den ECHTEN Sender fahrbar machen. `relayToInbox`
// oeffnet eine WebSocket; hier faengt sie die Rahmen ab, statt sie zu schicken.
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
fenster.location = globalThis.location;   // `wsUrl` liest sie am window
const gesendeteRahmen = [];
// 2333: `relayToInbox` resends every frame at +1.5 s, +4 s and +9 s over the
// same socket. A socket left open let a resend from an EARLIER case land after
// `echteBestaetigung` cleared the list, and `find` took that stale frame — its
// nonce long evicted by the cap, so the genuine device was rejected (3n
// Gegenprobe, red about 2 in 15 runs, Fehler #154). Every socket is kept here
// so a new attempt can close the ones before it, the way the old attempt is
// over in the app.
const offeneSockets = [];
class AttrappenSocket {
  static OPEN = 1;
  constructor() { this.readyState = 1; offeneSockets.push(this); setTimeout(() => { try { this.onopen?.(); } catch {} }, 0); }
  send(text) { try { gesendeteRahmen.push(JSON.parse(text)); } catch {} }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = AttrappenSocket;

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
// 2333: the forgery changes the FIRST character. `slice(0, -2) + 'AA'` was the
// genuine proof whenever that already ended in AA (about 1 in 1024 runs).
halt('1c falscher Beweis: VERWERFEN', (await P.judgeAck('device', KOPPLER, ZIEL, (echt[0] === 'A' ? 'B' : 'A') + echt.slice(1))) === 'reject', 'ein gefaelschter Beweis kam durch');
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
// ── Abschnitt 3g–3k (1989m/1989s): die bestaetigte Kopplung schreibt das
// beigetretene Geraet in die EIGENE Konto-Liste. Daran haengt, ob ein Vermittler
// die Zahl in der Kind→Verwalter-Quittung kleinrechnen kann (Deckblatt 1989).
//
// DIE BUEHNE MODELLIERT DEN TAUSCH, den beide Suiten vorher nicht hatten: das
// neue Geraet hat ZWEI echte Identitaeten. Die eine zeigt es im QR (Onboarding),
// die andere legt ihm `addThisDeviceToEudi` beim Beitreten an — und nur die
// steht danach unter dem Anker. Wer die gescannte aufschreibt, schreibt ein
// Geraet auf, das es unter diesem Konto nie gibt (1989s).
{
  const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
  const { getAccountRoster } = await import('../src/app/lib/account-devices.ts');
  const { sendAccountAnchorAck, deviceAddAckDetail } = await import('../src/app/lib/device-pairing.ts');
  const identitaet = async () => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    return { deviceId: await deriveDeviceIdFromJwk(jwk), publicKeyJwk: jwk, privateKeyJwk };
  };
  const QR = await identitaet();        // was im QR stand
  const BEI = await identitaet();       // womit das Geraet wirklich beitritt
  const FREMD = await identitaet();     // ein dritter, echter Schluessel
  const gegenstand = { deviceId: QR.deviceId, publicKeyJwk: QR.publicKeyJwk };
  // 2585: the rejection lines of `beitretendesGeraetMerken` mark the end of its
  // work when nothing is written — counted here so `koppeln` can wait on them.
  let abgelehnt = 0;
  const echtesWarn = console.warn;
  console.warn = (...a) => { if (/^\[1989[sy]\]/.test(String(a[0]))) abgelehnt++; echtesWarn(...a); };

  /** Die Bestaetigung so bauen, wie das BEIGETRETENE Geraet sie wirklich schickt. */
  async function echteBestaetigung(nonce) {
    speicher['aregoland_identity'] = JSON.stringify(BEI);   // es ist jetzt BEI
    for (const s of offeneSockets.splice(0)) s.close();     // 2333: no resend of an earlier case
    gesendeteRahmen.length = 0;
    sendAccountAnchorAck(KOPPLER, QR.deviceId, undefined, nonce);
    // Waits on the frame with a deadline, not a 40 x 25 ms budget: under gate load the clock lost (2585).
    const bis = Date.now() + 10_000;
    while (!gesendeteRahmen.some((r) => r.type === 'device_add_anchor_ack') && Date.now() < bis) {
      await new Promise((r) => setTimeout(r, 10));
    }
    speicher['aregoland_identity'] = JSON.stringify({ deviceId: KOPPLER, displayName: 'K' });
    return gesendeteRahmen.find((r) => r.type === 'device_add_anchor_ack') ?? null;
  }

  // 1989y — DER RAHMEN GEHT DURCH DIE ECHTE ABBILDUNG. Hier stand der Rahmen
  // roh im Ereignis, und genau deshalb konnte dieser Lauf nicht sehen, dass der
  // Inbox-Listener das dritte Feld wegwarf: gemessen wurde die Verdrahtung
  // zwischen zwei Haelften, die einzeln beide stimmten. Jetzt laeuft dieselbe
  // Abbildung wie in der App (`deviceAddAckDetail`); wer dort ein Feld
  // vergisst, macht diesen Lauf rot.
  async function koppeln(bauen) {
    const n = P.newAckNonce(); P.rememberAckNonce('device', QR.deviceId, n);
    const rahmen = await bauen(n);
    // Erst JETZT leeren, nicht oben: der Eintrag entsteht asynchron
    // (`void beitretendesGeraetMerken`), und ein Nachzuegler des vorigen Falls
    // landete sonst nach dem Leeren und zaehlte als Ergebnis DIESES Falls.
    // Gemessen beim Bauen: derselbe Mutant machte 3o einmal rot und einmal
    // nicht — ein Halt, der auf die Reihenfolge reagiert, misst nichts.
    speicher['aregoland_account_devices'] = JSON.stringify({});
    const abgelehntVorher = abgelehnt;
    const detail = deviceAddAckDetail(rahmen ?? {});
    const p = waitForAccountAnchorAck(gegenstand, 400);
    fenster.dispatchEvent(new CustomEvent(DEVICE_ADD_ACK_EVENT, { detail }));
    const ergebnis = await p;
    // Der Eintrag entsteht asynchron. Waits on the END of that work — the entry
    // written or its rejection line — not a fixed 150 ms: under gate load the
    // clock lost (2585). Only an accepted ack carrying `joined` starts that work.
    if (ergebnis && detail.joined) {
      const bis = Date.now() + 10_000;
      while (!getAccountRoster().length && abgelehnt === abgelehntVorher && Date.now() < bis) {
        await new Promise((r) => setTimeout(r, 10));
      }
    }
    const liste = getAccountRoster().map((d) => d.deviceId);
    return { ergebnis, liste };
  }

  // 3g: der echte Weg, beide Haelften — der Sender baut, der Warter nimmt an.
  const echt = await koppeln((n) => echteBestaetigung(n));
  halt('3g die Bestaetigung traegt die BEIGETRETENE Kennung mit eigenem Beweis',
       echt.ergebnis === true && !!echt.liste.length,
       'die Bestaetigung kam nicht durch oder trug nichts');
  halt('3g die eigene Konto-Liste haelt die BEIGETRETENE Kennung',
       echt.liste.includes(BEI.deviceId),
       `in der Liste steht ${JSON.stringify(echt.liste)} — erwartet war ${BEI.deviceId}`);
  halt('3g … und NICHT die gescannte (die gibt es unter diesem Konto nie)',
       !echt.liste.includes(QR.deviceId),
       'die Onboarding-Kennung steht in der Konto-Liste — ein Phantom, das kein App-Start ueberlebt und fuer das das Kind Umschlaege verschliesst (1989s)');

  // 3h: ohne gueltigen HAUPT-Beweis wird gar nichts eingetragen.
  const ohneHaupt = await koppeln(async (n) => {
    const r = await echteBestaetigung(n);
    return { ...r, proof: await P.ackProof(P.DEVICE_ADD_ACK_DOMAIN, P.newAckNonce(), KOPPLER, QR.deviceId) };
  });
  halt('3h ohne gueltigen Beweis: NICHTS wird eingetragen',
       ohneHaupt.ergebnis === false && ohneHaupt.liste.length === 0,
       'ein Geraet, dessen Kopplung nie bestaetigt wurde, stuende in der eigenen Liste');

  // 3j: die beigetretene Kennung hat einen EIGENEN Beweis. Wird sie getauscht —
  // genau das, was der Vermittler kann, denn der Haupt-Beweis deckt sie nicht —
  // wird nichts eingetragen. Die Kopplung selbst gilt trotzdem.
  const getauscht = await koppeln(async (n) => {
    const r = await echteBestaetigung(n);
    return { ...r, joined: { ...r.joined, device_id: FREMD.deviceId, public_key_jwk: FREMD.publicKeyJwk } };
  });
  halt('3j getauschte beigetretene Kennung: die Kopplung gilt, eingetragen wird NICHTS',
       getauscht.ergebnis === true && getauscht.liste.length === 0,
       'eine vom Vermittler gesetzte Kennung kam in die eigene Konto-Liste');

  // 3k: und ein getauschter SCHLUESSEL zur beglaubigten Kennung faellt an der
  // Selbst-Zertifizierung — der Schluessel braucht darum keinen eigenen Beweis.
  const falscherKey = await koppeln(async (n) => {
    const r = await echteBestaetigung(n);
    return { ...r, joined: { ...r.joined, public_key_jwk: FREMD.publicKeyJwk } };
  });
  halt('3k getauschter Schluessel zur beglaubigten Kennung: NICHTS wird eingetragen',
       falscherKey.ergebnis === true && falscherKey.liste.length === 0,
       'ein fremder Schluessel kam unter der beglaubigten Kennung hinein');

  // 3l: ein Geraet mit aelterer App schickt gar keine beigetretene Kennung —
  // dann wird nichts eingetragen und alles bleibt, wie es vor 1989m war.
  const alt = await koppeln(async (n) => {
    const r = await echteBestaetigung(n);
    const ohne = { ...r }; delete ohne.joined;
    return ohne;
  });
  halt('3l Geraet mit aelterer App: Kopplung gilt, eingetragen wird nichts (S15, P18)',
       alt.ergebnis === true && alt.liste.length === 0,
       'eine Bestaetigung ohne beigetretene Kennung hat etwas eingetragen');

  // 3m (1989y): Die Abbildung, an der das Feld verloren ging. Gemessen am
  // RAHMEN, den der echte Sender baut — nicht an einem ausgedachten.
  {
    const n = P.newAckNonce(); P.rememberAckNonce('device', QR.deviceId, n);
    const rahmen = await echteBestaetigung(n);
    const durchgereicht = deviceAddAckDetail(rahmen);
    halt('3m die Abbildung reicht die beigetretene Kennung durch',
         !!durchgereicht.joined && durchgereicht.joined.device_id === BEI.deviceId,
         'das Feld faellt zwischen Rahmen und Warter heraus — dann ist die eigene Konto-Liste beim Koppeln leer und die Server-Antwort traegt die Zahl allein (1989y)');
    halt('3m … und die beiden alten Felder unveraendert',
         durchgereicht.from === rahmen.from && durchgereicht.proof === rahmen.proof,
         'die Abbildung hat an from/proof etwas veraendert');
  }

  // 3n (1989y): Wer die Zahl hat, darf nicht IRGENDEINE Kennung nennen. Der
  // Beweis ueber die Zahl gelingt einem Fremden gegenueber ja — das QR-Geraet
  // haelt sie. Was ihn aufhaelt, ist der Besitz-Nachweis mit dem genannten
  // Schluessel: eine fremde, oeffentliche Kennung samt oeffentlichem Schluessel
  // zu nennen kostet sonst nichts, und das Kind verschloesse seine Meldungen
  // dafuer.
  const fremdeGenannt = await koppeln(async (n) => {
    const r = await echteBestaetigung(n);
    return { ...r, joined: {
      device_id: FREMD.deviceId,
      public_key_jwk: FREMD.publicKeyJwk,
      proof: await P.ackProof(P.DEVICE_ADD_JOINED_DOMAIN, n, KOPPLER, FREMD.deviceId),
      key_proof: r.joined.key_proof,
    } };
  });
  halt('3n eine FREMDE Kennung mit gueltigem Zahl-Beweis: NICHTS wird eingetragen',
       fremdeGenannt.ergebnis === true && fremdeGenannt.liste.length === 0,
       'ein unbeteiligtes Geraet kam in die Konto-Liste des Kopplers — der Verwalter teilt es seinem Kind, und wer den privaten Schluessel haelt, oeffnet dessen Kinderschutz-Meldungen (1989y)');

  // Gegenprobe: derselbe Weg mit dem ECHTEN Besitz-Nachweis traegt.
  const echtGenannt = await koppeln((n) => echteBestaetigung(n));
  halt('3n Gegenprobe: mit dem eigenen Besitz-Nachweis kommt die Kennung hinein',
       echtGenannt.liste.includes(BEI.deviceId),
       'die Bindung weist auch das echte Geraet ab');

  // 3o: und ein fehlender Besitz-Nachweis ist kein alter Stand, sondern ein
  // Eingriff — das Feld gibt es erst, seit es ihn gibt.
  const ohneBesitz = await koppeln(async (n) => {
    const r = await echteBestaetigung(n);
    const j = { ...r.joined }; delete j.key_proof;
    return { ...r, joined: j };
  });
  halt('3o beigetretene Kennung ohne Besitz-Nachweis: NICHTS wird eingetragen',
       ohneBesitz.ergebnis === true && ohneBesitz.liste.length === 0,
       'eine genannte Kennung ohne Besitz-Nachweis kam hinein');

  // 3i: und der Eintrag selbst glaubt nichts — die Kennung MUSS der
  // Fingerabdruck des Schluessels sein. Der Weg oben prueft das schon; gemessen
  // wird es trotzdem HIER, sonst haette die Funktion eine Zusage, die sie nicht
  // selbst haelt.
  {
    const { recordPairedAccountDevice } = await import('../src/app/lib/account-devices.ts');
    speicher['aregoland_account_devices'] = JSON.stringify({});
    const angenommen = await recordPairedAccountDevice('ffffffffffffffffffffffff', BEI.publicKeyJwk);
    halt('3i eine Kennung, die nicht zum Schluessel gehoert: NICHT eintragen',
         angenommen === false && getAccountRoster().length === 0,
         'ein fremdes Geraet kam in die eigene Konto-Liste');
    const echtId = await recordPairedAccountDevice(BEI.deviceId, BEI.publicKeyJwk);
    halt('3i Gegenprobe: das selbst-zertifizierende Paar kommt hinein',
         echtId === true && getAccountRoster().some((d) => d.deviceId === BEI.deviceId),
         'die Pruefung weist auch das echte Paar ab');
  }
  speicher['aregoland_account_devices'] = JSON.stringify({});
  speicher['aregoland_identity'] = JSON.stringify({ deviceId: KOPPLER, displayName: 'K' });
}

halt('3d Nest: falscher Beweis meldet keinen Erfolg', (await warte(waitForNestPairAck, NEST_PAIR_ACK_EVENT, 'nest', P.NEST_PAIR_ACK_DOMAIN, 'falsch')) === false, 'der Nest-Warter meldete Erfolg auf einen gefaelschten Beweis');
halt('3e Nest: echter Beweis meldet Erfolg', (await warte(waitForNestPairAck, NEST_PAIR_ACK_EVENT, 'nest', P.NEST_PAIR_ACK_DOMAIN, 'echt')) === true, 'eine echte Nest-Bestaetigung wurde nicht angenommen');
halt('3f Nest: ohne Beweis meldet KEINEN Erfolg (1301aq)', (await warte(waitForNestPairAck, NEST_PAIR_ACK_EVENT, 'nest', P.NEST_PAIR_ACK_DOMAIN, 'ohne')) === false, 'der Nest-Warter meldete Erfolg ohne Beweis');

console.log();
if (rot) { console.error(`✗ pairing-ack-proof: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`); process.exit(1); }
console.log('✓ pairing-ack-proof: nur ein echter Beweis meldet Erfolg — ein gefaelschter und ein fehlender nicht.');
process.exit(0);
