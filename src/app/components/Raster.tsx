/**
 * 0.1.57 Raster — die eine Form für alles, was als Spalten mal Zeilen dasteht
 * und dessen Zellen man antippt.
 *
 * Der Baustein kennt weder Wochentag noch Schulstunde: er nimmt Spalten, Zeilen
 * und Zellen-Inhalte entgegen. Erster Nutzer ist die Wochen-Ansicht des
 * Stundenplans im Kreis (11.31), aber nichts hier weiss davon.
 *
 * **Es ist eine echte Tabelle** (**R5**): `<table>` mit `<caption>`,
 * `<th scope="col">` je Spalte und `<th scope="row">` je Zeile. Ein aus Kästen
 * nachgebautes Raster sähe gleich aus und wäre für eine Sprachausgabe ein
 * Haufen loser Wörter — niemand wüsste, zu welchem Tag ein Fach gehört.
 *
 * **Das Raster rollt nie quer.** Ein Raster, das man seitwärts schieben muss,
 * ist keine Übersicht mehr, und Übersicht ist das Einzige, wofür es da ist. Die
 * Spalten teilen sich die Breite (`table-fixed`), und was nicht hineinpasst,
 * wird im TEXT kürzer — der volle Wortlaut steht im Namen der Zelle und in dem,
 * was beim Antippen aufgeht.
 */
import type { ReactNode } from "react";

/** Eine Spalte. `short` steht im Kopf, `label` im Namen jeder Zelle. */
export interface RasterColumn {
  key: string;
  /** Was im Spaltenkopf steht — kurz, das Raster ist schmal. */
  short: string;
  /** Der volle Name (Sprachausgabe, Zellen-Namen). Ohne Angabe gilt `short`. */
  label?: string;
  /**
   * Hervorgehoben (im Stundenplan: heute). **Nie durch Farbe allein** — der
   * Baustein hängt `highlightWord` als stillen Zusatz an den Spaltenkopf.
   */
  highlight?: boolean;
}

/** Eine Zeile. Die Kopfzelle links trägt `short`, der Name trägt `label`. */
export interface RasterRow {
  key: string;
  short: string;
  label?: string;
  highlight?: boolean;
}

/**
 * Was in einer Zelle steht.
 *
 * `onSelect` entscheidet die Sorte: **mit** ist die Zelle ein Knopf, **ohne**
 * ist sie schlichter Inhalt. Nie so getan als ob — ein Knopf, der nichts tut,
 * wird von der Sprachausgabe angekündigt und fängt die Tastatur ein.
 */
export interface RasterCell {
  /** Der sichtbare Text. Leer lassen für „hier steht nichts". */
  text?: string;
  /** Schildchen (0.1.39) für Zustände wie „fällt aus" — nie eine eigene Farbe. */
  badge?: ReactNode;
  /**
   * Der Name der Zelle — sagt, WO sie steht, nicht nur was drin ist:
   * „Montag, 2. Stunde, 08:45 bis 09:30, Mathe". Pflicht bei `onSelect`.
   */
  ariaLabel?: string;
  onSelect?: () => void;
}

export interface RasterProps {
  /** Worum es geht — steht als `<caption>` nur für die Sprachausgabe. */
  caption: string;
  columns: RasterColumn[];
  rows: RasterRow[];
  /** Zelle an Position (Zeile, Spalte). */
  cell: (row: RasterRow, column: RasterColumn) => RasterCell;
  /**
   * Überschrift der Zeilenkopf-Spalte — nur für die Sprachausgabe sichtbar
   * (im Stundenplan „Beginn der Stunde").
   */
  rowHeaderLabel: string;
  /** Das Wort, das eine Hervorhebung mitträgt (im Stundenplan „heute"). */
  highlightWord?: string;
  className?: string;
}

/**
 * Zellen sind mindestens 44 px hoch (**R5**) — auch die leeren.
 *
 * Die Höhe steht GENAU HIER und nirgends sonst, und zwar am INHALT statt an der
 * Zelle. Zwei Gründe:
 *
 *  * `height: 100%` trägt in einer Tabellenzelle nicht zuverlässig — der Inhalt
 *    könnte sich nicht auf eine Zellenhöhe ziehen, und ein 44 px hohes Kästchen
 *    mit einem 24 px hohen Knopf darin erfüllt R5 nicht, sieht aber genauso aus.
 *  * Stünde die Höhe an BEIDEN Stellen, hielten sie sich gegenseitig aufrecht:
 *    wer eine kaputtmacht, sähe keinen Unterschied, und kein Prüflauf könnte es
 *    fangen. Genau das war hier zweimal der Fall, bevor es auffiel.
 *
 * Knopf und Nur-Anzeige teilen sich darum diese eine Zeile.
 */
const CELL_INNER = "w-full h-11 overflow-hidden flex flex-col items-center justify-center gap-0.5";
const CELL_BASE = "border border-line align-middle p-0";

export default function Raster({
  caption,
  columns,
  rows,
  cell,
  rowHeaderLabel,
  highlightWord,
  className,
}: RasterProps) {
  /** „Montag (heute)" — das Wort trägt die Hervorhebung mit, nicht die Farbe. */
  const spaltenName = (c: RasterColumn): string => {
    const voll = c.label ?? c.short;
    return c.highlight && highlightWord ? `${voll} (${highlightWord})` : voll;
  };

  return (
    // KEIN overflow-x: das Raster steht ganz im Bild. `table-fixed` teilt die
    // Breite gleichmässig, der Text darin wird gekürzt — nicht das Raster.
    <table className={`w-full table-fixed border-collapse text-center ${className ?? ""}`}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {/* Die Ecke oben links: sie benennt die Zeilenkopf-Spalte, steht aber
              nicht im Bild — sichtbar wäre sie nur Rauschen. */}
          <th scope="col" className="w-12 pb-1">
            <span className="sr-only">{rowHeaderLabel}</span>
          </th>
          {columns.map((c) => (
            <th
              key={c.key}
              scope="col"
              className={`pb-1 text-[11px] font-bold ${c.highlight ? "text-accent" : "text-fg-muted"}`}
            >
              <abbr title={c.label ?? c.short} className="no-underline">{c.short}</abbr>
              {c.highlight && highlightWord && <span className="sr-only"> ({highlightWord})</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th
              scope="row"
              className="border border-line px-0.5 text-[10px] tabular-nums font-normal text-fg-muted"
            >
              <abbr title={r.label ?? r.short} className="no-underline">{r.short}</abbr>
            </th>
            {columns.map((c) => {
              const z = cell(r, c);
              const hervor = c.highlight || r.highlight;
              const inhalt = (
                <>
                  {z.text ? (
                    // `w-full min-w-0` ist Pflicht, nicht Geschmack: als Kind
                    // eines `flex items-center` schrumpft der Span sonst auf
                    // seine Inhaltsbreite und waechst ueber die Zelle hinaus —
                    // `truncate` hat dann keine Breite, an der es kuerzen kann,
                    // und „Schwimmen" stand quer ueber die Nachbarspalten.
                    <span className="block w-full min-w-0 truncate px-0.5 text-[11px] leading-tight text-fg">{z.text}</span>
                  ) : (
                    // Eine leere Zelle bleibt still: kein gestrichelter
                    // Anlege-Knopf je Zelle — fünfundzwanzig davon wären eine
                    // gestrichelte Wand (P13). Dass man hineintippen kann,
                    // trägt der Name der Zelle.
                    <span className="block text-[11px] text-fg-muted" aria-hidden="true">–</span>
                  )}
                  {z.badge && <span className="block leading-none">{z.badge}</span>}
                </>
              );
              return (
                <td key={c.key} className={`${CELL_BASE} ${hervor ? "bg-accent-soft" : ""}`}>
                  {z.onSelect ? (
                    <button
                      type="button"
                      onClick={z.onSelect}
                      aria-label={z.ariaLabel}
                      className={`${CELL_INNER} hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`}
                    >
                      {inhalt}
                    </button>
                  ) : (
                    <span className={CELL_INNER}>
                      {inhalt}
                    </span>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
