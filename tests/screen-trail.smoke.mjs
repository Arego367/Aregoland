// Aufgabe 4114 — „Zurück" führt dorthin, wo der Bildschirm geöffnet wurde.
//
// Zurück aus dem Kalender, geöffnet über „weitere Termine" einer Gruppe,
// landete auf der Startseite statt in der Gruppe. Geprüft wird der eine Weg
// zurück (screen-trail.ts):
//   • Kreis (Gruppe offen) → Kalender → zurück = Kreis mit derselben Gruppe
//   • die Startseite leert den Weg; ohne Herkunft gilt der Ersatz des Bildschirms
//   • ein Sprung auf einen schon besuchten Bildschirm kürzt den Weg (keine Schleife)
//   • ein nicht mehr erreichbarer Bildschirm wird übersprungen
//   • 4015ag: nach einem Neuladen geht Zurück über den Ersatz zur Startseite, nie im Kreis
//
// Läuft als:  npx tsx tests/screen-trail.smoke.mjs

import { trailAfterBack, trailAfterMove, trailBackTarget, trailWithSpot } from "../src/app/lib/screen-trail.ts";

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

// A forward jump onto a visited screen cuts the trail: no loop.
const t3 = walk(["dashboard", "kreis", "calendar", "kreis"]);
eq("jump back onto kreis cuts", t3.map((s) => s.screen), ["kreis"]);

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
  const stop = trailBackTarget(trail, current, fallback, all);
  return { to: stop.screen, trail: trailAfterMove(trailAfterBack(trail, current), stop.screen, "dashboard") };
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
  eq("trailAfterBack takes the open screen and above off", trailAfterBack(walk(["kreis", "family", "calendar"]), "family").map((s) => s.screen), ["kreis"]);
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
