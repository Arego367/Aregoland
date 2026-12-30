import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./ui/utils";

// Pfadleiste (`0 App Module.md` 0.1.40) — zeigt, wo der Nutzer gerade steckt,
// und führt zurück: Ordner in der Wolke, verschachtelte Räume im Haus. Vorher
// war die Kette mehrfach getrennt nachgebaut (`CloudScreen` zweimal,
// `CloudFolderGalleryView`, `SpaceCloudTab`) — jede mit eigenem Trenner, eigener
// Größe und eigenem Umgang mit zu langen Pfaden (nämlich keinem: sie schoben
// waagerecht über den Bildschirmrand).

export interface BreadcrumbItem {
  /** Nur zum Wiedererkennen in React — die Stelle in der Kette zählt. */
  id?: string;
  label: string;
}

interface BreadcrumbProps {
  /** Die Kette von der Wurzel bis zum aktuellen Ort (letzter Eintrag). */
  items: BreadcrumbItem[];
  /** Klick auf eine Eltern-Stufe. Der letzte Eintrag löst nie aus. */
  onNavigate: (index: number, item: BreadcrumbItem) => void;
  /** Screenreader-Name der Leiste (Pflicht), z.B. „Ordner-Pfad". */
  ariaLabel: string;
  /**
   * Der aktuelle Ort als Seiten-Überschrift statt als reiner Text — für den
   * Fall, dass die Leiste selbst der Kopf-Titel ist (Wolke). Ändert nur das
   * HTML-Element, nicht das Aussehen der Kette.
   */
  currentAs?: "span" | "h1";
  className?: string;
}

/** Kürzungs-Fenster: erste Stufe + „…" + die letzten beiden (0.1.40). */
const KEEP_TAIL = 2;

const STEP_BASE = "inline-flex items-center min-h-[44px] px-2 rounded-lg text-sm whitespace-nowrap";
/**
 * The weight of a step, said once for the drawn one and for the hidden copy that
 * is measured. A `button` gets 500 from theme.css and a `span` 400: measured
 * lighter than drawn, the row came out too long on Windows and was squeezed (6879m).
 */
const STEP_WEIGHT = { parent: "font-medium", current: "font-semibold" } as const;

/**
 * 6879: the widest a step may be so that all shown ones fit `room`. Short names
 * stay whole and only the longer ones give way, all to the same width. Shrinking
 * every step in proportion left a five-letter parent beside a long current name
 * with its padding and no letter.
 */
export function stepCap(widths: readonly number[], room: number): number | null {
  let left = room;
  const sorted = [...widths].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i++) {
    const share = left / (sorted.length - i);
    if (sorted[i] > share) return Math.max(0, Math.floor(share));
    left -= sorted[i];
  }
  return null;
}

export default function Breadcrumb({
  items,
  onNavigate,
  ariaLabel,
  currentAs = "span",
  className,
}: BreadcrumbProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const probeRef = useRef<HTMLDivElement | null>(null);
  const dotsRef = useRef<HTMLSpanElement | null>(null);
  const [fits, setFits] = useState(true);
  const [cap, setCap] = useState<number | null>(null);

  // Gemessen wird an einer unsichtbaren Zweitschrift der VOLLEN Kette, nicht an
  // der sichtbaren: sonst passt die gekürzte Kette wieder, die Leiste klappt
  // zurück auf voll, passt nicht mehr, kürzt wieder — ein Flackern ohne Ende.
  const measure = useCallback(() => {
    const nav = navRef.current;
    const probe = probeRef.current;
    if (!nav || !probe) return;
    const available = nav.clientWidth;
    // Bei Breite 0 (noch nicht im Layout) nichts entscheiden — sonst kürzt die
    // Leiste beim ersten Bild grundlos.
    if (available <= 0) return;
    const whole = probe.scrollWidth <= available;
    setFits(whole);
    if (whole) { setCap(null); return; }
    const widths = [...probe.querySelectorAll<HTMLElement>("[data-step]")].map((el) => el.getBoundingClientRect().width);
    const between = widths.length > 1
      ? (probe.getBoundingClientRect().width - widths.reduce((sum, w) => sum + w, 0)) / (widths.length - 1)
      : 0;
    const short = widths.length > KEEP_TAIL + 1;
    const kept = short ? [widths[0], ...widths.slice(-KEEP_TAIL)] : widths;
    // The „…" stands between two separators of its own.
    const dots = short ? (dotsRef.current?.getBoundingClientRect().width ?? 0) + between : 0;
    setCap(stepCap(kept, available - between * (kept.length - 1) - dots));
  }, []);

  useLayoutEffect(measure, [measure, items]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(nav);
    // The names change width too: a larger text size, a font that arrives late.
    if (probeRef.current) ro.observe(probeRef.current);
    return () => ro.disconnect();
  }, [measure]);

  if (items.length === 0) return null;

  const mustShorten = !fits && items.length > KEEP_TAIL + 1;
  // Von LINKS kürzen: die Wurzel bleibt (dorthin springt man am häufigsten),
  // dann „…", dann die letzten beiden — der aktuelle Ort und sein Elternteil.
  const hidden = mustShorten ? items.slice(1, items.length - KEEP_TAIL) : [];
  const shown = mustShorten
    ? [...items.slice(0, 1), ...items.slice(items.length - KEEP_TAIL)]
    : items;
  /** Von der Stelle in der gezeigten Kette zurück auf die Stelle in der echten. */
  const realIndexOf = (shownIndex: number) =>
    mustShorten && shownIndex > 0 ? items.length - KEEP_TAIL + (shownIndex - 1) : shownIndex;

  const Current = currentAs;
  const capStyle = cap === null ? undefined : { maxWidth: cap };

  const step = (item: BreadcrumbItem, index: number, isCurrent: boolean) =>
    isCurrent ? (
      <Current
        aria-current="page"
        style={capStyle}
        className={cn(STEP_BASE, STEP_WEIGHT.current, "min-w-0 max-w-full text-fg")}
      >
        {/* 5201cy: cut inside its own element — on the flex box itself the „…" never showed. */}
        <span className="truncate">{item.label}</span>
      </Current>
    ) : (
      <button
        type="button"
        onClick={() => onNavigate(index, item)}
        style={capStyle}
        className={cn(
          STEP_BASE,
          STEP_WEIGHT.parent,
          "min-w-0 text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        )}
      >
        <span className="truncate">{item.label}</span>
      </button>
    );

  const separator = (
    <ChevronRight size={16} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
  );

  return (
    // `overflow-hidden` statt `overflow-x-auto`: die Leiste schiebt nie über den
    // Rand und bricht nie um — sie kürzt (0.1.40). Die Mess-Zweitschrift bleibt
    // dadurch auch verlässlich unsichtbar.
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      className={cn("relative min-w-0 overflow-hidden", className)}
    >
      <ol className="flex items-center gap-1">
        {shown.map((item, i) => {
          const realIndex = realIndexOf(i);
          const isCurrent = realIndex === items.length - 1;
          const showEllipsis = mustShorten && i === 1;
          return (
            <li key={item.id ?? `${item.label}-${realIndex}`} className="flex items-center gap-1 min-w-0">
              {i > 0 && separator}
              {showEllipsis && (
                <>
                  <span className="px-1 text-sm text-fg-muted" aria-hidden="true">
                    …
                  </span>
                  {/* Die ausgelassenen Stufen fallen für die Sprachausgabe nicht
                      weg — sie sagen weiterhin, wo man steckt, auch wenn kein
                      Platz für ihre Knöpfe ist. */}
                  <span className="sr-only">{hidden.map((h) => h.label).join(", ")}</span>
                  {separator}
                </>
              )}
              {step(item, realIndex, isCurrent)}
            </li>
          );
        })}
      </ol>

      {/* Unsichtbare Zweitschrift der vollen Kette — nur zum Messen.
          `fixed` statt `absolute`: eine absolut positionierte Zweitschrift
          zählte zum Überlauf-Bereich der Leiste und blähte deren `scrollWidth`
          auf — wer die Leiste misst (Test, Aufrufer), läse dann die
          Zweitschrift mit. `fixed` hängt an der Seite, nicht an der Leiste, und
          bleibt trotzdem im DOM-Baum: Schriftart und -größe erbt sie weiter von
          hier, sonst misse sie eine fremde Schrift.
          `aria-hidden`, damit sie niemandem zweimal vorgelesen wird. */}
      <div
        ref={probeRef}
        aria-hidden="true"
        className="pointer-events-none invisible fixed top-0 start-0 flex items-center gap-1 whitespace-nowrap"
      >
        {items.map((item, i) => (
          <div
            key={item.id ?? `probe-${item.label}-${i}`}
            // `shrink-0`: die Zweitschrift darf sich NIE zusammenschieben —
            // sonst misst sie genau die Breite, in die sie gerade gequetscht
            // wurde, und die Leiste kürzte nie.
            className="flex shrink-0 items-center gap-1"
          >
            {i > 0 && separator}
            {/* Der aktuelle Ort steht fett — die Zweitschrift muss dieselbe
                Schrift tragen, sonst misst sie ein paar Pixel zu schmal und die
                Leiste kürzt im Grenzfall nicht. */}
            <span data-step className={cn(STEP_BASE, i === items.length - 1 ? STEP_WEIGHT.current : STEP_WEIGHT.parent)}>
              {item.label}
            </span>
          </div>
        ))}
        <span ref={dotsRef} className="absolute top-0 start-0 px-1 text-sm">…</span>
      </div>
    </nav>
  );
}
