/**
 * 6785 — the words of the data export's readable files (`auskunft.txt`,
 * `fehlende-daten.txt`, `fehlende-medien.txt`, `nicht-im-export.txt`,
 * `medien-nicht-lesbar.txt`) in the app's language.
 *
 * One table per language (`gdpr-export-words/<language>.json`), loaded when an
 * export is made: the app's vocabulary is read at every start, these long texts
 * almost never. The core plans the lines (`export_archive.rs`) and names each
 * word by its key.
 *
 * The server's Art. 15 block and the reasons of the omissions stand in German in
 * `daten.json`. Such a sentence is found by its exact text in `de.json`; one that
 * is not there — the server has a newer wording than this app — stays German
 * rather than say something the server no longer says.
 */
import i18n from "@/i18n/i18n";

/** A part of a line: data, a word with its arguments, or a German sentence of ours. */
export type ArchivePart = { s: string } | { t: string; args?: Record<string, ArchivePart[]> } | { g: string };
/** A line of the archive's texts; `u` underlines it as a heading. */
export interface ArchiveLine { p: ArchivePart[]; u?: string }

type Table = Readonly<Record<string, string>>;

const tables = import.meta.glob<{ default: Table }>("./gdpr-export-words/*.json");
const pathOf = (language: string) => `./gdpr-export-words/${language}.json`;

/** Names of the app's own buttons inside a sentence: always as the app shows them. */
const BUTTONS: Readonly<Record<string, string>> = {
  export: "settings.gdprExportBtn",
  delete: "settings.resetAccount",
  add: "onboarding.doorDeviceTitle",
  store: "settings.nestRecoveryStore",
  no: "settings.recoveryAskNo",
};

export const archiveButtonNames = (): string[] => Object.values(BUTTONS).map((key) => i18n.t(key));

export interface ArchiveWords {
  language: string;
  /** The lines as the text of a file. */
  text(lines: readonly ArchiveLine[]): string;
  /** German sentences of ours among `lines` this language has no translation for. */
  untranslated(lines: readonly ArchiveLine[]): string[];
}

/** The words of a language; English for one we do not have. */
export async function loadArchiveWords(wanted: string): Promise<ArchiveWords> {
  const base = wanted.toLowerCase().split("-")[0];
  const language = pathOf(base) in tables ? base : "en";
  const [table, german] = (await Promise.all([tables[pathOf(language)](), tables[pathOf("de")]()])).map((m) => m.default);
  const keyOf = new Map(Object.entries(german).map(([key, sentence]) => [sentence, key]));
  const rtl = language === "ar";

  const word = (key: string, values: Readonly<Record<string, string>> = {}): string => {
    const text = table[key];
    if (text === undefined) throw new Error(`data export: no word „${key}“`);
    return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? (BUTTONS[name] ? i18n.t(BUTTONS[name]) : whole));
  };
  // In right-to-left text a value keeps its own reading order (first-strong isolate … pop).
  const value = (text: string) => (rtl && /[\p{L}\p{N}]/u.test(text) ? `\u2068${text}\u2069` : text);
  const join = (parts: readonly ArchivePart[]): string => parts.map((p) => {
    if ("s" in p) return value(p.s);
    if ("t" in p) return word(p.t, Object.fromEntries(Object.entries(p.args ?? {}).map(([k, v]) => [k, join(v)])));
    const key = language === "de" ? undefined : keyOf.get(p.g);
    return key === undefined ? value(p.g) : word(key);
  }).join("");

  return {
    language,
    text: (lines) => lines.map(({ p, u }) => {
      const line = join(p);
      return u ? `${line}\n${u.repeat([...line].length)}` : line;
    }).join("\n"),
    untranslated: (lines) => lines.flatMap(({ p }) => p.flatMap((x) => ("g" in x && !keyOf.has(x.g) ? [x.g] : []))),
  };
}
