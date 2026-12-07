// Aufgabe 3523 — „Zurück" aus einem Chat führt dorthin, wo er geöffnet wurde.
//
// Zurück aus dem Gruppen-Chat landete unter Menschen — dort steht seit 11.4
// keine Gruppe. Geprüft wird die eine Entscheidung (chat-back.ts):
//   • Gruppen-Chat aus dem Kreis → Kreis; ohne bekannte Herkunft → Kreis; nie Menschen
//   • 1:1 aus dem Kreis (Kind/Verwalter) → Kreis; aus Menschen → Menschen; ohne Herkunft → Menschen
//   • ein kurzer Ausflug (Profil, Einstellungen, …) aus dem Chat behält die Herkunft
//   • Start von der Startseite (Meldung) hat keine Herkunft
//   • 4220v: Kreis → Gruppen-Chat → Gruppen-Profil → Zurück … endet auf der
//     Startseite und dreht sich nicht im Kreis (der Chat folgt dem Pfad)
//   • 4673 (Support #218): ein Chat ohne Halt darunter (Meldung, gemerkte
//     Stelle) → Zurück → Menschen → Zurück → Startseite, nicht wieder der Chat
//
// Läuft als:  npx tsx tests/chat-back.smoke.mjs

import { chatBackStop, chatBackTarget, chatOriginOnOpen } from "../src/app/lib/chat-back.ts";
import { trailAfterMove, trailBack } from "../src/app/lib/screen-trail.ts";

let failed = 0;
const eq = (name, got, want) => {
  if (got === want) console.log(`ok   ${name}`);
  else { failed++; console.error(`FAIL ${name}: ${got} != ${want}`); }
};

eq("group from kreis", chatBackTarget(true, chatOriginOnOpen("kreis", null)), "kreis");
eq("group without origin", chatBackTarget(true, null), "kreis");
eq("group never menschen", chatBackTarget(true, "menschen"), "kreis");
eq("group from calendar", chatBackTarget(true, chatOriginOnOpen("calendar", null)), "calendar");
eq("1:1 from kreis", chatBackTarget(false, chatOriginOnOpen("kreis", null)), "kreis");
eq("1:1 from menschen", chatBackTarget(false, chatOriginOnOpen("menschen", "kreis")), "menschen");
eq("1:1 without origin", chatBackTarget(false, null), "menschen");
eq("trip keeps origin", chatOriginOnOpen("settings", "kreis"), "kreis");
eq("chat switch keeps origin", chatOriginOnOpen("chatConversation", "kreis"), "kreis");
eq("dashboard has none", chatOriginOnOpen("dashboard", "kreis"), null);

// ── 4220v: the walk back, as App.tsx does it ────────────────────────────────
// goBack (every screen) walks the trail; leaveChat (the chat) asks chatBackStop.
// A back press on the group profile restores the chat with openChat, which
// sets the origin from the screen it leaves — that is how the loop closed.
// 4673: every back press — the chat's and every other screen's — takes the
// open screen off the trail first (6050: trailBack cuts to the stop), as App.tsx does.
function walkBack(path, isGroup = true) {
  let trail = [];
  let screen = "dashboard";
  let origin = null;
  const move = (to) => {
    if (to === "chatConversation") origin = chatOriginOnOpen(screen, origin);
    screen = to;
    trail = trailAfterMove(trail, to, "dashboard");
  };
  for (const s of path) move(s);
  const seen = [];
  for (let i = 0; i < 12 && screen !== "dashboard"; i++) {
    const b = screen === "chatConversation"
      ? chatBackStop(trail, "chatConversation", isGroup, chatBackTarget(isGroup, origin), () => true)
      : trailBack(trail, screen, "dashboard", () => true);
    const next = b.stop.screen;
    trail = b.trail;
    seen.push(next);
    move(next);
  }
  return seen;
}
const loopWalk = walkBack(["kreis", "chatConversation", "groupProfile"]);
eq("4220v: profile opened from the chat — back ends on the start page", loopWalk[loopWalk.length - 1], "dashboard");
eq("4220v: …in three presses (chat, circle, start page)", loopWalk.join(">"), "chatConversation>kreis>dashboard");
const fromProfile = walkBack(["kreis", "groupProfile", "chatConversation"]);
eq("4220v: chat opened from the group profile goes back to it, then on", fromProfile.join(">"), "groupProfile>kreis>dashboard");
const fromCalendar = walkBack(["calendar", "chatConversation"]);
eq("4220v: chat from the calendar goes back to the calendar", fromCalendar.join(">"), "calendar>dashboard");
eq("4220v: no trail (notification) → the origin rule", chatBackStop([{ screen: "chatConversation" }], "chatConversation", true, "kreis", () => true).stop.screen, "kreis");
eq("4220v: a group chat never back to Menschen", chatBackStop([{ screen: "menschen" }, { screen: "chatConversation" }], "chatConversation", true, "kreis", () => true).stop.screen, "kreis");

// 4673 (Support #218): the chat opened as the first screen (notification tap,
// restored spot) — the trail starts at the chat itself.
function walkBackFrom(first, isGroup) {
  return walkBack([first], isGroup);
}
const fromNotification = walkBackFrom("chatConversation", false);
eq("4673: 1:1 chat from a notification — back to Menschen, then the start page", fromNotification.join(">"), "menschen>dashboard");
const groupFromNotification = walkBackFrom("chatConversation", true);
eq("4673: group chat from a notification — back to the circle, then the start page", groupFromNotification.join(">"), "kreis>dashboard");
const oneToOne = walkBack(["menschen", "chatConversation"], false);
eq("4673: 1:1 chat from Menschen — back to Menschen, then the start page", oneToOne.join(">"), "menschen>dashboard");

// 6050: Menschen → chat → settings (head menu) → Menschen → back = settings, then the chat.
const revisit = walkBack(["menschen", "chatConversation", "settings", "menschen"], false);
eq("6050: revisit keeps the way back one step at a time", revisit.join(">"), "settings>chatConversation>menschen>dashboard");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("chat-back: all ok");
