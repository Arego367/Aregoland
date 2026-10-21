// Aufgabe 3523 — „Zurück" aus einem Chat führt dorthin, wo er geöffnet wurde.
//
// Zurück aus dem Gruppen-Chat landete unter Menschen — dort steht seit 11.4
// keine Gruppe. Geprüft wird die eine Entscheidung (chat-back.ts):
//   • Gruppen-Chat aus dem Kreis → Kreis; ohne bekannte Herkunft → Kreis; nie Menschen
//   • 1:1 aus dem Kreis (Kind/Verwalter) → Kreis; aus Menschen → Menschen; ohne Herkunft → Menschen
//   • ein kurzer Ausflug (Profil, Einstellungen, …) aus dem Chat behält die Herkunft
//   • Start von der Startseite (Meldung) hat keine Herkunft
//
// Läuft als:  npx tsx tests/chat-back.smoke.mjs

import { chatBackTarget, chatOriginOnOpen } from "../src/app/lib/chat-back.ts";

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

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("chat-back: all ok");
