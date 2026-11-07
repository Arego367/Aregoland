// Was die Kreis-Zeile unter „Nicht zugestellt" sagt (4393, Karte 0.1.68 „It
// says what did not arrive and to whom"; Aras 4393s).
//
// WAS ER HAELT: die Woerter je Sorte aus dem wartenden Ding selbst (Titel,
// Frage, Datum, sonst das nackte Wort) und die Namens-Reihe „Karin" ·
// „Karin und Emma" · „Karin, Emma und Mia" · „Karin, Emma und 2 weitere".
// Die Zeile am echten Schirm haelt tests/kreis-nicht-mehr-senden.spec.ts.
//
// MUTANT (tests/mutants/tests/circle-sending-lines.smoke.mjs.patch): ab vier
// Namen alle aufzaehlen statt „und ‹n› weitere" → 2d rot.
//
// Laeuft als:  npx tsx tests/circle-sending-lines.smoke.mjs
let failed = 0;
const ok = (c, m) => { if (c) console.log(`ok: ${m}`); else { failed++; console.log(`FEHLER: ${m}`); } };
const { circleSendingWhat, circleSendingNames, dayMonth } = await import("../src/app/lib/circle-sending-lines.ts");
const de = JSON.parse((await import("node:fs")).readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8")).kreis;
const t = (k, v = {}) => {
  const s = de[k.replace(/^kreis\./, "")];
  if (typeof s !== "string") return `!${k}`;
  return s.replace(/\{\{(\w+)\}\}/g, (_, n) => String(v[n]));
};
const look = { momentDay: (id) => (id === "m-2" ? "03.11." : null), pinboardOfAttachment: () => "Foto vom See" };

ok(dayMonth("2026-11-05T12:00:00.000Z") === "05.11." && dayMonth("x") === null, "1a: das Datum als TT.MM.");
ok(circleSendingWhat("moment", { kind: "post", momentId: "m-1", moment: { createdAt: "2026-11-05T12:00:00.000Z" } }, look, t) === "Moment vom 05.11.", "1b: ein Moment nennt seinen Tag");
ok(circleSendingWhat("moment", { kind: "react", momentId: "m-2" }, look, t) === "Moment vom 03.11.", "1c: ein Herz nennt den Tag seines Moments");
ok(circleSendingWhat("moment", { kind: "comment", momentId: "m-x" }, look, t) === "Moment", "1d: ohne bekannten Moment das nackte Wort");
ok(circleSendingWhat("poll", { question: "Grillen?" }, look, t) === "Umfrage „Grillen?“", "1e: die Umfrage mit ihrer Frage");
ok(circleSendingWhat("pinboard", { text: "  " }, look, t) === "Pinnwand", "1f: ein Pinnwand-Eintrag ohne Text — das nackte Wort");
ok(circleSendingWhat("attachment", { attachmentId: "a-1" }, look, t, "g") === "Pinnwand „Foto vom See“", "1g: ein Anhang nennt seinen Pinnwand-Eintrag");
ok(circleSendingWhat("cost", { item: { note: "Pizza" } }, look, t) === "Ausgabe „Pizza“", "1h: eine Ausgabe mit ihrer Notiz");
ok(circleSendingWhat("timeline", {}, look, t) === "Änderung an der Gruppe" && circleSendingWhat("areas", {}, look, t) === "Bereiche der Gruppe", "1i: Zeitleiste und Bereiche");
ok(circleSendingWhat("poll", { question: "x".repeat(60) }, look, t).endsWith("…“"), "1j: ein langer Titel wird gekuerzt");
for (const q of ["moment", "pinboard", "attachment", "bring", "food", "meal", "poll", "timetable", "cost", "budget", "areas", "timeline"]) {
  const w = circleSendingWhat(q, {}, look, t);
  ok(!w.startsWith("!"), `1k: jede Sorte hat ihr Wort (${q}: ${w})`);
}

ok(circleSendingNames(["Karin"], t) === "Karin", "2a: ein Name");
ok(circleSendingNames(["Karin", "Emma"], t) === "Karin und Emma", "2b: zwei Namen");
ok(circleSendingNames(["Karin", "Emma", "Mia"], t) === "Karin, Emma und Mia", "2c: drei Namen");
ok(circleSendingNames(["Karin", "Emma", "Mia", "Ben"], t) === "Karin, Emma und 2 weitere", "2d: ab vier „und ‹n› weitere“");
ok(t("kreis.sendingLineTo", { names: "Karin" }) === "an Karin" && t("kreis.sendingShowMore", { count: 2 }) === "2 weitere zeigen", "2e: „an …“ und „2 weitere zeigen“");

if (failed) { console.log(`\ncircle-sending-lines: ${failed} rot.`); process.exit(1); }
console.log("\ncircle-sending-lines: alles gruen.");
