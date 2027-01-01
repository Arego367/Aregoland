/**
 * 6785 — the words of the public pages (a house's page, „Inhalt melden",
 * „Schreib uns", „Echtheit prüfen") in the visitor's language (Aras Q1927).
 *
 * One file per language, `words/<lang>.json`; a visitor loads only their own.
 * English is part of the bundle: it stands for a language we do not have and
 * when the file does not come. No switch and nothing stored — the browser
 * says which language, by the same rule as the app (`matchDeviceLanguage`).
 *
 * This is NOT the app's vocabulary (`src/i18n/locales`), which stays out of
 * this bundle (vite.public.config.ts): a person who reads a legal notice does
 * not load the texts of the whole app. What the house wrote itself is never
 * translated; it carries the house's language (`HouseText`, plain.tsx).
 *
 * The words are read while a page is drawn, so `loadPageWords` runs before the
 * first render (public-main.tsx) and nothing here re-renders.
 */

import { Fragment, createElement, type ReactNode } from "react";
import { matchDeviceLanguage } from "@/i18n/device-language";
import en from "./words/en.json";

type Table = Readonly<Record<string, string>>;
/** A text by its key; a counted one by its name without the plural form (`memberCount`). */
export type PageWord = keyof typeof en extends infer K ? K extends `${infer Name}_one` | `${infer Name}_other` ? Name : K : never;

const FILES = import.meta.glob<Table>(["./words/*.json", "!./words/en.json"], { import: "default" });
const fileOf = (code: string) => `./words/${code}.json`;

let table: Table = en;
let language = "en";

/** The visitor's language among ours, else English. */
export function visitorLanguage(): string {
  return matchDeviceLanguage((code) => code === "en" || fileOf(code) in FILES);
}

/** Loads the words of a language; without its file the pages speak English. Returns what they speak now. */
export async function loadPageWords(wanted: string = visitorLanguage()): Promise<string> {
  let next: Table = en;
  let code = "en";
  const load = FILES[fileOf(wanted)];
  if (load) {
    try {
      next = await load();
      code = wanted;
    } catch {
      /* the file did not come — English */
    }
  }
  table = next;
  language = code;
  return code;
}

/** Every text of the language loaded now, as it stands in its file (scenario `house.public-page-words`). */
export const pageWordList = (): ReadonlyArray<readonly [key: string, text: string]> => Object.entries(table);

/** What the pages speak now. */
export const pageLanguage = (): string => language;
export const pageDirection = (): "ltr" | "rtl" => (language === "ar" ? "rtl" : "ltr");

/** The tag for dates, numbers and plural forms: our `no` is Bokmål, our English is Europe's. */
function formatTag(): string {
  return language === "no" ? "nb" : language === "en" ? "en-GB" : language;
}

export const pageNumber = (value: number, digits = 0): string => value.toLocaleString(formatTag(), { maximumFractionDigits: digits });
export const pageDate = (at: Date, options: Intl.DateTimeFormatOptions): string => at.toLocaleDateString(formatTag(), options);
/** Day and time of a confirmed moment, always UTC. */
export const utcDay = (ms: number): string => pageDate(new Date(ms), { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
export const utcTime = (ms: number): string =>
  new Date(ms).toLocaleTimeString(formatTag(), { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

function raw(key: PageWord, count?: number): string {
  if (count !== undefined) {
    const form = new Intl.PluralRules(formatTag()).select(count);
    const counted = table[`${key}_${form}`] ?? table[`${key}_other`];
    if (counted !== undefined) return counted;
  }
  return table[key] ?? (en as Table)[key] ?? (en as Table)[`${key}_other`] ?? "";
}

/**
 * The text; `{name}` takes the value given, a counted text its form by `n`. A
 * text put in reads in its own direction (U+2068 … U+2069): without that a
 * German title in an Arabic sentence loses its „!" to the other side, and an
 * Arabic one in a German sentence too (6785dh).
 */
export function pageWord(key: PageWord, values: Readonly<Record<string, string | number>> = {}): string {
  const n = typeof values.n === "number" ? values.n : undefined;
  return raw(key, n).replace(/\{(\w+)\}/g, (all, name: string) => {
    const value = values[name];
    return value === undefined ? all : typeof value === "number" ? pageNumber(value) : `\u2068${value}\u2069`;
  });
}

/** As {@link pageWord}, with pieces of the page (a bold word, a file name) in the places. */
export function pageWordParts(key: PageWord, parts: Readonly<Record<string, ReactNode>>): ReactNode {
  return raw(key).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1];
    return createElement(Fragment, { key: i }, name !== undefined && name in parts ? parts[name] : piece);
  });
}
