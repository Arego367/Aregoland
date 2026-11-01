/**
 * Public holidays of the German states (Stundenplan 4234, card 11 11.31) —
 * computed on the device, no server, no list to download.
 *
 * Only the days a school is closed on a weekday count; Easter Sunday and
 * Whit Sunday (Brandenburg) fall on a Sunday and are left out. Holidays that
 * hold only in parts of a state (Fronleichnam in parts of Saxony and
 * Thuringia, Mariä Himmelfahrt in Bavarian communities, the Augsburg peace
 * festival) are left out too: the plan cannot know the community, and a
 * missing free day is entered by hand, a wrong one would hide the lessons.
 * One-off holidays (Berlin 8 May 2025) are not computed.
 *
 * The names are i18n keys (`kreis.holiday<Key>`), so the reader's language
 * names them.
 */

/** The 16 states by their usual short code. */
export const GERMAN_STATES = ["BW", "BY", "BE", "BB", "HB", "HH", "HE", "MV", "NI", "NW", "RP", "SL", "SN", "ST", "SH", "TH"] as const;
export type GermanState = (typeof GERMAN_STATES)[number];

export interface PublicHoliday {
  /** `YYYY-MM-DD` */
  date: string;
  /** The i18n key suffix: `kreis.holiday${key}`. */
  key: string;
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Easter Sunday (Gregorian, anonymous algorithm) as month and day. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

/** A day `offset` days from Easter Sunday. Noon, so a clock change swallows no day. */
function fromEaster(year: number, offset: number): string {
  const e = easterSunday(year);
  const d = new Date(year, e.month - 1, e.day + offset, 12);
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Buß- und Bettag: the Wednesday before 23 November. */
function repentanceDay(year: number): string {
  const d = new Date(year, 10, 22, 12);
  while (d.getDay() !== 3) d.setDate(d.getDate() - 1);
  return iso(year, 11, d.getDate());
}

const IN: Record<string, readonly string[]> = {
  epiphany: ["BW", "BY", "ST"],
  womensDay: ["BE", "MV"],
  corpusChristi: ["BW", "BY", "HE", "NW", "RP", "SL"],
  assumption: ["SL"],
  childrensDay: ["TH"],
  reformation: ["BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH"],
  allSaints: ["BW", "BY", "NW", "RP", "SL"],
  repentance: ["SN"],
};

/** The public holidays of `state` in `year`, by date. Unknown state: none. */
export function publicHolidays(state: string, year: number): PublicHoliday[] {
  if (!(GERMAN_STATES as readonly string[]).includes(state) || !Number.isInteger(year)) return [];
  const has = (k: keyof typeof IN) => IN[k].includes(state);
  const out: PublicHoliday[] = [
    { date: iso(year, 1, 1), key: "NewYear" },
    { date: fromEaster(year, -2), key: "GoodFriday" },
    { date: fromEaster(year, 1), key: "EasterMonday" },
    { date: iso(year, 5, 1), key: "LabourDay" },
    { date: fromEaster(year, 39), key: "Ascension" },
    { date: fromEaster(year, 50), key: "WhitMonday" },
    { date: iso(year, 10, 3), key: "UnityDay" },
    { date: iso(year, 12, 25), key: "Christmas1" },
    { date: iso(year, 12, 26), key: "Christmas2" },
  ];
  if (has("epiphany")) out.push({ date: iso(year, 1, 6), key: "Epiphany" });
  if (has("womensDay")) out.push({ date: iso(year, 3, 8), key: "WomensDay" });
  if (has("corpusChristi")) out.push({ date: fromEaster(year, 60), key: "CorpusChristi" });
  if (has("assumption")) out.push({ date: iso(year, 8, 15), key: "Assumption" });
  if (has("childrensDay")) out.push({ date: iso(year, 9, 20), key: "ChildrensDay" });
  if (has("reformation")) out.push({ date: iso(year, 10, 31), key: "Reformation" });
  if (has("allSaints")) out.push({ date: iso(year, 11, 1), key: "AllSaints" });
  if (has("repentance")) out.push({ date: repentanceDay(year), key: "Repentance" });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
