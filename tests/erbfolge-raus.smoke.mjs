// Die Erbfolge ist ausgebaut — und sie kommt nicht zurück (Deckblatt 1617).
//
// Aras hat das ganze Erben-System am 03.09.2026 ersatzlos abbestellt (1617c):
// „nieder damit komplett und ein Button Gründer Übertragung beantragen. Das
// wars dann. Keine Automatisierung, keine Erbfolge, nichts der gleichen."
//
// Ausbauen allein genügt aber nicht. Die Erbfolge hat zwei Wege zurück, und
// beide sind still — nichts wird rot, wenn sie offen bleiben:
//
//   1. DER BESTAND. Auf jedem Gerät, das die App vorher benutzt hat, liegen
//      `heirOrder`, `heirEligibility`, `inactivitySuccessionDays` und ein
//      laufender `founderDeletion`-Übergabestand im Haus-Speicher. Kein Code
//      liest sie mehr — sie liegen einfach da (**S15**: ein Umbau bringt den
//      Weg für die alten Daten mit). `heirOrder` trägt Geräte-Kennungen von
//      Mitgliedern; wer sie in zwei Jahren findet, hält sie für gültig.
//
//   2. DER EINGEHENDE SYNC. Ein Alt-Client schickt die Felder weiter mit. Der
//      Empfänger baut seinen Haus-Stand als `{ ...bisheriger, ...neuer }` — ein
//      Feld, das niemand mehr ÜBERNIMMT, überlebt trotzdem, wenn es niemand
//      ENTFERNT. Dann hätte der Bestands-Aufräumer es genau einmal weggeräumt.
//
// Gemessen wird beides an derselben Funktion (`stripErbfolgeAltfelder`), plus
// der Anker: die Felder, die WEITERLEBEN müssen. Ohne ihn wäre jede Zeile hier
// auch dann grün, wenn der Aufräumer den ganzen Haus-Stand leerte.
//
// Läuft als:  npx tsx tests/erbfolge-raus.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (VOR den Imports) ──────────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const SPACES_KEY = "aregoland_spaces";
const ANKER_KEY = "aregoland_space_anchor_claims";

// Ein Haus, wie es auf einem Gerät von VOR dem Ausbau im Speicher liegt.
const altesHaus = () => ({
  id: "space-alt",
  name: "Gemeinde Musterhausen",
  template: "community",
  founderId: "AC-GRUENDER",
  createdAt: "2026-01-01T00:00:00.000Z",
  visibility: "private",
  fsk: 18,
  members: [
    { deviceId: "AC-GRUENDER", displayName: "Gründerin", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: "AC-ERBIN", displayName: "Erbin", role: "admin", roles: ["admin"], joinedAt: "2026-01-01T00:00:00.000Z" },
  ],
  // Diese vier sind der Bestand, um den es geht.
  heirOrder: ["AC-ERBIN"],
  heirEligibility: "listOnly",
  inactivitySuccessionDays: 90,
  founderDeletion: {
    oldFounderId: "AC-GRUENDER",
    founderDeletedAt: "2026-08-01T00:00:00.000Z",
    graceEndsAt: "2026-09-30T00:00:00.000Z",
    currentHeirIndex: 0,
    currentHeirWindowEndsAt: "2026-08-15T00:00:00.000Z",
  },
  // Und diese beiden müssen den Ausbau ÜBERLEBEN — sie sind der Anker.
  founderLastSeen: "2026-08-20T09:00:00.000Z",
  founderGoneAction: "dissolve",
});

// WICHTIG: erst befüllen, dann importieren. Die Bestands-Aufräumung läuft beim
// Modul-Load; ein Speicher, der danach gefüllt wird, misst sie nicht.
store.set(SPACES_KEY, JSON.stringify([altesHaus()]));
store.set(ANKER_KEY, JSON.stringify({ "space-alt": "ok" }));

const {
  stripErbfolgeAltfelder, ERBFOLGE_ALTFELDER,
  loadSpaces, buildSyncPayload,
} = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── 1. Der Bestand ist beim Modul-Load weg (S15) ────────────────────────────

console.log("── Bestand ──");
{
  const roh = JSON.parse(store.get(SPACES_KEY));
  const haus = roh[0];
  // Anker der Messung: es lag wirklich etwas da, das wegzuräumen war. Ohne
  // diese Zeile wäre alles darunter auch an einem leeren Speicher grün.
  ok(ERBFOLGE_ALTFELDER.length === 4, "vier Alt-Felder sind benannt");
  for (const feld of ERBFOLGE_ALTFELDER) {
    ok(!(feld in haus), `Bestand: \`${feld}\` ist aus dem Speicher verschwunden`);
  }
  ok(store.get(ANKER_KEY) === undefined, "Bestand: der tote Anker-Merker ist weg");

  // DER ANKER: was bleiben muss. Ein Aufräumer, der zu viel nimmt, wäre schlimmer
  // als einer, der zu wenig nimmt — er löschte fremde Haus-Daten.
  ok(haus.name === "Gemeinde Musterhausen", "Anker: der Haus-Name steht noch");
  ok(haus.members?.length === 2, "Anker: der Roster steht noch");
  ok(haus.founderLastSeen === "2026-08-20T09:00:00.000Z", "Anker: der Gründer-Heartbeat steht noch");
  ok(haus.founderGoneAction === "dissolve", "Anker: die Wahl weitergeben/auflösen steht noch");
}

// ── 2. `loadSpaces` liefert sie auch dann nicht aus, wenn sie doch dastehen ──

console.log("\n── Lese-Pfad ──");
{
  // An der Aufräumung vorbei in den Rohspeicher schreiben — genau die Lage, in
  // der ein zweiter Schreiber (ein Sync-Zweig, ein Alt-Migrationspfad) die
  // Felder wieder hineinlegt.
  store.set(SPACES_KEY, JSON.stringify([altesHaus()]));
  const [haus] = loadSpaces();
  for (const feld of ERBFOLGE_ALTFELDER) {
    ok(!(feld in haus), `Lese-Pfad: \`${feld}\` kommt nicht heraus`);
  }
  ok(haus.founderGoneAction === "dissolve" && haus.members.length === 2,
    "Anker: der Lese-Pfad liefert das Haus sonst unverändert");
}

// ── 3. Der Sende-Pfad trägt sie nicht weiter ────────────────────────────────

console.log("\n── Sende-Pfad ──");
{
  store.set(SPACES_KEY, JSON.stringify([altesHaus()]));
  const p = buildSyncPayload(altesHaus(), "AC-ERBIN") ?? {};
  for (const feld of ERBFOLGE_ALTFELDER) {
    ok(p[feld] === undefined, `Sende-Pfad: \`${feld}\` reist nicht mit`);
  }
  ok(p.founderGoneAction === "dissolve" && p.founderLastSeen === "2026-08-20T09:00:00.000Z",
    "Anker: die Wahl und der Heartbeat reisen weiterhin mit");
}

// ── 4. Der Empfangs-Pfad: entfernen, nicht bloß nicht übernehmen ────────────

console.log("\n── Empfangs-Pfad ──");
{
  // So baut der Empfänger seinen Stand: der bisherige wird hineingespreizt.
  // Ein Feld, das die neuen Zeilen nicht mehr SETZEN, überlebt hier trotzdem.
  const bisher = altesHaus();
  const merged = { ...bisher, name: "Gemeinde Musterhausen", founderId: "AC-GRUENDER" };
  ok(ERBFOLGE_ALTFELDER.every(f => f in merged),
    "Anker: ohne Aufräumen überlebt der Alt-Bestand die Spreizung (sonst misst der Rest nichts)");
  const geaendert = stripErbfolgeAltfelder(merged);
  ok(geaendert === true, "Empfangs-Pfad: das Aufräumen meldet, dass etwas da war");
  for (const feld of ERBFOLGE_ALTFELDER) {
    ok(!(feld in merged), `Empfangs-Pfad: \`${feld}\` ist entfernt`);
  }
  ok(merged.founderGoneAction === "dissolve", "Anker: der Rest des Standes bleibt stehen");

  // Zweiter Lauf auf demselben Objekt: nichts mehr da, also auch keine Meldung.
  // Daran hängt, dass der Bestands-Aufräumer nicht bei jedem Start schreibt.
  ok(stripErbfolgeAltfelder(merged) === false, "Empfangs-Pfad: ein sauberer Stand meldet nichts");
  ok(stripErbfolgeAltfelder(null) === false && stripErbfolgeAltfelder("nein") === false,
    "Empfangs-Pfad: kaputte Eingabe wirft nicht");
}

// ── 5. Der Empfangs-Pfad ruft das auch wirklich auf ─────────────────────────
//
// Die vier Blöcke oben messen die Funktion. Ob der Sync-Empfänger sie BENUTZT,
// sieht man ihnen nicht an — und genau dort sitzt der Weg zurück (Grund 2 im
// Kopf). Der Hook ist ein React-Hook mit einer Web-Socket-Schleife; ihn hier
// laufen zu lassen hieße, den halben Client nachzubauen.
//
// Darum eine FORM-Frage statt einer Namens-Frage: gesucht wird der Aufruf der
// Funktion unter dem Namen, den sie zur Laufzeit trägt (`.name`). Wer sie
// durchgängig umbenennt, ändert beides zugleich und bleibt grün; wer den Aufruf
// aus dem Empfänger nimmt, wird rot.
{
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const datei = path.resolve(import.meta.dirname, "../src/app/hooks/use-inbox-listener.ts");
  const quelle = readFileSync(datei, "utf8");
  const name = stripErbfolgeAltfelder.name;
  ok(name.length > 0, "Anker: die Funktion trägt zur Laufzeit einen Namen");
  ok(quelle.includes(`${name}(`), `Empfangs-Pfad: \`${name}(\` steht im Sync-Empfänger`);
  // Gegenprobe auf derselben Ebene: die Suche findet in dieser Datei überhaupt
  // etwas. Sonst wäre die Zeile darüber auch bei einem falschen Pfad grün.
  ok(quelle.includes("space_sync"), "Anker: die gelesene Datei IST der Sync-Empfänger");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
