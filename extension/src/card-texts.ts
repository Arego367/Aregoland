/** The fill card's few texts in the browser's language (6785) — see `texts.ts`. */
import table from "./card-texts.json";
import { inBrowserLanguage } from "./language";

const found = inBrowserLanguage(table);

export const CARD_LANGUAGE = found.language;
export const CARD_TEXTS = { name: "Aregoland", ...found.texts };
