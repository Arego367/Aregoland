// Aufgabe 577a — Smoke-Test für die Nest-Verteilungs-Entscheidungen (Schicht 1).
//
// Geprüft wird das ECHTE `src/app/lib/nest/nest-distribution.ts`: die
// Wahrheits-Tabelle der drei Optionen, die Halter-/Ziel-Berechnung und die
// Gate-Zuordnung Topf → Bereich.
//
// 1257p: Bis hierher bildete dieser Test die Funktionen im Testfile NACH — er
// prüfte damit nur seine eigene Kopie, und keine Änderung am Modul konnte ihn
// rot machen. Ein Test, der beim Kaputtmachen des Geprüften grün bleibt, belegt
// nichts (S7). Die Begründung („hängt an TS + dem @/-Alias, in Node nicht ohne
// Build importierbar") trägt nicht: `npx tsx` löst beides auf.
//
// Gegenproben am ECHTEN Modul gefahren: `holdsLocally` auf nur `all` verkuerzt
// -> 1 rot; `emits` auf `true` festgenagelt -> 1 rot; `holderDeviceIds` zaehlt
// `only-this` mit -> 1 rot. (Mit dem alten Nachbau: alle drei gruen.)
//
// Lauf:  npx tsx tests/nest-distribution.smoke.mjs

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

const {
  placementFor,
  holdsLocally,
  emits,
  dropAfterPush,
  holderDeviceIds,
  pushTargets,
  areaSafety,
  nestGateAreaForPot,
} = await import("../src/app/lib/nest/nest-distribution.ts");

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

// ── 5) Gate-Zuordnung Topf → Bereich (Daten-Verteiler, sync-engine.ts) ────────
expect("contact → people", nestGateAreaForPot("contact"), "people");
expect("blocked → people", nestGateAreaForPot("blocked"), "people");
expect("chat_message → people", nestGateAreaForPot("chat_message"), "people");
expect("cal_event → day", nestGateAreaForPot("cal_event"), "day");
expect("cal_invitation → day", nestGateAreaForPot("cal_invitation"), "day");
expect("task → null (nicht gegated)", nestGateAreaForPot("task"), null);
expect("account_device → null (Steuer-Ebene)", nestGateAreaForPot("account_device"), null);
expect("nest_placement → null (Steuer-Ebene)", nestGateAreaForPot("nest_placement"), null);

if (failed) { console.error("\nFEHLGESCHLAGEN"); process.exit(1); }
console.log("\nAlle Nest-Verteilungs-Checks bestanden.");
