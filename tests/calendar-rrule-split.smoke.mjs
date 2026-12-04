// 2944b #1/#4/#5/#22 — splitting and moving a recurring series (rrule-split.ts).
//
// Runs as:  TZ=Europe/Berlin npx tsx tests/calendar-rrule-split.smoke.mjs

import {
  rrulePart,
  withRRulePart,
  sameRRule,
  occurrencesBefore,
  seriesHasOccurrences,
  shiftRRuleAnchors,
  splitSeriesAt,
  truncateSeriesBefore,
  occurrenceStartOf,
  duplicateAt,
} from "../src/app/lib/rrule-split.ts";
import { expandRecurrence } from "../src/app/lib/rrule.ts";
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
let passed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.error(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const base = {
  id: "m1",
  title: "Kurs",
  startTime: "18:00",
  duration: "1h",
  reminder: "none",
  color: "blue",
};

// ── part editing keeps what it does not know ───────────────────────────────
{
  const r = "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=5";
  check("rrulePart", rrulePart(r, "count") === "5");
  check("withRRulePart replace", withRRulePart(r, "COUNT", "3") === "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3");
  check("withRRulePart drop", withRRulePart(r, "COUNT", undefined) === "FREQ=MONTHLY;BYMONTHDAY=-1");
  check("withRRulePart add", withRRulePart("FREQ=DAILY", "UNTIL", "20261231") === "FREQ=DAILY;UNTIL=20261231");
  check("sameRRule order", sameRRule("FREQ=WEEKLY;BYDAY=MO", "byday=MO;freq=weekly"));
  check("sameRRule differs", !sameRRule("FREQ=WEEKLY;COUNT=3", "FREQ=WEEKLY;COUNT=4"));
}

// ── COUNT continues instead of restarting ──────────────────────────────────
{
  const master = { ...base, date: "2026-10-05", rrule: "FREQ=WEEKLY;COUNT=10", exdates: ["2026-10-12", "2026-11-02"] };
  check("occurrencesBefore", occurrencesBefore(master.date, master.rrule, "2026-10-26") === 3);
  const { head, tail } = splitSeriesAt(master, "2026-10-26", { ...master, date: "2026-10-26", title: "Neu" }, "new1");
  check("head kept", head && head.id === "m1");
  check("head until", head && rrulePart(head.rrule, "UNTIL") === "20261025", head?.rrule);
  check("head no count", head && rrulePart(head.rrule, "COUNT") === undefined, head?.rrule);
  check("head exdates before cut", head && eq(head.exdates, ["2026-10-12"]), head?.exdates);
  check("tail new id", tail.id === "new1");
  check("tail count left", rrulePart(tail.rrule, "COUNT") === "7", tail.rrule);
  check("tail exdates after cut", eq(tail.exdates, ["2026-11-02"]), tail.exdates);
  // Together: the same occurrences as before (minus none) — 10 slots, 2 exdated.
  const all = [
    ...expandRecurrence(head.date, head.rrule, "2026-01-01", "2027-12-31", head.exdates),
    ...expandRecurrence(tail.date, tail.rrule, "2026-01-01", "2027-12-31", tail.exdates),
  ];
  const before = expandRecurrence(master.date, master.rrule, "2026-01-01", "2027-12-31", master.exdates);
  check("split keeps the occurrences", eq(all, before), { all, before });
}

// ── an imported rule the form rebuilt in its own spelling is unchanged ─────
{
  // The form drops INTERVAL=1 / WKST=MO, writes UNTIL as a bare date and BYDAY
  // Monday-first — saving it untouched must still continue COUNT and exdates.
  check("sameRRule spelling", sameRRule("FREQ=WEEKLY;INTERVAL=1;BYDAY=WE,MO;COUNT=10;WKST=MO", "FREQ=WEEKLY;COUNT=10;BYDAY=MO,WE"));
  check("sameRRule until time", sameRRule("RRULE:FREQ=DAILY;UNTIL=20261031T215959Z", "FREQ=DAILY;UNTIL=20261031"));
  check("sameRRule interval differs", !sameRRule("FREQ=WEEKLY;INTERVAL=2", "FREQ=WEEKLY"));
  check("sameRRule wkst differs", !sameRRule("FREQ=WEEKLY;WKST=SU", "FREQ=WEEKLY"));
  const master = { ...base, date: "2026-10-05", rrule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;COUNT=10;WKST=MO", exdates: ["2026-10-12", "2026-11-02"] };
  const { tail } = splitSeriesAt(master, "2026-10-26", { ...master, date: "2026-10-26", rrule: "FREQ=WEEKLY;COUNT=10;BYDAY=MO" }, "imp1");
  check("imported: count continues", rrulePart(tail.rrule, "COUNT") === "7", tail.rrule);
  check("imported: exdates go with the tail", eq(tail.exdates, ["2026-11-02"]), tail.exdates);
  const daily = { ...base, date: "2026-10-01", rrule: "FREQ=DAILY;UNTIL=20261031T215959Z", exdates: ["2026-10-20"] };
  const { tail: t2 } = splitSeriesAt(daily, "2026-10-10", { ...daily, date: "2026-10-10", rrule: "FREQ=DAILY;UNTIL=20261031" }, "imp2");
  check("imported until: exdates go with the tail", eq(t2.exdates, ["2026-10-20"]), t2.exdates);
}

// ── moved start: anchors and exdates move along ────────────────────────────
{
  const master = { ...base, date: "2026-10-05", rrule: "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261130", exdates: ["2026-11-09"] };
  const { head, tail } = splitSeriesAt(master, "2026-10-19", { ...master, date: "2026-10-20" }, "new2");
  check("moved head", head && rrulePart(head.rrule, "UNTIL") === "20261018", head?.rrule);
  check("moved byday", rrulePart(tail.rrule, "BYDAY") === "TU", tail.rrule);
  check("moved until", rrulePart(tail.rrule, "UNTIL") === "20261201", tail.rrule);
  check("moved exdate", eq(tail.exdates, ["2026-11-10"]), tail.exdates);
  const dates = expandRecurrence(tail.date, tail.rrule, "2026-10-01", "2026-12-31", tail.exdates);
  check("moved series starts on its start", dates[0] === "2026-10-20", dates);
  check("moved series length", dates.length === 6, dates);
}

// ── a changed rule is taken as written ─────────────────────────────────────
{
  const master = { ...base, date: "2026-10-05", rrule: "FREQ=WEEKLY;COUNT=10", exdates: ["2026-11-02"] };
  const { tail } = splitSeriesAt(master, "2026-10-26", { ...master, date: "2026-10-26", rrule: "FREQ=DAILY;COUNT=3" }, "n");
  check("changed rule kept", tail.rrule === "FREQ=DAILY;COUNT=3");
  check("changed rule drops old exdates", tail.exdates === undefined);
}

// ── first occurrence: no head, the series is changed in place ──────────────
{
  const master = { ...base, date: "2026-10-05", rrule: "FREQ=DAILY;COUNT=5", exdates: ["2026-10-07"] };
  const { head, tail } = splitSeriesAt(master, "2026-10-05", { ...master, date: "2026-10-06" }, "n");
  check("first: no head", head === null);
  check("first: keeps id", tail.id === "m1");
  check("first: count unchanged", rrulePart(tail.rrule, "COUNT") === "5");
  check("first: exdate moved", eq(tail.exdates, ["2026-10-08"]), tail.exdates);
  check("truncate at first = gone", truncateSeriesBefore(master, "2026-10-05") === null);
  const h = truncateSeriesBefore(master, "2026-10-08");
  check("truncate later keeps head", h && rrulePart(h.rrule, "UNTIL") === "20261007" && eq(h.exdates, ["2026-10-07"]), h);
  // Head whose only remaining occurrences are all exdated → gone, no zombie.
  const z = { ...master, exdates: ["2026-10-05"] };
  check("truncate leaves no invisible head", truncateSeriesBefore(z, "2026-10-06") === null);
}

// ── 3196: skipped days of a span split like exdates ────────────────────────
{
  const master = { ...base, date: "2026-10-05", endDate: "2026-10-07", rrule: "FREQ=WEEKLY;COUNT=6", skipDays: ["2026-10-06", "2026-10-20"] };
  const { head, tail } = splitSeriesAt(master, "2026-10-19", { ...master, date: "2026-10-20", endDate: "2026-10-22" }, "n");
  check("skipDays: head keeps those before the cut", eq(head.skipDays, ["2026-10-06"]), head.skipDays);
  check("skipDays: tail moves those after the cut", eq(tail.skipDays, ["2026-10-21"]), tail.skipDays);
  const changed = splitSeriesAt(master, "2026-10-19", { ...master, date: "2026-10-19", endDate: "2026-10-21", rrule: "FREQ=DAILY;COUNT=3", skipDays: undefined }, "n");
  check("skipDays: changed rule keeps the cut occurrence's", eq(changed.tail.skipDays, ["2026-10-20"]), changed.tail.skipDays);
  const h = truncateSeriesBefore(master, "2026-10-19");
  check("skipDays: truncated head", eq(h.skipDays, ["2026-10-06"]), h.skipDays);
}

// ── series emptiness ───────────────────────────────────────────────────────
{
  check("open series has occurrences", seriesHasOccurrences({ date: "2026-01-01", rrule: "FREQ=DAILY", exdates: ["2026-01-01"] }));
  check("bounded all exdated", !seriesHasOccurrences({ date: "2026-01-01", rrule: "FREQ=DAILY;COUNT=2", exdates: ["2026-01-01", "2026-01-02"] }));
  check("until before start", !seriesHasOccurrences({ date: "2026-01-05", rrule: "FREQ=DAILY;UNTIL=20260101" }));
}

// ── ordinal and month-day anchors ──────────────────────────────────────────
{
  check("ordinal recomputed", rrulePart(shiftRRuleAnchors("FREQ=MONTHLY;BYDAY=2TH", "2026-10-08", "2026-10-09"), "BYDAY") === "2FR");
  check("last stays last", rrulePart(shiftRRuleAnchors("FREQ=MONTHLY;BYDAY=-1FR", "2026-10-30", "2026-10-29"), "BYDAY") === "-1TH");
  check("monthday", rrulePart(shiftRRuleAnchors("FREQ=MONTHLY;BYMONTHDAY=15", "2026-10-15", "2026-10-17"), "BYMONTHDAY") === "17");
  check("weekly multi", rrulePart(shiftRRuleAnchors("FREQ=WEEKLY;BYDAY=MO,SU", "2026-10-05", "2026-10-06"), "BYDAY") === "MO,TU");
  check("no shift no change", shiftRRuleAnchors("FREQ=WEEKLY;BYDAY=MO", "2026-10-05", "2026-10-05") === "FREQ=WEEKLY;BYDAY=MO");
}

// ── occurrence start of a day piece (multi-day occurrence) ─────────────────
{
  const ev = { ...base, date: "2026-10-05", endDate: "2026-10-07", rrule: "FREQ=WEEKLY" };
  check("piece day 3 → start", occurrenceStartOf(ev, "2026-10-14") === "2026-10-12");
  check("piece day 1 → itself", occurrenceStartOf(ev, "2026-10-12") === "2026-10-12");
  check("no piece → itself", occurrenceStartOf(ev, "2026-10-10") === "2026-10-10");
}

// ── 5809: „Duplizieren" on a series starts at the tapped occurrence ────────
{
  // Demo Pizza-Abend: weekly on Fridays since 09.10.2026, tapped on Fri 04.12.
  const master = { ...base, id: "pizza", date: "2026-10-09", rrule: "FREQ=WEEKLY;BYDAY=FR", exdates: ["2026-10-23", "2026-12-18"], splitFrom: "old" };
  const copy = duplicateAt(master, "2026-12-04", "dup1");
  check("dup date = tapped occurrence", copy.date === "2026-12-04", copy.date);
  check("dup new id", copy.id === "dup1");
  check("dup keeps rule", rrulePart(copy.rrule, "FREQ") === "WEEKLY" && rrulePart(copy.rrule, "BYDAY") === "FR", copy.rrule);
  check("dup exdates from there on", eq(copy.exdates, ["2026-12-18"]), copy.exdates);
  check("dup no splitFrom", !("splitFrom" in copy));
  check("dup master untouched", master.date === "2026-10-09" && master.id === "pizza" && master.exdates.length === 2);

  const counted = { ...base, id: "c", date: "2026-10-05", rrule: "FREQ=WEEKLY;COUNT=10" };
  check("dup count left", rrulePart(duplicateAt(counted, "2026-10-26", "d2").rrule, "COUNT") === "7");

  const span = { ...base, id: "s", date: "2026-10-05", endDate: "2026-10-07", rrule: "FREQ=WEEKLY" };
  const spanCopy = duplicateAt(span, occurrenceStartOf(span, "2026-10-14"), "d3");
  check("dup span start", spanCopy.date === "2026-10-12", spanCopy.date);
  check("dup span end moves", spanCopy.endDate === "2026-10-14", spanCopy.endDate);

  const first = duplicateAt(master, "2026-10-09", "d4");
  check("dup first occurrence = whole series", first.date === "2026-10-09" && first.rrule === master.rrule && eq(first.exdates, master.exdates));
  check("dup no instance = master date", duplicateAt(master, null, "d5").date === "2026-10-09");
  const single = { ...base, id: "one", date: "2026-11-01" };
  check("dup single", eq(duplicateAt(single, "2026-11-01", "d6"), { ...single, id: "d6" }));
}

console.log(`calendar-rrule-split: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
