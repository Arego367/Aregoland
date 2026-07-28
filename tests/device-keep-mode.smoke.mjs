// Aufgabe 851aq — EIN Schalter je Gerät („behalten" / „nur Vorschau").
//
// Prüft die ÜBERFÜHRUNG bestehender Einstellungen. Das ist der heikle Teil: aus
// zwei alten Achsen (Wolke-Modus storage/mirror + Nest-Wahl je Bereich) wird EINE
// Wahl. Dabei darf niemandem still etwas umgeschaltet werden und vor allem darf
// niemand fälschlich auf „nur Vorschau" landen — das würde lokale Originale
// aufgeben, obwohl der Nutzer sie behalten wollte.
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

// ── 1) Beide Achsen halten → behalten ───────────────────────────────────────
ok(
  "Wolke hält + Nest hält → behalten",
  deriveKeepMode("storage", "storage", mapOf(DEV, { photos: "all" }), DEV) === "keep",
);

// ── 2) Beide Achsen halten NICHT → nur Vorschau ─────────────────────────────
{
  const allNotThis = Object.fromEntries(NEST_AREAS.map((a) => [a, "not-this"]));
  ok(
    "Wolke Abbild + ALLE Bereiche nicht-halten → nur Vorschau",
    deriveKeepMode(undefined, "mirror", mapOf(DEV, allNotThis), DEV) === "preview",
  );
}

// ── 3) DER KERN: gemischt → behalten (nie fälschlich Vorschau) ──────────────
ok(
  "Wolke Abbild, aber Nest hält (Standard, nichts gewählt) → behalten",
  deriveKeepMode(undefined, "mirror", {}, DEV) === "keep",
);
ok(
  "Wolke Abbild, ein Bereich hält noch → behalten (im Zweifel behalten)",
  deriveKeepMode(undefined, "mirror", mapOf(DEV, { photos: "not-this", documents: "all" }), DEV) === "keep",
);
ok(
  "Wolke Dauer-Sicherung, Nest überall nicht-halten → behalten (Wolke hält)",
  deriveKeepMode("storage", "storage", mapOf(DEV, { photos: "not-this", videos: "not-this" }), DEV) === "keep",
);
ok(
  "„nur dieses Gerät\" zählt als HALTEN → behalten",
  deriveKeepMode(undefined, "mirror", mapOf(DEV, { photos: "only-this" }), DEV) === "keep",
);

// ── 3b) Die AUSDRÜCKLICHE Wahl entscheidet allein (die Nest-Karte redet nicht mit)
ok(
  "ausdrücklich „nur Vorschau\" schlägt eine haltende Nest-Karte",
  deriveKeepMode("mirror", "mirror", mapOf(DEV, { photos: "all", videos: "all" }), DEV) === "preview",
);
ok(
  "ausdrücklich „behalten\" schlägt eine nicht-haltende Nest-Karte",
  deriveKeepMode("storage", "storage", mapOf(DEV, { photos: "not-this", videos: "not-this", documents: "not-this" }), DEV) === "keep",
);

// ── 4) Privatsphäre bleibt erhalten (sichere Richtung: nichts verlässt das Gerät)
ok(
  "ein einziger privater Bereich → Privatsphäre bleibt AN",
  derivePrivacyOnly(mapOf(DEV, { photos: "only-this", videos: "all" }), DEV) === true,
);
ok(
  "kein privater Bereich → Privatsphäre aus",
  derivePrivacyOnly(mapOf(DEV, { photos: "all", videos: "not-this" }), DEV) === false,
);
ok(
  "leere Karte → Privatsphäre aus",
  derivePrivacyOnly({}, DEV) === false,
);

// ── 5) Abbildung Wahl → Bereichs-Wahl ───────────────────────────────────────
{
  const keepAll = NEST_AREAS.every((a) => placementForArea(a, "keep", false) === "all");
  ok("behalten → überall „alle Geräte\"", keepAll);

  const privAll = NEST_AREAS.every((a) => placementForArea(a, "keep", true) === "only-this");
  ok("Privatsphäre → überall „nur dieses Gerät\"", privAll);

  // Auch bei „nur Vorschau" gewinnt die Privatsphäre (nichts verlässt das Gerät).
  const privPreview = NEST_AREAS.every((a) => placementForArea(a, "preview", true) === "only-this");
  ok("Privatsphäre schlägt auch „nur Vorschau\"", privPreview);

  const bytesDropped = NEST_AREAS.filter(isByteArea).every((a) => placementForArea(a, "preview", false) === "not-this");
  ok("nur Vorschau → Fotos/Videos/Dokumente auf „nicht dieses Gerät\"", bytesDropped);

  const metaKept = NEST_AREAS.filter((a) => !isByteArea(a)).every((a) => placementForArea(a, "preview", false) === "all");
  ok("nur Vorschau → Menschen/Alltag bleiben „alle Geräte\" (winzig, keine Vorschau)", metaKept);
}

// ── 6) Wolke-Modus-Abbildung ────────────────────────────────────────────────
ok("behalten → Wolke-Modus Dauer-Sicherung", cloudModeForKeepMode("keep") === "storage");
ok("nur Vorschau → Wolke-Modus Abbild", cloudModeForKeepMode("preview") === "mirror");

// ── 7) Rundlauf: was gesetzt wurde, wird auch wieder so gelesen ─────────────
{
  // „behalten" schreibt überall `all` → daraus liest sich wieder „behalten".
  const written = Object.fromEntries(NEST_AREAS.map((a) => [a, placementForArea(a, "keep", false)]));
  ok(
    "Rundlauf behalten: geschrieben → wieder als behalten gelesen",
    deriveKeepMode("storage", "storage", mapOf(DEV, written), DEV) === "keep" &&
      derivePrivacyOnly(mapOf(DEV, written), DEV) === false,
  );

  // „nur Vorschau" schreibt Byte-Bereiche auf `not-this`, Metadaten bleiben `all`.
  // Weil Menschen/Alltag weiter halten, MUSS der Wolke-Modus mitentscheiden —
  // sonst läse sich „nur Vorschau" fälschlich wieder als „behalten".
  const writtenPrev = Object.fromEntries(NEST_AREAS.map((a) => [a, placementForArea(a, "preview", false)]));
  ok(
    "Rundlauf nur Vorschau: mit Wolke-Abbild wieder als nur Vorschau gelesen",
    deriveKeepMode(undefined, "mirror", mapOf(DEV, writtenPrev), DEV) === "preview",
  );

  const writtenPriv = Object.fromEntries(NEST_AREAS.map((a) => [a, placementForArea(a, "keep", true)]));
  ok(
    "Rundlauf Privatsphäre: geschrieben → wieder als privat + behalten gelesen",
    derivePrivacyOnly(mapOf(DEV, writtenPriv), DEV) === true &&
      deriveKeepMode(undefined, "mirror", mapOf(DEV, writtenPriv), DEV) === "keep",
  );
}

// ── 7b) DER FALL, DEN DER ERSTE ANLAUF VERPASSTE: reconcile ITERIEREN ───────
// `reconcileOwnPlacements` SCHREIBT die Nest-Karte aus der abgeleiteten Wahl —
// und die Wahl liest sie wieder. Läse sie die Karte als gleichrangige Zweitquelle,
// überstimmte der selbst geschriebene Zustand den Nutzer und „nur Vorschau" wäre
// unerreichbar (die Wahl spränge sofort auf „behalten" zurück). Darum hier der
// echte Rundlauf über mehrere Runden statt einer vorab gesetzten Karte.
const iterate = (explicit, resolved, startPlacements, rounds = 3) => {
  let placements = { ...startPlacements };
  let mode;
  for (let i = 0; i < rounds; i++) {
    const map = mapOf(DEV, placements);
    mode = deriveKeepMode(explicit, resolved, map, DEV);
    const priv = derivePrivacyOnly(map, DEV);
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
  // Standard-Zweitgerät stellt auf „nur Vorschau" (ausdrücklich mirror).
  const r = iterate("mirror", "mirror", {});
  ok("KERN: „nur Vorschau\" bleibt über mehrere Abgleich-Runden bestehen", r.mode === "preview");
  ok(
    "… und die Byte-Bereiche stehen dauerhaft auf „nicht dieses Gerät\"",
    NEST_AREAS.filter(isByteArea).every((a) => r.placements[a] === "not-this"),
  );
}
{
  // Ausdrücklich „behalten" bleibt ebenso stabil.
  const r = iterate("storage", "storage", {});
  ok("„behalten\" bleibt über mehrere Runden bestehen", r.mode === "keep");
}
{
  // Alt-Gerät OHNE ausdrückliche Wahl: Überführung greift und bleibt dann stabil.
  const r = iterate(undefined, "mirror", {});
  ok("Alt-Gerät ohne ausdrückliche Wahl → überführt zu behalten, stabil", r.mode === "keep");
}
{
  // Privat markierter Bereich: bleibt privat, kippt den Modus nicht.
  const r = iterate("mirror", "mirror", { photos: "only-this" });
  ok("privat markierter Bereich bleibt über die Runden erhalten", r.placements.photos === "only-this");
  ok("… und die ausdrückliche Wahl „nur Vorschau\" kippt dadurch nicht", r.mode === "preview");
  ok(
    "… die übrigen Byte-Bereiche folgen der Wahl",
    r.placements.videos === "not-this" && r.placements.documents === "not-this",
  );
}

// ── 8) Fremdes Gerät in der Karte stört nicht ───────────────────────────────
{
  const twoDevices = {
    ...mapOf(DEV, Object.fromEntries(NEST_AREAS.map((a) => [a, "not-this"]))),
    ...mapOf("dev-2", { photos: "all" }),
  };
  ok(
    "die Wahl eines anderen Geräts beeinflusst die eigene nicht",
    deriveKeepMode(undefined, "mirror", twoDevices, DEV) === "preview" &&
      deriveKeepMode(undefined, "mirror", twoDevices, "dev-2") === "keep",
  );
}

console.log(failed === 0 ? "\nALLE TESTS GRÜN" : `\n${failed} FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
