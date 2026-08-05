/**
 * Aregoland — die gemeinsame Grundtechnik für alles, was sich ÜBER die Seite
 * legt: das Menü und das Halte-Menü (`0 App Modul.md` 0.1.33), die aufgeklappte
 * Liste des Auswahl-Feldes (0.1.32) sowie Dialog und Warn-Dialog (0.1.8).
 *
 * Eigenbau statt fremder Grundlage (Eiserne Regel B): eine Überlagerung ist
 * weder geprüfte Sicherheitstechnik noch etwas, das wir nicht selbst herstellen
 * könnten. Was hier steht, ist genau das Stück, das alle Überlagerungen teilen —
 * mehr nicht:
 *
 *   - {@link useOverlayHost}      Portal-Ebene am Dokument-Rumpf
 *   - {@link useAriaHideOutside}  alles andere für die Sprachausgabe ausblenden
 *   - {@link useOverlayLayer}     Esc und Tab treffen nur die OBERSTE Ebene
 *   - {@link useReturnFocus}      Fokus zurück an das auslösende Element
 *   - {@link useAnchoredPosition} an ein Element gehängt, im Fenster gehalten
 *   - {@link usePresence}         beim Schließen erst die Ausblendung abwarten
 *
 * Warum die Ebene ans Dokument gehängt wird und nicht dort bleibt, wo sie im
 * Baum steht: eine Fläche mitten in einem `overflow: hidden`-Behälter wäre an
 * dessen Kante abgeschnitten, und jeder `transform` eines Vorfahren zöge ein
 * `position: fixed` in seinen eigenen Bezugsrahmen. Beides fällt weg, sobald die
 * Ebene direkt am Rumpf hängt. Der Prüfer (0.1.8) findet sie dort an ihrer
 * Marke {@link OVERLAY_HOST_ATTR}.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
  type RefObject,
} from "react";

/** Marke jeder Portal-Ebene — daran findet der UI-Standard-Prüfer sie (0.1.8). */
export const OVERLAY_HOST_ATTR = "data-app-overlay";

export type Side = "top" | "right" | "bottom" | "left";
export type Align = "start" | "center" | "end";

/** Zwei Handler hintereinander; der eigene läuft nur, wenn der fremde nicht abbricht. */
export function composeHandlers<E extends { defaultPrevented: boolean }>(
  theirs: ((event: E) => void) | undefined,
  ours: (event: E) => void,
): (event: E) => void {
  return (event: E) => {
    theirs?.(event);
    if (!event.defaultPrevented) ours(event);
  };
}

/** Mehrere Refs auf dasselbe Element legen (eigener + der des Aufrufers). */
export function mergeRefs<T>(
  ...refs: Array<RefObject<T> | MutableRefObject<T | null> | ((value: T | null) => void) | null | undefined>
): (value: T | null) => void {
  return (value: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(value);
      else if (ref) (ref as MutableRefObject<T | null>).current = value;
    }
  };
}

// ------------------------------------------------------------ Portal-Ebene -

/**
 * Legt eine Portal-Ebene am Dokument-Rumpf an, solange `active` gilt, und räumt
 * sie danach weg. Rückgabe ist der Knoten für `createPortal` — solange er `null`
 * ist, wird nichts gezeichnet.
 */
export function useOverlayHost(active: boolean): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!active) {
      setHost(null);
      return;
    }
    const node = document.createElement("div");
    node.setAttribute(OVERLAY_HOST_ATTR, "");
    document.body.appendChild(node);
    setHost(node);
    return () => {
      node.remove();
      setHost(null);
    };
  }, [active]);

  return host;
}

// ----------------------------------------------------- Sprachausgabe-Modus -

/**
 * Blendet alles außer der eigenen Ebene für die Sprachausgabe aus — das ist es,
 * was eine Überlagerung überhaupt erst modal macht: der Vorleser läuft nicht
 * hinter dem offenen Menü weiter.
 *
 * Jede Ebene merkt sich den VORHERIGEN Wert je Element und stellt ihn beim
 * Schließen wieder her. Nur so überlebt der Fall „Menü in einem Dialog": das
 * Menü blendet auch die Dialog-Ebene aus, gibt sie beim Zuklappen aber genau so
 * zurück, wie der Dialog sie hinterlassen hat.
 */
export function useAriaHideOutside(host: HTMLElement | null, active: boolean): void {
  useEffect(() => {
    if (!active || !host) return;
    const touched: Array<[Element, string | null]> = [];
    for (const el of Array.from(document.body.children)) {
      if (el === host || el.contains(host)) continue;
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "LINK") continue;
      touched.push([el, el.getAttribute("aria-hidden")]);
      el.setAttribute("aria-hidden", "true");
    }
    return () => {
      for (const [el, previous] of touched) {
        if (previous === null) el.removeAttribute("aria-hidden");
        else el.setAttribute("aria-hidden", previous);
      }
    };
  }, [host, active]);
}

// ------------------------------------------------------- Druck von außen aus -

/**
 * Legt den Dokument-Rumpf still, solange eine Überlagerung offen ist: alles
 * außerhalb nimmt keinen Druck mehr an, nur die Ebene selbst.
 *
 * **Warum nicht einfach über die Stapel-Höhe.** Eine Fläche liegt auf `z-[71]`
 * und deckt damit die App ab — aber eben nur, was DARUNTER liegt. Ein Kasten
 * mit größerem Wert (Sicherheits-Tor z-[75], Sperr-Schirm z-[80], im Prüfstand
 * ein Einhäng-Punkt auf 9999) fängt den Druck weiterhin ab, und der Eintrag
 * darunter ist nicht mehr zu treffen. Genau daran scheiterte der Gruppen-Chat-
 * Test: das Menü stand sichtbar da, der Klick landete in der Nachrichten-Liste.
 *
 * Die Stapel-Höhe bleibt darum, was sie ist (die Rangfolge Menü < Tor < Sperre
 * soll sichtbar erhalten bleiben) — bedienbar ist trotzdem nur noch die oberste
 * Ebene. Gezählt wird mit, damit von zwei gestapelten Ebenen nicht die erste
 * beim Schließen den Rumpf für die zweite mit freigibt.
 */
let outsideBlocks = 0;
let bodyPointerEventsBefore: string | null = null;

export function useBlockOutsidePointerEvents(host: HTMLElement | null, active: boolean): void {
  useEffect(() => {
    if (!active || !host) return;
    host.style.pointerEvents = "auto";
    if (outsideBlocks === 0) {
      bodyPointerEventsBefore = document.body.style.pointerEvents;
      document.body.style.pointerEvents = "none";
    }
    outsideBlocks += 1;
    return () => {
      outsideBlocks -= 1;
      if (outsideBlocks === 0) {
        document.body.style.pointerEvents = bodyPointerEventsBefore ?? "";
        bodyPointerEventsBefore = null;
      }
    };
  }, [host, active]);
}

// ---------------------------------------------------------- Der Ebenen-Stapel -

/**
 * Alle offenen Überlagerungen liegen auf EINEM Stapel — Dialoge wie Menüs. Wer
 * zuletzt aufgegangen ist, liegt oben, und nur die oberste Ebene bekommt Esc
 * und Tab. Das ist der Kern jeder verschachtelten Bedienung:
 *
 *   - Ein Menü, das aus einem Dialog heraus aufgeht, klappt beim ersten Esc zu
 *     und nimmt den Dialog NICHT mit.
 *   - Zwei gestapelte Dialoge streiten sich nicht um den Fokus: die untere
 *     Fokus-Falle ruht, solange die obere steht. (Ohne den Stapel zog sie den
 *     Fokus bei jedem Tab wieder zu sich herunter — der obere Dialog wäre mit
 *     der Tastatur unbedienbar gewesen.)
 *   - Eine Ebene OHNE Esc-Ausgang (Warn-Dialog, der nicht weggeklickt werden
 *     darf) schluckt Esc trotzdem, statt ihn an die Ebene darunter
 *     durchzureichen.
 */
interface OverlayLayer {
  /** Tab bleibt in dieser Ebene gefangen (Dialoge). Menüs regeln Tab selbst. */
  trap: boolean;
  /** Der Kasten, in dem der Fokus bleiben soll — erst zur Ereignis-Zeit gelesen. */
  container: () => HTMLElement | null;
  /** Was Esc auslöst. `null` = diese Ebene hat keinen Esc-Ausgang. */
  escape: () => (() => void) | null;
}

const layerStack: OverlayLayer[] = [];
let keysBound = false;

function topLayer(): OverlayLayer | undefined {
  return layerStack[layerStack.length - 1];
}

function handleOverlayKey(event: KeyboardEvent): void {
  const top = topLayer();
  if (!top) return;

  if (event.key === "Escape") {
    if (event.defaultPrevented) return;
    event.preventDefault();
    top.escape()?.();
    return;
  }

  if (event.key !== "Tab" || !top.trap) return;
  const node = top.container();
  if (!node) return;
  const items = focusableIn(node);
  if (items.length === 0) {
    event.preventDefault();
    node.focus({ preventScroll: true });
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const current = document.activeElement as HTMLElement | null;
  if (!current || !node.contains(current)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
    return;
  }
  if (!event.shiftKey && current === last) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  } else if (event.shiftKey && current === first) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  }
}

/**
 * Meldet eine Überlagerung als oberste Ebene an, solange sie offen ist.
 *
 * `container` und `onEscape` werden erst beim Tastendruck gelesen — die Ebene
 * darf sich also neu rendern, ohne sich abmelden und wieder anmelden zu müssen
 * (das würde ihre Stelle im Stapel verlieren und die Reihenfolge verdrehen).
 */
export function useOverlayLayer(
  active: boolean,
  options: { trap: boolean; container: () => HTMLElement | null; onEscape: (() => void) | null },
): void {
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (!active) return;
    const entry: OverlayLayer = {
      trap: latest.current.trap,
      container: () => latest.current.container(),
      escape: () => latest.current.onEscape,
    };
    layerStack.push(entry);
    if (!keysBound) {
      document.addEventListener("keydown", handleOverlayKey, true);
      keysBound = true;
    }
    return () => {
      const index = layerStack.indexOf(entry);
      if (index >= 0) layerStack.splice(index, 1);
    };
  }, [active]);
}

// ------------------------------------------------------------------- Fokus -

/** Alles, was in `root` den Fokus annehmen kann — in Dokument-Reihenfolge. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  const candidates = root.querySelectorAll<HTMLElement>(
    'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(candidates).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true" &&
      (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0),
  );
}

/**
 * Fokus zurückgeben — aber erst im nächsten Bild und nur, wenn ihn in der
 * Zwischenzeit niemand anders genommen hat: ein Menü-Eintrag, der einen Dialog
 * öffnet, soll den Fokus dem Dialog lassen und ihn ihm nicht wieder wegziehen.
 */
function restoreFocusSoon(target: HTMLElement | null): void {
  if (!target || !target.isConnected) return;
  requestAnimationFrame(() => {
    const current = document.activeElement;
    if (current && current !== document.body) return;
    if (!target.isConnected) return;
    target.focus({ preventScroll: true });
  });
}

/**
 * Dialoge: merkt sich beim Öffnen, wer den Fokus hatte, und gibt ihn beim
 * Schließen dorthin zurück — sonst landet die Tastatur-Bedienung nach jedem
 * Dialog wieder ganz am Anfang der Seite (WCAG 2.4.3).
 */
export function useReturnFocus(active: boolean, fallback?: HTMLElement | null): void {
  const previous = useRef<HTMLElement | null>(null);
  const fallbackRef = useRef<HTMLElement | null>(null);
  fallbackRef.current = fallback ?? null;

  useEffect(() => {
    if (!active) return;
    const had = document.activeElement as HTMLElement | null;
    // Der Rumpf ist kein Ziel: „niemand hatte den Fokus" heißt zurückfallen auf
    // das auslösende Element, nicht auf `document.body`.
    previous.current = had && had !== document.body ? had : null;
    return () => {
      const target = previous.current ?? fallbackRef.current;
      previous.current = null;
      restoreFocusSoon(target);
    };
  }, [active]);
}

/**
 * Menüs: der Fokus geht beim Zuklappen IMMER an den Auslöser zurück, egal wer
 * ihn vorher hatte. Ein Menü klappt man auf, wählt und steht danach wieder an
 * dem Knopf, von dem man kam.
 */
export function useReturnFocusTo(active: boolean, target: HTMLElement | null): void {
  const targetRef = useRef<HTMLElement | null>(null);
  targetRef.current = target;

  useEffect(() => {
    if (!active) return;
    return () => restoreFocusSoon(targetRef.current);
  }, [active]);
}

// ------------------------------------------------------------ Positionieren -

/** Zwei Namen für dieselbe Sache — die Fläche liest ihre Maße als CSS-Variablen. */
export const AVAILABLE_HEIGHT_VAR = "--app-menu-available-height";
export const ANCHOR_WIDTH_VAR = "--app-menu-anchor-width";

interface AnchorOptions {
  /** Woran die Fläche hängt (Auslöser bzw. umschlossenes Element). */
  anchor: HTMLElement | null;
  /** Die Fläche selbst — erst gemessen, wenn sie im Dokument steht. */
  content: HTMLElement | null;
  open: boolean;
  side: Side;
  align: Align;
  sideOffset: number;
  /** Mindestabstand zum Fensterrand. */
  collisionPadding: number;
}

interface Placement {
  left: number;
  top: number;
  /** Was in der gewählten Richtung noch frei ist — deckelt die Höhe. */
  availableHeight: number;
  anchorWidth: number;
  side: Side;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * Hängt die Fläche an ein Element und hält sie im Fenster: passt sie unten nicht
 * mehr, klappt sie nach oben um; ragt sie seitlich hinaus, wird sie zurück
 * geschoben; und was dann noch übersteht, wird zur gedeckelten Roll-Höhe.
 *
 * Gemessen wird die NATÜRLICHE Höhe der Fläche (`scrollHeight`), nicht die
 * gerade gezeichnete. Sonst füttert der Deckel sich selbst: die Fläche wird
 * kleiner, dadurch passt sie plötzlich wieder, der Deckel fällt weg, sie wird
 * größer — und das Menü flackert.
 */
export function useAnchoredPosition(options: AnchorOptions): {
  style: CSSProperties;
  placedSide: Side;
} {
  const { anchor, content, open, side, align, sideOffset, collisionPadding } = options;
  const [placement, setPlacement] = useState<Placement | null>(null);

  const measure = useCallback(() => {
    if (!anchor || !content) return;
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const pad = collisionPadding;
    // `scrollHeight` lässt den Rahmen weg — der Unterschied zu `offsetHeight`
    // ist genau er (plus eine etwaige Roll-Leiste).
    const frame = content.offsetHeight - content.clientHeight;
    const naturalHeight = content.scrollHeight + frame;
    const width = content.offsetWidth;

    // `start`/`end` sind logisch, nicht links/rechts: in einer
    // rechts-nach-links-Sprache tauschen sie die Seite.
    const rtl = getComputedStyle(anchor).direction === "rtl";
    const logical: Align = rtl && align !== "center" ? (align === "start" ? "end" : "start") : align;

    let next: Placement;

    if (side === "top" || side === "bottom") {
      const below = viewportHeight - pad - (rect.bottom + sideOffset);
      const above = rect.top - sideOffset - pad;
      let placed: Side = side;
      if (side === "bottom" && naturalHeight > below && above > below) placed = "top";
      if (side === "top" && naturalHeight > above && below > above) placed = "bottom";
      const availableHeight = Math.max(0, placed === "bottom" ? below : above);
      const height = Math.min(naturalHeight, availableHeight);
      const rawTop = placed === "bottom" ? rect.bottom + sideOffset : rect.top - sideOffset - height;
      const rawLeft =
        logical === "start"
          ? rect.left
          : logical === "center"
            ? rect.left + rect.width / 2 - width / 2
            : rect.right - width;
      next = {
        left: clamp(rawLeft, pad, viewportWidth - pad - width),
        top: clamp(rawTop, pad, viewportHeight - pad - height),
        availableHeight,
        anchorWidth: rect.width,
        side: placed,
      };
    } else {
      const right = viewportWidth - pad - (rect.right + sideOffset);
      const left = rect.left - sideOffset - pad;
      let placed: Side = side;
      if (side === "right" && width > right && left > right) placed = "left";
      if (side === "left" && width > left && right > left) placed = "right";
      const availableHeight = Math.max(0, viewportHeight - 2 * pad);
      const height = Math.min(naturalHeight, availableHeight);
      const rawLeft = placed === "right" ? rect.right + sideOffset : rect.left - sideOffset - width;
      const rawTop =
        align === "start"
          ? rect.top
          : align === "center"
            ? rect.top + rect.height / 2 - height / 2
            : rect.bottom - height;
      next = {
        left: clamp(rawLeft, pad, viewportWidth - pad - width),
        top: clamp(rawTop, pad, viewportHeight - pad - height),
        availableHeight,
        anchorWidth: rect.width,
        side: placed,
      };
    }

    setPlacement((current) =>
      current &&
      Math.abs(current.left - next.left) < 0.5 &&
      Math.abs(current.top - next.top) < 0.5 &&
      Math.abs(current.availableHeight - next.availableHeight) < 0.5 &&
      Math.abs(current.anchorWidth - next.anchorWidth) < 0.5 &&
      current.side === next.side
        ? current
        : next,
    );
  }, [anchor, content, side, align, sideOffset, collisionPadding]);

  useLayoutEffect(() => {
    if (!open || !anchor || !content) {
      setPlacement(null);
      return;
    }
    measure();
    // Die Fläche wächst mit ihrem Inhalt, der Anker wandert mit der Seite: beides
    // beobachten, sonst steht das Menü nach dem ersten Rollen neben seinem Knopf.
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(anchor);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, anchor, content, measure]);

  const style: CSSProperties = placement
    ? // Die beiden eigenen Variablen kennt der Stil-Typ nicht — sie sind der
      // Weg, auf dem die Klassen der Fläche (`max-h`, `min-w`) an die gemessenen
      // Werte kommen.
      ({
        position: "fixed",
        left: placement.left,
        top: placement.top,
        [AVAILABLE_HEIGHT_VAR]: `${placement.availableHeight}px`,
        [ANCHOR_WIDTH_VAR]: `${placement.anchorWidth}px`,
      } as CSSProperties)
    : // Noch nicht gemessen. Die Fläche steht dann einen Augenblick in der
      // linken oberen Ecke — zu sehen ist das nie: gemessen wird in einem
      // `useLayoutEffect`, also vor dem Zeichnen, und der Platz steht fest,
      // bevor der Browser das erste Bild malt.
      //
      // Was hier ausdrücklich NICHT steht, ist `visibility: hidden`. Es lag
      // nahe (die Fläche verstecken, bis sie sitzt) und war teuer: ein
      // unsichtbares Element nimmt keinen Fokus an. Das Scharfstellen beim
      // Aufklappen lief damit ins Leere, der Fokus blieb am Auslöser hängen —
      // und die ganze Tastatur-Bedienung des Menüs war tot.
      { position: "fixed", left: 0, top: 0 };

  return { style, placedSide: placement?.side ?? side };
}

// ---------------------------------------------------------------- Presence -

/**
 * Hält die Ebene beim Schließen so lange im Dokument, bis ihre Ausblendung
 * durch ist (`data-state="closed"` + `animate-out`). Ohne das verschwindet ein
 * Dialog schlagartig statt weich — und genau das fällt beim Benutzen auf.
 *
 * Die Notbremse nach 600 ms fängt den Fall ab, dass gar keine Ausblendung läuft
 * (`prefers-reduced-motion`, ein Vorfahr auf `display: none`): dann käme nie ein
 * `animationend`, und die Ebene bliebe für immer stehen.
 */
export function usePresence(open: boolean, ref: RefObject<HTMLElement>): boolean {
  const [mounted, setMounted] = useState(open);

  // Aufgehen ohne Umweg: der Zustand wird noch WÄHREND des Renderns
  // nachgezogen, nicht in einem Effekt. Über einen Effekt käme der Dialog erst
  // ein Bild später — sichtbar als kurzes Zögern nach dem Tippen.
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open || !mounted) return;
    const node = ref.current;
    if (!node) {
      setMounted(false);
      return;
    }
    const running = getComputedStyle(node).animationName;
    if (!running || running === "none") {
      setMounted(false);
      return;
    }
    let done = false;
    const finish = (event?: AnimationEvent) => {
      // Ein Kind mit eigener Animation darf die Ebene nicht abräumen.
      if (event && event.target !== node) return;
      if (done) return;
      done = true;
      setMounted(false);
    };
    node.addEventListener("animationend", finish);
    node.addEventListener("animationcancel", finish);
    const timer = window.setTimeout(finish, 600);
    return () => {
      node.removeEventListener("animationend", finish);
      node.removeEventListener("animationcancel", finish);
      window.clearTimeout(timer);
    };
  }, [open, mounted, ref]);

  return mounted;
}
