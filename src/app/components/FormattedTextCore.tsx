import { useMemo, type ReactNode } from "react";
import {
  inlineText, parseText, sectionAnchor,
  type Block, type BoxTone, type CellAlign, type Inline, type ParseOptions,
} from "@/app/lib/text-format";
import { NOTICE_TONE } from "@/app/components/notice-tone";

// 0 App Module.md 0.1.28: Die EINE Anzeige für formatierten Text — Gegenstück zur
// Formatier-Leiste (0.1.25). Kein Screen bringt seine eigene Stil-Zuordnung mit.
// Zerlegt wird in `lib/text-format.ts`, gestylt hier: Logik und Aussehen getrennt.
// Aussehen ausschließlich aus den Theme-Rollen (0.1.2) — keine harten Farben/px.
//
// 3400da: der KERN — ohne den Wortschatz-Apparat der App, damit er auch in das
// eigene Bündel der öffentlichen Haus-Seite passt (0.39). Seine zwei Texte (die
// Namen der scrollbaren Bereiche) und wie ein Link aussieht, reicht der Aufrufer
// herein; die App nimmt die Hülle `FormattedText.tsx` (Vorbild: 0.1.37).

export type FormattedTextVariant = "reader" | "compact";

interface Styles {
  p: string;
  h: readonly [string, string, string];
  list: string;
  li: string;
  quote: string;
  code: string;
  codeBlock: string;
  tableWrap: string;
  cell: string;
  rule: string;
}

const STYLES: Record<FormattedTextVariant, Styles> = {
  reader: {
    p: "text-sm text-fg leading-relaxed my-3",
    h: [
      "text-2xl font-bold text-fg mt-6 mb-4 first:mt-0",
      "text-xl font-semibold text-fg mt-6 mb-3 first:mt-0",
      "text-lg font-semibold text-fg mt-5 mb-2 first:mt-0",
    ],
    list: "list-outside ps-5 my-3 space-y-1.5 text-sm text-fg",
    li: "leading-relaxed",
    quote: "border-s-2 border-line ps-4 my-3 text-sm text-fg-muted italic",
    code: "bg-surface-2 text-fg font-mono px-1.5 py-0.5 rounded text-[0.85em] break-words",
    codeBlock: "bg-surface-2 text-fg font-mono p-3 rounded-lg overflow-x-auto text-xs my-3",
    tableWrap: "overflow-x-auto my-3",
    cell: "p-2",
    rule: "border-line my-6",
  },
  compact: {
    p: "text-sm text-fg leading-relaxed mb-2",
    h: [
      "text-lg font-bold text-fg mt-3 mb-1 first:mt-0",
      "text-base font-bold text-fg mt-3 mb-1 first:mt-0",
      "text-sm font-bold text-fg mt-3 mb-1 first:mt-0",
    ],
    list: "list-outside ps-5 mb-2 space-y-0.5 text-sm text-fg",
    li: "leading-relaxed",
    quote: "border-s-2 border-line ps-3 my-2 text-sm text-fg-muted italic",
    code: "bg-surface-2 text-fg font-mono px-1 py-0.5 rounded text-[0.85em] break-words",
    codeBlock: "bg-surface-2 text-fg font-mono p-2 rounded-lg overflow-x-auto text-xs my-2",
    tableWrap: "overflow-x-auto my-1.5",
    cell: "p-1.5",
    rule: "border-line my-3",
  },
};

/**
 * Die Ebene steckt im Element, die Größe in der Klasse: der Seitentitel im
 * AppHeader (0.1.1) ist bereits das `<h1>` der Seite, und davon gibt es genau
 * eins. Darum beginnt der Text bei `<h2>` — optisch bleibt die Stufung gleich.
 */
const HEADING_TAG = ["h2", "h3", "h4"] as const;

const ALIGN_CLASS: Record<Exclude<CellAlign, null>, string> = {
  left: "text-start",
  center: "text-center",
  right: "text-end",
};

const alignOf = (align: CellAlign, fallback = ""): string => (align ? ALIGN_CLASS[align] : fallback);

/** 3400da: the four box tones on the NoticeBox roles (0.1.12). */
const BOX_TONE_ROLE: Record<BoxTone, keyof typeof NOTICE_TONE> = {
  gelb: "warning", rot: "danger", grau: "info", haus: "accent",
};

/** What the core needs from its caller instead of the app's vocabulary. */
export interface FormattedTextEnv {
  labels: { codeBlock: string; table: string };
  /** How a checked link is drawn — the app passes ContentLink (0.1.43). */
  renderLink: (href: string, children: ReactNode, key: number) => ReactNode;
}

function InlineView({ nodes, styles, env, inBox }: { nodes: Inline[]; styles: Styles; env: FormattedTextEnv; inBox?: boolean }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.kind) {
          case "text":
            return n.value;
          case "break":
            return <br key={i} />;
          case "bold":
            return (
              // In a box bold keeps the box's tone colour (0.1.28 „box").
              <strong key={i} className={inBox ? "font-semibold" : "font-semibold text-fg"}>
                <InlineView nodes={n.children} styles={styles} env={env} inBox={inBox} />
              </strong>
            );
          case "italic":
            return (
              <em key={i} className="italic">
                <InlineView nodes={n.children} styles={styles} env={env} inBox={inBox} />
              </em>
            );
          case "code":
            return (
              <code key={i} className={styles.code}>
                {n.value}
              </code>
            );
          // Das Ziel ist bereits geprüft (`safeHref`) — nur echte Web-Adressen
          // kommen hier an, alles andere ist im Zerleger schon Text geworden.
          // Wie er aussieht und ob er klickbar ist, sagt der Aufrufer (`env`).
          case "link":
            return env.renderLink(n.href, <InlineView nodes={n.children} styles={styles} env={env} inBox={inBox} />, i);
        }
      })}
    </>
  );
}

function BlockView({ block, styles, anchors, env }: { block: Block; styles: Styles; anchors?: boolean; env: FormattedTextEnv }) {
  switch (block.kind) {
    case "paragraph":
      return (
        <p className={styles.p}>
          <InlineView nodes={block.children} styles={styles} env={env} />
        </p>
      );

    case "heading": {
      const Tag = HEADING_TAG[block.level - 1];
      // Sprungmarke nur, wo sie bestellt ist (Anleitung): sonst stünde dieselbe
      // Kennung mehrfach im Dokument, sobald zwei Texte gleiche Überschriften
      // tragen — doppelte Kennungen verwirren Screenreader.
      const id = anchors ? sectionAnchor(inlineText(block.children)) || undefined : undefined;
      return (
        <Tag
          id={id}
          // Angesprungene Überschrift bekommt den Fokus (EAA: Tastatur und
          // Screenreader landen im Kapitel, nicht am Seitenanfang). Nur dort
          // fokussierbar, wo es auch eine Sprungmarke gibt — sonst nähme es
          // unnötig Platz in der Tab-Ordnung ein.
          tabIndex={id ? -1 : undefined}
          className={`${styles.h[block.level - 1]}${id ? " scroll-mt-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded" : ""}`}
        >
          <InlineView nodes={block.children} styles={styles} env={env} />
        </Tag>
      );
    }

    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          className={`${block.ordered ? "list-decimal" : "list-disc"} ${styles.list}`}
          start={block.ordered && block.start !== 1 ? block.start : undefined}
        >
          {block.items.map((item, i) => (
            <li key={i} className={styles.li}>
              <InlineView nodes={item.children} styles={styles} env={env} />
              {item.sub.map((sub, j) => (
                <BlockView key={j} block={sub} styles={styles} anchors={anchors} env={env} />
              ))}
            </li>
          ))}
        </Tag>
      );
    }

    case "quote":
      return (
        <blockquote className={styles.quote}>
          {block.blocks.map((b, i) => (
            <BlockView key={i} block={b} styles={styles} anchors={anchors} env={env} />
          ))}
        </blockquote>
      );

    // Waagerecht scrollbar: ohne `tabIndex` käme man per Tastatur nicht an den
    // überstehenden Teil (EAA).
    case "codeBlock":
      return (
        <pre
          className={`${styles.codeBlock} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
          tabIndex={0}
          aria-label={env.labels.codeBlock}
        >
          <code>{block.value}</code>
        </pre>
      );

    case "table":
      return (
        <div
          className={`${styles.tableWrap} rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
          tabIndex={0}
          aria-label={env.labels.table}
        >
          <table className="w-full text-sm border border-line rounded-lg overflow-hidden">
            <thead className="bg-surface-2">
              <tr>
                {block.head.map((cell, i) => (
                  <th
                    key={i}
                    scope="col"
                    className={`${styles.cell} border-b border-line font-semibold text-fg ${alignOf(
                      block.align[i],
                      "text-start",
                    )}`}
                  >
                    <InlineView nodes={cell} styles={styles} env={env} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td
                      key={j}
                      className={`${styles.cell} border-b border-line text-fg align-top ${alignOf(block.align[j])}`}
                    >
                      <InlineView nodes={cell} styles={styles} env={env} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

    case "rule":
      return <hr className={styles.rule} />;

    // 3400da (0.1.28 „box"): the hint box in the NoticeBox look.
    case "box":
      return (
        <div className={`flex items-start gap-2 rounded-lg border p-3 my-3 ${NOTICE_TONE[BOX_TONE_ROLE[block.tone]]}`}>
          <div className="text-sm leading-relaxed min-w-0 space-y-2">
            {block.paragraphs.map((p, i) => (
              <p key={i}>
                <InlineView nodes={p} styles={styles} env={env} inBox />
              </p>
            ))}
          </div>
        </div>
      );
  }
}

export interface FormattedTextCoreProps {
  /** Der Quelltext in der vertrauten Schreibweise. */
  text: string;
  /** `reader` = langer Text auf eigenem Bildschirm, `compact` = Text in einer Karte. */
  variant?: FormattedTextVariant;
  /**
   * Überschriften bekommen Sprungmarken (`sectionAnchor`), damit der
   * Hilfe-Verweis (0.1.34) in ein Kapitel springen kann. Nur für Texte
   * einschalten, von denen genau einer auf der Seite steht — die Anleitung.
   */
  anchors?: boolean;
  /** 3400da: what the parser may do beyond the app's defaults (boxes, kept line breaks, no links). */
  parse?: ParseOptions;
  env: FormattedTextEnv;
  className?: string;
}

export default function FormattedTextCore({ text, variant = "reader", anchors, parse, env, className }: FormattedTextCoreProps) {
  const blocks = useMemo(() => parseText(text, parse), [text, parse]);
  const styles = STYLES[variant];

  return (
    <div className={className}>
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} styles={styles} anchors={anchors} env={env} />
      ))}
    </div>
  );
}
