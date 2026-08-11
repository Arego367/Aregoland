/**
 * Zahlformen (Plural) auffüllen — Card 0.26.
 *
 * i18next sucht je nach Zahl eine bestimmte Form (`_one`, `_few`, `_many`,
 * `_other`). Unsere Texte geben nur zwei her, eine für „1" und eine für „alles
 * andere"; Deutsch und Englisch brauchen genau die zwei. Andere Sprachen
 * brauchen mehr: Rumänisch eine dritte für 2–19, Russisch und Polnisch drei,
 * Arabisch sechs. Findet i18next die gesuchte Form nicht, steht am Ende ein
 * fremdsprachiger Einschub im Satz.
 *
 * Darum werden die fehlenden Formen einmal beim Laden aus der vorhandenen
 * „alles andere"-Form DERSELBEN Sprache aufgefüllt. Bei manchen Zahlen stimmt
 * die Grammatik dann nicht, aber der Satz bleibt in seiner Sprache — und das
 * ist deutlich besser als ein Einschub aus einer anderen. Die grammatisch
 * richtigen Formen zieht der Wartungs-Loop in den Sprachdateien nach; deshalb
 * wird nie überschrieben, was schon dasteht.
 *
 * Gefüllt wird die Fassung im Speicher, die Sprachdateien bleiben unberührt.
 *
 * Die Stellen werden aus der geladenen Sprache SELBST abgelesen. Früher kamen
 * sie aus dem Deutschen, weil sonst 27 Sprachdateien zu durchlaufen gewesen
 * wären — seit die App nur noch eine Sprache lädt (Card 0.30), ist es genau
 * eine, und der Umweg über eine zweite Datei wäre nur noch eine Abhängigkeit.
 */

type Node = Record<string, unknown>;

const PLURAL_SUFFIX = /^(.+)_(?:zero|one|two|few|many|other)$/;

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Fehlende Zahlformen in `translation` ergänzen. `suffixes` sind die Endungen,
 * die i18next für DIESE Sprache nachschlägt.
 *
 * @returns wie viele Formen ergänzt wurden (für Prüfungen).
 */
export function fillMissingPluralForms(translation: Node, suffixes: string[]): number {
  let filled = 0;
  const walk = (node: Node): void => {
    const bases = new Set<string>();
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (isNode(value)) {
        walk(value);
        continue;
      }
      const match = PLURAL_SUFFIX.exec(key);
      if (match) bases.add(match[1]);
    }
    for (const base of bases) {
      // Gibt es den Eintrag auch ganz ohne Endung, ist hier nichts zu tun: den
      // nimmt i18next von sich aus, wenn die gesuchte Form fehlt — also bleibt
      // der Satz ohnehin in seiner Sprache. Auffüllen würde ihn nur verdrängen
      // und bei „1" die Einzahl gegen die Mehrzahl tauschen.
      if (typeof node[base] === "string") continue;
      // Quelle ist das „alles andere" derselben Sprache.
      const source = node[`${base}_other`];
      if (typeof source !== "string") continue;
      for (const suffix of suffixes) {
        const key = `${base}${suffix}`;
        if (node[key] === undefined) {
          node[key] = source;
          filled += 1;
        }
      }
    }
  };
  walk(translation);
  return filled;
}
