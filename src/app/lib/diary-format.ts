import type { FormatToolId } from "@/app/components/FormatToolbar";

/**
 * Formatierung im Tagebuch-Schreibfeld. Der Text wird als Markdown gehalten;
 * die Formatier-Leiste (0.1.25) meldet nur, WELCHES Werkzeug gewählt wurde —
 * eingefügt wird hier, rund um die aktuelle Auswahl.
 *
 * Angezeigt wird der fertige Eintrag mit dem Markdown-Renderer, den die App
 * schon nutzt (Bedienung/Support). Für die kurze Vorschau in der Liste zieht
 * `stripMarkdown` die Zeichen wieder ab, damit dort kein `**` steht.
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
  const lineStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  let lineEnd = text.indexOf("\n", end);
  if (lineEnd === -1) lineEnd = text.length;
  const block = text.slice(lineStart, lineEnd);
  const prefixed = block.split("\n").map((line, i) => prefixOf(i) + line).join("\n");
  const next = `${text.slice(0, lineStart)}${prefixed}${text.slice(lineEnd)}`;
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
  const prefix = LINE_PREFIX[tool];
  if (prefix) return prefixLines(text, start, end, () => prefix);
  return { text, start, end };
}

/**
 * Markdown-Zeichen für die kurze Listen-Vorschau abziehen. Bewusst grob: in der
 * Vorschau darf KEIN Markdown-Zeichen stehen — auch nicht, wenn die Auszeichnung
 * unpaarig oder über mehrere Zeilen verteilt ist.
 */
export function stripMarkdown(text: string): string {
  return text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s{0,3}[-*+]\s+/gm, "")
    .replace(/^\s{0,3}\d+\.\s+/gm, "")
    .replace(/^\s*\|.*$/gm, "")
    .replace(/\*+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
