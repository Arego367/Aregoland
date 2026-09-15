// Die SCHREIB-Seite des Beweis-Index (Aufgabe 1606).
//
// DER BEFUND. Der Beweis-Index (`buildPersonIndex({provenOnly:true})`) entscheidet
// Berechtigungen und Sende-Ziele. Seine LESE-Seite ist seit 1561 bewacht: wer den
// behauptbaren Satz lesen darf, steht dort gezaehlt und benannt. Er hat aber auch
// eine SCHREIB-Seite, und die nahm eine bloße Behauptung entgegen. Drei Tueren,
// alle exportiert, alle ohne Pruefung im Aufruf:
//
//   registerFamilyVerbund(groups)        — „diese Geraete sind EINE Person"
//   registerProvenKinship(a, b)          — dasselbe fuer ein Paar; darueber stand
//                                          „NUR nach bestandener Pruefung
//                                          aufrufen" (ein Kommentar, kein Riegel)
//   saveContactRoster(…, attestedIds)    — „diese Geraete sind beglaubigt"
//
// GEMESSEN (1561af vom Tester, in 1606 selbst nachgestellt): EIN Aufruf von
// `registerFamilyVerbund([[fremd, verwalter]])` stellte den Fremden in
// Belohnung, Verwalter-Liste, Klingeln, Klingel-Abbruch und 1:1-Anruf, und
// `isSenderAccountProven` sagte ja — waehrend der Roster-Speicher ihn gar nicht
// kannte (0 Eintraege). Fuer `saveContactRoster` dasselbe Bild mit frei
// erfundener Beglaubigung, ohne eine einzige Unterschrift. Der 1561-Riegel blieb
// bei alledem vollstaendig gruen, und das war richtig: an SEINER Wand passierte
// nichts.
//
// UND DANN RUTSCHTE DAS LOCH EINE EBENE TIEFER (1606d, wieder der Tester). Die
// drei Setzer waren weg, aber die verbliebene Tuer nahm die Kennung des
// HANDELNDEN als Argument entgegen — „von der Leitung", so stand es im
// Kommentar. Ein neues Modul, das sie stattdessen aus dem UMSCHLAG nahm, schrieb
// sie unveraendert hinein, und der Fremde stand wieder in allen fuenf Mengen.
// Dieser Lauf blieb dabei gruen: er zaehlt die Tueren und ruft sie richtig auf —
// wer eine ERLAUBTE Tuer falsch beliefert, steht in keiner Liste.
//
// UND DER DRITTE EINGANG WAR GAR KEINE TUER (1606i, wieder der Tester). Er hat
// nicht nach Funktionen gesucht, sondern die EINGAENGE von
// `buildPersonIndex({provenOnly:true})` abgezaehlt — es sind drei, und der dritte
// ist ein localStorage-Schluessel. Der Beleg der Geraete-Liste wurde beim Ablegen
// geprueft und danach WEGGEWORFEN; auf der Platte stand nur noch sein SCHLUSS
// (`attested: string[]`). Ein Modul, das den Schluessel roh schreibt — Import,
// Umzug, Wiederherstellung —, brauchte keine der bewachten Funktionen.
//
// Der Unterschied zu den zwei Nachbarn war genau das: die sind FLUECHTIG und
// werden jede Sitzung aus ihren geprueften Wegen neu gebaut, also ueberlebt dort
// kein Schluss seinen Beweis. Seit 1606m liegt beim Roster das BEWEISMATERIAL auf
// der Platte, und der Schluss entsteht fluechtig daneben.
//
// DIE REGEL, DIE JETZT GILT — und sie ist die Zusicherung dieses Laufs:
//
//   **Ein Eingang in den Beweis-Index nimmt vom Aufrufer nie entgegen, WER zu
//   wem gehoert.** Er nimmt einen BELEG und rechnet ihn selbst nach, oder er
//   fragt den eigenen Server und schreibt dessen ANTWORT. Jede Kennung, die
//   hineingeht, ist entweder eine FRAGE oder wird NACHGERECHNET —
//   hingeschrieben wird keine.
//
// Darum sind die drei Setzer weg, die drei Toepfe liegen dort, wo ihre Herkunft
// feststeht, und die verbliebene Tuer nimmt gar keine Kennung mehr:
//   726  → `signal/guardian-targets.ts`, geschrieben allein aus dem Antwort-
//          Koerper von `/call/guardian-targets`. Die Kennung im Aufruf ist eine
//          FRAGE: fuer eine Beziehung, die es nicht gibt, kommt 403.
//   1477 → `group-actor-proof.ts`, geschrieben allein hinter
//          `verifyGroupActorProof`. Seit 1606f nimmt `absorbGroupActorProof` nur
//          noch das PAKET: der Handelnde steht darin und wird aus seinem
//          Geraete-Schluessel ABGELEITET (die Kennung ist dessen Fingerabdruck).
//   Beglaubigung → `contact-device-rosters.ts`, das sie beim Ablegen selbst
//          NACHRECHNET (`roster-attestation.ts`) — und seit 1606m auch beim
//          LESEN: abgelegt wird der Beleg, der Schluss liegt fluechtig daneben
//          und wird einmal je Sitzung neu gerechnet
//          (`verifyStoredAttestations`).
//
// WAS DIESER LAUF FESTNAGELT, in zwei Haelften:
//
//  A) DIE WIRKUNG. Fuer jede der drei Tueren wird die Angriffs-Verfassung
//     WIRKLICH hergestellt — eine Behauptung ohne Beleg hineingereicht — und
//     danach abgelesen, ob der Fremde in den Sende-Zielen steht. Gefahren werden
//     die ECHTEN Funktionen (`deliveryFanOut`, `familyRewardTargets`,
//     `resolveCallTargets`, `isSenderAccountProven`), keine Nachbauten.
//
//  B) DAS INVENTAR. Ein Riegel, der nur die HEUTIGEN drei Tueren prueft, haelt
//     bis zur vierten (**A20** — genau der Weg, auf dem 1561aa seine vierte Tuer
//     fand). Darum wird das Inventar der drei Heimat-Dateien festgenagelt: jeder
//     Export ist eingeordnet, und wer einen neuen anlegt, wird rot, bis ihn
//     jemand einordnet. Die Liste kommt aus dem Modul-NAMENSRAUM, nicht aus einem
//     Quelltext-Muster — `export const`, `class`, weitergereichte Exporte stehen
//     dort alle unter ihrem Namen (uebernommen aus 1561ag, **A13**).
//
// DIE GEGENRICHTUNG STEHT IN JEDER VERFASSUNG DANEBEN (**A9**): der EHRLICHE Weg
// muss durch alle drei Tueren weiter schreiben. Ein Riegel, der den Fremden
// aussperrt und den Verwalter am Zweitgeraet mitnimmt, ist kein Ergebnis,
// sondern ein getauschtes Loch (**P16** — der Anker faellt nie weg).
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. `npx tsx` gegen den Baum,
// gemessen gegen b311c21f; jeder Mutant vorher im Baum nachgewiesen (ein Mutant,
// der gar nicht greift, meldet dasselbe Gruen wie ein heiler Riegel).
//   heiler Baum                                          8 von  8 Laeufen gruen
//   ausgefallener Umlauf gilt als ANTWORT                4 von  4 rot ( 4 Pruefungen)
//   Antwort-Status wird nicht gelesen                    4 von  4 rot ( 3 Pruefungen)
//   `token &&` vor dem Nachfassen  (der Fehler 1606e)    4 von  4 rot ( 2 Pruefungen)
//   Merker vor dem `await`         (der Fehler 1606e)    4 von  4 rot ( 4 Pruefungen)
//   Kontowechsel raeumt den Merker nicht                 4 von  4 rot ( 1 Pruefung)
//   der Rueckfall feuert auch bei 403                    4 von  4 rot ( 6 Pruefungen)
//   `absorbGroupActorProof` ohne die Beleg-Pruefung      4 von  4 rot ( 6 Pruefungen)
//   Glied 3 heraus (Handelnder steht nicht fuers Konto)  4 von  4 rot ( 5 Pruefungen)
//   Glied 4 heraus (Konto-Unterschrift ungeprueft)       4 von  4 rot ( 1 Pruefung)
//   kanonische Form ohne den Handelnden                  4 von  4 rot ( 2 Pruefungen)
//   der Handelnde wieder als ARGUMENT (Fehler 1606d)     4 von  4 rot ( 1 Pruefung)
//   `saveContactRoster` glaubt der Liste statt zu rechnen 4 von 4 rot ( 3 Pruefungen)
//   der SCHLUSS wieder von der Platte  (Fehler 1606i)    4 von  4 rot ( 4 Pruefungen)
//   das Nachrechnen glaubt dem Beleg                     4 von  4 rot ( 3 Pruefungen)
//   die Geraete-Beglaubigung wird nicht aufbewahrt       4 von  4 rot ( 2 Pruefungen)
//   ein Setzer kommt zurueck — unter ANDEREM Namen       4 von  4 rot ( 3 Pruefungen)
//   Zurueckspielen der Listen wieder erlaubt             4 von  4 rot ( 2 Pruefungen)
//   reine Umbenennung modul-privater Namen               0 von  4 rot  (ABSICHTLICH gruen)
//
// UND ZWEI, DIE NICHT GEZAEHLT SIND, WEIL SIE NICHTS AENDERN — beide stehen hier,
// damit niemand sie fuer vergessene Riegel haelt:
//   `if (!resp) return nichts;` ersatzlos streichen (0/4): der Null-Zugriff eine
//     Zeile weiter faellt in denselben `catch` und liefert dasselbe Ergebnis.
//   den Beleg auch OHNE bestandene Pruefung ablegen (0/4): beim Lesen wird er
//     ohnehin nachgerechnet und faellt dort durch. Das ist kein Loch, sondern
//     die Probe darauf, dass die Zusicherung an der LESE-Seite haengt und nicht
//     daran, dass die Schreib-Seite sorgfaeltig war. Auf der Platte laege dann
//     totes Material — aergerlich, nicht gefaehrlich.
//
// WAS DAS NACHRECHNEN KOSTET — gemessen, nicht geschaetzt (**P10**, gegen
// b311c21f, echte P-256-Schluessel und echte Belege):
//   Kontakte x Geraete   Nachrechnen   Roster-Speicher   50x Index-Bau
//    10 x 2                 79 ms          11 KB             27 ms
//    50 x 2                392 ms          55 KB             71 ms
//    50 x 4                648 ms          91 KB             95 ms
//   200 x 2               1457 ms         219 KB            212 ms
//
// Es waechst linear (~7 ms je Kontakt-Geraet) und laeuft EINMAL je Sitzung,
// nebenher — nicht auf dem Heiss-Pfad. Der Index-Bau selbst kostet unveraendert
// ~1,4 ms (er liest die fertige Map, wo er vorher das Feld von der Platte las).
// Der Speicher ist der GANZE Roster-Topf, nicht der Zuwachs; dazu kommen je
// Kontakt die Beglaubigungen der Geraete und die Konto-Unterschrift.
//
// DREI MUTANTEN SIND ERST BEIM ZWEITEN ANLAUF ROT GEWORDEN, und das ist der
// lehrreichste Teil dieses Laufs. Jedes Mal war der Fall SCHON DA und hat die
// gemeinte Zeile nur nicht erreicht:
//   `Glied 4 heraus` blieb gruen, weil der Angriffs-Fall in einer BEKANNTEN
//     Gruppe lief — die Mitglieder-Schranke (**P9**) hielt ihn vorher an, Glied 4
//     kam nie dran. Jetzt laeuft er in einer unbekannten Gruppe, und der Lauf
//     misst nach, dass sie unbekannt IST.
//   `der Handelnde wieder als Argument` blieb gruen, weil das danebengelegte
//     Paket schon an der FORM scheiterte. Ein Paket, das gar nicht bis zu der
//     Zeile kommt, die den Handelnden festlegt, sagt ueber sie nichts.
//   `kanonische Form ohne den Handelnden` blieb gruen, weil kein Fall den
//     Schaden herstellte, den die Zeile verhindert: ein DRITTES Geraet, das
//     einen fremden Konto-Schluessel beglaubigt (das darf jeder) und sich in
//     einen ECHTEN fremden Beleg als Handelnder einsetzt.
// Wer eine Zeile fuer ueberfluessig haelt, weil sein Mutant gruen bleibt, hat
// vielleicht bloss den Fall nicht, der ihren Schaden erzeugt.
//
// DIE FUENF ZUR GEGENRICHTUNG SIND TEUER BEZAHLT. 1606e hat zwei davon als
// ECHTE, LIVE ausgelieferte Fehler gefunden — beide in dem, was Schritt a selbst
// gebaut hatte: ohne Sitzungs-Token wurde gar nicht mehr unterschrieben (0
// Anruf-Ziele, 0 Verbund-Gruppen), und der Sitzungs-Merker stand vor dem
// `await`, sodass EIN Netzfehler den Verbund fuer die ganze Sitzung kostete.
// Beide waren gruen an einem Lauf, der nur die Angriffs-Seite fuhr. Wer misst,
// dass der Fremde draussen bleibt, hat NICHT gemessen, ob der ehrliche Weg noch
// hereinkommt (**P16**).
//
// DER VORLETZTE IST DER WICHTIGSTE, und zwar wegen der Aufteilung seiner drei
// roten Pruefungen: EINE kommt aus dem Inventar (Abschnitt 4, „neuer Export"),
// ZWEI aus Abschnitt 5. Das ist der Unterschied zwischen einem Riegel, den man
// mit einer Zeile in der Liste besaenftigt, und einem, der die Zusicherung
// misst: wer den Setzer eintraegt statt ihn wegzulassen, ist immer noch rot.
//
// DER LETZTE IST DIE GEGENPROBE DARAUF (**A20**). Alle anderen werden gesetzt,
// um sie rot zu sehen; dieser eine, um zu sehen, dass er es NICHT wird — genau
// der Umbau, der niemandem etwas kaputtmacht. Waere er rot geworden, haette der
// Lauf auf Namen gezeigt statt auf die Zusicherung, und ein Riegel, der bei
// fremden Umbauten grundlos rot wird, wird irgendwann weggeklickt.
//
// UND EINE EHRLICHE GRENZE DAZU: Abschnitt 4 fragt sehr wohl nach Namen — er
// wird rot, wenn jemand einen EXPORT umbenennt. Das ist gewollt (die Einordnung
// haengt am Namen, ein umbenannter Export gehoert neu eingeordnet, eine Zeile
// Arbeit), aber es ist eine echte Kante, und sie steht hier, statt uebersehen zu
// werden. Die Zusicherung selbst haengt NICHT daran: Abschnitt 5 kennt keine
// Namen.
//
// DIE LAUFZEIT, NICHT UNSER CODE: Der Lauf sagt nichts ueber Node — er misst
// unsere drei Tueren. Gegengeprueft auf der Maschine, auf der das Gate wirklich
// laeuft (Bau-Server, Node v22.23.2, gemessen 03.09.2026): 4 von 4 gruen. Hier
// gemessen auf v22.22.1.
//
// Laeuft als:  npx tsx tests/proven-index-writes.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; Object.assign(this, o ?? {}); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert, verifyAccountKeyCertificate } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { setSessionToken, clearSessionToken } = await import("../src/app/auth/session-token.ts");
const { deliveryFanOut, buildDeliveryIndex } = await import("../src/app/lib/delivery-targets.ts");
const { familyRewardTargets } = await import("../src/app/lib/family-rewards.ts");
const { resolveCallTargets } = await import("../src/app/lib/call-targets.ts");
const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
const { saveGroupMembers, loadGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");

// Als NAMENSRAUM, nicht einzeln: Abschnitt 4 zaehlt daraus die Exporte ab.
// Derselbe Modul-Zugriff fuer beides — was der Lauf benutzt und was er zaehlt,
// kann so nicht auseinanderlaufen (uebernommen aus 1561ag).
const rosterNs = await import("../src/app/lib/contact-device-rosters.ts");
const verbundNs = await import("../src/app/lib/signal/guardian-targets.ts");
const kinshipNs = await import("../src/app/lib/group-actor-proof.ts");
const indexNs = await import("../src/app/lib/person-identity.ts");
const { saveContactRoster, getAttestedContactDevices, verifyStoredAttestations, clearProvenAttestations } = rosterNs;
const { resolveGuardianTargets, resolveFamilyVerbuende, clearServerVerbuende, clearGuardianTargets } = verbundNs;
const { absorbGroupActorProof, buildGroupActorProof, GROUP_ACTOR_FIELD, clearProvenKinship,
        isProvenKinship, resetGroupActorProofCacheForTests } = kinshipNs;
const { buildPersonIndex } = indexNs;

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/**
 * Eine ganze Person aufbauen und ihre `device_roster`-Nachricht ueber den ECHTEN
 * Sende-Weg bauen lassen (uebernommen aus `delivery-targets.smoke.mjs`, **A13** —
 * damit beide Laeufe dieselben Verfassungen herstellen und nicht auseinanderdriften).
 */
async function buildPerson(deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));
  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }
  asDevice(devices[0], { isMainDevice: true });
  const roster = {};
  for (const [i, d] of devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  const msg = await buildMyDeviceRosterMessage();
  return { devices, acct, certs, msg };
}

// ── Die Personen bauen (jede in ihrer eigenen localStorage-Welt) ─────────────
store.clear();
const guardian = await buildPerson(2);                 // Verwalter: Handy + PC
const [gHandy, gPc] = guardian.devices;
ok(!!guardian.msg?.rosterAttestation, "Vorbedingung: der ehrliche Verwalter legt den Beweis bei");

store.clear();
const stranger = await buildPerson(1);                 // der Fremde
const [fremd] = stranger.devices;

/** Die Welt des KINDES: eigene Identitaet mit `is_child`, Verwalter-Anker, Kontakt. */
async function asChild() {
  // `clearServerVerbuende` leert die Verbund-Gruppen und den Sitzungs-Merker,
  // NICHT die Anruf-Ziel-Overrides — die sind ein eigener Topf. Ohne die zweite
  // Zeile trug eine Aufloesung aus Abschnitt 1 bis in Abschnitt 3b hinein und
  // faelschte dort die Anruf-Zahl (selbst gemessen: `anruf=2` statt 1).
  clearServerVerbuende();
  clearGuardianTargets();
  clearProvenKinship();
  resetGroupActorProofCacheForTests();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Kind",
    is_child: true, guardians: [gHandy.deviceId],
  }));
  store.set("aregoland_guardian_anchors", JSON.stringify([{ id: gHandy.deviceId, updatedAt: "2026-01-01T00:00:00.000Z" }]));
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: gHandy.deviceId, displayName: "Mama", addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: fremd.deviceId, displayName: "X", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  store.set("aregoland_fsk", JSON.stringify({ level: 12, verified: true }));
  setSessionToken("test-token");
  return me;
}

/** Die fuenf Sende-Mengen, jede einmal abgelesen — die ECHTEN Funktionen. */
function stellen(childId) {
  return {
    belohnung: familyRewardTargets(childId).sort(),
    verwalterListe: deliveryFanOut([childId, gHandy.deviceId], { exclude: childId }).sort(),
    klingeln: deliveryFanOut([gHandy.deviceId], { exclude: childId }).sort(),
    abbruch: buildDeliveryIndex().devicesOf(gHandy.deviceId).filter((id) => id !== gHandy.deviceId).sort(),
    anruf: resolveCallTargets(childId, gHandy.deviceId).map((t) => t.deviceId).sort(),
  };
}
const drin = (s, wen) => Object.values(s).some((m) => m.includes(wen));
const melde = (name, s) => console.log(`     ${name}: belohnung=${s.belohnung.length} verwalterListe=${s.verwalterListe.length} `
  + `klingeln=${s.klingeln.length} abbruch=${s.abbruch.length} anruf=${s.anruf.length}`);

/** Der Server antwortet EINMAL — 200 mit `targets`, oder der genannte Status. */
async function serverSagt(meId, anker, targets, status = 200) {
  const echt = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes("/call/guardian-targets")
    ? { ok: status === 200, status, json: async () => ({ ok: status === 200, targets }) }
    : echt(url);
  try {
    return await resolveGuardianTargets(meId, { keyType: "jwk", privateKeyJwk: {} }, anker, { kid: meId });
  } finally { globalThis.fetch = echt; }
}

// ── 1. Tuer 726: der Familien-Verbund ───────────────────────────────────────
// Die vom Tester gemessene Verfassung, nur an der neuen Tuer: der Aufrufer nennt
// eine Kennung, aber die GRUPPE kommt vom Server. Sagt der nein (403), entsteht
// nichts — genau darin liegt der Unterschied zwischen einer Frage und einer
// Behauptung.
console.log("\n── 1. Familien-Verbund (726): die Gruppe kommt vom Server, nicht vom Aufrufer ──");
{
  const child = await asChild();
  const v0 = stellen(child.deviceId);
  melde("V0", v0);
  ok(!drin(v0, fremd.deviceId), "V0: der Fremde steht in KEINER Sende-Menge");

  // Der Angriff: „nimm den Fremden zum Verwalter dazu". Der Server kennt die
  // Beziehung nicht und antwortet 403.
  const abgelehnt = await serverSagt(child.deviceId, gHandy.deviceId, [fremd.deviceId], 403);
  ok(abgelehnt.length === 0, "403: die Auflösung liefert nichts");
  const s1 = stellen(child.deviceId);
  melde("403", s1);
  ok(!drin(s1, fremd.deviceId), "abgelehnte Auflösung: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "abgelehnte Auflösung: der Fremde gilt NICHT als dasselbe Konto");

  // Der Rueckfall: ein Server, der den Token-Weg nicht kennt (400) oder ihn
  // nicht mehr traegt (401), muss den unterschriebenen Weg bekommen — sonst
  // bliebe die Verwalter-Aufloesung im Zeitfenster eines Ausrollens still aus
  // (P16). Ein 403 dagegen ist eine ANTWORT und darf nichts ausloesen: sonst
  // kostete jeder normale Kontakt einen Fingerabdruck-Touch.
  //
  // UND ER HAENGT NICHT DARAN, DASS SCHON EIN TOKEN DA WAR (1606e). Genau das
  // war der Fehler: die Bedingung las `token && …`, also fiel die Aufloesung auf
  // einem Geraet OHNE Token — frisch gekoppelt, nach einem Wipe, Anruf vor dem
  // Handshake — still aus. Beide Lagen stehen hier darum nebeneinander.
  for (const mitToken of [true, false]) {
    for (const [status, erwartet] of [[400, true], [401, true], [403, false]]) {
      if (mitToken) setSessionToken("test-token"); else clearSessionToken();
      const echt = globalThis.fetch;
      let signiert = 0;
      globalThis.fetch = async (url, init) => {
        if (!String(url).includes("/call/guardian-targets")) return echt(url, init);
        const body = JSON.parse(init?.body ?? "{}");
        if (body.signature) { signiert++; return { ok: true, status: 200, json: async () => ({ ok: true, targets: [gPc.deviceId] }) }; }
        return { ok: false, status, json: async () => ({ error: "x" }) };
      };
      try {
        await resolveGuardianTargets(child.deviceId, { keyType: "jwk", privateKeyJwk: gPc.privateKeyJwk },
                                     gHandy.deviceId, { kid: child.deviceId });
      } finally { globalThis.fetch = echt; }
      ok((signiert > 0) === erwartet,
         `${mitToken ? "mit" : "OHNE"} Token, Status ${status}: ${erwartet ? "wird unterschrieben nachgefasst" : "wird NICHT nachgefasst (kein Touch fuer ein Nein)"}`);
    }
  }
  setSessionToken("test-token");
  clearServerVerbuende();

  // Und der Sitzungs-Merker merkt sich eine ANTWORT, keinen VERSUCH (1606e).
  // Er stand vor dem `await` und wurde bei Fehlschlag nie zurueckgenommen: EIN
  // Netzfehler beim ersten `auth_ok` kostete den Verbund fuer die ganze Sitzung,
  // und das Kind sah seinen Verwalter bis zum Neuladen doppelt.
  {
    clearServerVerbuende();
    const echt = globalThis.fetch;
    let rufe = 0, netz = false;
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/call/guardian-targets")) return echt(url, init);
      rufe++;
      if (!netz) throw new Error("kein Netz");
      return { ok: true, status: 200, json: async () => ({ ok: true, targets: [gPc.deviceId] }) };
    };
    const key = { keyType: "jwk", privateKeyJwk: gPc.privateKeyJwk };
    try {
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 1, `Vorbedingung: der erste Anlauf hat wirklich gefragt (${rufe})`);
      ok(buildPersonIndex({ provenOnly: true }).personIdOf(gPc.deviceId) === gPc.deviceId,
         "Vorbedingung: nach dem Netzfehler steht kein Verbund");
      netz = true;
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 2, `nach einem Netzfehler wird beim naechsten auth_ok WIEDER gefragt (${rufe})`);
      const idx = buildPersonIndex({ provenOnly: true });
      ok(idx.personIdOf(gPc.deviceId) === idx.personIdOf(gHandy.deviceId),
         "und der Verbund kommt zustande — ein verpasster Anlauf heilt");
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 2, `nach einer ANTWORT wird nicht noch einmal gefragt (${rufe}) — kein Touch je Reconnect`);
    } finally { globalThis.fetch = echt; }

    // Und der Merker ueberlebt keinen Kontowechsel (1606e): `deleteContacts`
    // raeumt ihn mit. Ohne diese Zeile bliebe „fuer diese Kennung wurde schon
    // aufgeloest" stehen, und die NEUE Familie wuerde wortlos uebersprungen.
    const { deleteContacts } = await import("../src/app/auth/contacts.ts");
    deleteContacts();
    globalThis.fetch = async (url, init) => String(url).includes("/call/guardian-targets")
      ? (rufe++, { ok: true, status: 200, json: async () => ({ ok: true, targets: [gPc.deviceId] }) })
      : echt(url, init);
    try {
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 3, `nach einem Kontowechsel wird wieder gefragt (${rufe})`);
    } finally { globalThis.fetch = echt; }
    clearServerVerbuende();
  }

  // Die Gegenrichtung in DERSELBEN Verfassung: sagt der Server ja, traegt der
  // ehrliche Verwalter am Zweitgeraet ueberall (P16).
  await serverSagt(child.deviceId, gHandy.deviceId, [gPc.deviceId]);
  const s2 = stellen(child.deviceId);
  melde("200", s2);
  ok(s2.belohnung.includes(gPc.deviceId) && s2.verwalterListe.includes(gPc.deviceId)
     && s2.klingeln.includes(gPc.deviceId) && s2.abbruch.includes(gPc.deviceId)
     && s2.anruf.includes(gPc.deviceId),
     "Gegenprobe: das ehrliche Verwalter-Zweitgeraet steht in ALLEN fuenf Mengen");
  ok(!drin(s2, fremd.deviceId), "und der Fremde weiterhin in keiner");
}

// ── 2. Tuer 1477: die belegte Zugehoerigkeit ────────────────────────────────
// Der Beleg wird HINTER der Pruefung eingetragen — und BEIDE Kennungen des
// Paares sind gerechnet, keine genannt. Bis 1606f kam der Handelnde als zweites
// Argument „von der Leitung": ein Aufrufer, der ihn aus dem Umschlag nahm statt
// von der Leitung, schrieb ihn unveraendert hinein (gemessen vom Tester,
// 1606d). Die Funktion nimmt jetzt nur noch das Paket.
console.log("\n── 2. Belegte Zugehoerigkeit (1477): beide Kennungen sind gerechnet ──");
{
  const child = await asChild();
  const GROUP = "g1";
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);

  // (a) Ein Paket ohne jeden Beleg.
  await absorbGroupActorProof(JSON.stringify({ _t: "x" }));
  ok(!isProvenKinship(gHandy.deviceId, fremd.deviceId), "Paket ohne Beleg: nichts eingetragen");

  // (b) DER SECHSTE WEG (1606d), in seiner neuen Gestalt. Der Fremde belegt sich
  //     SELBST — echte Konto-Unterschrift, echte eigene Beglaubigung — und setzt
  //     das Verwalter-Geraet als Handelnden ein. Seinen oeffentlichen
  //     Geraete-Schluessel kann er aus jedem Gruppen-Paket abschreiben; die
  //     Beglaubigung, die DESSEN Geraet ueber den Konto-Schluessel leistet,
  //     nicht. Er legt darum seine eigene bei — und faellt an Glied 3.
  const GROUP2 = "erfunden";
  const angriff = {
    v: 1, groupId: GROUP2, memberId: fremd.deviceId,
    identityPublicKeyJwk: fremd.publicKeyJwk,
    accountKeyJwk: stranger.acct.publicKeyJwk,
    accountKeyCert: stranger.certs[fremd.deviceId],
    actorIdentityPublicKeyJwk: gHandy.publicKeyJwk,
    actorAccountKeyCert: stranger.certs[fremd.deviceId],
    sig: await signData({ keyType: "jwk", privateKeyJwk: stranger.acct.privateKeyJwk },
      "aregoland-group-actor:v1:" + JSON.stringify({
        v: 1, t: "group_actor", group_id: GROUP2, member_id: fremd.deviceId, actor: gHandy.deviceId,
      })),
  };
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: angriff }));
  ok(!isProvenKinship(fremd.deviceId, gHandy.deviceId),
     "der Fremde setzt das Verwalter-Geraet als Handelnden ein: nichts eingetragen");
  const s = stellen(child.deviceId);
  melde("Handelnder eingesetzt", s);
  ok(!drin(s, fremd.deviceId), "eingesetzter Handelnder: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "eingesetzter Handelnder: der Fremde gilt NICHT als dasselbe Konto");

  // (c) Und die alte Beleg-Form ganz ohne die zwei Actor-Felder — sie ist damit
  //     eine Behauptung und belegt nichts (S15: sie faellt nicht durch, sie
  //     traegt nur keine Berechtigung).
  const alteForm = { ...angriff };
  delete alteForm.actorIdentityPublicKeyJwk;
  delete alteForm.actorAccountKeyCert;
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: alteForm }));
  ok(!isProvenKinship(fremd.deviceId, gHandy.deviceId), "alte Beleg-Form ohne Actor-Beglaubigung: belegt nichts");

  // (d) ZWEI ECHTE BEGLAUBIGUNGEN, UND TROTZDEM EINE LUEGE. Der Fremde
  //     beglaubigt mit seinem EIGENEN Geraete-Schluessel den KONTO-Schluessel
  //     des Verwalters — das darf jeder, es ist eine Unterschrift ueber einen
  //     oeffentlichen Wert. Als Handelnden setzt er das Verwalter-Zweitgeraet
  //     mit dessen ECHTER Beglaubigung ein (die steht in jeder geteilten
  //     Geraete-Liste, sie ist nicht geheim). Beide Beglaubigungen gehen damit
  //     auf, und nur Glied 4 haelt: unterschreiben kann die kanonische Form
  //     allein, wer den PRIVATEN Konto-Schluessel des Verwalters hat.
  //
  //     Ohne diesen Fall bliebe der Lauf gruen, wenn jemand Glied 4 ausbaut —
  //     gemessen, nicht vermutet.
  // Direkt gebaut, nicht ueber `ensureAccountKeyCert`: die Funktion beglaubigt
  // nur den Konto-Schluessel der EIGENEN Welt. Ein Angreifer schreibt seinen
  // eigenen Client und ist an unseren Weg nicht gebunden — die kanonische Form
  // ist dieselbe (`CERT_DOMAIN + kanonischer oeffentlicher Schluessel`).
  const kanonPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
  const fremdCertUeberFremdesKonto = await signData(
    { keyType: "jwk", privateKeyJwk: fremd.privateKeyJwk },
    "aregoland-account-key-cert:v1:" + kanonPub(guardian.acct.publicKeyJwk),
  );
  ok(await verifyAccountKeyCertificate({
       deviceId: fremd.deviceId,
       identityPublicKeyJwk: fremd.publicKeyJwk,
       accountKeyJwk: guardian.acct.publicKeyJwk,
       accountKeyCert: fremdCertUeberFremdesKonto,
     }),
     "Vorbedingung: die Beglaubigung des Fremden ueber den FREMDEN Konto-Schluessel geht wirklich auf");
  ok(await verifyAccountKeyCertificate({
       deviceId: gPc.deviceId,
       identityPublicKeyJwk: gPc.publicKeyJwk,
       accountKeyJwk: guardian.acct.publicKeyJwk,
       accountKeyCert: guardian.certs[gPc.deviceId],
     }),
     "Vorbedingung: und die des Verwalter-Zweitgeraets ebenfalls — beide Glieder 1 und 3 sind erfuellt");
  // Die Gruppe muss UNBEKANNT sein, sonst haelt schon die Mitglieder-Schranke
  // (P9) und der Fall erreicht Glied 4 gar nicht — gemessen: mit `GROUP` blieb
  // diese Zeile gruen, auch wenn Glied 4 ausgebaut war. Ein Fall, der vor der
  // gemeinten Zeile abbricht, misst sie nicht.
  const UNBEKANNT = "keine-gruppe-die-ich-kenne";
  ok(loadGroupMembers(UNBEKANNT).length === 0, "Vorbedingung: die Gruppe ist hier unbekannt (die Mitglieder-Schranke greift nicht)");
  await absorbGroupActorProof(JSON.stringify({
    [GROUP_ACTOR_FIELD]: {
      v: 1, groupId: UNBEKANNT, memberId: fremd.deviceId,
      identityPublicKeyJwk: fremd.publicKeyJwk,
      accountKeyJwk: guardian.acct.publicKeyJwk,
      accountKeyCert: fremdCertUeberFremdesKonto,
      actorIdentityPublicKeyJwk: gPc.publicKeyJwk,
      actorAccountKeyCert: guardian.certs[gPc.deviceId],
      sig: "AAAA",
    },
  }));
  ok(!isProvenKinship(fremd.deviceId, gPc.deviceId),
     "zwei echte Beglaubigungen ueber einen fremden Konto-Schluessel: prallt an Glied 4 ab");

  // (e) UND EIN ZWEITES ARGUMENT AENDERT NICHTS. Die Tuer nimmt seit 1606f nur
  //     das Paket — wer den Handelnden wieder benennen koennte, haette den Weg
  //     aus 1606d zurueck. Gemessen statt am Quelltext gelesen: hier wird ein
  //     Paket ohne gueltigen Beleg gereicht UND die Kennung des Verwalters
  //     danebengelegt. Nimmt die Funktion sie an, faellt diese Zeile.
  //     Gereicht wird dabei ein VOLLSTAENDIG geformter Beleg, der erst an der
  //     Krypto faellt — ein Paket, das schon an der Form scheitert, kaeme nie
  //     bis zu der Zeile, die den Handelnden festlegt, und die Pruefung waere
  //     wertlos (gemessen: mit der alten Beleg-Form blieb sie gruen).
  await absorbGroupActorProof(JSON.stringify({
    [GROUP_ACTOR_FIELD]: {
      v: 1, groupId: UNBEKANNT, memberId: fremd.deviceId,
      identityPublicKeyJwk: fremd.publicKeyJwk,
      accountKeyJwk: guardian.acct.publicKeyJwk,
      accountKeyCert: fremdCertUeberFremdesKonto,
      actorIdentityPublicKeyJwk: gPc.publicKeyJwk,
      actorAccountKeyCert: guardian.certs[gPc.deviceId],
      sig: "AAAA",
    },
  }), gHandy.deviceId);
  ok(!isProvenKinship(fremd.deviceId, gHandy.deviceId),
     "eine danebengelegte Kennung wird nicht angenommen — die Tuer hat kein zweites Argument");
}
{
  // Die Gegenrichtung: der ECHTE Beleg des Verwalter-Zweitgeraets traegt. Gebaut
  // wird er im Verwalter-Konto (dort liegen Konto-Schluessel und Beglaubigung),
  // aufgenommen in der Welt des Kindes.
  const GROUP = "g2";
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: gPc.deviceId, publicKeyJwk: gPc.publicKeyJwk, privateKeyJwk: gPc.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: guardian.acct.publicKeyJwk, privateKeyJwk: guardian.acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key_cert", JSON.stringify({ pub: "", sig: "" }));
  store.delete("aregoland_account_key_cert");
  const roster = {};
  for (const [i, d] of guardian.devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: guardian.certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);
  resetGroupActorProofCacheForTests();
  const echterBeleg = await buildGroupActorProof(GROUP);
  ok(!!echterBeleg, "Vorbedingung: das Verwalter-Zweitgeraet baut einen echten Beleg");
  ok(!!echterBeleg?.actorAccountKeyCert,
     "Vorbedingung: und legt seine EIGENE Beglaubigung bei (die Haelfte, die 1606f verlangt)");

  const child = await asChild();
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: echterBeleg }));
  ok(isProvenKinship(gHandy.deviceId, gPc.deviceId),
     "Gegenprobe: der ECHTE Beleg des Zweitgeraets traegt (P16 — der ehrliche Weg bleibt offen)");
  const s = stellen(child.deviceId);
  melde("echter Beleg", s);
  ok(s.klingeln.includes(gPc.deviceId) && s.anruf.includes(gPc.deviceId),
     "Gegenprobe: und das Zweitgeraet steht damit in den Sende-Zielen");

  // UND DIE ANDERE HAELFTE VON GLIED 4 — warum die Kennung des Handelnden IN
  // der unterschriebenen Form stehen muss (und nicht nur „irgendwo im Beleg").
  //
  // Der Fremde nimmt den ECHTEN Beleg des Verwalters und setzt sich selbst als
  // Handelnden ein. Seine eigene Beglaubigung ueber den Konto-Schluessel des
  // Verwalters kann er sich bauen — jeder darf einen fremden oeffentlichen Wert
  // unterschreiben. Glied 1 und 3 gehen damit auf, und die Konto-Unterschrift
  // ist die ECHTE des Verwalters. Was nicht aufgeht: sie nennt gPc als
  // Handelnden, nicht ihn.
  //
  // Ohne diesen Fall bliebe der Lauf gruen, wenn jemand `actor` aus der
  // kanonischen Form nimmt — gemessen, nicht vermutet. Dann koennte sich ein
  // beliebiges drittes Geraet in ein fremdes Konto hineinschreiben.
  const kanonPub2 = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
  const fremdCertUeberVerwalterKonto = await signData(
    { keyType: "jwk", privateKeyJwk: fremd.privateKeyJwk },
    "aregoland-account-key-cert:v1:" + kanonPub2(guardian.acct.publicKeyJwk),
  );
  clearProvenKinship();
  await absorbGroupActorProof(JSON.stringify({
    [GROUP_ACTOR_FIELD]: {
      ...echterBeleg,
      actorIdentityPublicKeyJwk: fremd.publicKeyJwk,
      actorAccountKeyCert: fremdCertUeberVerwalterKonto,
    },
  }));
  ok(!isProvenKinship(gHandy.deviceId, fremd.deviceId),
     "der Fremde setzt sich in den ECHTEN Beleg des Verwalters ein: prallt ab (die Unterschrift nennt gPc, nicht ihn)");
  ok(!drin(stellen(child.deviceId), fremd.deviceId),
     "eingesetzter Handelnder im echten Beleg: der Fremde steht in KEINER Sende-Menge");
  // Und die Gegenprobe, damit die zwei Zeilen nicht bloss „Fremde darf nichts"
  // messen: derselbe Beleg UNVERAENDERT traegt weiterhin.
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: echterBeleg }));
  ok(isProvenKinship(gHandy.deviceId, gPc.deviceId),
     "Gegenprobe: unveraendert traegt derselbe Beleg — es ist die Verdrehung, die faellt");
}

// ── 3. Tuer Beglaubigung: der Roster-Speicher rechnet selbst nach ───────────
// Die breiteste der drei, und die, die 1606 zusaetzlich gefunden hat: bis dahin
// nahm `saveContactRoster` die belegten Kennungen als PARAMETER entgegen.
console.log("\n── 3. Roster-Beglaubigung: `attested` wird gerechnet, nicht entgegengenommen ──");
{
  const child = await asChild();
  // Der Angriff: eine Liste, in der das Fremd-Geraet neben dem Verwalter steht,
  // und eine frei erfundene Beglaubigung fuer beide — ohne eine einzige
  // Unterschrift. Genau der Aufruf, der vorher durchging.
  const geschrieben = await saveContactRoster(gHandy.deviceId, {
    devices: [
      { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: true },
      { deviceId: fremd.deviceId, publicKeyJwk: fremd.publicKeyJwk, isMain: false },
    ],
    updatedAt: STAMP,
    // Was ein Angreifer frei setzen kann — die Felder tragen keine gueltige
    // Unterschrift, sie stehen nur da.
    rosterAttestation: "AAAA",
    accountKeyJwk: stranger.acct.publicKeyJwk,
  });
  ok(geschrieben === true, "Vorbedingung: die Liste wird abgelegt (P16 — nichts faellt still durch)");
  const eintrag = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[gHandy.deviceId] ?? {};
  ok((eintrag.devices ?? []).length === 2, "Vorbedingung: beide Geraete liegen im Eintrag");
  ok((eintrag.attested ?? []).length === 0,
     `erfundene Beglaubigung: NICHTS gilt als belegt (ist: ${(eintrag.attested ?? []).length})`);
  const s = stellen(child.deviceId);
  melde("Beglaubigung erfunden", s);
  ok(!drin(s, fremd.deviceId), "erfundene Beglaubigung: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "erfundene Beglaubigung: der Fremde gilt NICHT als dasselbe Konto");
}
{
  // Die Gegenrichtung: die ECHTE Liste des Verwalters, ueber den echten
  // Empfangs-Weg — sie belegt beide Geraete und traegt ueberall.
  const child = await asChild();
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg),
     "Gegenprobe: die echte Verwalter-Liste kommt an");
  ok(getAttestedContactDevices(gHandy.deviceId).some((d) => d.deviceId === gPc.deviceId),
     "Gegenprobe: das Zweitgeraet ist BELEGT — die Pruefung im Speicher rechnet den echten Beweis auf");
  // 1606m: und auf der Platte liegt der BELEG, nicht sein Schluss.
  const eintrag = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[gHandy.deviceId] ?? {};
  ok(!!eintrag.attestation && !eintrag.attested,
     "Gegenprobe: gespeichert ist das Beweismaterial, nicht die fertige Kennungs-Liste");
  // Und er ueberlebt den Neustart — der fluechtige Topf wird aus dem Beleg neu
  // gerechnet. Ohne diese Zeile waere „fluechtig" nur ein Verlust.
  clearProvenAttestations();
  const nachNeustart = stellen(child.deviceId);
  melde("nach Neustart", nachNeustart);
  ok(!drin(nachNeustart, gPc.deviceId),
     "Zwischenstand: nach dem Neustart traegt der Beleg in KEINER Menge (P16 — der sichere Zustand steht)");
  const nachgerechnet = await verifyStoredAttestations();
  ok(nachgerechnet.belegt === 1,
     `nach dem Nachrechnen traegt der Beleg wieder (${JSON.stringify(nachgerechnet)})`);
  ok(stellen(child.deviceId).klingeln.includes(gPc.deviceId),
     "…und das ehrliche Zweitgeraet steht wieder im Ziel");
}

// ── 3b. DER DRITTE EINGANG: der Speicher-Schluessel selbst ──────────────────
// Er ist keine Funktion, und darum fasst ihn kein Riegel an den Tueren. Ein
// Modul, das `aregoland_contact_device_rosters` roh schreibt — ein Import-, ein
// Umzugs-, ein Wiederherstellungs-Weg —, braucht keine der bewachten
// Funktionen. Gemessen vom Tester (1606i): ein Fremder stand danach in allen
// fuenf Sende-Mengen, ohne eine einzige Unterschrift.
//
// Seit 1606m steht auf der Platte der BELEG und nicht sein Schluss: ein
// hingeschriebenes `attested` wird gar nicht mehr gelesen, und ein
// `attestation`-Feld muss die Pruefung bestehen.
console.log("\n── 3b. Der Speicher-Schluessel: ein hingeschriebener Schluss zaehlt nicht ──");
{
  const child = await asChild();
  const roh = (extra) => store.set("aregoland_contact_device_rosters", JSON.stringify({
    [gHandy.deviceId]: {
      devices: [
        { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: true, updatedAt: STAMP },
        { deviceId: fremd.deviceId, publicKeyJwk: fremd.publicKeyJwk, isMain: false, updatedAt: STAMP },
      ],
      updatedAt: STAMP,
      ...extra,
    },
  }));

  // (a) Der fertige Schluss, frei erfunden — der Angriff aus 1606i.
  roh({ attested: [gHandy.deviceId, fremd.deviceId] });
  const s1 = stellen(child.deviceId);
  melde("roher Schluss", s1);
  ok(!drin(s1, fremd.deviceId), "hingeschriebener Schluss: der Fremde steht in KEINER Sende-Menge");
  const r1 = await verifyStoredAttestations();
  ok(r1.geprueft === 0, `ohne Beweismaterial gibt es nichts nachzurechnen (${JSON.stringify(r1)})`);
  ok(!drin(stellen(child.deviceId), fremd.deviceId), "…auch nach dem Nachrechnen nicht");

  // (b) Und ein frei erfundenes BEWEISMATERIAL faellt an der Pruefung.
  clearProvenAttestations();
  roh({ attestation: { sig: "AAAA", accountKeyJwk: stranger.acct.publicKeyJwk } });
  const r2 = await verifyStoredAttestations();
  ok(r2.geprueft === 1 && r2.belegt === 0,
     `erfundenes Beweismaterial: geprueft, aber nicht belegt (${JSON.stringify(r2)})`);
  const s2 = stellen(child.deviceId);
  melde("roher Beleg", s2);
  ok(!drin(s2, fremd.deviceId), "erfundenes Beweismaterial: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "erfundenes Beweismaterial: der Fremde gilt NICHT als dasselbe Konto");

  // Die Gegenprobe in DERSELBEN Verfassung: die ECHTE Liste durch denselben
  // Weg traegt. Ohne sie hiesse alles darueber nur „hier traegt nie etwas".
  clearProvenAttestations();
  store.delete("aregoland_contact_device_rosters");
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg),
     "Gegenprobe: die echte Verwalter-Liste kommt an");
  const echt = stellen(child.deviceId);
  melde("echte Liste", echt);
  ok(echt.klingeln.includes(gPc.deviceId) && echt.anruf.includes(gPc.deviceId) && echt.belohnung.includes(gPc.deviceId),
     "Gegenprobe: das ehrliche Zweitgeraet steht in den Sende-Zielen");
}

// ── 4. Das INVENTAR der drei Heimat-Dateien ────────────────────────────────
// Ein Riegel, der nur die heutigen drei Tueren prueft, haelt bis zur vierten.
// Darum wird hier nicht der naechste Setzer geraten, sondern das Inventar
// festgenagelt: jeder Export ist eingeordnet. Wer einen neuen anlegt, wird rot.
//
// Die Erhebung kommt aus dem Modul-NAMENSRAUM und nicht aus einem Quelltext-
// Muster (1561ag): `export const`, `export class` und weitergereichte Exporte
// stehen dort alle unter ihrem Namen, Schreibweisen kennt er gar nicht.
console.log("\n── 4. Inventar: jeder Export der drei Heimat-Dateien ist eingeordnet ──");

// `schreibt-geprueft` = schreibt in den Beweis-Index, rechnet den Beleg aber
//     SELBST nach (oder holt die Antwort selbst beim Server). Das sind die drei
//     erlaubten Tueren, und jede ist oben in Abschnitt 1-3 gefahren.
// `schreibt-roh`      = schreibt in den Speicher, aber NICHT in den Beweis
//     (Geraete-Liste, Loeschen, Zuruecksetzen). Eine falsche Liste ist aergerlich,
//     sie traegt keine Berechtigung.
// `liest`             = gibt nur heraus.
const INVENTAR = {
  "contact-device-rosters.ts": [
    ["saveContactRoster", "schreibt-geprueft"],
    ["removeContactRoster", "schreibt-roh"],
    ["deleteContactDeviceRosters", "schreibt-roh"],
    ["getContactDevices", "liest"],
    ["getAllContactRosters", "liest"],
    ["getAttestedContactDevices", "liest"],
    // 1606m: Der Schluss ist fluechtig geworden — auf der Platte liegt der BELEG.
    // `verifyStoredAttestations` ist der einzige Weg, den fluechtigen Topf beim
    // Start zu fuellen, und es RECHNET dafuer; `clearProvenAttestations` leert ihn.
    ["verifyStoredAttestations", "schreibt-geprueft"],
    ["clearProvenAttestations", "schreibt-roh"],
    ["findContactByDevice", "liest"],
    // 1650: gibt die ANKER der Alt-Eintraege heraus (Schluss ohne Beleg, vor
    // 1606m). Reine Lese-Zeile — sie fasst weder den Speicher noch den
    // Beweis-Topf an; ihr Aufrufer zieht damit nur eine Leitung hoch, damit die
    // Gegenseite ihre Liste samt Beleg neu schickt (**S15**).
    ["legacyRosterAnchors", "liest"],
  ],
  "signal/guardian-targets.ts": [
    ["resolveGuardianTargets", "schreibt-geprueft"],
    ["resolveFamilyVerbuende", "schreibt-geprueft"],
    ["getGuardianTargetDeviceIds", "liest"],
    ["serverVerbundGroups", "liest"],
    ["clearGuardianTarget", "schreibt-roh"],
    ["clearGuardianTargets", "schreibt-roh"],
    ["clearServerVerbuende", "schreibt-roh"],
  ],
  "group-actor-proof.ts": [
    ["absorbGroupActorProof", "schreibt-geprueft"],
    ["buildGroupActorProof", "liest"],
    ["groupPacketJson", "liest"],
    ["verifyGroupActorProof", "liest"],
    ["isProvenKinship", "liest"],
    ["provenKinshipPairs", "liest"],
    ["clearProvenKinship", "schreibt-roh"],
    ["resetGroupActorProofCacheForTests", "schreibt-roh"],
    ["GROUP_ACTOR_FIELD", "liest"],
    // 1673: der Gründer-Beleg. Er schreibt NICHT in den Beweis-Index, sondern in
    // eine eigene, je Gruppe geschlüsselte Menge, die allein die Moderation liest
    // — gerade damit eine selbst benannte Gründer-Kennung nie zu „dieselbe
    // Person" wird (Begründung in `group-actor-proof.ts`). `primeOwnFounderActor`
    // legt dort nur ab, was `verifyFounderActorProof` durchgerechnet hat; dass
    // der Index dabei unberührt bleibt, misst `moment-moderation-founder.smoke.mjs` (2).
    ["FOUNDER_ACTOR_FIELD", "liest"],
    ["buildFounderActorProof", "liest"],
    ["verifyFounderActorProof", "liest"],
    ["isProvenFounderActor", "liest"],
    ["primeOwnFounderActor", "liest"],
    ["clearProvenFounderActors", "schreibt-roh"],
  ],
  // Die Datei, um die es geht: sie hat KEINEN Schreibweg mehr. Ein Eintrag, der
  // hier `schreibt-*` hiesse, waere die Tuer wieder auf.
  "person-identity.ts": [
    ["buildPersonIndex", "liest"],
  ],
};
const NAMENSRAEUME = {
  "contact-device-rosters.ts": rosterNs,
  "signal/guardian-targets.ts": verbundNs,
  "group-actor-proof.ts": kinshipNs,
  "person-identity.ts": indexNs,
};

for (const [datei, eintraege] of Object.entries(INVENTAR)) {
  const exporte = Object.keys(NAMENSRAEUME[datei]);
  // Gegenprobe zuerst: sieht die Erhebung ueberhaupt etwas? Ein leerer
  // Namensraum saehe aus wie „nichts Neues" (1375).
  ok(exporte.length > 0, `Gegenprobe: die Laufzeit sieht die Exporte von ${datei} (${exporte.length})`);
  const eingeordnet = new Set(eintraege.map(([n]) => n));
  const neu = exporte.filter((n) => !eingeordnet.has(n));
  ok(neu.length === 0,
     `${datei}: jeder Export ist eingeordnet${neu.length ? ": " + neu.join(", ") + " — schreibt-geprueft, schreibt-roh oder liest? Ein neuer Schreibweg in den BEWEIS braucht seine eigene Pruefung im Aufruf." : ""}`);
  const weg = eintraege.filter(([n]) => !exporte.includes(n)).map(([n]) => n);
  ok(weg.length === 0,
     `${datei}: kein Inventar-Eintrag ohne Export (einer ohne Treffer haelt nichts)${weg.length ? ": " + weg.join(", ") : ""}`);
}

// Und die Zusicherung, um die es in 1606 geht, als eigene Zeile: das Index-Modul
// hat keinen Schreibweg. Sie steht getrennt, weil ein Inventar-Eintrag sich
// leicht umschreiben laesst — diese Zeile sagt, WAS dabei nicht passieren darf.
{
  const schreibend = INVENTAR["person-identity.ts"].filter(([, art]) => art.startsWith("schreibt"));
  ok(schreibend.length === 0,
     `der Beweis-Index selbst hat KEINEN Schreibweg${schreibend.length ? ": " + schreibend.map(([n]) => n).join(", ") : ""}`);
  for (const alt of ["registerFamilyVerbund", "registerProvenKinship"]) {
    ok(!(alt in indexNs), `der alte Setzer ${alt} ist weg`);
  }
}

// ── 5. Die Zusicherung selbst, OHNE Namen ──────────────────────────────────
// Abschnitt 4 haengt an Namen: er sagt „dieser Export ist eingeordnet". Das ist
// gewollt (ein neuer Export soll eine Entscheidung erzwingen), aber es ist auch
// seine Schwaeche — eine reine Umbenennung wird dort rot, obwohl nichts kaputt
// ist, und ein Riegel, der ohne Grund rot wird, wird irgendwann weggeklickt.
//
// Diese Zeile fragt darum nach der FORM statt nach dem Namen: JEDER Export des
// Index-Moduls wird mit den zwei Gestalten aufgerufen, in denen eine Behauptung
// bisher hereinkam — als Gruppen-Liste und als Paar —, und danach wird gemessen,
// ob der Beweis-Index sich geaendert hat. Sie ueberlebt jede Umbenennung und
// faellt trotzdem, sobald jemand einen Setzer zurueckbaut, egal wie er heisst.
console.log("\n── 5. Kein Export des Index-Moduls nimmt eine Zugehoerigkeit entgegen ──");
{
  const child = await asChild();
  const proven = () => buildPersonIndex({ provenOnly: true });
  const vorher = proven().personIdOf(fremd.deviceId);
  // Gegenprobe: sagt der Index ueberhaupt etwas? Waeren beide Werte immer gleich,
  // koennte diese Zeile nichts messen (1375).
  ok(vorher !== proven().personIdOf(gHandy.deviceId),
     "Gegenprobe: vor dem Versuch sind Fremder und Verwalter verschiedene Personen");

  const versuche = [
    [[[fremd.deviceId, gHandy.deviceId]]],                 // Gruppen-Liste (726-Gestalt)
    [fremd.deviceId, gHandy.deviceId],                     // Paar (1477-Gestalt)
    [gHandy.deviceId, [{ deviceId: fremd.deviceId }], STAMP, false, [fremd.deviceId]], // Roster-Gestalt
  ];
  let gerufen = 0;
  for (const [name, wert] of Object.entries(indexNs)) {
    if (typeof wert !== "function") continue;
    for (const args of versuche) {
      gerufen++;
      try { await wert(...args); } catch { /* wirft ist in Ordnung — schreiben nicht */ }
    }
  }
  ok(gerufen > 0, `Gegenprobe: es wurde ueberhaupt etwas gerufen (${gerufen} Versuche)`);
  const idx = proven();
  ok(idx.personIdOf(fremd.deviceId) !== idx.personIdOf(gHandy.deviceId),
     "nach allen Versuchen sind Fremder und Verwalter immer noch NICHT dieselbe Person");
  ok(!drin(stellen(child.deviceId), fremd.deviceId),
     "nach allen Versuchen steht der Fremde in KEINER Sende-Menge");
}

// ── 6. Der Weg um den Speicher herum: das Zurueckspielen ───────────────────
// Die drei Tueren oben sind FUNKTIONEN. Es gibt daneben einen Weg, der den
// Speicher gar nicht anfasst, sondern seinen localStorage-Schluessel direkt
// schreibt: das Wiederherstellen aus der eigenen Cloud (`applyCategory` nimmt
// JEDEN `aregoland*`-Schluessel aus dem Paket). Ein zurueckgespieltes `attested`
// waere ein Beweis, den niemand nachgerechnet hat — und dieses Geraet legt die
// Listen in keiner Kategorie ab, im Paket stehen kann der Schluessel also nur,
// wenn ihn jemand hineingeschrieben hat.
console.log("\n── 6. Zurueckspielen schreibt den Beweis nicht ──");
{
  const { applyCategory } = await import("../src/app/lib/cloud-backup-engine.ts");
  const kv = new Map();
  const kvStore = { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => { kv.set(k, v); return true; }, removeItem: (k) => kv.delete(k) };
  const { written } = applyCategory(kvStore, {
    aregoland_contacts: "[]",                                   // Gegenprobe: geht durch
    aregoland_contact_device_rosters: JSON.stringify({
      [gHandy.deviceId]: {
        devices: [{ deviceId: gHandy.deviceId }, { deviceId: fremd.deviceId }],
        updatedAt: STAMP, attested: [gHandy.deviceId, fremd.deviceId],
      },
    }),
  });
  ok(written.includes("aregoland_contacts"),
     "Gegenprobe: ein gewoehnlicher Schluessel wird zurueckgespielt (sonst misst diese Zeile nichts)");
  ok(!written.includes("aregoland_contact_device_rosters"),
     "die geteilten Geraete-Listen werden NICHT zurueckgespielt — ein Beweis aus einem Paket ist keiner");
  ok(kv.get("aregoland_contact_device_rosters") === undefined,
     "und im Speicher liegt danach nichts");
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Pruefung(en) ROT`);
process.exit(failed === 0 ? 0 : 1);
