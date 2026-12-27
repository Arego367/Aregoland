import { useEffect, useRef, type ReactNode } from "react";
import { refusalStands } from "./refusal-in-view";

/**
 * Ansage-Bereich — der Rahmen, der die Live-Region hält, in der eine Ansage
 * SPÄTER erscheint (`0 App Module.md` 0.1.64). Kein Aussehen, nur die Rolle.
 *
 * **Warum es ihn gibt.** Eine Sprachausgabe liest eine Live-Region nur vor,
 * wenn sich deren INHALT ändert, während sie schon im Baum steht. Kommt sie
 * zusammen mit ihrem Text herein, sagt NVDA/JAWS/VoiceOver in aller Regel
 * nichts (**R5**). Der Griff dagegen stand seit 1525 von Hand in
 * `SpaceAnchorFailureNotice` — und nur dort: der nächste Banner derselben Art
 * hatte ihn nicht, der übernächste hatte ihn und er wirkte nicht (1657g, der
 * volle Zweig gab eine andere Wurzel). Ein Kunstgriff im Kommentar seines
 * Erfinders wandert beim Nachbau nicht mit. Darum steht er hier, einmal, als
 * Baustein.
 *
 * **Die Form ist die gemessene** (Bauform B aus 1745f): EIN Wurzel-Element über
 * beide Zustände, Rolle und `aria-live` sitzen darauf und ändern sich nie. React
 * behält den Knoten, solange Typ und Position gleich bleiben — also muss dieser
 * Knoten die Rolle in jedem Zustand selbst tragen. Gefahren und stumm sind:
 * die Region bedingt einhängen (Bauform A), die Rolle erst am Kind tragen, nach
 * einem leeren Bereich oder nach `return null` (C, F), und die Rolle am selben
 * Knoten an- und abschalten (E).
 *
 * **Die Aufrufstelle darf ihr `&&` behalten** — nur IM Rahmen:
 *
 *   <LiveRegion tone="polite">
 *     {fehler && <StatusCard tone="warning" icon={…} title={…} />}
 *   </LiveRegion>
 *
 * Genau die Schreibweise, an der die Regel sonst scheitert, wird so harmlos
 * statt verboten (**S12**). Der Rahmen nimmt jeden Inhalt: `StatusCard`,
 * `NoticeBox`, `InlineError` oder einen selbstgebauten Kasten.
 *
 * **Leer entscheidet der Rahmen selbst, und zwar im Browser, nicht im Code:**
 * `empty:sr-only` greift, solange der Knoten KEIN Kind im DOM hat. Das fängt
 * auch den Fall, den ein Blick auf `children` nicht sehen kann — ein Kind, das
 * selbst `null` rendert, oder eines, dessen eigener Zustand später umspringt,
 * ohne dass der Rahmen neu gerendert wird. Die Klassen-Liste bleibt dabei in
 * beiden Zuständen dieselbe; am Knoten ändert sich nichts als sein Inhalt.
 * `sr-only` statt weg: der Knoten bleibt im Vorlese-Baum, nimmt aber keinen
 * Platz ein — auch nicht in einer `flex`- oder `grid`-Spalte mit `gap`. Steht
 * er leer als LETZTES Kind einer `space-y-*`-Spalte, bekäme das Kind davor den
 * Stapel-Rand und darunter klaffte eine Lücke (Tailwind 4 setzt den Rand unter
 * jedes Kind außer dem letzten). Das nimmt eine Regel in `tailwind.css` weg,
 * die an `data-live-region` hängt — darum steht das Attribut hier.
 *
 * **An assertive region is seen, too (7071).** It answers a press, so it brings
 * itself into view when its sentence arrives outside the visible part
 * (`refusal-in-view.ts`); an invisible one (`sr-only`) and a polite one never do.
 *
 * **Nicht jede Karte bekommt einen Rahmen.** Er ist NUR für Ansagen, die
 * dazukommen, während der Mensch schon auf der Seite ist — ein Fehler nach
 * einem Knopfdruck, ein Zustand, der im Hintergrund umspringt. Eine Karte, die
 * beim Öffnen der Seite schon dasteht, findet die Sprachausgabe beim Lesen
 * der Seite und braucht ihn nicht. Wer ihn trotzdem überall hinsetzt, hat in
 * einem halben Jahr über jedem Kasten der App eine Live-Region, und angesagt
 * wird trotzdem nichts, weil alles gleichzeitig spricht. Und er muss selbst schon DASTEHEN,
 * wenn der Mensch kommt: wer den Rahmen samt Inhalt bedingt einhängt, hat
 * nichts gewonnen. Erscheint die ganze Umgebung auf einmal, gehört er an den
 * ersten Vorfahren, der vorher schon steht (0.1.13).
 */
export default function LiveRegion({
  tone,
  className,
  children,
}: {
  /**
   * Die Standard-Namen (**A13**): `polite` → `role="status"`, `assertive` →
   * `role="alert"`. Welcher wann, sagt 0.1.13 — informiert es, oder ist es die
   * Absage auf eine Handlung? Pflicht und ohne Vorgabe, weil genau das die
   * Frage ist, die die Aufrufstelle beantworten muss. Pro Rahmen fest: ein
   * Wechsel der Rolle am stehenden Knoten ist Bauform E und trägt nicht.
   */
  tone: "polite" | "assertive";
  /** Layout des gefüllten Zustands (Abstände). Leer überstimmt `sr-only` es. */
  className?: string;
  /** Die Ansage — gern `{bedingung && <…/>}`. Nichts darin heißt: leer. */
  children?: ReactNode;
}) {
  const region = useRef<HTMLDivElement>(null);
  const said = useRef<string | null>(null);
  const ended = useRef<(() => void) | null>(null);
  const seen = tone === "assertive" && !className?.split(" ").includes("sr-only");
  // After every render: what counts is the text in the page, not `children`.
  useEffect(() => {
    if (!seen || !region.current) return;
    const text = region.current.textContent ?? "";
    if (text === said.current) return;
    const arrives = said.current !== null;
    said.current = text;
    ended.current?.();
    ended.current = text ? refusalStands(region.current, arrives) : null;
  });
  useEffect(() => () => { ended.current?.(); ended.current = null; said.current = null; }, []);
  return (
    <div
      ref={region}
      role={tone === "assertive" ? "alert" : "status"}
      aria-live={tone}
      data-live-region=""
      className={`${className ? `${className} ` : ""}${seen ? "scroll-my-3 " : ""}empty:sr-only`}
    >
      {children}
    </div>
  );
}
