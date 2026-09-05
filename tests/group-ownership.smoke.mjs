// Smoke für die Eigentümer-Frage einer Kreis-Gruppe (1450, Card 11.41 im
// Kreis-Modul).
//
// WAS HIER ZUGESICHERT WIRD — und zwar über UNSEREN Code, nicht über die
// Laufzeit: Wer eine Gruppe gegründet hat, ist an JEDEM Gerät seines Kontos die
// Gründerin, auch an einem, das es beim Gründen noch nicht gab. Vorher hing das
// Recht an der GERÄTE-Kennung im Mitglieds-Eintrag; ein Handy-Wechsel nahm
// Umbenennen, Aufnehmen, Entfernen und die Gründer-Einstellungen mit.
//
// Die Halte, jeder einzeln gemessen (unten je Mutant benannt):
//   (1) ANKER    — gebundene Kennung, Ersatzgerät ohne jede Geräte-Liste ist
//                  Gründerin (`via: "anchor"`).
//   (2) FREMD    — dieselbe gebundene Gruppe bei einem FREMDEN Konto: nein.
//                  Der Anker ist der Fingerabdruck des Konto-Schlüssels; wer
//                  ihn nicht hat, kommt nicht hinein (**S17**).
//   (3) LISTE    — alte Kennung (`group-`), Ersatzgerät MIT Geräte-Liste ist
//                  Gründerin (`via: "devices"`).
//   (4) ERSCHL.  — die Lage aus 11.35, in der sich jemand bei einer fremden
//                  Gruppe zur Gründerin ernennt: Die Mitglieder-Liste kommt
//                  ÜBER DEN DRAHT (`applyIncomingGroup`) und ist damit das
//                  einzige Stück hier, das eine Gegenseite setzen kann. Gegen
//                  eine gebundene Kennung darf sie nichts ausrichten — weder
//                  einen fremden Anker überstimmen (dann wäre ich Gründerin
//                  einer fremden Gruppe) noch meinen eigenen (dann verlöre ich
//                  meine eigene). Der Anker-Zweig fragt sie darum gar nicht.
//
//                  NICHT geprüft, weil es keine Grenze ist: ein Gerät, das sich
//                  seine EIGENE Geräte-Liste hinschreibt. Die Liste ist die
//                  meines Kontos, sie kommt aus der eigenen Registry und dem
//                  eigenen Kanal — wer sie lokal beschreiben kann, kann auch die
//                  App austauschen. Belogen hat er damit nur seinen eigenen
//                  Schirm; was seine Handlung bei den ANDEREN darf, entscheidet
//                  deren Spiegel (`onGroupEvent`, 4.80), nicht seiner.
//   (5) MITGLIED — alte Kennung, ich bin bloß Mitglied: nein, und zwar mit
//                  `reason: "someone-else"` (kein Hinweis, das ist der
//                  Normalfall).
//   (6) P14      — alte Kennung, das Gerät meines Eintrags ist aus dem Konto
//                  gefallen: nein mit `reason: "device-gone"`. Das ist die
//                  gemessene Restfläche, und sie muss BENANNT herauskommen,
//                  sonst fehlt der Knopf wortlos.
//   (7) UMZUG    — die Kopplung an den Umzug (11.36) steht: seine Ziel-Kennung
//                  wird ABGELEITET, also kommen alle Geräte eines Kontos auf
//                  dieselbe und ein fremdes Konto nie darauf. Das ist seit 1450
//                  Schritt B sein Riegel gegen den Doppel-Umzug — vorher war es
//                  die geräte-genaue `isGroupOwner`, die es nicht mehr gibt.
//
// GEGEN WELCHEN BAUM (der Wert gilt für DIESEN Stand): gemessen 05.09.2026
// gegen 3a031315.
//
// MUTANTEN — 9 gesetzt und einzeln gemessen (M1–M8: 05.09.2026 gegen 3a031315;
// M7 neu gefasst und M9 dazu: 05.09.2026 gegen 766626db): 8 mussten rot werden,
// 1 musste GRÜN bleiben. Hinter jedem steht, an WELCHEN Halten er stirbt. Der
// Lauf bricht beim ersten Fehler NICHT ab, es sind also alle roten Halte, nicht
// bloß der erste — jeder Halt unten hat mindestens einen Mutanten, der ihn
// umwirft, keiner ist ungemessen.
//   M1  `founderAnchorOf` immer null              → rot an (1) (4a) (4b) (5)
//   M2  Anker-Zweig gibt immer `{mine:true}`      → rot an (2) (4a) (5)
//   M3  `isSenderProvenByActorProof` → false      → rot an (3)
//   M4  Anker-Zweig liest die Mitglieder-Liste mit → rot an (4a)
//   M5  `owner`-Suche ohne Rollen-Filter          → rot an (5)
//   M6  `device-gone`-Zweig entfernt              → rot an (6)
//   M7  Ziel-Kennung wieder GEWÜRFELT             → rot an (7), erste Zeile
//   M9  Zufalls-Teil = Hash über die alte Kennung → rot an (7), zweite Zeile
//   M8  `via`/`reason` durchgängig UMBENANNT      → GRÜN, 18/18 (soll)
// Heiler Baum: 18 bestanden, 0 fehlgeschlagen.
//
// M8 IST DER WICHTIGSTE. Er ist der Riegel gegen einen Lauf, der auf NAMEN
// zeigt statt auf die Zusicherung: eine durchgängige Umbenennung macht
// niemandem etwas kaputt und darf diesen Lauf darum NICHT rot machen — sonst
// hält er beim nächsten fremden Umbau den Deploy für alle an, ohne dass etwas
// kaputt ist, und wird dann weggeklickt statt gelesen. Er war beim ersten
// Anlauf rot (8 Fehler): die Form-Prüfung las `v.via`/`v.reason` hart. Sie
// liest die Antwort jetzt NAMENLOS ({@link zusatz}) — „mine plus genau ein
// weiteres Feld, und Ja und Nein tragen verschiedene" hält jede Umbenennung
// aus und fällt trotzdem bei einer Antwort durch, die Ja und Nein vermischt.
//
// M5 war beim ersten Anlauf ebenfalls falsch — er blieb GRÜN, obwohl er griff:
// in der Bühne stand meine Zeile HINTER der des Gründers, also griff auch eine
// Suche ohne Rollen-Filter die richtige. Die Reihenfolge in (5) ist seitdem
// Absicht und steht dort begründet.
//
// WO ER LÄUFT: im Deploy-Gate (`tests/core-flows-gate.sh`, Phase 1). Er hängt
// an nichts Äußerem — kein Netz, kein Browser, keine Uhr —, und er hält ein
// RECHT fest, das gerade weiter geworden ist. Genau so einer gehört hinein.
//
// Läuft als:  npx tsx tests/group-ownership.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { groupOwnership } = await import("../src/app/lib/group-ownership.ts");
const { saveGroupMembers, saveGroupMeta } = await import("../src/app/lib/menschen-group-members.ts");
const { generateBoundGroupId, deriveBoundGroupIdFor, FOUNDER_ANCHOR_HEX } =
  await import("../src/app/lib/group-founder-binding.ts");
const { boundGroupBody } = await import("../src/app/lib/room-id.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
/**
 * Die Antwort NAMENLOS lesen — der Riegel gegen einen Lauf, der auf Bezeichner
 * zeigt statt auf die Zusicherung (M8). Eine Antwort ist `mine` plus GENAU EIN
 * weiteres Feld: bei Ja seine Quelle, bei Nein sein Grund. Wie die beiden
 * Felder heissen, ist Handwerk und darf sich aendern; DASS es sie gibt und dass
 * sie verschiedene Sachen sagen, ist die Zusicherung.
 */
const zusatz = (v) => {
  const keys = Object.keys(v).filter((k) => k !== "mine");
  return keys.length === 1 ? v[keys[0]] : undefined;
};
const feldName = (v) => Object.keys(v).filter((k) => k !== "mine")[0];

const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("BÜHNE STEHT NICHT:", msg); process.exit(1); } };

// ── Bühne ───────────────────────────────────────────────────────────────────
const ACCOUNT_KEY_STORE = "aregoland_account_key";
const KNOWN_DEVICES_KEY = "aregoland_device_sync_known_devices";

async function neuesKonto() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
}

/**
 * An welchem Gerät sitze ich gerade? `geraeteListe` ist die eigene Konto-
 * Geräte-Liste (`loadOwnLinkedDeviceIds`) — ein frisch eingerichtetes
 * Ersatzgerät hat sie leer, bis der Geräte-Abgleich einmal gelaufen ist.
 */
function alsGeraet(konto, deviceId, geraeteListe = []) {
  if (konto) store.set(ACCOUNT_KEY_STORE, JSON.stringify(konto));
  else store.delete(ACCOUNT_KEY_STORE);
  store.set("aregoland_identity", JSON.stringify({ deviceId, displayName: "Ich" }));
  store.set(KNOWN_DEVICES_KEY, JSON.stringify(geraeteListe));
}

const KONTO = await neuesKonto();     // mein Konto
const FREMD = await neuesKonto();     // ein anderer Mensch
const A1 = "A1-ALTES-HANDY";          // Gründer-Gerät, geht verloren
const A2 = "A2-ERSATZ";               // Ersatzgerät, hat A1 nie getroffen
const BEN = "BEN-HANDY";              // ein Mitglied

/** Gruppe mit Gründer-Eintrag auf `gruenderGeraet` + einem Mitglied. */
function legeGruppe(id, gruenderGeraet) {
  saveGroupMeta({ id, name: "Kegelclub", createdAt: "2026-01-02T03:04:05.000Z" });
  saveGroupMembers(id, [
    { deviceId: gruenderGeraet, displayName: "Ich", role: "owner" },
    { deviceId: BEN, displayName: "Ben", role: "member" },
  ]);
}

// Die gebundene Kennung entsteht auf A1 — sie trägt den Anker MEINES Kontos.
alsGeraet(KONTO, A1);
const GEBUNDEN = await generateBoundGroupId();
buehne(typeof GEBUNDEN === "string" && GEBUNDEN.startsWith("group-g"), "gebundene Kennung nicht erzeugt");
const ALT = "group-" + "a".repeat(24);
legeGruppe(GEBUNDEN, A1);
legeGruppe(ALT, A1);

// ── (1) ANKER: Ersatzgerät OHNE jede Geräte-Liste ist Gründerin ─────────────
// Die härteste Lage: A2 kennt A1 nicht, hat nie mit ihm gesprochen und findet
// sich selbst in keinem Mitglieds-Eintrag. Allein der Anker in der Kennung
// trägt — und er trägt, weil er am KONTO-Schlüssel hängt, nicht am Gerät.
alsGeraet(KONTO, A2, []);
const v1 = await groupOwnership(GEBUNDEN, A2);
ok(v1.mine === true, "(1) Anker: Ersatzgerät ist NICHT Gründerin der gebundenen Gruppe");
ok(typeof zusatz(v1) === "string" && !!zusatz(v1),
   "(1) ein Ja muss seine Quelle nennen");

// ── (2) FREMD: dieselbe Gruppe bei einem anderen Konto ──────────────────────
// Gegenprobe zu (1): derselbe Aufruf, dieselbe Gruppe, nur ein anderer
// Konto-Schlüssel. Bliebe das grün, hätte (1) nichts gemessen.
alsGeraet(FREMD, "FREMDES-GERAET", []);
const v2 = await groupOwnership(GEBUNDEN, "FREMDES-GERAET");
ok(v2.mine === false, "(2) fremdes Konto ist Gründerin der gebundenen Gruppe — S17 gerissen");

// ── (3) LISTE: alte Kennung, Ersatzgerät MIT Geräte-Liste ───────────────────
// Vorbedingung zuerst: OHNE Liste darf es nein sein — sonst misst der Halt
// darunter nur, dass irgendetwas immer ja sagt.
alsGeraet(KONTO, A2, []);
const v3vor = await groupOwnership(ALT, A2);
buehne(v3vor.mine === false, "(3) Vorbedingung: ohne Geräte-Liste dürfte die alte Gruppe nicht schon meine sein");
alsGeraet(KONTO, A2, [A1]);   // der Geräte-Abgleich hat A1 aus der Registry gelernt
const v3 = await groupOwnership(ALT, A2);
ok(v3.mine === true, "(3) Geräte-Liste: Ersatzgerät ist NICHT Gründerin der alten Gruppe");

// ── (4) ERSCHLEICHUNG über die Mitglieder-Liste (11.35) ────────────────────
// Die Liste ist das einzige Stück in dieser Frage, das über den Draht kommt.
// Gegen den Anker darf sie nichts ausrichten — in BEIDE Richtungen.
//
// (4a) Fremde Gruppe, deren Liste MICH als Gründerin nennt. Ein Fremder kündigt
// `group-g<sein Anker>…` an und trägt mein Gerät als `owner` ein. Läse der
// Anker-Zweig die Liste mit, wäre ich Gründerin einer Gruppe, die mein Konto
// nie erzeugt hat.
const FREMD_GEBUNDEN = await (async () => {
  alsGeraet(FREMD, "FREMDES-GERAET");
  return generateBoundGroupId();
})();
buehne(typeof FREMD_GEBUNDEN === "string" && FREMD_GEBUNDEN !== GEBUNDEN, "fremde gebundene Kennung nicht erzeugt");
saveGroupMeta({ id: FREMD_GEBUNDEN, name: "Fremd", createdAt: "2026-01-02T03:04:05.000Z" });
saveGroupMembers(FREMD_GEBUNDEN, [
  { deviceId: A2, displayName: "Ich", role: "owner" },   // die Behauptung vom Draht
  { deviceId: BEN, displayName: "Ben", role: "member" },
]);
alsGeraet(KONTO, A2, [A1]);
const v4 = await groupOwnership(FREMD_GEBUNDEN, A2);
ok(v4.mine === false, "(4a) Erschleichung: die Mitglieder-Liste macht mich zur Gründerin einer FREMDEN gebundenen Gruppe");

// (4b) Die Gegenrichtung, damit (4a) nicht bloß „sagt immer nein" misst: MEINE
// gebundene Gruppe, deren Liste einen anderen als Gründer nennt (ein spätes
// oder gefälschtes Paket). Der Anker bleibt maßgeblich, sonst nähme mir ein
// fremdes Paket meine eigene Gruppe weg.
saveGroupMembers(GEBUNDEN, [
  { deviceId: BEN, displayName: "Ben", role: "owner" },
  { deviceId: A1, displayName: "Ich", role: "member" },
]);
const v4b = await groupOwnership(GEBUNDEN, A2);
ok(v4b.mine === true, "(4b) ein Paket vom Draht nimmt mir meine eigene gebundene Gruppe weg");
legeGruppe(GEBUNDEN, A1);   // Bühne zurückstellen

// ── (5) MITGLIED: ich bin bloß Mitglied ─────────────────────────────────────
// Kein Ja, und ausdrücklich KEIN Hinweis: hier fehlt nichts, hier gehört die
// Gruppe jemand anderem. Ein Hinweis an dieser Stelle wäre Lärm (**P13**).
const BENS = "group-" + "b".repeat(24);
saveGroupMeta({ id: BENS, name: "Bens Gruppe", createdAt: "2026-01-02T03:04:05.000Z" });
// Meine Zeile steht VOR der des Gründers — Absicht: eine `find`-Suche, die die
// Rolle nicht liest, greift dann MEINEN Eintrag und macht mich zur Gründerin.
// Stünde ich hinten, wäre der Rollen-Filter nie gemessen (M5 blieb grün).
saveGroupMembers(BENS, [
  { deviceId: A2, displayName: "Ich", role: "member" },
  { deviceId: BEN, displayName: "Ben", role: "owner" },
]);
alsGeraet(KONTO, A2, [A1]);
const v5 = await groupOwnership(BENS, A2);
ok(v5.mine === false, "(5) fremde Gruppe: ich bin Gründerin, obwohl ich nur Mitglied bin");
ok(!!zusatz(v5) && zusatz(v5) === zusatz(v2),
   "(5) der Normalfall muss denselben Grund tragen wie (2) — sonst kommt hier ein Hinweis, wo nichts fehlt");

// ── (6) P14: das Gerät meines Eintrags ist aus dem Konto gefallen ───────────
// Genau die gemessene Restfläche: alte Kennung, A1 abgemeldet, also aus der
// Geräte-Liste gefallen. Dieses Gerät kann ehrlich nicht sagen, wer ich hier
// bin — und das muss BENANNT herauskommen, nicht als stummes Nein.
alsGeraet(KONTO, A2, []);
const v6 = await groupOwnership(ALT, A2);
ok(v6.mine === false, "(6) ohne Geräte-Liste darf die alte Gruppe nicht meine sein");
ok(!!zusatz(v6) && zusatz(v6) !== zusatz(v5),
   "(6) P14: die unbeantwortbare Lage kommt mit demselben Grund heraus wie der Normalfall — der Knopf fehlt dann wortlos");

// ── (7) UMZUG: der Riegel gegen den Doppel-Umzug steht — nur woanders ──────
//
// Diese Datei macht ein RECHT weiter, und der Umzug (11.36) hängt an derselben
// Frage. Bis 1450 Schritt B war die geräte-genaue `isGroupOwner` sein Riegel:
// sie hielt ihn auf EINEM Gerät fest, weil er seine Ziel-Kennung WÜRFELTE —
// konto-weit gefragt hätte jedes Gerät der Gründerin eine EIGENE erzeugt, und
// danach stünden zwei Gruppen da, wo eine sein soll.
//
// Sie ist weg, und der Riegel sitzt jetzt an der Kennung selbst: sie wird aus
// dem Konto-Schlüssel ABGELEITET. Der Halt gehört trotzdem hierher — wer diese
// Datei liest, um die Eigentümer-Frage anzufassen, muss die Kopplung sehen. Was
// der Umzug daraus macht, misst `group-move.smoke.mjs` Abschnitt 10.
alsGeraet(KONTO, A1, []);
const zielA1 = await deriveBoundGroupIdFor(ALT);
alsGeraet(KONTO, A2, [A1]);
const zielA2 = await deriveBoundGroupIdFor(ALT);
ok(!!zielA1 && zielA1 === zielA2,
   `(7) zwei Geräte meines Kontos leiten DIESELBE Ziel-Kennung ab (${zielA1} / ${zielA2})`);

// Und ein fremdes Konto kommt nie auf meine — nicht einmal im Teil HINTER dem
// Anker. Der Anker unterscheidet sich zwischen zwei Konten ohnehin; er würde
// einen blanken Hash über die (jedem Mitglied bekannte) alte Kennung zudecken.
const zufallsTeil = (id) => (boundGroupBody(id) ?? "").slice(FOUNDER_ANCHOR_HEX);
alsGeraet(FREMD, "FREMDES-HANDY", []);
const zielFremd = await deriveBoundGroupIdFor(ALT);
ok(!!zielFremd && zufallsTeil(zielFremd) !== zufallsTeil(zielA1),
   "(7) ein fremdes Konto leitet für dieselbe alte Gruppe einen anderen Zufalls-Teil ab");

// ── Form statt Namen (M8) ──────────────────────────────────────────────────
// Dieser Halt darf eine reine Umbenennung ÜBERLEBEN: er fragt nach der Form der
// Antwort, nicht nach ihren Zeichenketten. Ein Ja nennt eine Quelle, ein Nein
// nennt einen Grund, und beides zugleich gibt es nie.
const jaFeld = feldName(v1), neinFeld = feldName(v2);
ok(!!jaFeld && !!neinFeld && jaFeld !== neinFeld,
   "Form: Ja und Nein tragen dasselbe Feld — dann sagt die Antwort nicht, WAS sie sagt");
for (const [name, v] of [["anker", v1], ["fremd", v2], ["liste", v3], ["mitglied", v5], ["p14", v6]]) {
  ok(typeof zusatz(v) === "string" && !!zusatz(v) && feldName(v) === (v.mine ? jaFeld : neinFeld),
     `Form: die Antwort „${name}" trennt Ja und Nein nicht sauber`);
}

console.log(`\n${fail === 0 ? "OK" : "FEHLER"}: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
