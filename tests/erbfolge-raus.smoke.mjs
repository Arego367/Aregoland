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
// Both are measured at the same function (`stripErbfolgeAltfelder`), plus the
// anchor: the fields that must LIVE ON. Without it every line here would be
// green even if the stripper emptied the whole space stand. The receive path
// is measured by driving the real sync receiver (block 5, since 2373), not by
// reading its text.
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

// ── 5. The receive path really strips: `handleMessage` driven ───────────────
//
// The four blocks above measure the function. Whether the sync receiver USES
// it on the stand it stores cannot be seen from them — and that is exactly
// where the way back sits (reason 2 in the header). Until 2373 this block only
// asked whether the call's name stood in the listener's text, and block 4
// rebuilt the merge by hand; with `stripErbfolgeAltfelder(mergedSpace);`
// commented out, every line stayed green (1352h).
//
// Now `handleMessage` is cut out of the listener and DRIVEN with a
// `space_sync` from the founder, with the real modules the file imports
// (`importsFor`) — only the sinks that write elsewhere (`replace*`, `write*`,
// `notify*`, `post*`, `set*`, `ensure*`, `fire*`, `send*`, `dispatch*`,
// `applyIncoming*`) stay recording stubs. The local stand is read raw, with the
// four legacy fields still in it, exactly as an old device holds it. Measured
// is what reaches `writeLocal(SPACES_KEY, …)`, not how the line before it is
// called. Counter-probe: the same drive with a no-op in place of the stripper
// stores the legacy fields — so they really flow through the merge, and it is
// the call on the receive path that takes them out.
console.log("\n── Empfangs-Pfad, gefahren ──");
{
  const { cut, drive, settle, importsFor, parse, ts } = await import("./harness/source-reader.mjs");
  const LISTENER = "src/app/hooks/use-inbox-listener.ts";
  const handler = cut(LISTENER, "handleMessage");
  ok(!!handler.node, "stage: handleMessage is cut out of the listener");
  const sinks = /^(replace|write|notify|post|set|ensure|fire|send|dispatch|applyIncoming)/;
  const names = [];
  for (const s of parse(LISTENER).statements) {
    if (!ts.isImportDeclaration(s) || !s.importClause || s.importClause.isTypeOnly) continue;
    if (!s.moduleSpecifier.text.startsWith("@/")) continue;
    const nb = s.importClause.namedBindings;
    if (nb && ts.isNamedImports(nb)) {
      for (const e of nb.elements) if (!e.isTypeOnly && !sinks.test(e.name.text)) names.push(e.name.text);
    }
  }
  const real = await importsFor(LISTENER, names);
  ok(real.stripErbfolgeAltfelder === stripErbfolgeAltfelder,
    "stage: the listener imports the same stripper the blocks above measure");
  const ICH = "AC-ICH";
  const lokal = () => [{
    ...altesHaus(),
    members: [...altesHaus().members, { deviceId: ICH, role: "member", roles: ["member"], joinedAt: "2026-01-01T00:00:00.000Z" }],
  }];
  const fahre = async (override = {}) => {
    const writes = [];
    const scope = {
      ...real,
      ...override,
      admitInboxMessage: () => ({ pass: true }),
      // 3301 (F6): no frame here is another own identity's.
      routeIdentityFrame: () => false,
      // 3301 (H3): the line's own instance of the handler.
      lineOwner: true,
      furtherId: null,
      spaceSyncApplyChain: Promise.resolve(),
      readLocal: (k) => (k === SPACES_KEY ? JSON.stringify(lokal()) : null),
      writeLocal: (k, v) => { writes.push([k, v]); },
      identity: { deviceId: ICH },
    };
    const lauf = handler.node ? drive(handler.text, scope, { name: LISTENER }) : null;
    lauf?.value({ send() {}, close() {} }, { data: JSON.stringify({
      type: "space_sync", space_id: "space-alt", founderId: "AC-GRUENDER", name: "Gemeinde Musterhausen",
      members: altesHaus().members, founderGoneAction: "dissolve",
    }) }, { senderDeviceId: "AC-GRUENDER" });
    await settle(50);
    const w = writes.filter(([k]) => k === SPACES_KEY).at(-1);
    return w ? JSON.parse(w[1]).find((s) => s.id === "space-alt") : null;
  };

  ok(ERBFOLGE_ALTFELDER.every((f) => f in lokal()[0]),
    "anchor: the local stand the receiver reads carries all four legacy fields");
  const gespeichert = await fahre();
  ok(!!gespeichert, "driven: the founder's space_sync reaches the store (the path runs to its end)");
  for (const feld of ERBFOLGE_ALTFELDER) {
    ok(!!gespeichert && !(feld in gespeichert), `driven: \`${feld}\` is not in the stored stand after a sync`);
  }
  ok(gespeichert?.founderGoneAction === "dissolve" && gespeichert?.members?.length === 3
    && gespeichert?.founderLastSeen === "2026-08-20T09:00:00.000Z",
    "anchor driven: choice, heartbeat and roster survive the receive path");

  const ohne = await fahre({ stripErbfolgeAltfelder: () => false });
  ok(!!ohne && ERBFOLGE_ALTFELDER.every((f) => f in ohne),
    "counter-probe driven: with a no-op stripper the legacy fields reach the store (the drive sees them)");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
