// Smoke test for the 2944b calendar-core lib fixes (rrule, ics parse/import/export, calendar-grid).
//
// Covers:
//   • rrule.expandRecurrence: BYSETPOS (last weekday), BYMONTHDAY=-1, BYMONTH,
//     DAILY+BYDAY, unparseable rule respects the range, years 0..99 (#9, #19)
//   • truncateRRuleBefore: COUNT kept as remainder, earlier UNTIL kept, "" at
//     the first occurrence (#5); isRRuleEditableInForm (#9)
//   • ics-parse: DURATION in whole days over DST (#10), UTC "Z" (#18), 31 Feb (#18)
//   • ics-import: timed event over the DST night (#11), RECURRENCE-ID override
//     + STATUS:CANCELLED (#2), re-import merge keeps local fields (#3)
//   • ics-export: lone CR / UID injection, octet folding, 29 Feb birthday,
//     multi-day window + recurrence (#16, #17)
//   • calendar-grid: years 0..99, rolling count/days validation (#19, #24)
//
// Run:  TZ=Europe/Berlin npx tsx tests/calendar-ics-rrule.smoke.mjs

globalThis.window ??= globalThis;
if (!globalThis.crypto?.randomUUID) {
  const { webcrypto } = await import("node:crypto");
  globalThis.crypto = webcrypto;
}

const rr = await import("../src/app/lib/rrule.ts");
const parse = await import("../src/app/lib/ics-parse.ts");
const imp = await import("../src/app/lib/ics-import.ts");
const exp = await import("../src/app/lib/ics-export.ts");
const grid = await import("../src/app/lib/calendar-grid.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) passed++;
  else { failed++; console.log(`  FAIL ${name}`, extra ?? ""); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── rrule ───────────────────────────────────────────────────────────────────
{
  const lastWeekday = rr.expandRecurrence("2026-01-30", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-01-01", "2026-04-30");
  check("BYSETPOS=-1: last weekday per month", eq(lastWeekday, ["2026-01-30", "2026-02-27", "2026-03-31", "2026-04-30"]), lastWeekday);

  const lastDay = rr.expandRecurrence("2026-01-31", "FREQ=MONTHLY;BYMONTHDAY=-1", "2026-01-01", "2026-04-30");
  check("BYMONTHDAY=-1: last day of month", eq(lastDay, ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]), lastDay);

  const day15 = rr.expandRecurrence("2026-01-15", "FREQ=MONTHLY;BYMONTHDAY=15", "2026-01-01", "2026-03-31");
  check("BYMONTHDAY=15", eq(day15, ["2026-01-15", "2026-02-15", "2026-03-15"]), day15);

  const yearlyMonths = rr.expandRecurrence("2026-03-01", "FREQ=YEARLY;BYMONTH=3,9;BYMONTHDAY=1", "2026-01-01", "2027-12-31");
  check("YEARLY BYMONTH+BYMONTHDAY", eq(yearlyMonths, ["2026-03-01", "2026-09-01", "2027-03-01", "2027-09-01"]), yearlyMonths);

  const dailyByday = rr.expandRecurrence("2026-10-05", "FREQ=DAILY;BYDAY=MO,WE", "2026-10-05", "2026-10-18");
  check("DAILY+BYDAY limits to the weekdays", eq(dailyByday, ["2026-10-05", "2026-10-07", "2026-10-12", "2026-10-14"]), dailyByday);

  const secondThu = rr.expandRecurrence("2026-01-08", "FREQ=MONTHLY;BYDAY=2TH", "2026-01-01", "2026-03-31");
  check("ordinal BYDAY (2nd Thursday) still works", eq(secondThu, ["2026-01-08", "2026-02-12", "2026-03-12"]), secondThu);

  const count = rr.expandRecurrence("2026-01-01", "FREQ=DAILY;COUNT=3", "2026-01-01", "2026-12-31", ["2026-01-02"]);
  check("COUNT counts exdated occurrences", eq(count, ["2026-01-01", "2026-01-03"]), count);

  check("unparseable rule: start outside range → nothing", rr.expandRecurrence("2026-01-01", "garbage", "2026-02-01", "2026-02-28").length === 0);
  check("unparseable rule: start inside range → start", eq(rr.expandRecurrence("2026-02-03", "garbage", "2026-02-01", "2026-02-28"), ["2026-02-03"]));

  const leap = rr.expandRecurrence("2024-02-29", "FREQ=YEARLY", "2024-01-01", "2028-12-31");
  check("29 Feb yearly → leap years only", eq(leap, ["2024-02-29", "2028-02-29"]), leap);

  const ancient = rr.expandRecurrence("0050-03-01", "FREQ=YEARLY;COUNT=2", "0050-01-01", "0051-12-31");
  check("year 50 stays year 50", eq(ancient, ["0050-03-01", "0051-03-01"]), ancient);

  const dst = rr.expandRecurrence("2026-10-24", "FREQ=DAILY", "2026-10-24", "2026-10-27");
  check("daily over DST night: no day lost", eq(dst, ["2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]), dst);

  // truncateRRuleBefore
  check("COUNT: remainder before the cut", rr.truncateRRuleBefore("FREQ=DAILY;COUNT=10", "2026-01-04", "2026-01-01") === "FREQ=DAILY;COUNT=3");
  check("UNTIL: earlier own UNTIL kept", rr.truncateRRuleBefore("FREQ=WEEKLY;UNTIL=20260110", "2026-03-01", "2026-01-01") === "FREQ=WEEKLY;UNTIL=20260110");
  check("UNTIL: day before the cut", rr.truncateRRuleBefore("FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231", "2026-01-12", "2026-01-05") === "FREQ=WEEKLY;BYDAY=MO;UNTIL=20260111");
  check("cut at the first occurrence → \"\"", rr.truncateRRuleBefore("FREQ=DAILY", "2026-01-01", "2026-01-01") === "");
  check("other parts kept (BYSETPOS)", rr.truncateRRuleBefore("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-03-31", "2026-01-30") === "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;UNTIL=20260330");
  check("legacy call (no start) → UNTIL, COUNT dropped", rr.truncateRRuleBefore("FREQ=DAILY;COUNT=10", "2026-01-04") === "FREQ=DAILY;UNTIL=20260103");

  // isRRuleEditableInForm
  check("editable: weekly BYDAY", rr.isRRuleEditableInForm("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5"));
  check("editable: none", rr.isRRuleEditableInForm(undefined));
  check("not editable: BYSETPOS", !rr.isRRuleEditableInForm("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"));
  check("not editable: BYMONTHDAY", !rr.isRRuleEditableInForm("FREQ=MONTHLY;BYMONTHDAY=-1"));
  check("not editable: DAILY+BYDAY", !rr.isRRuleEditableInForm("FREQ=DAILY;BYDAY=MO"));
  check("not editable: ordinal BYDAY", !rr.isRRuleEditableInForm("FREQ=MONTHLY;BYDAY=2TH"));
  check("not editable: garbage", !rr.isRRuleEditableInForm("garbage"));
}

// ── ics-parse ───────────────────────────────────────────────────────────────
const cal = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR\r\n`;
{
  const [ev] = parse.parseIcsEvents(cal("BEGIN:VEVENT\r\nUID:d\r\nDTSTART;VALUE=DATE:20261024\r\nDURATION:P2D\r\nEND:VEVENT"));
  check("P2D over the October change = 2 days", ev.end?.day === 26 && ev.end?.month === 10, ev.end);
  const [w] = parse.parseIcsEvents(cal("BEGIN:VEVENT\r\nUID:w\r\nDTSTART:20261020T100000\r\nDURATION:P1W\r\nEND:VEVENT"));
  check("P1W over the October change = 7 days, same hour", w.end?.day === 27 && w.end?.hour === 10, w.end);
  check("31 Feb invalid", parse.parseIcsTime("20260231") === null);
  check("29 Feb leap valid", parse.parseIcsTime("20280229") !== null);
  const z = parse.parseIcsTime("20260115T120000Z");
  check("Z converted to local time", z?.hour === new Date(Date.UTC(2026, 0, 15, 12)).getHours());
}

// ── ics-import ──────────────────────────────────────────────────────────────
{
  const [night] = imp.parseIcs(cal("BEGIN:VEVENT\r\nUID:n\r\nDTSTART:20261024T220000\r\nDTEND:20261025T060000\r\nSUMMARY:Nacht\r\nEND:VEVENT"));
  check("Sat 22:00 – Sun 06:00 over the DST night = 8 h window, ends 25th",
    night.endDate === "2026-10-25" && night.duration === "custom" && night.customDurationMinutes === 480, night);

  const text = cal([
    "BEGIN:VEVENT", "UID:s1", "DTSTART:20260105T090000", "DTEND:20260105T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO", "SUMMARY:Serie", "END:VEVENT",
    "BEGIN:VEVENT", "UID:s1", "RECURRENCE-ID:20260112T090000", "DTSTART:20260113T110000", "DTEND:20260113T120000", "SUMMARY:Verschoben", "END:VEVENT",
    "BEGIN:VEVENT", "UID:s1", "RECURRENCE-ID:20260119T090000", "STATUS:CANCELLED", "DTSTART:20260119T090000", "SUMMARY:Abgesagt", "END:VEVENT",
    "BEGIN:VEVENT", "UID:gone", "STATUS:CANCELLED", "DTSTART:20260105T090000", "SUMMARY:Weg", "END:VEVENT",
    "BEGIN:VEVENT", "DTSTART:20260105T090000", "END:VEVENT",
  ].join("\r\n"));
  const events = imp.parseIcs(text, { untitled: "Untitled" });
  const series = events.find((e) => e.id === "ics:s1");
  const moved = events.find((e) => e.id === "ics:s1@20260112");
  check("series keeps its RRULE", series?.rrule === "FREQ=WEEKLY;BYDAY=MO");
  check("override + cancelled → exdates on the series", eq(series?.exdates, ["2026-01-12", "2026-01-19"]), series?.exdates);
  check("override stands alone with derived id, no rule", moved && moved.date === "2026-01-13" && !moved.rrule && moved.title === "Verschoben");
  check("cancelled series dropped", !events.some((e) => e.id === "ics:gone"));
  check("ids unique", new Set(events.map((e) => e.id)).size === events.length);
  check("untitled title from caller", events.some((e) => e.title === "Untitled"));

  const local = { ...series, color: "red", reminders: ["15min"], invitees: [{ deviceId: "x" }], title: "Mein Titel" };
  const merged = imp.mergeReimportedEvent(local, { ...series, title: "Neu", address: undefined });
  check("re-import replaces content, keeps colour/reminders/invitees",
    merged.title === "Neu" && merged.color === "red" && eq(merged.reminders, ["15min"]) && merged.invitees?.length === 1);
}

// ── ics-export ──────────────────────────────────────────────────────────────
{
  const unfold = (s) => s.replace(/\r\n /g, "");
  const base = { id: "e1", title: "T", date: "2026-03-02", startTime: "09:00", duration: "1h", reminder: "none", reminders: [], color: "blue" };
  const build = (events, extra = {}) => exp.generateIcs({
    ownEvents: events, birthdays: [], blocks: [], spaceEvents: [],
    contentTypes: new Set(["events", "birthdays", "blocks"]),
    selectedLayerIds: new Set([exp.PERSONAL_LAYER_ID]),
    rangeStart: "2026-01-01", rangeEnd: "2026-12-31", ...extra,
  });
  {
    const inj = build([{ ...base, id: "x\r\nATTENDEE:evil", title: "a\rb", rrule: "FREQ=DAILY\nATTENDEE:x" }]);
    check("no injected ATTENDEE line", !/\r\nATTENDEE/.test(unfold(inj)), inj);
    check("lone CR in text escaped", unfold(inj).includes("SUMMARY:a\\nb"));
    const longTitle = "Ä".repeat(60) + "😀".repeat(10);
    const folded = build([{ ...base, title: longTitle }]);
    const lines = folded.split("\r\n");
    check("every line ≤ 75 octets", lines.every((l) => Buffer.byteLength(l, "utf8") <= 75), lines.map((l) => Buffer.byteLength(l)));
    check("no surrogate split", !folded.includes("�") && unfold(folded).includes(`SUMMARY:${longTitle}`));
    const bday = build([], { birthdays: [{ id: "b", name: "Leap", date: "02-29" }], rangeStart: "2027-01-01", rangeEnd: "2027-12-31" });
    check("29 Feb birthday: real DTSTART + last-day-of-Feb rule", /DTSTART;VALUE=DATE:20240229/.test(bday) && /BYMONTHDAY=-1/.test(bday), bday);
    const multi = build([{ ...base, endDate: "2026-03-04", spanMode: "daily", rrule: "FREQ=WEEKLY;BYDAY=MO", exdates: ["2026-03-09"] }], { rangeStart: "2026-03-01", rangeEnd: "2026-03-22" });
    const starts = [...unfold(multi).matchAll(/DTSTART:(\d{8})/g)].map((m) => m[1]);
    check("multi-day window + weekly: per-day VEVENTs, exdated week skipped, no RRULE",
      eq(starts, ["20260302", "20260303", "20260304", "20260316", "20260317", "20260318"]) && !/RRULE/.test(multi), starts);
    // 3196: a skipped FIRST day drops only that day, not the week.
    const skip = build([{ ...base, endDate: "2026-03-04", spanMode: "daily", rrule: "FREQ=WEEKLY;BYDAY=MO", skipDays: ["2026-03-09"] }], { rangeStart: "2026-03-01", rangeEnd: "2026-03-15" });
    const skipStarts = [...unfold(skip).matchAll(/DTSTART:(\d{8})/g)].map((m) => m[1]);
    check("skipped first day of a weekly span: the rest of the week stays",
      eq(skipStarts, ["20260302", "20260303", "20260304", "20260310", "20260311"]), skipStarts);
  }
}

// ── calendar-grid ───────────────────────────────────────────────────────────
{
  const d = grid.parseDate("0050-03-01");
  check("parseDate keeps year 50", d.getFullYear() === 50 && d.getMonth() === 2 && d.getDate() === 1);
  check("toDateStr pads the year", grid.toDateStr(d) === "0050-03-01");
  check("rollingCount clamps", grid.rollingCount(2.7) === 2 && grid.rollingCount(10000) === grid.ROLLING_MAX_COUNT && grid.rollingCount("x") === 1);
  check("rollingDays filters", eq(grid.rollingDays([1, 1, 7, -1, 2.5, 0]), [0, 1]));
  const roll = grid.computeRollingDates(grid.parseDate("2026-10-05"), 3.9, [0, 9, 2]);
  check("computeRollingDates with dirty input", eq(roll.map(grid.toDateStr), ["2026-10-05", "2026-10-07", "2026-10-12"]), roll.map(grid.toDateStr));
}

console.log(`calendar-ics-rrule: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
