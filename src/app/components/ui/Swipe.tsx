/**
 * Aregoland — Wischen (Eigenbau)
 *
 * App-weiter Baustein für „mit dem Finger quer über die Fläche streichen und
 * damit eine Seite weiterblättern". Eigenbau wie das Ziehen & Ablegen daneben
 * (`ui/DragDrop.tsx`) — ein eigener Zeiger-Nachbau pro Screen ist verboten,
 * weil die heiklen Teile überall dieselben sind: senkrechtes Scrollen darf die
 * Geste nicht verlieren, ein laufender Zug muss Vorrang behalten, und die
 * Leserichtung dreht die Bedeutung um.
 *
 * **Wischen ist nie der einzige Weg** (R5). Der Baustein bewegt nichts von
 * selbst und ersetzt keine Bedienelemente — er meldet nur „vor" oder „zurück".
 * Die aufrufende Stelle muss dieselbe Aktion zusätzlich als Knopf anbieten,
 * denn eine Geste ist mit Tastatur nicht auslösbar und wird von Screenreadern
 * abgefangen, bevor sie hier ankommt.
 *
 * **Nur Finger und Stift.** Mit der Maus zieht man Text auf, nicht Seiten um;
 * am Rechner sind die Knöpfe der Weg. Darum sieht der Baustein `pointerType`
 * `mouse` gar nicht erst an.
 *
 * **Kein Klick-Schlucker.** Naheliegend wäre, den Klick nach dem Wisch
 * abzufangen (so macht es das Ziehen & Ablegen nebenan) — damit ein Wisch über
 * das Tagesraster nicht nebenbei einen Termin öffnet. Nachgemessen feuert nach
 * einem Wisch über 60 px aber gar kein Klick: der Browser hat die Geste da
 * längst als Streichen eingestuft, nicht als Tippen. Ein Schlucker hätte nur
 * eine tote Viertelsekunde nach jedem Wisch gekostet — wer wischt und sofort
 * tippt, käme nicht durch. Also nicht wieder einbauen, ohne vorher nachzumessen.
 */

import * as React from "react";

/** Mindest-Weg quer, ab dem ein Streichen als Wisch zählt. */
const MIN_DISTANCE_PX = 60;
/**
 * Erlaubte Schräglage: der senkrechte Weg darf höchstens 60 % des waagerechten
 * sein. Alles Steilere wollte scrollen.
 */
const MAX_OFF_AXIS_RATIO = 0.6;
/** Kleines Wackeln, das noch nicht als Bewegungs-Beginn zählt. */
const SLOP_PX = 10;
/**
 * Zeit-Fenster ab dem ERSTEN echten Weg (nicht ab dem Aufsetzen): ein Finger,
 * der lange ruhig liegt und dann wischt, ist ein Wisch; ein Finger, der eine
 * Sekunde lang umherwandert, ist keiner.
 */
const MAX_MOVE_DURATION_MS = 1000;

/**
 * Gehört das waagerechte Streichen schon jemand anderem? Zwei Fälle, und beide
 * sind nicht offensichtlich:
 *
 *  - **Eingabefelder.** Quer über ein Textfeld zu ziehen wählt Text aus bzw.
 *    setzt die Schreibmarke. Das ist eine eigene, ältere Bedeutung derselben
 *    Bewegung — die schlägt das Blättern.
 *  - **Etwas, das selbst quer rollt.** Ein Bilderstreifen oder eine breite
 *    Tabelle rollt beim Streichen. Wer beides zulässt, rollt und blättert
 *    gleichzeitig.
 *
 * Gesucht wird nur bis zur Wisch-Fläche hinauf — was ÜBER ihr quer rollt, ist
 * nicht ihr Fall.
 */
function claimedByTarget(target: Element | null, root: Element | null): boolean {
  let el: Element | null = target;
  while (el && el !== root) {
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el instanceof HTMLElement && el.isContentEditable) return true;
    const overflowX = window.getComputedStyle(el).overflowX;
    if (
      (overflowX === "auto" || overflowX === "scroll" || overflowX === "overlay") &&
      el.scrollWidth > el.clientWidth + 1
    ) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

interface Track {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  /** Zeitpunkt, ab dem der Finger den Slop verlassen hat — `null` bis dahin. */
  movedAt: number | null;
  /** War `isBlocked()` irgendwann WÄHREND dieser Geste wahr? */
  blocked: boolean;
  /** Wo der Finger aufgesetzt hat — erst am Ende befragt, siehe `finish`. */
  target: Element | null;
}

export interface SwipeAreaProps {
  /**
   * `-1` = zurück, `1` = vor — die Leserichtung ist schon eingerechnet. In
   * `dir="ltr"` holt der Wisch nach links das Nächste herein, in `dir="rtl"`
   * der nach rechts (dieselbe Drehung wie `rtl-mirror` an den Pfeilen).
   */
  onSwipe: (direction: -1 | 1) => void;
  /**
   * Wird beim Loslassen gefragt: `true` schluckt den Wisch. Für Flächen, auf
   * denen gleichzeitig etwas gezogen werden kann — dort hat der Zug Vorrang.
   * Muss synchron antworten (üblicherweise aus einem Ref).
   */
  isBlocked?: () => boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

/**
 * Fläche, die waagerechtes Streichen meldet. Rendert ein schlichtes `div` —
 * Klassen und Kinder kommen von außen, damit sie im Layout an die Stelle des
 * Containers treten kann, den sie ersetzt.
 *
 * Setzt bewusst **kein** `touch-action`: senkrechtes Scrollen bleibt Sache des
 * Browsers und wird nicht angefasst. Bricht der Browser die Geste dabei ab
 * (`pointercancel`), wird derselbe Maßstab angelegt wie beim Loslassen — ein
 * Scroll-Abbruch erfüllt ihn nicht, ein zur Seite fortgeführter Wisch schon.
 */
export function SwipeArea({ onSwipe, isBlocked, className, style, children }: SwipeAreaProps) {
  const nodeRef = React.useRef<HTMLDivElement | null>(null);
  const trackRef = React.useRef<Track | null>(null);
  // Über ein Ref, damit die Fenster-Listener nicht bei jedem Rendern neu
  // gehängt werden müssen.
  const cbRef = React.useRef({ onSwipe, isBlocked });
  cbRef.current = { onSwipe, isBlocked };

  const detachRef = React.useRef<(() => void) | null>(null);

  const detach = React.useCallback(() => {
    detachRef.current?.();
    detachRef.current = null;
    trackRef.current = null;
  }, []);

  /** Erfüllt der zurückgelegte Weg alle drei Bedingungen? */
  const passes = React.useCallback((t: Track): boolean => {
    if (t.movedAt == null) return false;
    if (Date.now() - t.movedAt > MAX_MOVE_DURATION_MS) return false;
    const dx = t.x - t.startX;
    const dy = t.y - t.startY;
    return Math.abs(dx) >= MIN_DISTANCE_PX && Math.abs(dy) <= Math.abs(dx) * MAX_OFF_AXIS_RATIO;
  }, []);

  const finish = React.useCallback(() => {
    const t = trackRef.current;
    detach();
    if (!t || !passes(t)) return;
    // Der Zug hat Vorrang: er kommt mit demselben Finger und legt denselben Weg
    // zurück.
    //
    // Gefragt wird, ob WÄHREND der Geste ein Zug lief — nicht, ob beim
    // Loslassen noch einer läuft. Der Unterschied ist der ganze Punkt: beide
    // hängen am selben `pointerup`, und der Zug hängt sich zuerst ein (sein
    // Handler sitzt an der Termin-Pille, unserer an der Fläche darüber — die
    // Pille kommt zuerst dran). Er räumt also auf und meldet „kein Zug mehr",
    // bevor wir überhaupt gefragt werden. Ein Blick auf den Ist-Zustand käme
    // immer zu spät und würde jeden Termin-Zug zusätzlich als Wisch zählen.
    if (t.blocked) return;
    // Erst hier gefragt, nicht beim Aufsetzen: die Suche läuft den Elternpfad
    // hinauf und kostet etwas — für jeden gewöhnlichen Tipp wäre das umsonst.
    if (claimedByTarget(t.target, nodeRef.current)) return;
    const rtl = nodeRef.current
      ? window.getComputedStyle(nodeRef.current).direction === "rtl"
      : false;
    const toTheLeft = t.x - t.startX < 0;
    cbRef.current.onSwipe(toTheLeft !== rtl ? 1 : -1);
  }, [detach, passes]);

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // Zweiter Finger (Aufziehen/Zusammenziehen) — die laufende Geste ist
      // damit keine Wisch-Geste mehr.
      if (trackRef.current) {
        detach();
        return;
      }
      if (event.pointerType !== "touch" && event.pointerType !== "pen") return;

      const pointerId = event.pointerId;
      trackRef.current = {
        pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        movedAt: null,
        blocked: cbRef.current.isBlocked?.() === true,
        target: event.target instanceof Element ? event.target : null,
      };

      const onMove = (e: PointerEvent) => {
        const t = trackRef.current;
        if (!t || e.pointerId !== t.pointerId) return;
        t.x = e.clientX;
        t.y = e.clientY;
        if (t.movedAt == null && Math.hypot(t.x - t.startX, t.y - t.startY) > SLOP_PX) {
          t.movedAt = Date.now();
        }
        // Einmal gesperrt, für diese Geste gesperrt (siehe `finish`).
        if (!t.blocked && cbRef.current.isBlocked?.() === true) t.blocked = true;
      };
      const onUp = (e: PointerEvent) => {
        const t = trackRef.current;
        if (!t || e.pointerId !== t.pointerId) return;
        finish();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      detachRef.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
    },
    [detach, finish],
  );

  // Beim Ausbauen der Komponente nichts hängen lassen.
  React.useEffect(() => detach, [detach]);

  return (
    <div ref={nodeRef} className={className} style={style} onPointerDown={handlePointerDown}>
      {children}
    </div>
  );
}
