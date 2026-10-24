// Smoke: Tagebuch-Rückblick und Stimmungs-Verlauf (12.5, 12.6) — the lib side.
//
//   • `entriesOnThisDay` returns today's day and month from EVERY past year,
//     nearest first, with the year distance; today and other days stay out;
//     a leap day is matched by numbers, not by a Date that rolls over (12.5)
//   • `moodWeek` returns the last 7 days ending today; a day without a mood
//     stays empty, a day with several entries takes the latest change (12.6)
//
// Lauf:  npx tsx tests/diary-lookback.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  key: (i) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};

// 3642y: card 12 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const diary = await import("../src/app/lib/diary.ts");

const entry = (id, date, mood = null, updatedAt = "2026-01-01T00:00:00.000Z") =>
  ({ id, date, text: id, mood, photos: [], voices: [], createdAt: updatedAt, updatedAt });

// ── 12.5: „An diesem Tag" ────────────────────────────────────────────────────
const today = new Date(2026, 9, 16, 23, 59); // 16 Oct 2026, late evening
const memories = diary.entriesOnThisDay([
  entry("three", "2023-10-16"),
  entry("one", "2025-10-16"),
  entry("two", "2024-10-16"),
  entry("today", "2026-10-16"),
  entry("other-day", "2025-10-15"),
  entry("other-month", "2025-11-16"),
  entry("bad-date", "16.10.2025"),
], today);
ok("look back: every past year, nearest first", memories.map((m) => m.entry.id).join() === "one,two,three");
ok("look back: the year distance per match", memories.map((m) => m.yearsAgo).join() === "1,2,3");
ok("look back: today's own entry is not a memory", !memories.some((m) => m.entry.id === "today"));
ok("look back: another day or month stays out", !memories.some((m) => m.entry.id.startsWith("other")));
ok("look back: nothing on this day → empty (the card stays away)",
  diary.entriesOnThisDay([entry("x", "2025-03-01")], today).length === 0);
const leap = diary.entriesOnThisDay([entry("leap", "2024-02-29"), entry("march", "2027-03-01")], new Date(2028, 1, 29));
ok("look back: a leap day matches by numbers, 1 March does not", leap.map((m) => `${m.entry.id}:${m.yearsAgo}`).join() === "leap:4");

// ── 12.6: Stimmungs-Verlauf ──────────────────────────────────────────────────
const week = diary.moodWeek([
  entry("early", "2026-10-16", 2, "2026-10-16T08:00:00.000Z"),
  entry("late", "2026-10-16", 5, "2026-10-16T20:00:00.000Z"),
  entry("no-mood", "2026-10-14", null),
  entry("monday", "2026-10-12", 3),
  entry("too-old", "2026-10-09", 1),
], today);
ok("mood week: seven days", week.length === 7);
ok("mood week: from six days back to today", week[0].date === "2026-10-10" && week[6].date === "2026-10-16");
ok("mood week: several entries on a day → the latest change counts", week[6].mood === 5);
ok("mood week: a day without a mood stays empty", week[4].mood === null);
ok("mood week: a day without an entry stays empty", week[5].mood === null && week[1].mood === null);
ok("mood week: a mood inside the week shows", week[2].mood === 3);
ok("mood week: a day before the week stays out", !week.some((d) => d.date === "2026-10-09"));

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
