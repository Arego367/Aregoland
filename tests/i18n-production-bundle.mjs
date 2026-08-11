// Hilfsmodul (kein eigener Prüflauf): baut zu einer Sprache GENAU das Bündel,
// das im Browser ankommt — für die Prüfungen, die messen, was `t()` liefert.
//
// Seit Card 0.30 entsteht ein Sprach-Bündel in zwei Schritten:
//
//   1. BEIM BAUEN — `completeLocale` setzt ein, was der Übersetzung gegenüber
//      der deutschen Quelle fehlt (es gibt keine Rückfall-Sprache mehr im
//      Speicher). Das macht das Vite-Plugin `vite-plugin-i18n-locales`; in
//      einem Node-Lauf ohne Vite passiert es nicht von allein.
//   2. ZUR LAUFZEIT — `fillMissingPluralForms` ergänzt die Zahlformen, die die
//      Sprache nachschlägt, aus ihrer eigenen „alles andere"-Form (Card 0.26).
//
// Wer in Node nur die rohe Sprachdatei lädt, misst also einen Zustand, den kein
// Nutzer je sieht. Dieses Modul ruft für beide Schritte die ECHTEN
// Produktions-Funktionen auf — nachgebaut ist hier nur ihre Reihenfolge.
// Dass die App sie wirklich in dieser Reihenfolge anwendet, hält
// `plural-forms.smoke.mjs` am echten Modul fest.

import { readFileSync } from "node:fs";
import path from "node:path";
import { createLookup } from "../src/i18n/lookup.ts";

import { completeLocale } from "../src/i18n/locale-complete.ts";
import { fillMissingPluralForms } from "../src/i18n/plural-fill.ts";

const root = path.resolve(import.meta.dirname, "..");

export const QUELL_SPRACHE = "de";

/** Rohe Sprachdatei, so wie sie auf der Platte liegt. */
export function roheSprachdatei(lng) {
  return JSON.parse(readFileSync(path.join(root, `src/i18n/locales/${lng}.json`), "utf8"));
}

/** Schritt 1: die Sprachdatei, wie sie ins Bündel geht (Lücken aus dem Deutschen gefüllt). */
export function gebauteSprachdatei(lng, quelle = roheSprachdatei(QUELL_SPRACHE)) {
  if (lng === QUELL_SPRACHE) return JSON.parse(JSON.stringify(quelle));
  return completeLocale(quelle, roheSprachdatei(lng)).merged;
}

/**
 * Ein Nachschlagewerk NUR mit Schritt 1 — die Bündel, wie sie ins Paket gehen,
 * aber ohne die aufgefüllten Zahlformen. Das ist der Zustand VOR der Reparatur
 * von 1023, und der einzige, den es heute überhaupt noch geben kann: einen
 * Rückfall in eine andere Sprache gibt es seit Card 0.30 nicht mehr.
 */
export async function ungefuellteInstanz(sprachen) {
  const quelle = roheSprachdatei(QUELL_SPRACHE);
  const resources = Object.fromEntries(
    sprachen.map((lng) => [lng, { translation: gebauteSprachdatei(lng, quelle) }]),
  );
  const instanz = createLookup();
  await instanz.init({ resources, lng: QUELL_SPRACHE });
  return instanz;
}

/**
 * Ein Nachschlagewerk mit den fertigen Bündeln — Schritt 1 und 2, in der
 * Reihenfolge der App. Genau wie im Browser ohne Rückfall-Sprache.
 */
export async function produktionsInstanz(sprachen) {
  const instanz = await ungefuellteInstanz(sprachen);
  for (const lng of sprachen) {
    fillMissingPluralForms(instanz.getResourceBundle(lng), instanz.pluralSuffixes(lng));
  }
  return instanz;
}
