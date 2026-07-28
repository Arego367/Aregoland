// Aufgabe 851aq/851at — EIN Schalter je Gerät („behalten" / „nur Vorschau").
//
// Zwei Dinge stehen hier auf dem Spiel:
//
//  1) DER STANDARD DARF SICH NICHT UMDREHEN. Bisher galt: Hauptgerät (und Nest)
//     behält, alle anderen Geräte nur Vorschau. Der Umbau benennt das nur neu — er
//     schaltet niemandem etwas um. Eine Überführung, die Zweitgeräte auf „behalten"
//     hebt, ließe das alte Tablet ab dem Update die ganze Wolke ziehen (851at).
//
//  2) DIE WAHL DARF SICH NICHT SELBST ÜBERSTIMMEN. `reconcileOwnPlacements` SCHREIBT
//     die Nest-Karte aus der Wahl. Läse die Wahl sie wieder als Quelle, wäre „nur
//     Vorschau" unerreichbar (die Wahl spränge sofort zurück). Genau dieser Fehler
//     war drin; darum unten der Rundlauf über MEHRERE Runden, nicht nur einmaliges
//     Zurücklesen — ein Test, der die Karte vorab setzt, sieht ihn nicht.
//
// Rein rechnende Funktionen (kein Browser nötig) — dafür ist der obere Teil von
// `device-keep-mode.ts` bewusst frei von schweren Importen, wie `nest-distribution.ts`.
//
// Lauf:  npx tsx tests/device-keep-mode.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const {
  deriveKeepMode,
  derivePrivacyOnly,
  placementForArea,
  cloudModeForKeepMode,
} = await import("../src/app/lib/device-keep-mode.ts");
const { NEST_AREAS, isByteArea } = await import("../src/app/lib/nest/nest-types.ts");

/** Baut eine Nest-Karte für EIN Gerät aus Bereich→Wahl. */
const mapOf = (deviceId, placements) => ({
  [deviceId]: { deviceId, placements, updatedAt: "2026-01-01T00:00:00.000Z" },
});

const DEV = "dev-1";

// ── 1) Der STANDARD bleibt, wie er war (851at) ──────────────────────────────
// `resolveCloudDeviceMode` liefert für ein nie umgestelltes Gerät bereits den alten
// Standard: `storage` fürs Hauptgerät und fürs Nest, `mirror` für alle anderen.
ok(
  "nie umgestelltes HAUPTGERÄT → behalten",
  deriveKeepMode(undefined, "storage") === "keep",
);
ok(
  "nie umgestelltes ZWEITGERÄT → nur Vorschau (zieht NICHT plötzlich alles lokal)",
  deriveKeepMode(undefined, "mirror") === "preview",
);

// ── 2) Die AUSDRÜCKLICHE Wahl entscheidet allein ────────────────────────────
ok("ausdrücklich behalten → behalten", deriveKeepMode("storage", "mirror") === "keep");
ok("ausdrücklich nur Vorschau → nur Vorschau", deriveKeepMode("mirror", "storage") === "preview");

// ── 3) Privatsphäre: sichere Richtung (nichts verlässt das Gerät) ───────────
ok(
  "ein einziger privater Bereich → Privatsphäre bleibt AN",
  derivePrivacyOnly(mapOf(DEV, { photos: "only-this", videos: "all" }), DEV) === true,
);
ok(
  "kein privater Bereich → Privatsphäre aus",
  derivePrivacyOnly(mapOf(DEV, { photos: "all", videos: "not-this" }), DEV) === false,
);
ok("leere Karte → Privatsphäre aus", derivePrivacyOnly({}, DEV) === false);
ok(
  "die Wahl eines anderen Geräts beeinflusst die eigene Privatsphäre nicht",
  derivePrivacyOnly(
    { ...mapOf(DEV, { photos: "all" }), ...mapOf("dev-2", { photos: "only-this" }) },
    DEV,
  ) === false,
);

// ── 4) Abbildung Wahl → Bereichs-Wahl ───────────────────────────────────────
{
  ok(
    "behalten → überall „alle Geräte\"",
    NEST_AREAS.every((a) => placementForArea(a, "keep", false) === "all"),
  );
  ok(
    "Privatsphäre → überall „nur dieses Gerät\"",
    NEST_AREAS.every((a) => placementForArea(a, "keep", true) === "only-this"),
  );
  ok(
    "Privatsphäre schlägt auch „nur Vorschau\" (nichts verlässt das Gerät)",
    NEST_AREAS.every((a) => placementForArea(a, "preview", true) === "only-this"),
  );
  ok(
    "nur Vorschau → Fotos/Videos/Dokumente auf „nicht dieses Gerät\"",
    NEST_AREAS.filter(isByteArea).every((a) => placementForArea(a, "preview", false) === "not-this"),
  );
  ok(
    "nur Vorschau → Menschen/Alltag bleiben „alle Geräte\" (winzig, keine Vorschau)",
    NEST_AREAS.filter((a) => !isByteArea(a)).every((a) => placementForArea(a, "preview", false) === "all"),
  );
}

// ── 5) Wolke-Modus-Abbildung ────────────────────────────────────────────────
ok("behalten → Wolke-Modus Dauer-Sicherung", cloudModeForKeepMode("keep") === "storage");
ok("nur Vorschau → Wolke-Modus Abbild", cloudModeForKeepMode("preview") === "mirror");

// ── 6) DER FIXPUNKT: reconcile ITERIEREN ────────────────────────────────────
// Bildet nach, was `reconcileOwnPlacements` tut: aus der Wahl die Bereiche
// schreiben — Runde für Runde. Ein stabiler Zustand ist Pflicht; kippt der Modus
// zwischen zwei Runden, hat sich die Wahl selbst überstimmt.
const iterate = (explicit, resolved, startPlacements, rounds = 3) => {
  let placements = { ...startPlacements };
  let mode;
  for (let i = 0; i < rounds; i++) {
    mode = deriveKeepMode(explicit, resolved);
    const next = { ...placements };
    for (const a of NEST_AREAS) {
      if (placements[a] === "only-this") continue; // privat bleibt privat
      next[a] = placementForArea(a, mode, false);
    }
    placements = next;
  }
  return { mode, placements };
};

{
  const r = iterate("mirror", "mirror", {});
  ok("KERN: „nur Vorschau\" bleibt über mehrere Abgleich-Runden bestehen", r.mode === "preview");
  ok(
    "… und die Byte-Bereiche stehen dauerhaft auf „nicht dieses Gerät\"",
    NEST_AREAS.filter(isByteArea).every((a) => r.placements[a] === "not-this"),
  );
}
{
  const r = iterate("storage", "storage", {});
  ok("„behalten\" bleibt über mehrere Runden bestehen", r.mode === "keep");
  ok("… und die Bereiche stehen dauerhaft auf „alle Geräte\"",
    NEST_AREAS.every((a) => r.placements[a] === "all"));
}
{
  // Alt-Gerät ohne ausdrückliche Wahl (Zweitgerät): bleibt beim alten Standard.
  const r = iterate(undefined, "mirror", {});
  ok("Alt-Zweitgerät bleibt stabil auf „nur Vorschau\"", r.mode === "preview");
}
{
  // Privat markierter Bereich: bleibt privat und kippt die Wahl nicht.
  const r = iterate("mirror", "mirror", { photos: "only-this" });
  ok("privat markierter Bereich bleibt über die Runden erhalten", r.placements.photos === "only-this");
  ok("… und die ausdrückliche Wahl „nur Vorschau\" kippt dadurch nicht", r.mode === "preview");
  ok(
    "… die übrigen Byte-Bereiche folgen der Wahl",
    r.placements.videos === "not-this" && r.placements.documents === "not-this",
  );
}

console.log(failed === 0 ? "\nALLE TESTS GRÜN" : `\n${failed} FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
