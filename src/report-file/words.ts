/**
 * 6785 — the words of a saved report as a file (the PDF, `meldung.txt`,
 * `echtheit.txt`, the files' own name) in the language of whoever saves it:
 * a visitor of a house's public page, or a person in the app.
 *
 * One table for both, all 27 languages in it (`words.json`), loaded when a
 * file is built. The public page must not carry the app's vocabulary
 * (vite.public.config.ts), and a second copy in the app would drift. The core
 * plans which line stands where (`core/src/page_report.rs`,
 * `cards/app/reports/share.rs`) and names each word by its key.
 *
 * What is SENT is not touched: the report keeps its ids and stored names, and
 * `meldung.json` / `pruefwert.json` hold them. The names of the files inside
 * the ZIP are fixed, because aregoland.eu/echtheit looks for them.
 */

/** A planned line: a text, a word of this table with its arguments. `part`: the id of the page's part the text names. */
export type FilePart = { s: string; part?: string } | { t: string; args?: Record<string, FilePart[]> };

type Table = Readonly<Record<string, string>>;

export interface ReportFileWords {
  language: string;
  rtl: boolean;
  /** A word by its key; `{name}` takes the value given. */
  word(key: string, values?: Readonly<Record<string, string>>): string;
  /** A value inside a line: in right-to-left text it keeps its own reading order (a date, an address). */
  value(text: string): string;
  /** A line as the core planned it. */
  line(parts: ReadonlyArray<FilePart>): string;
}

/** The words of a language (`de`, `de-DE`); English for one we do not have. */
export async function loadReportFileWords(wanted: string): Promise<ReportFileWords> {
  const all = (await import("./words.json")).default as Readonly<Record<string, Table>>;
  const base = wanted.toLowerCase().split("-")[0];
  const code = base === "nb" || base === "nn" ? "no" : base;
  const language = Object.prototype.hasOwnProperty.call(all, code) ? code : "en";
  const table = all[language];

  const word: ReportFileWords["word"] = (key, values = {}) => {
    const text = table[key];
    if (text === undefined) throw new Error(`report file: no word „${key}“`);
    return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
  };
  /** Our own name of a part of the page is stored in German; a title the house gave stays as it is. */
  const named = (stored: string, part: string) => (stored === all.de[`part_${part}`] ? word(`part_${part}`) : stored);
  const rtl = language === "ar";
  // First-strong isolate … pop, around the value only: „: " in front of it belongs to the line.
  const value = (text: string) => {
    const [, before, own] = /^([\s:(]*)([^]*)$/.exec(text)!;
    return rtl && /[\p{L}\p{N}]/u.test(own) ? `${before}\u2068${own}\u2069` : text;
  };
  const line: ReportFileWords["line"] = (parts) =>
    parts.map((p) => {
      if ("s" in p) return value(p.part === undefined ? p.s : named(p.s, p.part));
      return word(p.t, Object.fromEntries(Object.entries(p.args ?? {}).map(([k, v]) => [k, line(v)])));
    }).join("");

  return { language, rtl, word, value, line };
}
