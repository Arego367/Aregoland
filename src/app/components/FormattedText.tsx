import { createContext, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { parseText, type Block, type CellAlign, type Inline } from "@/app/lib/text-format";
import { useLinksAllowed } from "@/app/hooks/use-links-allowed";
import BlockedLink from "@/app/components/BlockedLink";

// 838b: Zentrale Entscheidung, ob Markdown-Links `[text](url)` klickbar sind. Der
// Wert kommt EINMAL oben in FormattedText aus useLinksAllowed() und wird per Context
// an alle (rekursiven) InlineViews verteilt — kein Prop-Durchreichen durch jede
// Ebene, eine Abo-Stelle statt einer pro Knoten.
const LinksAllowedContext = createContext(true);

// 0 App Modul.md 0.1.28: Die EINE Anzeige für formatierten Text — Gegenstück zur
// Formatier-Leiste (0.1.25). Kein Screen bringt seine eigene Stil-Zuordnung mit.
// Zerlegt wird in `lib/text-format.ts`, gestylt hier: Logik und Aussehen getrennt.
// Aussehen ausschließlich aus den Theme-Rollen (0.1.2) — keine harten Farben/px.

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

function InlineView({ nodes, styles }: { nodes: Inline[]; styles: Styles }) {
  const linksAllowed = useContext(LinksAllowedContext);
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
              <strong key={i} className="font-semibold text-fg">
                <InlineView nodes={n.children} styles={styles} />
              </strong>
            );
          case "italic":
            return (
              <em key={i} className="italic">
                <InlineView nodes={n.children} styles={styles} />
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
          // 838b: Ist „Links erlauben" aus, wird der Link als reiner Text gezeigt —
          // nicht klickbar, ohne Link-Farbe/Unterstreichung (neutraler <span>).
          case "link":
            return linksAllowed ? (
              <a key={i} className="text-accent underline" href={n.href} target="_blank" rel="noreferrer">
                <InlineView nodes={n.children} styles={styles} />
              </a>
            ) : (
              <BlockedLink key={i}>
                <InlineView nodes={n.children} styles={styles} />
              </BlockedLink>
            );
        }
      })}
    </>
  );
}

function BlockView({ block, styles }: { block: Block; styles: Styles }) {
  const { t } = useTranslation();

  switch (block.kind) {
    case "paragraph":
      return (
        <p className={styles.p}>
          <InlineView nodes={block.children} styles={styles} />
        </p>
      );

    case "heading": {
      const Tag = HEADING_TAG[block.level - 1];
      return (
        <Tag className={styles.h[block.level - 1]}>
          <InlineView nodes={block.children} styles={styles} />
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
              <InlineView nodes={item.children} styles={styles} />
              {item.sub.map((sub, j) => (
                <BlockView key={j} block={sub} styles={styles} />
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
            <BlockView key={i} block={b} styles={styles} />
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
          aria-label={t("format.codeBlockAria")}
        >
          <code>{block.value}</code>
        </pre>
      );

    case "table":
      return (
        <div
          className={`${styles.tableWrap} rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
          tabIndex={0}
          aria-label={t("format.tableAria")}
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
                    <InlineView nodes={cell} styles={styles} />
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
                      <InlineView nodes={cell} styles={styles} />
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
  }
}

interface FormattedTextProps {
  /** Der Quelltext in der vertrauten Schreibweise. */
  text: string;
  /** `reader` = langer Text auf eigenem Bildschirm, `compact` = Text in einer Karte. */
  variant?: FormattedTextVariant;
  className?: string;
}

export default function FormattedText({ text, variant = "reader", className }: FormattedTextProps) {
  const blocks = useMemo(() => parseText(text), [text]);
  const styles = STYLES[variant];
  const linksAllowed = useLinksAllowed();

  return (
    <LinksAllowedContext.Provider value={linksAllowed}>
      <div className={className}>
        {blocks.map((block, i) => (
          <BlockView key={i} block={block} styles={styles} />
        ))}
      </div>
    </LinksAllowedContext.Provider>
  );
}
