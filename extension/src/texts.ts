/**
 * The texts of the extension's window and badge (597au) in the app's 27
 * languages (6785), one table in `texts.json`, English the source. The fill
 * card has its own small table (`card-texts.ts`): its content script is one
 * bundle that would carry all of this a second time. The app's language files
 * stay out (3724). „Wolke › Geräte …" are the app's own labels per language:
 * when one changes there, it changes here.
 */
import table from "./texts.json";
import { inBrowserLanguage } from "./language";

const found = inBrowserLanguage(table);

export const LANGUAGE = found.language;
export const TEXTS = { name: "Aregoland", ...found.texts };
