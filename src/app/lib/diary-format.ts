import type { FormatToolId } from "@/app/components/FormatToolbar";
import { boxToneOf, type BoxTone } from "@/app/lib/text-format";

/**
 * Die Schreib-Seite des Textformats: was die Formatier-Leiste (0.1.25) in das
 * Schreibfeld einfügt. Die Leiste meldet nur, WELCHES Werkzeug gewählt wurde —
 * die Zeichen kommen hier rund um die aktuelle Auswahl dazu.
 *
 * Die Lese-Seite liegt in `text-format.ts`: `parseText` für die Anzeige
 * (Baustein 0.1.28), `plainText` für die kurze Vorschau in der Liste.
 */

export interface FormatResult {
  text: string;
  /** Neue Auswahl/Cursor-Position, damit der Nutzer direkt weiterschreibt. */
  start: number;
  end: number;
}

/** Zeichen, die die Auswahl umschließen. */
const WRAP: Partial<Record<FormatToolId, string>> = {
  bold: "**",
  italic: "*",
};

/** Zeichen, die vor jede Zeile der Auswahl kommen. */
const LINE_PREFIX: Partial<Record<FormatToolId, string>> = {
  heading: "## ",
  list: "- ",
  quote: "> ",
};

function wrapSelection(text: string, start: number, end: number, wrap: string): FormatResult {
  const selected = text.slice(start, end);
  const next = `${text.slice(0, start)}${wrap}${selected}${wrap}${text.slice(end)}`;
  // Leere Auswahl: Cursor landet zwischen den Zeichen — sofort lostippen.
  return { text: next, start: start + wrap.length, end: end + wrap.length };
}

function prefixLines(
  text: string,
  start: number,
  end: number,
  prefixOf: (index: number) => string,
): FormatResult {
  // Position 0 liegt immer auf der ersten Zeile. Der Sonderfall muss sein:
  // `lastIndexOf` klemmt eine negative Suchstelle auf 0, statt -1 zu liefern —
  // bei einem Entwurf, der mit einer Leerzeile beginnt, fände die Suche also den
  // Umbruch an Stelle 0 und setzte den Zeilenanfang dahinter, statt auf die
  // Zeile, in der der Cursor steht.
  const lineStart = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  // Umschalt+Pfeil-ab vom Zeilenanfang markiert sichtbar EINE Zeile, endet aber
  // schon auf Spalte 0 der nächsten. Diese nur mit ihrem Anfang berührte Zeile
  // bleibt aussen vor: einen Marker bekommt, was der Nutzer markiert sieht. Nur
  // bei echter Auswahl — steht der Cursor bloss irgendwo, gilt weiter die Zeile,
  // in der er steht, auch auf Spalte 0.
  const selEnd = end > start && text[end - 1] === "\n" ? end - 1 : end;
  let lineEnd = text.indexOf("\n", selEnd);
  if (lineEnd === -1) lineEnd = text.length;
  const lines = text.slice(lineStart, lineEnd).split("\n");
  const prefixed = lines.map((line, i) => prefixOf(i) + line).join("\n");
  const next = `${text.slice(0, lineStart)}${prefixed}${text.slice(lineEnd)}`;
  // Eine Zeile: Cursor statt Auswahl — stünde die Zeile unter Auswahl, löschte
  // das nächste getippte Zeichen den gerade gesetzten Marker. Der Cursor rückt
  // um den Marker weiter und bleibt damit an seiner Stelle im Text; im leeren
  // Feld heißt das: direkt hinter dem Marker.
  if (lines.length === 1) {
    const cursor = selEnd + prefixOf(0).length;
    return { text: next, start: cursor, end: cursor };
  }
  // Mehrere Zeilen: die Auswahl bleibt auf dem Block stehen, den sie umfasst.
  return { text: next, start: lineStart, end: lineStart + prefixed.length };
}

/**
 * Kleine, leere Tabelle; der Cursor sitzt in der ersten Zelle. Eine Tabelle ist
 * ein Block: sie kommt IMMER auf eine eigene Zeile hinter der aktuellen — nie
 * mitten in einen Satz (und nie zwischen die `**` einer Fett-Auszeichnung,
 * sonst zerfällt die Formatierung).
 */
function insertTable(text: string, at: number): FormatResult {
  let lineEnd = text.indexOf("\n", at);
  if (lineEnd === -1) lineEnd = text.length;
  const lead = lineEnd === 0 || text[lineEnd - 1] === "\n" ? "" : "\n";
  const table = `${lead}|  |  |\n| --- | --- |\n|  |  |\n`;
  const next = `${text.slice(0, lineEnd)}${table}${text.slice(lineEnd)}`;
  const cursor = lineEnd + lead.length + 2;
  return { text: next, start: cursor, end: cursor };
}

/** Wendet ein Werkzeug auf die Auswahl an und liefert Text + neue Auswahl. */
export function applyFormat(text: string, start: number, end: number, tool: FormatToolId): FormatResult {
  if (tool === "table") return insertTable(text, start);
  const wrap = WRAP[tool];
  if (wrap) return wrapSelection(text, start, end, wrap);
  if (tool === "orderedList") return prefixLines(text, start, end, (i) => `${i + 1}. `);
  // 3400da (0.1.25 „Hinweis-Kasten"): `> [gelb] ` before the first marked line, `> ` before the rest.
  if (tool === "callout") return prefixLines(text, start, end, (i) => (i === 0 ? "> [gelb] " : "> "));
  const prefix = LINE_PREFIX[tool];
  if (prefix) return prefixLines(text, start, end, () => prefix);
  return { text, start, end };
}

// ── Hint box (3400da, 0.1.25/0.1.28) ────────────────────────────────────────

/** Where a box's colour tag sits: the first line of the `> ` block around `pos`. */
export interface BoxAt {
  tone: BoxTone;
  /** Start of the box's first line. */
  lineStart: number;
  /** End of `> [tag] ` (or of `> ` when there is no tag) on that line. */
  tagEnd: number;
}

/** The hint box the cursor stands in — `null` outside one. */
export function boxAt(text: string, pos: number): BoxAt | null {
  const lineStartOf = (p: number) => (p <= 0 ? 0 : text.lastIndexOf("\n", p - 1) + 1);
  let start = lineStartOf(pos);
  const isBoxLine = (ls: number) => text.slice(ls).trimStart().startsWith(">") && !text.slice(ls, ls + text.slice(ls).indexOf(">")).includes("\n");
  if (!isBoxLine(start)) return null;
  // Walk up while the line above is still a `> ` line.
  while (start > 0) {
    const above = lineStartOf(start - 1);
    if (!isBoxLine(above)) break;
    start = above;
  }
  const lineEnd = text.indexOf("\n", start);
  const line = text.slice(start, lineEnd === -1 ? text.length : lineEnd);
  const gt = line.indexOf(">");
  const afterGt = line.slice(gt + 1).replace(/^ /, "");
  const prefixLen = line.length - afterGt.length;
  const { tone, rest } = boxToneOf(afterGt);
  return { tone, lineStart: start, tagEnd: start + prefixLen + (afterGt.length - rest.length) };
}

/** Gives the box around `pos` the colour `tone` — rewrites (or adds) its tag. */
export function setBoxTone(text: string, pos: number, tone: BoxTone): FormatResult | null {
  const box = boxAt(text, pos);
  if (!box) return null;
  const line = text.slice(box.lineStart);
  const gt = line.indexOf(">");
  const next = `${text.slice(0, box.lineStart)}${line.slice(0, gt)}> [${tone}] ${text.slice(box.tagEnd)}`;
  const shift = next.length - text.length;
  const cursor = Math.max(box.lineStart, pos + shift);
  return { text: next, start: cursor, end: cursor };
}
