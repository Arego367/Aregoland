/**
 * Aregoland-Textformat — Zerleger für formatierten Text.
 *
 * Eigenbau, keine fremde Bibliothek. Zerlegt hier, angezeigt im Baustein
 * `FormattedText` (0 App Module.md 0.1.28) — Logik und Aussehen bleiben getrennt.
 *
 * Die Schreibweise ist die vertraute (Sternchen für fett, Strich für Listen).
 * WIR legen fest, was der Zerleger kann; niemand lernt eine neue Notation. Was
 * nicht auf der Liste steht, bleibt normaler Text — nie geraten, nie geschluckt.
 *
 * Zwei Eigenschaften sind Pflicht und getestet (`text-format.smoke.mjs`):
 *
 * 1. **Kein Einfrieren.** Alles läuft Zeichen für Zeichen bzw. zeilenweise; die
 *    wenigen Suchmuster hier haben keinen verschachtelten Wiederholer. Ein
 *    Muster wie /^\|(.+\|)+$/ friert bei 58 bösartigen Zeichen 2,3 s ein — genau
 *    solche gibt es hier darum nicht.
 * 2. **Link-Prüfung.** Nur echte Web-Adressen werden klickbar ({@link safeHref}).
 *    React setzt ein `href` ungeprüft ins DOM — es blockt `javascript:` NICHT von
 *    selbst. Diese Prüfung ist der einzige Schutz, sie darf nie entfallen.
 */

// ===== Grenzen (Härtung) =====

/** Längster Text, der zerlegt wird. Darüber wird abgeschnitten. */
const MAX_INPUT = 200_000;
/** Tiefste Verschachtelung (Zitat in Zitat, Liste in Liste). Darunter bleibt Text. */
const MAX_DEPTH = 8;
/**
 * Längster Link-Ausdruck `[text](ziel)`. Der längste echte Link in unserer
 * Bedienungs-Doku misst 36 Zeichen — hier ist also reichlich Luft, auch für
 * eine lange Adresse mit Parametern.
 *
 * Der Deckel hält die Suche linear: ohne ihn sucht JEDES `[` bis zum Textende,
 * findet nichts, und das nächste fängt von vorn an — gemessen 7 s bei 100 000
 * Klammern, 33 s am Limit. Die Suchmuster hier sind sauber; quadratisch waren
 * die handgeschriebenen Sucher.
 */
const MAX_LINK = 512;
/**
 * Mehr Spalten hat keine sinnvolle Tabelle. Der Deckel schützt vor der
 * Zell-Explosion: Zellen sind Spalten × Zeilen, darum machen 5 KB Eingabe ohne
 * ihn 820 000 Zellen und der Browser stirbt beim Anzeigen (gemessen). Eine
 * breitere Kopfzeile ist keine Tabelle mehr und bleibt Text.
 */
const MAX_COLUMNS = 24;

// ===== Typen =====

export type CellAlign = "left" | "center" | "right" | null;

export type Inline =
  | { kind: "text"; value: string }
  | { kind: "bold"; children: Inline[] }
  | { kind: "italic"; children: Inline[] }
  | { kind: "code"; value: string }
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "break" };

export interface ListItem {
  children: Inline[];
  /** Eingerückte Unter-Blöcke, typisch eine Unterliste. */
  sub: Block[];
}

/**
 * 3400da (0.1.28 „box"): the colour of a hint box — `> [gelb] …`. Four fixed
 * tones, each with measured text contrast in light and dark (0.1.2).
 */
export type BoxTone = "gelb" | "rot" | "grau" | "haus";
export const BOX_TONES: readonly BoxTone[] = ["gelb", "rot", "grau", "haus"];

/**
 * What a caller asks of the parser beyond the defaults (0.1.28). The defaults
 * are the app's: links, `> ` as a quote, a single line break as a space.
 */
export interface ParseOptions {
  /** `> ` blocks become hint boxes (with their colour tag) instead of quotes. */
  boxes?: boolean;
  /** A single line break stays a line break (the house page's density). */
  keepBreaks?: boolean;
  /** `false`: `[text](ziel)` stays text — the house page has no links in text (3312k). */
  links?: boolean;
}

export type Block =
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "box"; tone: BoxTone; paragraphs: Inline[][] }
  | { kind: "heading"; level: 1 | 2 | 3; children: Inline[] }
  | { kind: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "codeBlock"; value: string }
  | { kind: "table"; head: Inline[][]; align: CellAlign[]; rows: Inline[][][] }
  | { kind: "rule" };

// ===== Link-Prüfung =====

/** Nur diese Schemata werden klickbar. Allowlist, nie Denylist. */
const ALLOWED_SCHEME = /^(https?|mailto):/i;

/**
 * Prüft ein Link-Ziel. Gibt die Adresse zurück, wenn sie klickbar sein darf,
 * sonst `null` (dann bleibt der Link-Ausdruck stumpfer Text).
 *
 * **Den Schutz trägt die Erlaubnis-Liste samt `^`-Anker**, nicht das Putzen:
 * `java<TAB>script:` beginnt nicht mit `https:`, `http:` oder `mailto:` und
 * fliegt raus — geputzt wie ungeputzt. Jede Tarnung (Tabulator, Umbruch,
 * führende Steuerzeichen, Unicode-Varianten) macht das Schema ungültig und
 * scheitert damit von selbst. Eine Sperr-Liste müsste jede Variante einzeln
 * kennen und wäre bei genau diesen Tarnungen offen — darum nie eine.
 *
 * Geputzt wird aus einem anderen Grund: **geprüft und ausgeliefert muss
 * dieselbe Zeichenkette sein.** Browser werfen Steuerzeichen aus einer URL,
 * bevor sie das Schema lesen. Gäben wir das Rohe zurück, läse der Browser
 * möglicherweise etwas anderes, als wir geprüft haben.
 */
export function safeHref(raw: string): string | null {
  const cleaned = raw.replace(/[\u0000-\u0020\u007F]+/g, "");
  if (!cleaned) return null;
  if (!ALLOWED_SCHEME.test(cleaned)) return null;
  return cleaned;
}

// ===== Kleine Helfer =====

const ESCAPABLE = "\\`*_[]()#+-.!>|~";

const isWordChar = (ch: string | undefined): boolean => !!ch && /[\p{L}\p{N}]/u.test(ch);
/** Textende zählt als Leerraum — dort kann nichts mehr anschließen. */
const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

/**
 * Sucht ab `from` einen Lauf aus genau `n` mal `ch`. Läuft linear: jeder Lauf
 * wird einmal gemessen und übersprungen, nie zurückverfolgt.
 */
function findRun(src: string, from: number, ch: string, n: number): number {
  let i = from;
  while (i < src.length) {
    if (src[i] !== ch) {
      i++;
      continue;
    }
    let len = 0;
    while (i + len < src.length && src[i + len] === ch) len++;
    if (len === n) return i;
    i += len;
  }
  return -1;
}

/**
 * Sucht das schließende Betonungs-Zeichen.
 *
 * Zwei Regeln, beide nötig:
 * * **Kein Leerraum davor.** Sonst schlösse „Butter * Milch * Eier" eine
 *   Kursiv-Stelle und die Sternchen verschwänden aus einer Einkaufsliste.
 * * **`_` schließt nur am Wort-Ende**, sonst zerfiele `snake_case_name`.
 */
function findEmphasisEnd(src: string, from: number, ch: string, n: number): number {
  let i = from;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] !== ch) {
      i++;
      continue;
    }
    let len = 0;
    while (i + len < src.length && src[i + len] === ch) len++;
    if (len >= n && !isSpace(src[i - 1]) && !(ch === "_" && isWordChar(src[i + len]))) {
      return i;
    }
    i += len;
  }
  return -1;
}

/** Zerlegt eine Tabellenzeile an `|`; `\|` bleibt ein Zeichen in der Zelle. */
function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (body[i] === "|") {
      cells.push(cur);
      cur = "";
      continue;
    }
    cur += body[i];
  }
  cells.push(cur);
  return cells;
}

// ===== Inline-Zerleger =====

function wrapEmphasis(children: Inline[], n: number): Inline {
  if (n >= 3) return { kind: "bold", children: [{ kind: "italic", children }] };
  if (n === 2) return { kind: "bold", children };
  return { kind: "italic", children };
}

/**
 * Zerlegt eine Zeile/einen Absatz in Text, fett, kursiv, Code und Links.
 * Läuft strikt von links nach rechts — jedes Zeichen wird einmal angefasst.
 */
/** What the inline parser may produce — the house page and the box narrow it. */
interface InlineOptions {
  links: boolean;
  code: boolean;
  keepBreaks: boolean;
}
const APP_INLINE: InlineOptions = { links: true, code: true, keepBreaks: false };

function parseInline(src: string, depth: number, io: InlineOptions = APP_INLINE): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  let i = 0;

  /**
   * Position der letzten `]`. Ohne eine gibt es keinen Link, und kein `[` muss
   * überhaupt suchen — einmal bestimmt, nicht bei jeder Klammer erneut.
   */
  let letzteKlammerZu = -2;

  /**
   * Zeichen-Arten (`*1`, `**2`, `_1` …), für die im Rest kein Schließer mehr
   * kommt. Findet ein Zeichen keinen, findet auch keines dahinter einen: die
   * Schließ-Regel hängt nur am Zeichen selbst, nicht daran, wo geöffnet wurde.
   * Ohne diesen Merker suchte jedes weitere Zeichen erneut bis zum Ende —
   * quadratisch (gemessen: 2,1 s bei 200 000 Zeichen).
   */
  const ohneSchliesser = new Set<string>();

  const flush = () => {
    if (buf) {
      out.push({ kind: "text", value: buf });
      buf = "";
    }
  };

  while (i < src.length) {
    const c = src[i];

    // Maskiertes Zeichen: steht als es selbst da.
    if (c === "\\" && i + 1 < src.length && ESCAPABLE.includes(src[i + 1])) {
      buf += src[i + 1];
      i += 2;
      continue;
    }

    // Zeilenumbruch im Absatz: zwei Leerzeichen davor = harter Umbruch,
    // sonst ein Leerzeichen (so verhielt sich der Text schon immer). Geprüft
    // wird am Quelltext, nicht am gesammelten `buf` — den müsste die Laufzeit
    // bei jedem Umbruch erst zusammenlegen (quadratisch bei vielen Zeilen).
    if (c === "\n") {
      if (io.keepBreaks || (src[i - 1] === " " && src[i - 2] === " ")) {
        let k = buf.length;
        while (k > 0 && buf[k - 1] === " ") k--;
        buf = buf.slice(0, k);
        flush();
        out.push({ kind: "break" });
      } else {
        buf += " ";
      }
      i++;
      continue;
    }

    // Code: n Zeichen öffnen, genau n schließen — so trägt `` `x` `` ein Zeichen
    // im Code, das sonst selbst schließen würde.
    if (c === "`" && io.code) {
      let n = 0;
      while (i + n < src.length && src[i + n] === "`") n++;
      const end = findRun(src, i + n, "`", n);
      if (end === -1) {
        buf += src.slice(i, i + n);
        i += n;
        continue;
      }
      flush();
      let value = src.slice(i + n, end);
      if (value.length > 1 && value.startsWith(" ") && value.endsWith(" ") && value.trim()) {
        value = value.slice(1, -1);
      }
      out.push({ kind: "code", value });
      i = end + n;
      continue;
    }

    // Link. Ungültiges Ziel: der ganze Ausdruck bleibt stehen, damit nichts
    // stillschweigend verschwindet.
    if (c === "[" && io.links) {
      if (letzteKlammerZu === -2) letzteKlammerZu = src.lastIndexOf("]");
      const link = i < letzteKlammerZu ? parseLink(src, i) : null;
      if (link) {
        const href = safeHref(link.url);
        if (href) {
          flush();
          out.push({
            kind: "link",
            href,
            children: depth < MAX_DEPTH ? parseInline(link.text, depth + 1, io) : [{ kind: "text", value: link.text }],
          });
        } else {
          buf += src.slice(i, link.end);
        }
        i = link.end;
        continue;
      }
    }

    // Betonung: 1 = kursiv, 2 = fett, 3 = beides.
    if (c === "*" || c === "_") {
      let n = 0;
      while (i + n < src.length && src[i + n] === c) n++;
      if (n > 3) n = 3;
      // Öffnet nur, wenn direkt etwas folgt („2 * 3 * 4" öffnet nicht) — und `_`
      // nur am Wort-Anfang, sonst zerfiele `snake_case_name`.
      const darfOeffnen = !isSpace(src[i + n]) && !(c === "_" && isWordChar(src[i - 1]));
      const marke = c + n;
      let end = -1;
      if (darfOeffnen && !ohneSchliesser.has(marke)) {
        end = findEmphasisEnd(src, i + n, c, n);
        if (end === -1) ohneSchliesser.add(marke);
      }
      if (end === -1) {
        buf += src.slice(i, i + n);
        i += n;
        continue;
      }
      flush();
      const inner = src.slice(i + n, end);
      out.push(
        wrapEmphasis(
          depth < MAX_DEPTH ? parseInline(inner, depth + 1, io) : [{ kind: "text", value: inner }],
          n,
        ),
      );
      i = end + n;
      continue;
    }

    buf += c;
    i++;
  }

  flush();
  return out;
}

/**
 * `[text](ziel)` ab `start`. Klammern dürfen verschachtelt sein.
 *
 * Beide Suchen enden spätestens nach {@link MAX_LINK} Zeichen. Ein längerer
 * Ausdruck ist kein Link mehr, sondern Text — und ohne diese Grenze liefe die
 * Suche bei jedem `[` bis zum Textende, was die Zerlegung quadratisch macht.
 */
function parseLink(src: string, start: number): { text: string; url: string; end: number } | null {
  const textEnde = Math.min(src.length, start + MAX_LINK);
  let i = start + 1;
  let open = 1;
  while (i < textEnde) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === "[") open++;
    else if (src[i] === "]") {
      open--;
      if (open === 0) break;
    }
    i++;
  }
  if (open !== 0 || src[i + 1] !== "(") return null;
  const text = src.slice(start + 1, i);

  const urlEnde = Math.min(src.length, i + 2 + MAX_LINK);
  let j = i + 2;
  let paren = 1;
  while (j < urlEnde) {
    if (src[j] === "\\") {
      j += 2;
      continue;
    }
    if (src[j] === "(") paren++;
    else if (src[j] === ")") {
      paren--;
      if (paren === 0) break;
    }
    j++;
  }
  if (paren !== 0) return null;
  return { text, url: src.slice(i + 2, j), end: j + 1 };
}

// ===== Block-Zerleger =====

const HEADING = /^(#{1,3}) +(.*)$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)]) +(.*)$/;
const DELIM_CELL = /^:?-+:?$/;

/** `---`, `***`, `___` (mindestens drei, nur dieses Zeichen und Leerzeichen). */
function isRule(line: string): boolean {
  const t = line.trim();
  if (t.length < 3) return false;
  const ch = t[0];
  if (ch !== "-" && ch !== "*" && ch !== "_") return false;
  let count = 0;
  for (const c of t) {
    if (c === ch) count++;
    else if (c !== " ") return false;
  }
  return count >= 3;
}

const isTableRow = (line: string): boolean => line.trim().startsWith("|");

/** Die Trennzeile unter dem Tabellenkopf: `| --- | :--: |`. */
function isDelimiterRow(line: string): boolean {
  if (!isTableRow(line)) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((c) => DELIM_CELL.test(c.trim()));
}

function alignOf(cell: string): CellAlign {
  const t = cell.trim();
  const l = t.startsWith(":");
  const r = t.endsWith(":");
  if (l && r) return "center";
  if (r) return "right";
  if (l) return "left";
  return null;
}

/** `[gelb] ` at the start of a box's first line — a known tone, or any one-word tag (then gelb). */
const BOX_TAG = /^\[([a-zäöü]{1,12})\] ?/;

/** The tone and the text of a box's first line. No tag or an unknown one = gelb. */
export function boxToneOf(firstLine: string): { tone: BoxTone; rest: string } {
  const m = BOX_TAG.exec(firstLine);
  if (!m) return { tone: "gelb", rest: firstLine };
  const tone = (BOX_TONES as readonly string[]).includes(m[1]) ? (m[1] as BoxTone) : "gelb";
  return { tone, rest: firstLine.slice(m[0].length) };
}

function parseBlocks(lines: string[], depth: number, opts: ParseOptions = {}): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let i = 0;
  const io: InlineOptions = { links: opts.links !== false, code: true, keepBreaks: !!opts.keepBreaks };

  const flushPara = () => {
    if (para.length) {
      out.push({ kind: "paragraph", children: parseInline(para.join("\n"), 0, io) });
      para = [];
    }
  };

  const deeper = (inner: string[]): Block[] =>
    depth < MAX_DEPTH
      ? parseBlocks(inner, depth + 1, opts)
      : [{ kind: "paragraph", children: [{ kind: "text", value: inner.join(" ") }] }];

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      flushPara();
      i++;
      continue;
    }

    // Code-Block. Steht zuerst: alles darin ist Text, kein Muster greift.
    if (line.trimStart().startsWith("```")) {
      flushPara();
      i++;
      const body: string[] = [];
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push({ kind: "codeBlock", value: body.join("\n") });
      continue;
    }

    // Trennlinie VOR der Liste prüfen — sonst wäre `* * *` eine Aufzählung.
    if (isRule(line)) {
      flushPara();
      out.push({ kind: "rule" });
      i++;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushPara();
      out.push({
        kind: "heading",
        level: heading[1].length as 1 | 2 | 3,
        children: parseInline(heading[2].trim(), 0, io),
      });
      i++;
      continue;
    }

    if (line.trimStart().startsWith(">")) {
      flushPara();
      const inner: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith(">")) {
        inner.push(lines[i].trimStart().slice(1).replace(/^ /, ""));
        i++;
      }
      if (opts.boxes) {
        // 3400da: a hint box — only bold and italic inside, paragraphs at blank lines.
        const { tone, rest } = boxToneOf(inner[0] ?? "");
        inner[0] = rest;
        const inBox: InlineOptions = { links: false, code: false, keepBreaks: io.keepBreaks };
        const paragraphs = inner.join("\n").split(/\n[ \t]*\n/).map((t) => t.trim()).filter(Boolean)
          .map((t) => parseInline(t, 0, inBox));
        out.push({ kind: "box", tone, paragraphs });
        continue;
      }
      out.push({ kind: "quote", blocks: deeper(inner) });
      continue;
    }

    // Eine Kopfzeile jenseits von MAX_COLUMNS ist keine Tabelle mehr: sie
    // bliebe Text, statt Spalten × Zeilen Zellen zu erzeugen und den Browser zu
    // sprengen. Darum die Breite prüfen, BEVOR die Tabelle entsteht.
    if (
      isTableRow(line) &&
      i + 1 < lines.length &&
      isDelimiterRow(lines[i + 1]) &&
      splitRow(line).length <= MAX_COLUMNS
    ) {
      flushPara();
      const head = splitRow(line).map((c) => parseInline(c.trim(), 0, io));
      const align = splitRow(lines[i + 1]).map(alignOf);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && isTableRow(lines[i]) && lines[i].trim()) {
        const cells = splitRow(lines[i]).map((c) => parseInline(c.trim(), 0, io));
        // Kurze Zeile auf Kopf-Breite auffüllen. Eine LÄNGERE Zeile behält ihre
        // Zellen — abschneiden hieße Text schlucken, und das tut der Zerleger
        // nirgends. Die Tabelle wird dann eben breiter als ihr Kopf.
        while (cells.length < head.length) cells.push([]);
        rows.push(cells.slice(0, MAX_COLUMNS));
        i++;
      }
      out.push({ kind: "table", head, align, rows });
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      flushPara();
      const indent = item[1].length;
      const ordered = /^\d/.test(item[2]);
      const start = ordered ? parseInt(item[2], 10) : 1;
      const items: ListItem[] = [];

      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]);
        if (!m) break;
        if (m[1].length < indent) break;

        // Tiefer eingerückt: gehört als Unterliste zum letzten Punkt.
        if (m[1].length > indent) {
          const subIndent = m[1].length;
          const sub: string[] = [];
          while (i < lines.length) {
            const s = LIST_ITEM.exec(lines[i]);
            if (!s || s[1].length <= indent) break;
            sub.push(lines[i].slice(Math.min(subIndent, s[1].length)));
            i++;
          }
          if (items.length) items[items.length - 1].sub = deeper(sub);
          continue;
        }

        // Wechselt der Aufzählungs-Typ, fängt eine neue Liste an.
        if (/^\d/.test(m[2]) !== ordered) break;

        items.push({ children: parseInline(m[3], 0, io), sub: [] });
        i++;
      }

      out.push({ kind: "list", ordered, start, items });
      continue;
    }

    para.push(line);
    i++;
  }

  flushPara();
  return out;
}

// ===== Öffentlich =====

/** Zerlegt formatierten Text in Blöcke. Immer sicher: wirft nie, hängt nie. */
export function parseText(src: string, opts: ParseOptions = {}): Block[] {
  if (!src) return [];
  const capped = src.length > MAX_INPUT ? src.slice(0, MAX_INPUT) : src;
  return parseBlocks(capped.replace(/\r\n?/g, "\n").split("\n"), 0, opts);
}

/** Reiner Text einer Zeilen-Folge — ohne Fett/Kursiv/Link-Auszeichnung. */
export function inlineText(nodes: Inline[]): string {
  let s = "";
  for (const n of nodes) {
    if (n.kind === "text") s += n.value;
    else if (n.kind === "code") s += n.value;
    else if (n.kind === "break") s += " ";
    else s += inlineText(n.children);
  }
  return s;
}

/**
 * Sprungmarke für eine Überschrift, abgeleitet aus ihrem reinen Text.
 *
 * Damit spricht der Hilfe-Verweis (0 App Module.md 0.1.34) ein Kapitel über
 * **seine Überschrift** an — die Bedienungsanleitung muss keine Marken pflegen,
 * und wer sie schreibt, muss von der Mechanik nichts wissen. Gleicher Text ⇒
 * gleiche Marke, auf beiden Seiten mit derselben Funktion gerechnet.
 *
 * Umlaute werden ausgeschrieben (ä→ae), damit die Marke sich nicht ändert, wenn
 * dieselbe Überschrift mal zusammengesetzt (a+¨) statt als ein Zeichen im Text
 * steht. Alles andere an Buchstaben/Ziffern bleibt erhalten (`\p{L}\p{N}`) —
 * so trägt die Marke auch in Schriften ohne lateinische Buchstaben.
 */
export function sectionAnchor(heading: string): string {
  const base = heading
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return base ? `kapitel-${base}` : "";
}

function blockText(blocks: Block[]): string {
  let s = "";
  for (const b of blocks) {
    if (b.kind === "paragraph" || b.kind === "heading") s += inlineText(b.children) + " ";
    else if (b.kind === "codeBlock") s += b.value + " ";
    else if (b.kind === "quote") s += blockText(b.blocks);
    else if (b.kind === "box") for (const p of b.paragraphs) s += inlineText(p) + " ";
    else if (b.kind === "list") {
      for (const it of b.items) s += inlineText(it.children) + " " + blockText(it.sub);
    } else if (b.kind === "table") {
      for (const c of b.head) s += inlineText(c) + " ";
      for (const r of b.rows) for (const c of r) s += inlineText(c) + " ";
    }
  }
  return s;
}

/**
 * Reiner Text ohne Formatier-Zeichen — für kurze Vorschauen (Listen-Eintrag,
 * Erinnerung). Geht über denselben Zerleger wie die Anzeige, damit Vorschau und
 * Anzeige nie auseinanderlaufen.
 */
export function plainText(src: string): string {
  return blockText(parseText(src)).replace(/\s+/g, " ").trim();
}
