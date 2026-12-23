/**
 * Which language the extension speaks (6785): the browser's own, among the
 * app's 27, else English — the app's own rule (`src/i18n/device-language.ts`).
 * No language switch of its own; the browser reads its language once per
 * start, so it is picked once here too.
 */

import { matchDeviceLanguage } from "@/i18n/device-language";

/** The browser language's texts; a text it lacks stands in English. */
export function inBrowserLanguage<T extends Record<string, string>>(table: { en: T } & Record<string, Partial<T>>): { language: string; texts: Readonly<T> } {
  const language = matchDeviceLanguage((code) => Object.hasOwn(table, code));
  return { language, texts: { ...table.en, ...table[language] } };
}

export const isRtl = (language: string): boolean => language === "ar";

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
}
