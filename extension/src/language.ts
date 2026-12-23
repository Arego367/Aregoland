/**
 * Which language the extension speaks (6785): the browser's own, among the
 * app's 27, else English — the rule of the app's `deviceLanguage()`
 * (`src/i18n/i18n.ts`). No language switch of its own; the browser reads its
 * language once per start, so it is picked once here too.
 */

const ALIASES: Readonly<Record<string, string>> = { nb: "no", nn: "no" };
export const FALLBACK = "en";

export function browserLanguage(known: readonly string[]): string {
  for (const tag of [...(navigator.languages ?? []), navigator.language]) {
    if (!tag) continue;
    const base = tag.toLowerCase().split("-")[0];
    const code = ALIASES[base] ?? base;
    if (known.includes(code)) return code;
  }
  return FALLBACK;
}

/** The browser language's texts; a text it lacks stands in English. */
export function inBrowserLanguage<T extends Record<string, string>>(table: { en: T } & Record<string, Partial<T>>): { language: string; texts: Readonly<T> } {
  const language = browserLanguage(Object.keys(table));
  return { language, texts: { ...table.en, ...table[language] } };
}

export const isRtl = (language: string): boolean => language === "ar";

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
}
