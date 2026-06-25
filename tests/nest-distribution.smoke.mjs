// Aufgabe 577a — Smoke-Test für die Nest-Verteilungs-Entscheidungen (Schicht 1).
//
// Der echte Modul-Code (`src/app/lib/nest/nest-distribution.ts`) ist rein, hängt
// aber an TS + dem @/-Alias und ist in Node nicht ohne Build importierbar. Wie die
// anderen Wolke-/Sync-Smokes bildet dieser Test die REINE Spezifikation
// eigenständig nach und prüft die Wahrheits-Tabelle + die Halter-/Ziel-Berechnung
// + die Gate-Zuordnung. Bricht die Spezifikation, bricht dieser Test.
//
// Lauf:  node tests/nest-distribution.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── Nachbau der reinen Funktionen (Spiegel von nest-distribution.ts) ──────────
const DEFAULT = "all";
const placementFor = (map, deviceId, area) =>
  map[deviceId]?.placements?.[area] ?? DEFAULT;
const holdsLocally = (p) => p === "all" || p === "only-this";
const emits = (p) => p !== "only-this";
const dropAfterPush = (p) => p === "not-this";
const holderDeviceIds = (map, area, known) =>
  known.filter((id) => placementFor(map, id, area) === "all");
const pushTargets = (map, area, own, known) =>
  holderDeviceIds(map, area, known).filter((id) => id !== own);
const areaSafety = (map, area, known) => {
  const h = holderDeviceIds(map, area, known);
  return { holderCount: h.length, anyHolder: h.length > 0 };
};
const nestGateAreaForEvent = (t) => {
  if (
    t === "contact_add" || t === "contact_remove" || t === "contact_block" ||
    t === "contact_unblock" || t === "snapshot" || t === "chat_message_mirror" ||
    t === "chat_messages_snapshot"
  ) return "people";
  if (t.startsWith("calendar_")) return "day";
  return null;
};

// ── 1) Wahrheits-Tabelle der drei Optionen ────────────────────────────────────
expect("all: hält+sendet, kein drop", [holdsLocally("all"), emits("all"), dropAfterPush("all")], [true, true, false]);
expect("only-this: hält, sendet NICHT, kein drop", [holdsLocally("only-this"), emits("only-this"), dropAfterPush("only-this")], [true, false, false]);
expect("not-this: hält NICHT, sendet, drop", [holdsLocally("not-this"), emits("not-this"), dropAfterPush("not-this")], [false, true, true]);

// ── 2) Standard ist `all`, wenn keine Wahl angekündigt ────────────────────────
expect("placementFor default = all", placementFor({}, "devX", "photos"), "all");
expect("placementFor leere placements = all", placementFor({ d1: { deviceId: "d1", placements: {}, updatedAt: "t" } }, "d1", "videos"), "all");

// ── 3) Szenario: Handy + Laptop halten Fotos, Kiosk schiebt weg ───────────────
const known = ["phone", "laptop", "kiosk"];
const map = {
  phone: { deviceId: "phone", placements: { photos: "all" }, updatedAt: "t1" },
  laptop: { deviceId: "laptop", placements: { photos: "all" }, updatedAt: "t1" },
  kiosk: { deviceId: "kiosk", placements: { photos: "not-this" }, updatedAt: "t1" },
};
expect("Halter von Fotos = phone+laptop", holderDeviceIds(map, "photos", known), ["phone", "laptop"]);
expect("Kiosk schiebt Fotos an phone+laptop", pushTargets(map, "photos", "kiosk", known), ["phone", "laptop"]);
expect("Phone spiegelt an Mit-Halter laptop", pushTargets(map, "photos", "phone", known), ["laptop"]);
expect("Sicher-Status Fotos: 2 Halter", areaSafety(map, "photos", known), { holderCount: 2, anyHolder: true });

// ── 4) Warn-Schwelle: niemand auf `all` → kein Halter ─────────────────────────
const noHolders = {
  phone: { deviceId: "phone", placements: { documents: "only-this" }, updatedAt: "t" },
  laptop: { deviceId: "laptop", placements: { documents: "not-this" }, updatedAt: "t" },
};
expect("Dokumente ohne Halter → anyHolder false", areaSafety(noHolders, "documents", ["phone", "laptop"]), { holderCount: 0, anyHolder: false });

// ── 5) Gate-Zuordnung Event → Bereich ─────────────────────────────────────────
expect("contact_add → people", nestGateAreaForEvent("contact_add"), "people");
expect("chat_message_mirror → people", nestGateAreaForEvent("chat_message_mirror"), "people");
expect("snapshot (Kontakte) → people", nestGateAreaForEvent("snapshot"), "people");
expect("calendar_event_add → day", nestGateAreaForEvent("calendar_event_add"), "day");
expect("calendar_snapshot → day", nestGateAreaForEvent("calendar_snapshot"), "day");
expect("cloud_file_added → null (Byte-Bereich, eigener Transport)", nestGateAreaForEvent("cloud_file_added"), null);
expect("call_handled → null (Koordination)", nestGateAreaForEvent("call_handled"), null);
expect("request_snapshot → null", nestGateAreaForEvent("request_snapshot"), null);
expect("nest_placement_announce → null (Steuer-Ebene)", nestGateAreaForEvent("nest_placement_announce"), null);

if (failed) { console.error("\nFEHLGESCHLAGEN"); process.exit(1); }
console.log("\nAlle Nest-Verteilungs-Checks bestanden.");
