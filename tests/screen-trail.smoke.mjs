// Aufgabe 4114 — „Zurück" führt dorthin, wo der Bildschirm geöffnet wurde.
//
// Zurück aus dem Kalender, geöffnet über „weitere Termine" einer Gruppe,
// landete auf der Startseite statt in der Gruppe. Geprüft wird der eine Weg
// zurück (screen-trail.ts):
//   • Kreis (Gruppe offen) → Kalender → zurück = Kreis mit derselben Gruppe
//   • die Startseite leert den Weg; ohne Herkunft gilt der Ersatz des Bildschirms
//   • 6050: ein Sprung auf einen schon besuchten Bildschirm legt ihn oben drauf —
//     Menschen → Chat → Einstellungen → Menschen → zurück = Einstellungen
//   • 6050: zurück auf den Bildschirm direkt darunter nimmt den offenen ab (A → B → A)
//   • ein nicht mehr erreichbarer Bildschirm wird übersprungen
//   • 4015ag: nach einem Neuladen geht Zurück über den Ersatz zur Startseite, nie im Kreis
//
// Läuft als:  npx tsx tests/screen-trail.smoke.mjs

import { TRAIL_MAX, parseTrail, trailAfterMove, trailBack, trailBackTarget, trailWithSpot } from "../src/app/lib/screen-trail.ts";

let failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) console.log(`ok   ${name}`);
  else { failed++; console.error(`FAIL ${name}: ${g} != ${w}`); }
};
const all = () => true;
const walk = (screens, spots = {}) => {
  let trail = [];
  let here = null;
  for (const s of screens) {
    if (here && spots[here]) trail = trailWithSpot(trail, here, spots[here]);
    trail = trailAfterMove(trail, s, "dashboard");
    here = s;
  }
  return trail;
};

// The reported case.
const t1 = walk(["dashboard", "kreis", "calendar"], { kreis: { groupId: "g1" } });
eq("calendar from group → kreis", trailBackTarget(t1, "calendar", "dashboard", all), { screen: "kreis", spot: { groupId: "g1" } });

// Kreis itself from the start page → start page.
eq("kreis from dashboard → dashboard", trailBackTarget(walk(["dashboard", "kreis"]), "kreis", "dashboard", all).screen, "dashboard");

// Calendar → house tasks → back to the calendar, then back to the start page.
const t2 = walk(["dashboard", "calendar", "spaces"]);
eq("spaces from calendar → calendar", trailBackTarget(t2, "spaces", "dashboard", all).screen, "calendar");
const t2b = trailAfterMove(t2, "calendar", "dashboard");
eq("after back, calendar → dashboard", trailBackTarget(t2b, "calendar", "dashboard", all).screen, "dashboard");

// 6050 (Aras): a forward jump onto a visited screen goes on top — back is one step.
const t3 = walk(["dashboard", "menschen", "chatConversation", "settings", "menschen"]);
eq("6050: jump onto menschen stacks", t3.map((s) => s.screen), ["menschen", "chatConversation", "settings", "menschen"]);
eq("6050: back from the second menschen → settings", trailBackTarget(t3, "menschen", "dashboard", all).screen, "settings");
// …and the walk back takes one step each time, then ends on the start page.
{
  let trail = t3, here = "menschen";
  const went = [];
  for (let i = 0; i < 8 && here !== "dashboard"; i++) {
    const b = trailBack(trail, here, "dashboard", all);
    trail = trailAfterMove(b.trail, b.stop.screen, "dashboard");
    here = b.stop.screen;
    went.push(here);
  }
  eq("6050: back, back, back, back", went.join(">"), "settings>chatConversation>menschen>dashboard");
}
// Going to the screen right below is the way back, not a new stop (A → B → A).
eq("6050: A → B → A takes B off", walk(["menschen", "settings", "menschen"]).map((s) => s.screen), ["menschen"]);
eq("6050: A ↔ B never piles up", walk(["kreis", "family", "kreis", "family", "kreis"]).map((s) => s.screen), ["kreis"]);
// The trail stays bounded.
{
  const long = [];
  for (let i = 0; i < 3 * TRAIL_MAX; i++) long.push(["kreis", "calendar", "spaces"][i % 3]);
  eq("6050: trail bounded", walk(long).length, TRAIL_MAX);
}

// 6050f: a deep link / toast tap while the app is open (aregoland-open-* →
// setCurrentScreen) is a move like any other: back returns to the page before it.
eq("6050f: toast opens settings over the calendar → back = calendar", trailBackTarget(walk(["kreis", "calendar", "settings"]), "settings", "dashboard", all).screen, "calendar");
eq("6050f: toast opens family over spaces → back = spaces", trailBackTarget(walk(["spaces", "family"]), "family", "kreis", all).screen, "spaces");

// Header trip: settings opened from the calendar returns there.
eq("settings from calendar → calendar", trailBackTarget(walk(["calendar", "settings"]), "settings", "dashboard", all).screen, "calendar");

// Start page empties the trail.
eq("dashboard empties", walk(["kreis", "calendar", "dashboard"]), []);

// Without any stop (opened by a notification), the screen's own fallback.
eq("no origin → fallback", trailBackTarget([], "family", "kreis", all).screen, "kreis");

// A stop the account can no longer reach is skipped.
const t4 = walk(["dashboard", "kreis", "spaces", "calendar"]);
eq("unreachable spaces skipped", trailBackTarget(t4, "calendar", "dashboard", (s) => s !== "spaces").screen, "kreis");

// A house left on its tab opens there again.
const t5 = walk(["spaces", "calendar"], { spaces: { space: { spaceId: "h1", tab: "tasks" } } });
eq("house spot kept", trailBackTarget(t5, "calendar", "dashboard", all).spot, { space: { spaceId: "h1", tab: "tasks" } });

// 4015ag: after a reload the trail is only the restored screen. Back presses as
// App.tsx's goBack does them: the target, then the open screen off, then the move.
const back = (trail, current, fallback) => {
  const b = trailBack(trail, current, fallback, all);
  return { to: b.stop.screen, trail: trailAfterMove(b.trail, b.stop.screen, "dashboard") };
};
{
  // Guardian: Familie & Kinder (fallback Kreis) ↔ Kreis (fallback Startseite).
  const fallbacks = { family: "kreis", kreis: "dashboard", guardians: "kreis" };
  for (const start of ["family", "guardians"]) {
    let trail = walk([start]);
    let here = start;
    const went = [];
    for (let i = 0; i < 4 && here !== "dashboard"; i++) {
      const b = back(trail, here, fallbacks[here]);
      went.push(b.to);
      trail = b.trail;
      here = b.to;
    }
    eq(`reload on ${start}: back reaches the start page`, went, ["kreis", "dashboard"]);
  }
  // A walked trail is unchanged by it: Kreis → Kalender → back → Kreis → back → Start.
  let t = walk(["kreis", "calendar"]);
  const b1 = back(t, "calendar", "dashboard");
  const b2 = back(b1.trail, b1.to, "dashboard");
  eq("walked trail: back, back", [b1.to, b2.to], ["kreis", "dashboard"]);
  eq("6050: back cuts to the stop it goes to", trailBack(walk(["kreis", "family", "calendar"]), "calendar", "dashboard", all).trail.map((s) => s.screen), ["kreis", "family"]);
  eq("6050: a skipped stop comes off too", trailBack(walk(["kreis", "family", "calendar"]), "calendar", "dashboard", (s) => s !== "family").trail.map((s) => s.screen), ["kreis"]);
  eq("6050: no stop → fallback, empty trail", trailBack(walk(["family"]), "family", "kreis", all), { stop: { screen: "kreis" }, trail: [] });
}

// 6050e: the trail read back after a reload — back still one step at a time.
{
  const kept = JSON.parse(JSON.stringify(walk(["menschen", "chatConversation", "settings", "menschen"], {})));
  const isScreen = (s) => s !== "qrcode";
  const back1 = trailBack(parseTrail(kept, isScreen), "menschen", "dashboard", all);
  eq("6050e: after a reload back from menschen → settings", back1.stop.screen, "settings");
  eq("6050e: parseTrail drops junk and keeps spots", parseTrail([{ screen: "kreis", spot: { groupId: "g" } }, { screen: "qrcode" }, "x", { screen: 3 }, { screen: "spaces", spot: { space: { spaceId: "h", tab: 9 } } }], isScreen), [{ screen: "kreis", spot: { groupId: "g" } }, { screen: "spaces" }]);
  eq("6050e: parseTrail bounded", parseTrail(Array.from({ length: TRAIL_MAX + 9 }, () => ({ screen: "kreis" })), isScreen).length, TRAIL_MAX);
  eq("6050e: parseTrail of nothing", parseTrail(undefined, isScreen), []);
}

// 6050s: Settings unmounts when left — the open page rides on the trail and
// back opens it again (Einstellungen › Darstellung → Hilfe → back = Darstellung).
{
  const page = { submenu: "appearance", moduleId: null, direct: false };
  let trail = trailAfterMove([], "settings", "dashboard");
  trail = trailWithSpot(trail, "settings", { settings: page });
  trail = trailAfterMove(trail, "help", "dashboard");
  const back = trailBack(trail, "help", "dashboard", () => true);
  eq("6050s: back from Hilfe lands on the settings page that was open", back.stop, { screen: "settings", spot: { settings: page } });
  eq("6050s: parseTrail keeps a settings spot", parseTrail([{ screen: "settings", spot: { settings: { submenu: "module", moduleId: "cloud", direct: true } } }], () => true), [{ screen: "settings", spot: { settings: { submenu: "module", moduleId: "cloud", direct: true } } }]);
  eq("6050s: parseTrail drops a broken settings spot", parseTrail([{ screen: "settings", spot: { settings: { submenu: 4 } } }], () => true), [{ screen: "settings" }]);
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
