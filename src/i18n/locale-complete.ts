/**
 * Sprachdatei vervollständigen — ein BAU-Schritt, keine Laufzeit.
 *
 * Seit die App nur noch EINE Sprache lädt (Card 0.30), gibt es keine
 * Rückfall-Sprache im Speicher mehr. Vorher stand `fallbackLng: 'de'` dafür
 * gerade: fehlte einer Übersetzung ein Text, kam der deutsche.
 *
 * English is the source language (rule 25): a new interface text is written
 * in English first, in en.json, and the other languages follow from it. This
 * fill is only the safety net for a text a language does not have yet — the
 * translations trail behind, and without the fill the raw key name
 * (`welcome.title`) would stand on the screen and the speech output would read
 * it aloud. The fill still takes the German file (`SOURCE` in
 * scripts/gen-locales.ts), because German is the one file that holds every key.
 * English itself must not need it: the test app's English bundle names every
 * key filled from German (`testmode.filledFromSource`, 6503), and the scenario
 * `connection.english-source` goes red on any of them.
 *
 * Statt dafür ein zweites (deutsches) Bündel mitzuladen — das wäre genau der
 * Ballast, den wir loswerden wollen —, bekommt jede Sprachdatei ihre fehlenden
 * Texte beim BAUEN eingesetzt. Ergebnis: jedes Sprach-Bündel steht für sich
 * allein, und der Nutzer sieht dasselbe wie vorher (seine Sprache, mit
 * deutschem Rückstand). Bezahlt wird nur der Rückstand selbst, nicht
 * eine ganze zweite Sprache.
 *
 * Die Sprachdateien auf der Platte bleiben unberührt — gefüllt wird nur, was
 * ins Bündel geht. Sonst liefe die Übersetzungs-Welle (840) gegen eingesetzte
 * deutsche Texte, die wie Übersetzungen aussehen.
 *
 * ── Die eine Regel, an der es hängt: Zahlformen sind eine EINHEIT ──────────
 *
 * `day.miniChatHeader` hat im Deutschen eine eigene Null-Form
 * (`_zero` = „Keine Nachrichten"). Aus `lv.json` ist sie BEWUSST gestrichen:
 * Lettisch nimmt `_zero` nicht nur für 0, sondern auch für 10, 13, 20 … — die
 * App sagte dort „keine Nachrichten", wo 13 standen (Card 0.26). Würde diese
 * Datei die deutsche `_zero` stumpf nach `lv` einsetzen, wäre genau diese
 * Leugnung zurück, nur auf Deutsch.
 *
 * Darum wird eine Zahlform NIE einzeln gefüllt: hat die Sprache IRGENDEINE
 * Form desselben Textes (auch die endungslose), bleibt die Gruppe unangetastet.
 * Gefüllt wird nur, was ganz fehlt. Das ist auch das alte Verhalten von
 * `fallbackLng` — i18next nahm den endungslosen Eintrag der eigenen Sprache vor
 * der Rückfall-Sprache.
 */

export type LocaleNode = { [key: string]: unknown };

const PLURAL_SUFFIX = /^(.+)_(?:zero|one|two|few|many|other)$/;

export interface CompleteResult {
  /** Neues Objekt — Quelle und Ziel bleiben unangetastet. */
  merged: LocaleNode;
  /** Wie viele Texte eingesetzt wurden (Bau-Ausgabe, Prüfungen). */
  filled: number;
  /** 6503: the dotted key of every filled place (a whole branch counts once, by its own key). */
  filledKeys: string[];
  /**
   * Stellen, an denen Quelle und Übersetzung verschiedene Formen haben (dort
   * steht in der einen ein Text, in der anderen ein Unterbaum). Da wird nichts
   * gefüllt — die Übersetzung gewinnt, gemeldet wird es trotzdem.
   */
  conflicts: string[];
}

function isNode(value: unknown): value is LocaleNode {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Zahlform-Gruppe eines Schlüssels — `x_one`, `x_other` und `x` liegen alle in Gruppe `x`. */
function group(key: string): string {
  const match = PLURAL_SUFFIX.exec(key);
  return match ? match[1] : key;
}

function clone(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clone);
  if (isNode(value)) {
    const out: LocaleNode = {};
    for (const key of Object.keys(value)) out[key] = clone(value[key]);
    return out;
  }
  return value;
}

function completeNode(base: LocaleNode, target: LocaleNode, path: string, result: CompleteResult): LocaleNode {
  const out: LocaleNode = {};
  // Was die Übersetzung an dieser Ebene schon abdeckt — Zahlformen zusammengefasst.
  const covered = new Set<string>();
  for (const key of Object.keys(target)) covered.add(group(key));

  for (const key of Object.keys(target)) out[key] = clone(target[key]);

  for (const key of Object.keys(base)) {
    const here = path ? `${path}.${key}` : key;
    const from = base[key];
    if (key in target) {
      const to = target[key];
      if (isNode(from) && isNode(to)) {
        out[key] = completeNode(from, to, here, result);
      } else if (isNode(from) !== isNode(to)) {
        result.conflicts.push(here);
      }
      continue;
    }
    // Fehlt hier — aber nur füllen, wenn die Sprache die Zahlform-Gruppe
    // nicht schon selbst bedient (siehe Kopf).
    if (covered.has(group(key))) continue;
    out[key] = clone(from);
    result.filledKeys.push(here);
    if (isNode(from)) {
      // Ein ganzer Zweig: für die Zählung interessiert, wie viele Texte drin sind.
      result.filled += countLeaves(from);
    } else {
      result.filled += 1;
    }
  }
  return out;
}

function countLeaves(node: LocaleNode): number {
  let n = 0;
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (isNode(value)) n += countLeaves(value);
    else n += 1;
  }
  return n;
}

/**
 * `target` um alles ergänzen, was nur in `base` (der deutschen Quelle) steht.
 * Vorhandenes wird NIE überschrieben.
 */
export function completeLocale(base: LocaleNode, target: LocaleNode): CompleteResult {
  const result: CompleteResult = { merged: {}, filled: 0, filledKeys: [], conflicts: [] };
  result.merged = completeNode(base, target, "", result);
  return result;
}
