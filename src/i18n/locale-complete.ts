/**
 * Sprachdatei vervollständigen — ein BAU-Schritt, keine Laufzeit.
 *
 * Seit die App nur noch EINE Sprache lädt (Card 0.30), gibt es keine
 * Rückfall-Sprache im Speicher mehr. Vorher stand `fallbackLng: 'de'` dafür
 * gerade: fehlte einer Übersetzung ein Text, kam der deutsche. Das ist kein
 * Randfall — neue UI-Texte entstehen bewusst NUR auf Deutsch (die anderen 26
 * zieht der Wartungs-Loop nach), heute fehlen jeder Übersetzung rund 800 der
 * 5454 Texte. Ohne Ersatz stünde an all diesen Stellen der rohe Schlüsselname
 * auf dem Schirm (`welcome.title`), und die Sprachausgabe läse ihn vor.
 *
 * Statt dafür ein zweites (deutsches) Bündel mitzuladen — das wäre genau der
 * Ballast, den wir loswerden wollen —, bekommt jede Sprachdatei ihre fehlenden
 * Texte beim BAUEN eingesetzt. Ergebnis: jedes Sprach-Bündel steht für sich
 * allein, und der Nutzer sieht dasselbe wie vorher (seine Sprache, mit
 * deutschem Rückstand). Bezahlt wird nur der Rückstand selbst (~15 %), nicht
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

/**
 * Wie weit die gzip-Angabe einer Sprache von der Messung DIESER Maschine
 * abweichen darf, ohne als veraltet zu gelten (`locales.generated.ts`).
 *
 * Warum es diese Spanne überhaupt gibt: `bytes` ist eine Eigenschaft des
 * Textes und auf jeder Maschine dieselbe Zahl — `gzipBytes` ist es NICHT.
 * Dieselben Bytes durch `gzipSync` ergeben je nach zlib-Bau eine andere
 * Länge; gemessen zwischen Node 22 (zlib 1.3.1) und Node 24
 * (zlib 1.3.1-e00f703) liegen über die 27 Sprachen 0,17 % bis 0,62 %.
 *
 * Ein Byte-genauer Vergleich prüft damit nicht den Code, sondern welche
 * Maschine die Datei zuletzt erzeugt hat — eine Vorbedingung, die in der App
 * niemand steuert. Genau daran hing der Deploy fest: die Liste war auf einem
 * Agenten-Rechner (Node 22) entstanden, geprüft wurde auf dem Bau-Server
 * (Node 24), und alle 27 Zahlen galten als falsch, obwohl kein Text sich
 * geändert hatte.
 *
 * Die Zusicherung, um die es wirklich geht — die Zahl ist nicht geraten und
 * nicht veraltet —, hängt an `bytes`: ändert sich ein Text, ändert sich
 * `bytes` und der Byte-genaue Vergleich schlägt an. `gzipBytes` ist die
 * Anzeige daneben („so viel wird geladen"), und die darf um den Abstand
 * zweier zlib-Bauten danebenliegen.
 *
 * 2 % gegen 0,62 % gemessen — gut dreifacher Abstand, damit ein künftiger
 * Node-Sprung nicht wieder den Deploy anhält, und weit unter jedem echten
 * Inhalts-Zuwachs.
 */
export const GZIP_SIZE_TOLERANCE = 0.02;

const PLURAL_SUFFIX = /^(.+)_(?:zero|one|two|few|many|other)$/;

export interface CompleteResult {
  /** Neues Objekt — Quelle und Ziel bleiben unangetastet. */
  merged: LocaleNode;
  /** Wie viele Texte eingesetzt wurden (Bau-Ausgabe, Prüfungen). */
  filled: number;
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
  const result: CompleteResult = { merged: {}, filled: 0, conflicts: [] };
  result.merged = completeNode(base, target, "", result);
  return result;
}
