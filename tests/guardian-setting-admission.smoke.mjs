// Wer darf einen Verwalter-Schalter am Kind-Geraet umlegen (Aufgabe 1301, Schritt I).
//
// DER BEFUND (gemessen, 1301h, eigener Server auf Scratch-Port). Der Zweig
// `child_settings_update` HATTE eine Pruefung — sie fragte nur das Falsche:
// uebernommen wurde, was sich ENTSCHLUESSELN liess. Der PWCv1/ECIES-Umschlag
// haengt aber allein am OEFFENTLICHEN Schluessel des Kindes, und der ist
// halb-oeffentlich (er traegt die Kennung). Wer ihn kennt, baut den Umschlag
// selbst: eine ROHE Verbindung ohne jede Anmeldung, mit frei erfundenem
// `guardian_id`, legte damit den Schutzschalter „Links oeffnen" von Default-AUS
// auf `true` — und die App sagte dem Kind dazu „Dein Verwalter hat …".
// ENTSCHLUESSELN-KOENNEN IST NICHT „DARF SETZEN" (S13, S17).
//
// Die Unterschrift lag dabei schon da (seit 1375h reist sie mit) und wurde auch
// geprueft — nur um ueber einen VERLAUFS-EINTRAG zu entscheiden. Gebaut werden
// musste also nichts Neues; die Pruefung ist vor die Uebernahme gewandert und
// steht jetzt als eigene Funktion da, wo man sie messen kann.
//
// Alles hier laeuft gegen die ECHTE Funktion mit ECHTER WebCrypto — kein
// Browser, kein Netz, kein Nachbau.
//
// WAS DIESER LAUF NICHT DECKT, und das gehoert danebengeschrieben:
//
//  1. DER WERT IST NICHT MITSIGNIERT. Signiert wird `childId + kategorie + ts`,
//     auf beiden Seiten gleich (der Server prueft denselben String). Wer ein
//     echtes Tripel in die Hand bekommt, kann den verschlossenen Wert DERSELBEN
//     Kategorie tauschen. Abschnitt 5 misst das ausdruecklich als OFFEN — es
//     steht hier als Zusicherung ueber den heutigen Stand, damit es niemand fuer
//     geschlossen haelt. Zu schliessen ist es nur auf beiden Seiten zugleich.
//  2. DIE VERDRAHTUNG im Hook — dass `handleChildSettingsUpdate` wirklich erst
//     fragt und dann uebernimmt. Das misst der Tester am echten Aufbau (1301f).
//
// GEMESSEN gegen 923673ad plus Umbau, je 5 Laeufe, heil davor und danach gruen,
// Dateien nach dem Rueckbau byteweise gleich:
//
//   G0   der Regelweg wird abgewiesen                      -> 5/5 rot  @ 0a
//   G1   Unterschrift ist nicht mehr Pflicht               -> 5/5 rot  @ 1b
//   G2   Verwalter-Liste wird nicht mehr gefragt           -> 5/5 rot  @ 2a
//   G3   die Unterschrift wird gar nicht geprueft          -> 5/5 rot  @ 2b
//   G4   ein fehlender Schluessel haelt nicht mehr auf     -> 5/5 rot  @ 2d
//   G5   die Kind-Kennung faellt aus dem signierten String -> 5/5 rot  @ 3a
//   G6   die Kategorie faellt heraus                       -> 5/5 rot  @ 3b
//   G7   der Zeitstempel faellt heraus                     -> 5/5 rot  @ 3c
//   G8   der Replay-Merker wird nicht mehr gefragt         -> 5/5 rot  @ 4b
//   G9   eine 5-Minuten-Frist wie beim Server eingebaut    -> 5/5 rot  @ 4c
//   G10  EIN Merker fuer alle Kategorien statt je einer    -> 5/5 rot  @ 4d
//   G11  Merker VOR der Krypto fortgeschrieben             -> 5/5 rot  @ 4e
//   G12  der signierte String bekommt ein viertes Glied    -> 5/5 rot  @ 5a
//   GG   DURCHGEHENDE UMBENENNUNG der Funktion samt Import -> 0/5 rot  (gruen)
//
// G9 IST DER WICHTIGSTE VON ALLEN, weil er nicht wie ein Fehler aussieht: eine
// Frist wie beim Server zu uebernehmen ist die naheliegende „Verschaerfung" und
// risse den Hold-und-Pull-Weg ab, fuer den das Halten gebaut wurde. Ein Riegel,
// der die eigene App mit abriegelt, ist schlimmer als das Loch.
//
// DREI HALTE HABEN KEINEN EIGENEN MUTANTEN, und das ist kein Versehen:
//   1a  faellt mit G1 (sein Paket hat weder Unterschrift NOCH ein Verwalter-Amt,
//       also greift dort der zweite Riegel zuerst) — gemessen stirbt G1 an 1b.
//   2c  faellt mit G2 — dieselbe Zeile, zwei Blickrichtungen.
//   6a  faellt mit G8 — ohne Merker-Aufruf wird auch nichts abgelegt.
//
// DIE ERSTE FASSUNG DIESES LAUFS WAR GRUEN UND HAT NICHTS GEMESSEN. Die
// Unterschrift war base64url kodiert, der Pruefer nimmt `atob` — also war der
// REGELWEG `bad-signature`, und jeder Angriffs-Halt bestand aus genau diesem
// falschen Grund. Gefunden hat es allein der Buehnen-Anker 0a. Darum steht er
// oben und nicht als Gegenprobe am Ende.
//
// GRUEN GESEHEN, WO DAS GATE LAEUFT: auf der Gate-Maschine (Node v22.23.2) in
// einer eigenen Buehne unter /var/tmp. Hier laeuft Node v22.22.1.
//
// Lauf: npx tsx tests/guardian-setting-admission.smoke.mjs

let speicher = {};
globalThis.localStorage = {
  getItem: (k) => (k in speicher ? speicher[k] : null),
  setItem: (k, v) => { speicher[k] = String(v); },
  removeItem: (k) => { delete speicher[k]; },
  clear: () => { speicher = {}; },
};

const { admitGuardianSetting } = await import('../src/app/lib/guardian-setting-admission.ts');
const { guardianSettingSignedData } = await import('../src/app/lib/guardian-grant-signing.ts');
const { GUARDIAN_GRANT_LEDGER_KEY, settingGrantSubject } = await import('../src/app/lib/guardian-grant-ledger.ts');

let rot = 0; const gefallen = [];
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++; gefallen.push(name);
  console.error(`  FEHLT ${name}: ${sagt}`);
}

const KIND = 'AC-KI-ND-00-01';
const VERWALTER = 'AC-VE-RW-AL-01';
const FREMD = 'AC-AN-GR-EI-99';

async function schluesselpaar() {
  const p = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { priv: p.privateKey, pub: await crypto.subtle.exportKey('jwk', p.publicKey) };
}
const verw = await schluesselpaar();
const fremd = await schluesselpaar();

// Gewoehnliches base64, NICHT base64url: der Pruefer nimmt `atob(signature)`.
// Der erste Anlauf dieses Laufs kodierte base64url — dann war der Regelweg
// `bad-signature`, und JEDER Angriffs-Halt darunter bestand aus demselben
// falschen Grund. Gefunden hat es nur der Buehnen-Anker 0a.
async function unterschreibe(priv, daten) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(daten));
  return Buffer.from(new Uint8Array(sig)).toString('base64');
}

// Das Kind kennt GENAU EINEN Verwalter. Diese Liste liegt lokal und kommt nie
// aus dem Rahmen — daran haengt der halbe Riegel.
function buehneStellen(verwalterListe = [VERWALTER]) {
  speicher = {};
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: KIND, is_child: true, accountType: 'child', guardians: verwalterListe,
  }));
}
// Der Aufloeser haelt den Schluessel hin, den der Hook aus Kontaktliste bzw.
// Selbst-Zertifizierung holen wuerde.
const aufloeser = (bekannt) => async (id) => (bekannt[id] ?? null);

const JETZT = () => new Date().toISOString();
async function paket({ guardianId = VERWALTER, signer = verw.priv, kategorie = 'allow_links',
                       childInSig = KIND, kategorieInSig = null, ts = JETZT(), tsInSig = null } = {}) {
  const daten = guardianSettingSignedData(childInSig, kategorieInSig ?? kategorie, tsInSig ?? ts);
  return { childDeviceId: KIND, kategorie, guardianId, signature: await unterschreibe(signer, daten), timestamp: ts, guardianKeyFallback: null };
}
const bekannt = { [VERWALTER]: verw.pub, [FREMD]: fremd.pub };

// ── Abschnitt 0: Die Buehne steht ───────────────────────────────────────────
// Ohne diesen Anker sagt der ganze Lauf nichts: steht die Verwalter-Liste nicht,
// faellt JEDES Paket auf `not-a-guardian`, und alle Angriffs-Halte darunter
// waeren trivial bestanden — gruen, ohne etwas gemessen zu haben.
buehneStellen();
const gut = await admitGuardianSetting(await paket(), aufloeser(bekannt));
halt('0a der echte Verwalter kommt durch', gut.ok === true && gut.reason === 'ok',
  `der Regelweg ist zu (${gut.reason}) — dann misst kein Angriffs-Halt darunter etwas, und die eigene App waere mit abgeriegelt`);

// ── Abschnitt 1: Der gemessene Angriff aus 1301h ────────────────────────────
buehneStellen();
const roh = await admitGuardianSetting(
  { childDeviceId: KIND, kategorie: 'allow_links', guardianId: 'AC-FR-EM-DE-99', signature: '', timestamp: '', guardianKeyFallback: null },
  aufloeser(bekannt));
halt('1a der gemessene Angriff prallt ab', roh.ok === false && roh.reason === 'no-signature',
  `ein Paket ganz ohne Unterschrift kam durch (${roh.reason}) — das ist der Fall, der „Links oeffnen" umgelegt hat`);

buehneStellen();
const ohneSig = await admitGuardianSetting({ ...(await paket()), signature: '' }, aufloeser(bekannt));
halt('1b Paket ohne Unterschrift (Stand vor 1375h)', ohneSig.ok === false && ohneSig.reason === 'no-signature',
  'ein unsigniertes Paket wurde uebernommen');

// ── Abschnitt 2: Wer unterschreibt, muss MEIN Verwalter sein ────────────────
buehneStellen();
const fremderMitEigenerSig = await admitGuardianSetting(
  await paket({ guardianId: FREMD, signer: fremd.priv }), aufloeser(bekannt));
halt('2a Fremder mit GUELTIGER eigener Unterschrift', fremderMitEigenerSig.ok === false && fremderMitEigenerSig.reason === 'not-a-guardian',
  `ein Fremder, der sauber fuer sich selbst unterschreibt, kam durch (${fremderMitEigenerSig.reason}) — eine gueltige Unterschrift ist kein Amt`);

buehneStellen();
const fremdeSigUnterEchterId = await admitGuardianSetting(
  await paket({ guardianId: VERWALTER, signer: fremd.priv }), aufloeser(bekannt));
halt('2b fremde Unterschrift unter der Kennung des echten Verwalters', fremdeSigUnterEchterId.ok === false && fremdeSigUnterEchterId.reason === 'bad-signature',
  'die Kennung allein hat gereicht — dann waere es wieder ein reiner ID-Vergleich, genau der Befund von 986');

buehneStellen([]);
const keinVerwalter = await admitGuardianSetting(await paket(), aufloeser(bekannt));
halt('2c ohne eigene Verwalter geht gar nichts', keinVerwalter.ok === false && keinVerwalter.reason === 'not-a-guardian',
  'ein Konto ohne Verwalter nahm eine Verwalter-Einstellung an');

buehneStellen();
const keinSchluessel = await admitGuardianSetting(await paket(), aufloeser({}));
halt('2d ohne aufloesbaren Schluessel wird nichts uebernommen', keinSchluessel.ok === false && keinSchluessel.reason === 'no-key',
  'ohne Schluessel wurde uebernommen — dann wird gar nicht geprueft');

// ── Abschnitt 3: Die Unterschrift bindet Kind, Kategorie und Zeit ───────────
buehneStellen();
const fuerAnderesKind = await admitGuardianSetting(
  await paket({ childInSig: 'AC-AN-DE-RS-01' }), aufloeser(bekannt));
halt('3a Unterschrift fuer ein ANDERES Kind', fuerAnderesKind.ok === false && fuerAnderesKind.reason === 'bad-signature',
  'eine Unterschrift fuer ein fremdes Kind galt hier — dann laesst sich jede echte Freigabe umhaengen');

buehneStellen();
const andereKategorie = await admitGuardianSetting(
  await paket({ kategorie: 'calls', kategorieInSig: 'language' }), aufloeser(bekannt));
halt('3b Unterschrift fuer eine ANDERE Kategorie', andereKategorie.ok === false && andereKategorie.reason === 'bad-signature',
  'eine Unterschrift fuer „Sprache" setzte „Anrufe" — dann traegt die harmloseste Kategorie alle anderen');

buehneStellen();
const andererZeitpunkt = await admitGuardianSetting(
  await paket({ tsInSig: new Date(Date.now() - 60000).toISOString() }), aufloeser(bekannt));
halt('3c Unterschrift ueber einen ANDEREN Zeitpunkt', andererZeitpunkt.ok === false && andererZeitpunkt.reason === 'bad-signature',
  'der Zeitstempel liess sich nachtraeglich aendern — dann traegt der Replay-Merker nichts');

// ── Abschnitt 4: Replay und Reihenfolge ─────────────────────────────────────
buehneStellen();
const alt = new Date(Date.now() - 3 * 3600_000).toISOString();
const neu = new Date().toISOString();
const r1 = await admitGuardianSetting(await paket({ ts: neu }), aufloeser(bekannt));
const r2 = await admitGuardianSetting(await paket({ ts: alt }), aufloeser(bekannt));
halt('4a der neue Stand kommt an', r1.ok === true, `der frische Stand wurde abgewiesen (${r1.reason})`);
halt('4b der aeltere Stand prallt danach ab', r2.ok === false && r2.reason === 'replay',
  'ein aelteres, echt signiertes Paket wurde erneut angewendet — genau der Replay, den der Server einspielen koennte');

// Und die Gegenrichtung, damit 4b nicht durch ein pauschales „alles Alte zu"
// bestanden wird: eine gehaltene Zustellung (483h) erreicht ein offline Kind
// absichtlich viel spaeter als ihren Zeitstempel. Hier darf KEINE Frist greifen.
buehneStellen();
const langeGehalten = await admitGuardianSetting(
  await paket({ ts: new Date(Date.now() - 30 * 24 * 3600_000).toISOString() }), aufloeser(bekannt));
halt('4c eine 30 Tage gehaltene Zustellung kommt an', langeGehalten.ok === true,
  `eine lange gehaltene Zustellung wurde verworfen (${langeGehalten.reason}) — eine Frist hier risse den Hold-und-Pull-Weg ab, fuer den das Halten gebaut wurde`);

// Und je Kategorie ein eigener Merker: sonst blockiert „Anrufe" von heute die
// gehaltene „Sprache" von gestern.
buehneStellen();
await admitGuardianSetting(await paket({ kategorie: 'calls', ts: neu }), aufloeser(bekannt));
const andereKatAelter = await admitGuardianSetting(
  await paket({ kategorie: 'language', ts: alt }), aufloeser(bekannt));
halt('4d der Merker laeuft je Kategorie', andereKatAelter.ok === true,
  'eine neuere Einstellung sperrte eine aeltere ANDERER Kategorie aus — dann fallen gehaltene Zustellungen still unter den Tisch');

// Der Merker darf erst NACH der Krypto fortschreiben — sonst vergiftet ein
// unsignierter Fake mit Riesen-Zeitstempel den Stand und sperrt echte aus.
buehneStellen();
const weitInDerZukunft = new Date(Date.now() + 10 * 365 * 24 * 3600_000).toISOString();
await admitGuardianSetting(
  await paket({ guardianId: VERWALTER, signer: fremd.priv, ts: weitInDerZukunft }), aufloeser(bekannt));
const echtDanach = await admitGuardianSetting(await paket({ ts: JETZT() }), aufloeser(bekannt));
halt('4e ein abgewiesenes Paket vergiftet den Merker nicht', echtDanach.ok === true,
  `nach einem abgewiesenen Fake mit Riesen-Zeitstempel kam der echte Verwalter nicht mehr durch (${echtDanach.reason}) — der Merker wird zu frueh fortgeschrieben`);

// ── Abschnitt 5: Was HEUTE OFFEN ist — als Zusicherung, nicht als Luecke ────
// Die Unterschrift bindet den WERT nicht (`childId + kategorie + timestamp`).
// Dieser Halt sagt das im Klartext: er ist gruen, SOLANGE es offen ist, und wird
// rot, sobald jemand den signierten String erweitert — dann gehoert der
// Kommentar oben umgeschrieben, statt dass die Zusicherung still falsch wird.
halt('5a der Wert ist (noch) nicht mitsigniert',
  guardianSettingSignedData(KIND, 'allow_links', '2026-01-01T00:00:00.000Z') === KIND + 'allow_links' + '2026-01-01T00:00:00.000Z',
  'der signierte String hat sich geaendert — wenn der Wert jetzt mitsigniert wird, gehoeren die Kommentare in `guardian-setting-admission.ts` und Card 0.75 nachgezogen, und der Server muss denselben String pruefen');

// ── Abschnitt 6: Der Merker liegt wirklich lokal ───────────────────────────
buehneStellen();
await admitGuardianSetting(await paket({ kategorie: 'world' }), aufloeser(bekannt));
const abgelegt = JSON.parse(localStorage.getItem(GUARDIAN_GRANT_LEDGER_KEY) ?? '{}');
halt('6a der Stand wird fortgeschrieben', typeof abgelegt[settingGrantSubject('world')] === 'number',
  `im Merker steht nichts fuer „world" (${JSON.stringify(abgelegt)}) — ohne ihn wirkt der Replay-Schutz nur bis zum Neustart`);

console.log();
if (rot) {
  console.error(`✗ guardian-setting-admission: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`);
  process.exit(1);
}
console.log('✓ guardian-setting-admission: Entschluesseln-Koennen ist nicht „darf setzen".');
