/**
 * Aregoland — Wischen (Eigenbau)
 *
 * App-weiter Baustein für „mit dem Finger quer über die Fläche streichen und
 * damit eine Seite weiterblättern". Eigenbau wie das Ziehen & Ablegen daneben
 * (`ui/DragDrop.tsx`) — ein eigener Nachbau pro Screen ist verboten, weil die
 * heiklen Teile überall dieselben sind und keiner davon offensichtlich ist.
 *
 * **Wischen ist nie der einzige Weg** (R5). Der Baustein bewegt nichts von
 * selbst und ersetzt keine Bedienelemente — er meldet nur „vor" oder „zurück".
 * Die aufrufende Stelle muss dieselbe Aktion zusätzlich als Knopf anbieten,
 * denn eine Geste ist mit Tastatur nicht auslösbar und wird von Screenreadern
 * abgefangen, bevor sie hier ankommt.
 *
 * ## Warum Touch-Ereignisse und nicht Zeiger-Ereignisse
 *
 * Das ist der Kern des Bausteins, und er ist die Antwort auf einen Fehler, der
 * am Gerät auftrat, während der Prüfstand grün blieb (Support #109).
 *
 * Auf Zeiger-Ereignissen gebaut, gibt es die Geste in einer scrollbaren Liste
 * **nicht** — lautlos. Sobald der Browser die Bewegung als Scroll-Versuch
 * einstuft (nach dem ersten Zucken, ~16 px), bricht er die Zeiger-Kette mit
 * `pointercancel` ab und schickt keine weiteren `pointermove` mehr. Dass die
 * Fläche gar nicht quer rollen KANN, hält ihn davon nicht ab. Am gerenderten
 * Alltag gemessen, ein waagerechter Wisch über 180 px:
 *
 * | | Ereignisse |
 * | --- | --- |
 * | `pointermove` | **1**, dann `pointercancel` |
 * | `touchmove`   | **alle 10**, bis zum vollen Weg |
 *
 * Touch-Ereignisse überleben den Abbruch. Darum hört der Baustein auf sie.
 *
 * **`touch-action` wäre der falsche Weg gewesen.** Naheliegend ist, dem
 * Browser das waagerechte Pannen per `touch-action: pan-y` abzunehmen. Das
 * greift hier aber nicht: der Wert wird nur vom berührten Element bis zum
 * **nächsten scrollenden Vorfahren** geschnitten. Liegt zwischen Finger und
 * Wisch-Fläche eine Liste mit `overflow-y-auto` — im Alltag genau so —, wird
 * der Wert der Fläche nie ausgewertet. Nachgemessen und verworfen; er hätte
 * zusätzlich das Aufziehen (R5, WCAG 1.4.4) und jeden quer rollenden Streifen
 * innerhalb der Fläche gekostet.
 *
 * **Streichen nur mit dem Finger (und Stift, wo er als Finger gemeldet wird).**
 * Mit der Maus zieht man Text auf, nicht Seiten um. Das ergibt sich hier von
 * selbst: eine Maus erzeugt keine Touch-Ereignisse.
 *
 * ## Das Mausrad (4935)
 *
 * Am Rechner ohne Touch (Windows-App, Mac, Browser) gibt es kein Streichen —
 * darum blättert dieselbe Fläche auch mit dem Rad, über dieselbe Meldung
 * `onSwipe(±1)`. Jede Wisch-Fläche hat das Rad damit von selbst; eine Stelle
 * baut es nie selbst nach.
 *
 *  - **Quer (Kipprad, Touchpad quer, Umschalt + Rad) blättert immer** — außer
 *    über einem Eingabefeld oder etwas, das selbst quer rollt (dieselbe Regel
 *    wie beim Streichen, `claimedByTarget`). Quer rollt in den Ansichten sonst
 *    nichts, also geht dem Rad dabei nichts verloren.
 *  - **Das schlichte Rad (senkrecht) blättert nur, wenn nichts rollt** — weder
 *    vom Zeiger bis zur Fläche noch darüber steht etwas, das senkrecht rollen
 *    KANN (gleich, wo es gerade steht). Rollt etwas, rollt es weiter wie zuvor:
 *    ein Blättern am Listenende wäre eine Überraschung. Runter = vor, hoch =
 *    zurück; das senkrechte Rad dreht in `rtl` nicht mit, Umschalt + Rad auch
 *    nicht (Browser liefern es mal quer, mal senkrecht — eine Richtung für
 *    alle).
 *  - **Eine Raste = ein Schritt.** Nach dem Blättern ist das Rad gesperrt, bis
 *    es 250 ms ruht; jedes weitere Ereignis verlängert die Sperre. Ein Touchpad
 *    schiebt nach dem Loslassen noch eine Sekunde Schwung-Ereignisse nach — die
 *    blättern nicht weiter und rollen auch nichts darunter (sie werden
 *    geschluckt). Bis zum Blättern sammelt das Rad 40 px, damit ein Zucken am
 *    Touchpad nicht blättert; eine Maus-Raste (~100 px) reicht allein.
 *  - Strg + Rad ist Zoomen (auch das Zusammenziehen am Touchpad) — nie Blättern.
 *  - Dieselben Sperren wie beim Finger: `isBlocked()` und nur, was IM DOM der
 *    Fläche geschieht (kein Blättern aus einem Portal-Dialog heraus).
 *
 * Gehört wird auf ein eigenes `wheel` mit `passive: false` — nur so darf ein
 * geblättertes Rad `preventDefault` rufen (sonst rollte es zusätzlich, und ein
 * querer Touchpad-Zug wäre im Browser „Zurück"). Gerufen wird es nur, wenn das
 * Rad blättert oder gerade blättern will — nie, wenn es rollen soll.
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
 * sein. Alles Steilere wollte scrollen — und scrollt auch weiterhin, denn der
 * Baustein greift nicht ein.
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
    if (isField(el)) return true;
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

/** So viel Rad-Weg sammelt sich, bevor es blättert (siehe Kopf, „Mausrad"). */
const WHEEL_STEP_PX = 40;
/** So lange muss das Rad ruhen, bis es wieder blättern darf. */
const WHEEL_QUIET_MS = 250;
/** Zeilen-Rad (Firefox, `deltaMode` 1) in Pixel — eine Zeile ≈ 16 px. */
const WHEEL_LINE_PX = 16;

function isField(el: Element): boolean {
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
    || (el instanceof HTMLElement && el.isContentEditable);
}

/**
 * Rollt vom Zeiger aufwärts etwas senkrecht — bis ganz oben, nicht nur bis zur
 * Fläche: rollt die Seite um die Fläche herum, gehört ihr das Rad genauso.
 * Ein Eingabefeld zählt mit (ein Textfeld rollt selbst, ein Auswahlfeld
 * wechselt am Rad den Wert).
 */
function scrollsVertically(target: Element | null): boolean {
  let el: Element | null = target;
  while (el) {
    if (isField(el)) return true;
    const overflowY = window.getComputedStyle(el).overflowY;
    const rolls = el === document.scrollingElement
      ? overflowY !== "hidden" && overflowY !== "clip"
      : overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
    if (rolls && el.scrollHeight > el.clientHeight + 1) return true;
    el = el.parentElement;
  }
  return false;
}

interface WheelState {
  /** Gesammelter Weg seit dem letzten Blättern bzw. der letzten Ruhe. */
  sum: number;
  /** Zeitpunkt des letzten zählenden Ereignisses. */
  lastAt: number;
  /** Bis wann das Rad nach einem Blättern gesperrt ist. */
  lockedUntil: number;
}

interface Track {
  /** Welcher Finger — mehrere gleichzeitig sind kein Wisch. */
  touchId: number;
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
   * Wird während der Geste gefragt: `true` schluckt den Wisch. Für Flächen, auf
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
 * Fasst das Scrollen **nicht** an: kein `touch-action`, kein `preventDefault`.
 * Senkrecht rollt die Liste weiter wie zuvor, Aufziehen bleibt möglich, und ein
 * zu steiler Weg zählt schlicht nicht als Wisch.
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
    // Loslassen noch einer läuft. Der Unterschied ist der ganze Punkt: der Zug
    // räumt beim Loslassen auf und meldet „kein Zug mehr", bevor wir überhaupt
    // gefragt werden. Ein Blick auf den Ist-Zustand käme immer zu spät und
    // würde jeden Termin-Zug zusätzlich als Wisch zählen.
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

  const handleTouchStart = React.useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      // Nur Finger, die IM DOM der Fläche aufsetzen. React reicht Ereignisse
      // aus einem Portal (Dialog, Blatt, Menü) den React-Eltern weiter, obwohl
      // das Portal im DOM ganz woanders hängt — ein Wisch in einem Dialog würde
      // sonst die Fläche dahinter blättern.
      const root = nodeRef.current;
      if (!root || !(event.target instanceof Node) || !root.contains(event.target)) return;
      // Zweiter Finger (Aufziehen/Zusammenziehen) — die laufende Geste ist
      // damit keine Wisch-Geste mehr.
      if (trackRef.current || event.touches.length !== 1) {
        detach();
        return;
      }
      const touch = event.touches[0];
      const touchId = touch.identifier;
      trackRef.current = {
        touchId,
        startX: touch.clientX,
        startY: touch.clientY,
        x: touch.clientX,
        y: touch.clientY,
        movedAt: null,
        blocked: cbRef.current.isBlocked?.() === true,
        target: event.target instanceof Element ? event.target : null,
      };

      /** Unseren Finger aus dem Ereignis fischen — er muss nicht der erste sein. */
      const mine = (list: TouchList, id: number): Touch | null => {
        for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
        return null;
      };

      const onMove = (e: TouchEvent) => {
        const t = trackRef.current;
        if (!t) return;
        if (e.touches.length > 1) { detach(); return; }
        const touchNow = mine(e.touches, t.touchId);
        if (!touchNow) return;
        t.x = touchNow.clientX;
        t.y = touchNow.clientY;
        if (t.movedAt == null && Math.hypot(t.x - t.startX, t.y - t.startY) > SLOP_PX) {
          t.movedAt = Date.now();
        }
        // Einmal gesperrt, für diese Geste gesperrt (siehe `finish`).
        if (!t.blocked && cbRef.current.isBlocked?.() === true) t.blocked = true;
      };
      const onEnd = (e: TouchEvent) => {
        const t = trackRef.current;
        if (!t) return;
        // Nur reagieren, wenn UNSER Finger losgelassen wurde.
        if (!mine(e.changedTouches, t.touchId)) return;
        finish();
      };
      const onCancel = () => detach();

      // `passive` bleibt der Standard (true) — wir rufen nie `preventDefault`,
      // und der Browser soll beim Scrollen nicht auf uns warten müssen.
      window.addEventListener("touchmove", onMove);
      window.addEventListener("touchend", onEnd);
      window.addEventListener("touchcancel", onCancel);
      detachRef.current = () => {
        window.removeEventListener("touchmove", onMove);
        window.removeEventListener("touchend", onEnd);
        window.removeEventListener("touchcancel", onCancel);
      };
    },
    [detach, finish],
  );

  // Beim Ausbauen der Komponente nichts hängen lassen.
  React.useEffect(() => detach, [detach]);

  // Das Mausrad (Kopf, „Mausrad"). Ein eigener Listener statt `onWheel`:
  // React hängt Rad-Ereignisse passiv an, `preventDefault` wäre dort wirkungslos.
  React.useEffect(() => {
    const root = nodeRef.current;
    if (!root) return;
    const state: WheelState = { sum: 0, lastAt: 0, lockedUntil: 0 };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      if (!(e.target instanceof Element) || !root.contains(e.target)) return;
      const now = Date.now();
      // Nach dem Blättern: alles schlucken, bis das Rad ruht.
      if (now < state.lockedUntil) {
        state.lockedUntil = now + WHEEL_QUIET_MS;
        e.preventDefault();
        return;
      }
      const scale = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? root.clientHeight : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      let amount: number;
      if (e.shiftKey) {
        // Umschalt + Rad: quer gemeint, gleich wie der Browser es liefert.
        amount = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
        if (claimedByTarget(e.target, root)) return;
      } else if (Math.abs(dx) > Math.abs(dy)) {
        if (claimedByTarget(e.target, root)) return;
        // Quer gewischt (Touchpad): `dx > 0` ist der Zug nach links — wie der
        // Finger, der nach links streicht; in `rtl` gespiegelt.
        const rtl = window.getComputedStyle(root).direction === "rtl";
        amount = rtl ? -dx : dx;
      } else {
        if (dy === 0 || scrollsVertically(e.target)) return;
        amount = dy;
      }
      if (cbRef.current.isBlocked?.() === true) return;
      e.preventDefault();
      if (now - state.lastAt > WHEEL_QUIET_MS) state.sum = 0;
      state.lastAt = now;
      state.sum += amount;
      if (Math.abs(state.sum) < WHEEL_STEP_PX) return;
      const direction: -1 | 1 = state.sum > 0 ? 1 : -1;
      state.sum = 0;
      state.lockedUntil = now + WHEEL_QUIET_MS;
      cbRef.current.onSwipe(direction);
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div ref={nodeRef} className={className} style={style} onTouchStart={handleTouchStart}>
      {children}
    </div>
  );
}
