/**
 * Pasting formatted text into a field that takes our notation (3400da, card
 * 0.1.102 piece 8 „Paste"). A web page or Word puts `text/html` on the
 * clipboard; this keeps exactly what the notation can say and drops the rest:
 *
 *   h1/h2 → `## `, h3 → `### `, ul → `- `, ol → `1. ` …, strong/b → `**`,
 *   em/i → `*`, blockquote → `> [gelb] ` / `> `, p/div/br/li → line breaks.
 *
 * A link becomes its text, everything else plain text. Nothing is guessed: a
 * line that only LOOKS like a heading stays a line (0.1.28). Bold and italic
 * also count when set by style (`font-weight: 700`, `font-style: italic`) —
 * Google Docs and Word mark them that way, and Docs wraps whole pastes in a
 * `<b style="font-weight:normal">`, which is NOT bold.
 */

type Mark = { bold: boolean; italic: boolean };

function styleBold(el: Element): boolean | null {
  const w = (el as HTMLElement).style?.fontWeight;
  if (!w) return null;
  if (w === "bold" || w === "bolder") return true;
  const n = Number(w);
  return Number.isFinite(n) ? n >= 600 : false;
}

function styleItalic(el: Element): boolean | null {
  const s = (el as HTMLElement).style?.fontStyle;
  if (!s) return null;
  return s === "italic" || s === "oblique";
}

/** Inline text of a node, with `**`/`*` around bold and italic runs. */
function inline(node: Node, mark: Mark): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const t = (node.textContent ?? "").replace(/\s+/g, " ");
    if (!t.trim()) return t;
    // Marks go around the words, never around the spaces next to them.
    const lead = t.match(/^\s*/)![0];
    const trail = t.match(/\s*$/)![0];
    let core = t.trim();
    if (mark.italic) core = `*${core}*`;
    if (mark.bold) core = `**${core}**`;
    return lead + core + trail;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") return "\n";
  if (tag === "script" || tag === "style") return "";
  let bold = mark.bold;
  let italic = mark.italic;
  if (tag === "strong" || tag === "b") bold = styleBold(el) ?? true;
  else { const sb = styleBold(el); if (sb !== null) bold = sb; }
  if (tag === "em" || tag === "i") italic = styleItalic(el) ?? true;
  else { const si = styleItalic(el); if (si !== null) italic = si; }
  let out = "";
  for (const child of Array.from(el.childNodes)) out += inline(child, { bold, italic });
  return out;
}

const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "main", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "table", "tr", "pre"]);

/** Block walk: one entry per output line block, blank-line separated. */
function blocks(node: Node, out: string[], mark: Mark): void {
  let line = "";
  const flush = () => {
    if (line.trim()) out.push(line.replace(/[ \t]+\n/g, "\n").trim());
    line = "";
  };
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType !== Node.ELEMENT_NODE || !BLOCK.has((child as Element).tagName.toLowerCase())) {
      line += inline(child, mark);
      continue;
    }
    flush();
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      const text = inline(el, { bold: false, italic: false }).replace(/\s+/g, " ").trim();
      if (text) out.push(`${tag === "h3" ? "###" : "##"} ${text}`);
    } else if (tag === "ul" || tag === "ol") {
      const items: string[] = [];
      let n = 1;
      for (const li of Array.from(el.children)) {
        if (li.tagName.toLowerCase() !== "li") continue;
        const text = inline(li, mark).replace(/\s+/g, " ").trim();
        if (!text) continue;
        items.push(`${tag === "ol" ? `${n}.` : "-"} ${text}`);
        n += 1;
      }
      if (items.length) out.push(items.join("\n"));
    } else if (tag === "blockquote") {
      const inner: string[] = [];
      blocks(el, inner, mark);
      const lines = inner.join("\n").split("\n").filter((l) => l.trim());
      if (lines.length) out.push(lines.map((l, i) => (i === 0 ? `> [gelb] ${l}` : `> ${l}`)).join("\n"));
    } else {
      blocks(el, out, mark);
    }
  }
  flush();
}

/** `text/html` from the clipboard as our notation; `null` when nothing readable is in it. */
export function htmlToNotation(html: string): string | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: string[] = [];
  blocks(doc.body, out, { bold: false, italic: false });
  const text = out.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  return text || null;
}
