/**
 * Aregoland — Ziehen & Ablegen (Eigenbau)
 *
 * App-weiter Baustein für „mit dem Finger/der Maus greifen und woanders
 * ablegen". Ersetzt die Fremd-Bibliothek `@dnd-kit` (Eigenbau-Regel: Ziehen &
 * Ablegen ist keine geprüfte Krypto und nichts, was wir nicht selbst herstellen
 * können — also bauen wir es selbst).
 *
 * Zwei Ebenen:
 *
 *   1. Sortier-Liste — {@link SortableList} + {@link useSortableItem}. Für
 *      Listen, deren Reihenfolge der Nutzer ändert (Dashboard-Kacheln,
 *      Wetter-Werte, Haus-Kachel-Raster, Zeitblöcke, Kalender-Rangfolge).
 *      Die Liste rechnet Ziel-Position und Platz-Machen selbst aus; der
 *      Aufrufer bekommt nur `onReorder(vonIndex, nachIndex)`.
 *
 *   2. Freies Ziehen — {@link DragArea} + {@link useDraggable} /
 *      {@link useDropTarget} / {@link DragPreview}. Für „Ding A auf Ding B
 *      fallen lassen" ohne feste Liste (Organigramm: Rolle auf Mitglied,
 *      Mitglied auf Raum; Kalender: Termin auf eine Tages-Spalte).
 *
 * Bedienung mit der Tastatur (EAA / WCAG 2.1.1) steckt in der Sortier-Liste
 * fest drin: Griff mit Tab anspringen, Leertaste/Enter greift, Pfeiltasten
 * verschieben, Leertaste/Enter legt ab, Escape bricht ab. Jeder Schritt wird
 * über eine Live-Region angesagt. Freies Ziehen ist mit der Tastatur nicht
 * sinnvoll nachstellbar — dort stellt die aufrufende Stelle eigene Knöpfe für
 * dieselbe Zuordnung bereit (siehe Organigramm-Edit-Mode).
 *
 * Bewegungs-Empfindlichkeit: `prefers-reduced-motion` schaltet das animierte
 * Platz-Machen ab (die Positionen springen dann hart).
 */

import * as React from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/i18n/react";

// ── Grundtypen ──────────────────────────────────────────────────────────────

export interface DragPoint {
  x: number;
  y: number;
}

export interface DragRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Ziel, über dem das gezogene Element gerade schwebt. */
export interface DragOverTarget {
  id: string;
  data?: unknown;
  /** Live gemessene Lage des Ziels im Fenster. */
  rect: DragRect;
}

export interface DragMoveInfo {
  active: { id: string; data?: unknown };
  over: DragOverTarget | null;
  /** Weg des Zeigers seit dem Greifen. */
  delta: DragPoint;
  /** Aktuelle Zeiger-Position im Fenster. */
  pointer: DragPoint;
}

/**
 * Wann ein Druck zum Ziehen wird. Ohne Angabe startet das Ziehen sofort.
 * `delay` (Langdruck) und `distance` (Mindest-Weg) schließen sich aus —
 * `delay` hat Vorrang. `tolerance` ist das erlaubte Wackeln während `delay`.
 */
export interface ActivationConstraint {
  distance?: number;
  delay?: number;
  tolerance?: number;
}

/** Wie das Ziel unter dem gezogenen Element bestimmt wird. */
export type CollisionMode = "overlap" | "center";

const SHIFT_DURATION_MS = 200;
const AUTOSCROLL_EDGE_PX = 60;
const AUTOSCROLL_MAX_PX = 14;

// ── kleine Geometrie-Helfer ─────────────────────────────────────────────────

function rectOf(node: Element): DragRect {
  const r = node.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

function centerOf(r: DragRect): DragPoint {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function squaredDistance(a: DragPoint, b: DragPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function overlapArea(a: DragRect, b: DragRect): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function translate(offset: DragPoint | null): string | undefined {
  if (!offset || (offset.x === 0 && offset.y === 0)) return undefined;
  return `translate3d(${Math.round(offset.x)}px, ${Math.round(offset.y)}px, 0)`;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** Nächster Vorfahr, der wirklich scrollt — sonst `null` (dann scrollt das Fenster). */
function findScrollParent(node: HTMLElement | null): HTMLElement | null {
  let el = node?.parentElement ?? null;
  while (el) {
    const overflowY = getComputedStyle(el).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") && el.scrollHeight > el.clientHeight + 1) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

/** Hält die Seite still, solange ein Zug läuft (Finger). */
function blockTouchScroll(event: TouchEvent): void {
  if (event.cancelable) event.preventDefault();
}

/**
 * Verschluckt genau den Klick, der direkt nach einem Zug kommt. Ohne das
 * würde das Loslassen über einer Kachel deren `onClick` auslösen (die
 * Sortier-Kacheln sind selbst Knöpfe).
 */
function swallowNextClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, true), 250);
}

// ── Zeiger-Gestik (gemeinsam für beide Ebenen) ──────────────────────────────

interface GestureHandlers {
  /** `false` zurückgeben lehnt den Zug ab (z.B. unbekannte ID). */
  onStart: (id: string, pointer: DragPoint) => boolean;
  onMove: (pointer: DragPoint) => void;
  onEnd: (cancelled: boolean) => void;
}

interface GestureState {
  id: string;
  pointerId: number;
  start: DragPoint;
  last: DragPoint;
  constraint: ActivationConstraint;
  timer: number | null;
  active: boolean;
}

/**
 * Macht aus rohen Pointer-Events einen Zug: hält den Druck zurück bis
 * Mindest-Weg bzw. Langdruck erfüllt sind, hängt danach die Fenster-Listener
 * ein und räumt sie am Ende wieder ab.
 */
function usePointerGesture(
  activation: ActivationConstraint | undefined,
  touchActivation: ActivationConstraint | undefined,
  handlers: GestureHandlers,
) {
  const handlersRef = React.useRef(handlers);
  handlersRef.current = handlers;
  // Über Refs, damit `begin` stabil bleibt — die Aufrufer schreiben ihre
  // Aktivierungs-Regeln als Literal hin und würden sonst bei jedem Rendern
  // einen neuen Context-Wert erzwingen.
  const activationRef = React.useRef(activation);
  activationRef.current = activation;
  const touchActivationRef = React.useRef(touchActivation);
  touchActivationRef.current = touchActivation;
  const stateRef = React.useRef<GestureState | null>(null);
  const listenersRef = React.useRef<(() => void) | null>(null);

  const detach = React.useCallback(() => {
    const state = stateRef.current;
    if (state?.timer != null) window.clearTimeout(state.timer);
    listenersRef.current?.();
    listenersRef.current = null;
    document.removeEventListener("touchmove", blockTouchScroll);
    stateRef.current = null;
    document.body.style.removeProperty("user-select");
  }, []);

  const stop = React.useCallback(
    (cancelled: boolean) => {
      const wasActive = stateRef.current?.active === true;
      detach();
      if (wasActive) {
        swallowNextClick();
        handlersRef.current.onEnd(cancelled);
      }
    },
    [detach],
  );

  const activate = React.useCallback(() => {
    const state = stateRef.current;
    if (!state || state.active) return;
    if (state.timer != null) {
      window.clearTimeout(state.timer);
      state.timer = null;
    }
    if (!handlersRef.current.onStart(state.id, state.last)) {
      detach();
      return;
    }
    state.active = true;
    // Während des Ziehens keine Text-Auswahl aufziehen (Maus) und die Seite
    // nicht mitscrollen (Finger). Vor dem Greifen bleibt Scrollen erlaubt —
    // ein Wisch über eine Kachel muss die Liste scrollen, erst der Langdruck
    // wird zum Zug.
    document.body.style.setProperty("user-select", "none");
    document.addEventListener("touchmove", blockTouchScroll, { passive: false });
    handlersRef.current.onMove(state.last);
  }, [detach]);

  const begin = React.useCallback(
    (id: string, event: React.PointerEvent) => {
      if (stateRef.current) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      const constraint =
        (event.pointerType === "touch"
          ? (touchActivationRef.current ?? activationRef.current)
          : activationRef.current) ?? {};
      const start = { x: event.clientX, y: event.clientY };
      const state: GestureState = {
        id,
        pointerId: event.pointerId,
        start,
        last: start,
        constraint,
        timer: null,
        active: false,
      };
      stateRef.current = state;

      const onPointerMove = (e: PointerEvent) => {
        const current = stateRef.current;
        if (!current || e.pointerId !== current.pointerId) return;
        current.last = { x: e.clientX, y: e.clientY };
        if (current.active) {
          handlersRef.current.onMove(current.last);
          return;
        }
        const moved = Math.hypot(current.last.x - current.start.x, current.last.y - current.start.y);
        if (current.constraint.delay != null) {
          // Langdruck: zu viel Wackeln heißt „der Nutzer wollte scrollen".
          if (moved > (current.constraint.tolerance ?? 5)) detach();
        } else if (moved >= (current.constraint.distance ?? 0)) {
          activate();
        }
      };
      const onPointerUp = (e: PointerEvent) => {
        const current = stateRef.current;
        if (!current || e.pointerId !== current.pointerId) return;
        stop(false);
      };
      const onPointerCancel = (e: PointerEvent) => {
        const current = stateRef.current;
        if (!current || e.pointerId !== current.pointerId) return;
        stop(true);
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape" && stateRef.current?.active) {
          e.preventDefault();
          stop(true);
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      // Einfang-Phase: Esc beim Ziehen bricht nur das Ziehen ab — die Ebene
      // (`overlay.tsx`) sieht `defaultPrevented` und lässt den Dialog stehen.
      window.addEventListener("keydown", onKeyDown, true);
      listenersRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        window.removeEventListener("keydown", onKeyDown, true);
      };

      if (constraint.delay != null) {
        state.timer = window.setTimeout(activate, constraint.delay);
      } else if (!constraint.distance) {
        activate();
      }
    },
    [activate, detach, stop],
  );

  // Beim Ausbauen der Komponente nichts hängen lassen.
  React.useEffect(() => detach, [detach]);

  return { begin, cancel: React.useCallback(() => stop(true), [stop]) };
}

/**
 * Rollt den Scroll-Bereich weiter, solange der Zeiger am oberen/unteren Rand
 * steht. Ohne das ließe sich in einer langen Liste nicht über den sichtbaren
 * Ausschnitt hinaus verschieben.
 */
function useEdgeAutoScroll(onScrolled: () => void) {
  const frameRef = React.useRef<number | null>(null);
  const scrollerRef = React.useRef<HTMLElement | null>(null);
  const pointerRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const onScrolledRef = React.useRef(onScrolled);
  onScrolledRef.current = onScrolled;

  const step = React.useCallback(() => {
    frameRef.current = null;
    const scroller = scrollerRef.current;
    const y = pointerRef.current.y;
    let top: number;
    let bottom: number;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      top = rect.top;
      bottom = rect.bottom;
    } else {
      top = 0;
      bottom = window.innerHeight;
    }
    let amount = 0;
    if (y < top + AUTOSCROLL_EDGE_PX) {
      amount = -Math.ceil(((top + AUTOSCROLL_EDGE_PX - y) / AUTOSCROLL_EDGE_PX) * AUTOSCROLL_MAX_PX);
    } else if (y > bottom - AUTOSCROLL_EDGE_PX) {
      amount = Math.ceil(((y - (bottom - AUTOSCROLL_EDGE_PX)) / AUTOSCROLL_EDGE_PX) * AUTOSCROLL_MAX_PX);
    }
    if (amount !== 0) {
      if (scroller) scroller.scrollTop += amount;
      else window.scrollBy(0, amount);
      onScrolledRef.current();
    }
    frameRef.current = window.requestAnimationFrame(step);
  }, []);

  const start = React.useCallback(
    (node: HTMLElement | null) => {
      scrollerRef.current = findScrollParent(node);
      if (frameRef.current == null) frameRef.current = window.requestAnimationFrame(step);
    },
    [step],
  );

  const track = React.useCallback((pointer: DragPoint) => {
    pointerRef.current = pointer;
  }, []);

  const stop = React.useCallback(() => {
    if (frameRef.current != null) window.cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    scrollerRef.current = null;
  }, []);

  React.useEffect(() => stop, [stop]);

  return { start, track, stop };
}

// ── Ebene 1: Sortier-Liste ──────────────────────────────────────────────────

interface ItemEntry {
  node: HTMLElement | null;
}

type DragMode = "pointer" | "keyboard";

interface SortableContextValue {
  register: (id: string, entry: ItemEntry) => () => void;
  beginPointer: (id: string, event: React.PointerEvent) => void;
  handleKeyDown: (id: string, event: React.KeyboardEvent) => void;
  handleBlur: (event: React.FocusEvent) => void;
  activeId: string | null;
  fromIndex: number;
  toIndex: number;
  mode: DragMode | null;
  itemsRef: React.MutableRefObject<string[]>;
  slotsRef: React.MutableRefObject<DragRect[]>;
  appliedRef: React.MutableRefObject<DragPoint>;
  hintId: string;
}

const SortableCtx = React.createContext<SortableContextValue | null>(null);

/** Verschiebt einen Eintrag in einer Liste — Ersatz für `arrayMove`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list.slice();
  const next = list.slice();
  const [entry] = next.splice(from, 1);
  next.splice(to, 0, entry);
  return next;
}

/** Um wie viel ein NICHT gezogener Eintrag ausweichen muss. */
function neighbourShift(slots: DragRect[], index: number, from: number, to: number): DragPoint | null {
  if (from === to) return null;
  let neighbour: DragRect | undefined;
  if (from < to && index > from && index <= to) neighbour = slots[index - 1];
  else if (from > to && index >= to && index < from) neighbour = slots[index + 1];
  const own = slots[index];
  if (!neighbour || !own) return null;
  return { x: neighbour.left - own.left, y: neighbour.top - own.top };
}

/** Wohin der gezogene Eintrag springt (Tastatur-Bedienung). */
function activeShift(slots: DragRect[], from: number, to: number): DragPoint | null {
  const own = slots[from];
  const target = slots[to];
  if (!own || !target || from === to) return null;
  const top = to > from ? target.top + target.height - own.height : target.top;
  return { x: target.left - own.left, y: top - own.top };
}

export interface SortableListProps {
  /** Die IDs in der aktuell angezeigten Reihenfolge. */
  items: string[];
  /** Wird beim Ablegen gerufen, wenn sich die Position geändert hat. */
  onReorder: (fromIndex: number, toIndex: number) => void;
  children: React.ReactNode;
  /** Wann ein Druck zum Ziehen wird (Maus/Stift). */
  activation?: ActivationConstraint;
  /** Wie `activation`, aber für den Finger. Fehlt es, gilt `activation`. */
  touchActivation?: ActivationConstraint;
}

/**
 * Klammer um eine sortierbare Liste. Rendert selbst kein Element — nur die
 * Ansage-Region für die Sprachausgabe kommt als unsichtbarer Nachbar dazu.
 */
export function SortableList({ items, onReorder, children, activation, touchActivation }: SortableListProps) {
  const { t } = useTranslation();
  const entriesRef = React.useRef(new Map<string, ItemEntry>());
  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const slotsRef = React.useRef<DragRect[]>([]);
  const appliedRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const grabRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const pointerRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const hintId = React.useId();

  const [drag, setDrag] = React.useState<{ id: string; from: number; to: number; mode: DragMode } | null>(null);
  const dragRef = React.useRef(drag);
  const setDragState = React.useCallback((next: typeof drag) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  const [announcement, setAnnouncement] = React.useState("");
  const announce = React.useCallback((text: string) => setAnnouncement(text), []);

  const onReorderRef = React.useRef(onReorder);
  onReorderRef.current = onReorder;

  const register = React.useCallback((id: string, entry: ItemEntry) => {
    entriesRef.current.set(id, entry);
    return () => {
      if (entriesRef.current.get(id) === entry) entriesRef.current.delete(id);
    };
  }, []);

  /** Layout-Momentaufnahme beim Greifen — ab da verschieben nur noch Transformationen. */
  const measure = React.useCallback(() => {
    slotsRef.current = itemsRef.current.map((id) => {
      const node = entriesRef.current.get(id)?.node;
      return node ? rectOf(node) : { top: 0, left: 0, width: 0, height: 0 };
    });
  }, []);

  const finish = React.useCallback(
    (cancelled: boolean) => {
      const state = dragRef.current;
      const node = state ? entriesRef.current.get(state.id)?.node : null;
      if (node) {
        node.style.removeProperty("transform");
        node.style.removeProperty("will-change");
      }
      appliedRef.current = { x: 0, y: 0 };
      setDragState(null);
      if (state && !cancelled && state.to !== state.from) onReorderRef.current(state.from, state.to);
      return state;
    },
    [setDragState],
  );

  /** Zeiger-Position → Transformation des gegriffenen Eintrags + neue Ziel-Position. */
  const updateFromPointer = React.useCallback(() => {
    const state = dragRef.current;
    if (!state || state.mode !== "pointer") return;
    const node = entriesRef.current.get(state.id)?.node;
    const slots = slotsRef.current;
    const own = slots[state.from];
    if (!node || !own) return;

    const pointer = pointerRef.current;
    const live = node.getBoundingClientRect();
    // Lage OHNE unsere Transformation — dadurch stimmt die Rechnung auch,
    // wenn der Bereich zwischendurch gescrollt ist.
    const layoutLeft = live.left - appliedRef.current.x;
    const layoutTop = live.top - appliedRef.current.y;
    const wantLeft = pointer.x - grabRef.current.x;
    const wantTop = pointer.y - grabRef.current.y;
    appliedRef.current = { x: wantLeft - layoutLeft, y: wantTop - layoutTop };
    node.style.setProperty("transform", `translate3d(${wantLeft - layoutLeft}px, ${wantTop - layoutTop}px, 0)`);

    // Kollision in den Koordinaten der Momentaufnahme: der Versatz zwischen
    // Momentaufnahme und aktueller Lage ist genau der Scroll seit dem Greifen.
    const scrollShiftX = own.left - layoutLeft;
    const scrollShiftY = own.top - layoutTop;
    const center = {
      x: wantLeft + scrollShiftX + own.width / 2,
      y: wantTop + scrollShiftY + own.height / 2,
    };
    let best = state.from;
    let bestDistance = Infinity;
    for (let i = 0; i < slots.length; i += 1) {
      const distance = squaredDistance(center, centerOf(slots[i]));
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    if (best !== state.to) setDragState({ ...state, to: best });
  }, [setDragState]);

  const autoScroll = useEdgeAutoScroll(updateFromPointer);

  const { begin: beginGesture } = usePointerGesture(activation, touchActivation, {
    onStart: (id, pointer) => {
      const from = itemsRef.current.indexOf(id);
      if (from < 0) return false;
      measure();
      const own = slotsRef.current[from];
      if (!own) return false;
      grabRef.current = { x: pointer.x - own.left, y: pointer.y - own.top };
      pointerRef.current = pointer;
      appliedRef.current = { x: 0, y: 0 };
      const node = entriesRef.current.get(id)?.node;
      node?.style.setProperty("will-change", "transform");
      setDragState({ id, from, to: from, mode: "pointer" });
      autoScroll.track(pointer);
      autoScroll.start(node ?? null);
      return true;
    },
    onMove: (pointer) => {
      pointerRef.current = pointer;
      autoScroll.track(pointer);
      updateFromPointer();
    },
    onEnd: (cancelled) => {
      autoScroll.stop();
      finish(cancelled);
    },
  });

  const handleKeyDown = React.useCallback(
    (id: string, event: React.KeyboardEvent) => {
      // Nur der Griff selbst — sonst würde die Leertaste auf einem Knopf
      // INNERHALB der Zeile den Zug starten und gleichzeitig den Knopf auslösen.
      if (event.target !== event.currentTarget) return;
      const state = dragRef.current;
      const items = itemsRef.current;
      const count = items.length;

      if (!state) {
        if (event.key !== " " && event.key !== "Enter") return;
        const from = items.indexOf(id);
        if (from < 0) return;
        event.preventDefault();
        measure();
        appliedRef.current = { x: 0, y: 0 };
        setDragState({ id, from, to: from, mode: "keyboard" });
        announce(t("dragSort.picked", { index: from + 1, count }));
        return;
      }
      if (state.id !== id) return;

      const move = (step: number) => {
        event.preventDefault();
        const to = Math.min(count - 1, Math.max(0, state.to + step));
        if (to === state.to) return;
        setDragState({ ...state, to });
        announce(t("dragSort.moved", { index: to + 1, count }));
      };

      switch (event.key) {
        case "ArrowDown":
        case "ArrowRight":
          move(1);
          break;
        case "ArrowUp":
        case "ArrowLeft":
          move(-1);
          break;
        case " ":
        case "Enter": {
          event.preventDefault();
          const done = finish(false);
          announce(t("dragSort.dropped", { index: (done?.to ?? 0) + 1, count }));
          break;
        }
        case "Escape":
          event.preventDefault();
          finish(true);
          announce(t("dragSort.cancelled"));
          break;
        default:
          break;
      }
    },
    [announce, finish, measure, setDragState, t],
  );

  // Verlässt der Fokus den Griff mitten im Tastatur-Zug, wird abgebrochen —
  // sonst bliebe die Liste in einem halb verschobenen Zustand hängen.
  const handleBlur = React.useCallback(
    (event: React.FocusEvent) => {
      if (event.target !== event.currentTarget) return;
      if (dragRef.current?.mode !== "keyboard") return;
      finish(true);
      announce(t("dragSort.cancelled"));
    },
    [announce, finish, t],
  );

  const beginPointer = React.useCallback(
    (id: string, event: React.PointerEvent) => {
      if (dragRef.current) return;
      beginGesture(id, event);
    },
    [beginGesture],
  );

  const value = React.useMemo<SortableContextValue>(
    () => ({
      register,
      beginPointer,
      handleKeyDown,
      handleBlur,
      activeId: drag?.id ?? null,
      fromIndex: drag?.from ?? -1,
      toIndex: drag?.to ?? -1,
      mode: drag?.mode ?? null,
      itemsRef,
      slotsRef,
      appliedRef,
      hintId,
    }),
    [register, beginPointer, handleKeyDown, handleBlur, drag, hintId],
  );

  return (
    <SortableCtx.Provider value={value}>
      {children}
      <span id={hintId} className="sr-only">
        {t("dragSort.hint")}
      </span>
      <span aria-live="assertive" aria-atomic="true" className="sr-only">
        {announcement}
      </span>
    </SortableCtx.Provider>
  );
}

export interface SortableItemHandleProps {
  role: "button";
  tabIndex: number;
  "aria-roledescription": string;
  "aria-describedby": string | undefined;
  onPointerDown: (event: React.PointerEvent) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  onBlur: (event: React.FocusEvent) => void;
}

export interface SortableItemState {
  /** An das Element hängen, das verschoben wird (die ganze Zeile/Kachel). */
  setNodeRef: (node: HTMLElement | null) => void;
  /** An den Griff hängen — auf Wunsch dasselbe Element wie `setNodeRef`. */
  handleProps: SortableItemHandleProps;
  /** Fertiger `transform`-Wert für das Style-Objekt der Zeile. */
  transform: string | undefined;
  /** Fertiger `transition`-Wert (nur während eines Zugs gesetzt). */
  transition: string | undefined;
  isDragging: boolean;
}

/** Ein Eintrag innerhalb einer {@link SortableList}. */
export function useSortableItem(id: string): SortableItemState {
  const ctx = React.useContext(SortableCtx);
  const { t } = useTranslation();
  const entryRef = React.useRef<ItemEntry>({ node: null });
  const setNodeRef = React.useCallback((node: HTMLElement | null) => {
    entryRef.current.node = node;
  }, []);

  const register = ctx?.register;
  React.useEffect(() => {
    if (!register) return;
    return register(id, entryRef.current);
  }, [register, id]);

  const beginPointer = ctx?.beginPointer;
  const keyDown = ctx?.handleKeyDown;
  const blurHandle = ctx?.handleBlur;
  const hintId = ctx?.hintId;
  const handleProps = React.useMemo<SortableItemHandleProps>(
    () => ({
      role: "button",
      tabIndex: 0,
      "aria-roledescription": t("dragSort.roleDescription"),
      "aria-describedby": hintId,
      onPointerDown: (event: React.PointerEvent) => beginPointer?.(id, event),
      onKeyDown: (event: React.KeyboardEvent) => keyDown?.(id, event),
      onBlur: (event: React.FocusEvent) => blurHandle?.(event),
    }),
    [beginPointer, keyDown, blurHandle, hintId, id, t],
  );

  const isDragging = ctx?.activeId === id;
  let transform: string | undefined;
  let transition: string | undefined;

  if (ctx && ctx.activeId !== null) {
    const index = ctx.itemsRef.current.indexOf(id);
    const animated = !prefersReducedMotion();
    if (isDragging) {
      if (ctx.mode === "pointer") {
        transform = translate(ctx.appliedRef.current);
      } else {
        transform = translate(activeShift(ctx.slotsRef.current, ctx.fromIndex, ctx.toIndex));
        if (animated) transition = `transform ${SHIFT_DURATION_MS}ms ease`;
      }
    } else if (index >= 0) {
      transform = translate(neighbourShift(ctx.slotsRef.current, index, ctx.fromIndex, ctx.toIndex));
      if (animated) transition = `transform ${SHIFT_DURATION_MS}ms ease`;
    }
  }

  return { setNodeRef, handleProps, transform, transition, isDragging: isDragging === true };
}

// ── Ebene 2: freies Ziehen ──────────────────────────────────────────────────

interface TargetEntry {
  node: HTMLElement | null;
  data?: unknown;
  disabled?: boolean;
}

interface DragAreaContextValue {
  registerDraggable: (id: string, entry: TargetEntry) => () => void;
  registerDropTarget: (id: string, entry: TargetEntry) => () => void;
  beginPointer: (id: string, event: React.PointerEvent) => void;
  activeId: string | null;
  overId: string | null;
  setPreviewNode: (node: HTMLElement | null) => void;
  previewPosRef: React.MutableRefObject<DragPoint>;
}

const DragAreaCtx = React.createContext<DragAreaContextValue | null>(null);

export interface DragAreaProps {
  children: React.ReactNode;
  activation?: ActivationConstraint;
  touchActivation?: ActivationConstraint;
  /**
   * `overlap` (Standard): Ziel ist, womit sich das gezogene Element am
   * meisten überlappt — ohne Überlappung kein Ziel.
   * `center`: das Ziel mit dem nächstgelegenen Mittelpunkt, auch ohne
   * Berührung.
   */
  collision?: CollisionMode;
  onDragStart?: (info: DragMoveInfo) => void;
  onDragMove?: (info: DragMoveInfo) => void;
  onDragEnd?: (info: DragMoveInfo) => void;
  onDragCancel?: () => void;
}

/** Klammer um freies Ziehen & Ablegen. Rendert selbst kein Element. */
export function DragArea({
  children,
  activation,
  touchActivation,
  collision = "overlap",
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
}: DragAreaProps) {
  const draggablesRef = React.useRef(new Map<string, TargetEntry>());
  const targetsRef = React.useRef(new Map<string, TargetEntry>());
  const previewRef = React.useRef<HTMLElement | null>(null);
  const previewPosRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const grabRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const startRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const pointerRef = React.useRef<DragPoint>({ x: 0, y: 0 });
  const sizeRef = React.useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const overRef = React.useRef<DragOverTarget | null>(null);
  const lastInfoRef = React.useRef<DragMoveInfo | null>(null);

  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [overId, setOverId] = React.useState<string | null>(null);
  const activeIdRef = React.useRef<string | null>(null);

  const callbacks = React.useRef({ onDragStart, onDragMove, onDragEnd, onDragCancel });
  callbacks.current = { onDragStart, onDragMove, onDragEnd, onDragCancel };

  const registerDraggable = React.useCallback((id: string, entry: TargetEntry) => {
    draggablesRef.current.set(id, entry);
    return () => {
      if (draggablesRef.current.get(id) === entry) draggablesRef.current.delete(id);
    };
  }, []);

  const registerDropTarget = React.useCallback((id: string, entry: TargetEntry) => {
    targetsRef.current.set(id, entry);
    return () => {
      if (targetsRef.current.get(id) === entry) targetsRef.current.delete(id);
    };
  }, []);

  /** Ziele werden bei jeder Bewegung frisch gemessen — damit stimmt es auch beim Scrollen. */
  const findOver = React.useCallback(
    (virtual: DragRect): DragOverTarget | null => {
      let best: DragOverTarget | null = null;
      let bestScore = collision === "overlap" ? 0 : Infinity;
      const virtualCenter = centerOf(virtual);
      targetsRef.current.forEach((entry, id) => {
        if (!entry.node || entry.disabled) return;
        const rect = rectOf(entry.node);
        if (rect.width === 0 && rect.height === 0) return;
        if (collision === "overlap") {
          const score = overlapArea(virtual, rect);
          if (score > bestScore) {
            bestScore = score;
            best = { id, data: entry.data, rect };
          }
        } else {
          const score = squaredDistance(virtualCenter, centerOf(rect));
          if (score < bestScore) {
            bestScore = score;
            best = { id, data: entry.data, rect };
          }
        }
      });
      return best;
    },
    [collision],
  );

  const buildInfo = React.useCallback(
    (pointer: DragPoint): DragMoveInfo => {
      const id = activeIdRef.current ?? "";
      return {
        active: { id, data: draggablesRef.current.get(id)?.data },
        over: overRef.current,
        delta: { x: pointer.x - startRef.current.x, y: pointer.y - startRef.current.y },
        pointer,
      };
    },
    [],
  );

  /**
   * Zeiger-Position → Abbild nachziehen + Ziel bestimmen. Alles wird live
   * gemessen und hängt am Zeiger, darum stimmt es auch, während der Bereich
   * unter dem gezogenen Element wegscrollt.
   */
  const updateFromPointer = React.useCallback(() => {
    if (!activeIdRef.current) return;
    const pointer = pointerRef.current;
    const left = pointer.x - grabRef.current.x;
    const top = pointer.y - grabRef.current.y;
    previewPosRef.current = { x: left, y: top };
    previewRef.current?.style.setProperty("transform", `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`);
    const over = findOver({ left, top, width: sizeRef.current.width, height: sizeRef.current.height });
    overRef.current = over;
    setOverId((prev) => (prev === (over?.id ?? null) ? prev : (over?.id ?? null)));
    lastInfoRef.current = buildInfo(pointer);
    callbacks.current.onDragMove?.(lastInfoRef.current);
  }, [buildInfo, findOver]);

  const autoScroll = useEdgeAutoScroll(updateFromPointer);

  const { begin: beginPointer } = usePointerGesture(activation, touchActivation, {
    onStart: (id, pointer) => {
      const entry = draggablesRef.current.get(id);
      if (!entry?.node || entry.disabled) return false;
      const rect = rectOf(entry.node);
      grabRef.current = { x: pointer.x - rect.left, y: pointer.y - rect.top };
      startRef.current = pointer;
      pointerRef.current = pointer;
      sizeRef.current = { width: rect.width, height: rect.height };
      previewPosRef.current = { x: rect.left, y: rect.top };
      overRef.current = null;
      activeIdRef.current = id;
      setActiveId(id);
      setOverId(null);
      lastInfoRef.current = buildInfo(pointer);
      callbacks.current.onDragStart?.(lastInfoRef.current);
      autoScroll.track(pointer);
      autoScroll.start(entry.node);
      return true;
    },
    onMove: (pointer) => {
      pointerRef.current = pointer;
      autoScroll.track(pointer);
      updateFromPointer();
    },
    onEnd: (cancelled) => {
      autoScroll.stop();
      const info = lastInfoRef.current;
      activeIdRef.current = null;
      overRef.current = null;
      setActiveId(null);
      setOverId(null);
      if (cancelled) callbacks.current.onDragCancel?.();
      else if (info) callbacks.current.onDragEnd?.(info);
      lastInfoRef.current = null;
    },
  });

  const setPreviewNode = React.useCallback((node: HTMLElement | null) => {
    previewRef.current = node;
    if (node) {
      const { x, y } = previewPosRef.current;
      node.style.setProperty("transform", `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`);
    }
  }, []);

  const value = React.useMemo<DragAreaContextValue>(
    () => ({
      registerDraggable,
      registerDropTarget,
      beginPointer,
      activeId,
      overId,
      setPreviewNode,
      previewPosRef,
    }),
    [registerDraggable, registerDropTarget, beginPointer, activeId, overId, setPreviewNode],
  );

  return <DragAreaCtx.Provider value={value}>{children}</DragAreaCtx.Provider>;
}

export interface DraggableOptions {
  id: string;
  /** Beliebige Nutzlast, die im Drop-Ereignis wieder herauskommt. */
  data?: unknown;
  disabled?: boolean;
}

export interface DraggableState {
  setNodeRef: (node: HTMLElement | null) => void;
  handleProps: { onPointerDown?: (event: React.PointerEvent) => void };
  isDragging: boolean;
}

/** Ein frei ziehbares Element innerhalb einer {@link DragArea}. */
export function useDraggable({ id, data, disabled }: DraggableOptions): DraggableState {
  const ctx = React.useContext(DragAreaCtx);
  const entryRef = React.useRef<TargetEntry>({ node: null });
  entryRef.current.data = data;
  entryRef.current.disabled = disabled;

  const setNodeRef = React.useCallback((node: HTMLElement | null) => {
    entryRef.current.node = node;
  }, []);

  const register = ctx?.registerDraggable;
  React.useEffect(() => {
    if (!register) return;
    return register(id, entryRef.current);
  }, [register, id]);

  const beginPointer = ctx?.beginPointer;
  const handleProps = React.useMemo(
    () => (disabled ? {} : { onPointerDown: (event: React.PointerEvent) => beginPointer?.(id, event) }),
    [beginPointer, disabled, id],
  );

  return { setNodeRef, handleProps, isDragging: ctx?.activeId === id };
}

export interface DropTargetOptions {
  id: string;
  data?: unknown;
  disabled?: boolean;
}

/** Eine Ablege-Fläche innerhalb einer {@link DragArea}. */
export function useDropTarget({ id, data, disabled }: DropTargetOptions) {
  const ctx = React.useContext(DragAreaCtx);
  const entryRef = React.useRef<TargetEntry>({ node: null });
  entryRef.current.data = data;
  entryRef.current.disabled = disabled;

  const setNodeRef = React.useCallback((node: HTMLElement | null) => {
    entryRef.current.node = node;
  }, []);

  const register = ctx?.registerDropTarget;
  React.useEffect(() => {
    if (!register) return;
    return register(id, entryRef.current);
  }, [register, id]);

  return { setNodeRef, isOver: ctx?.overId === id && !disabled };
}

/**
 * Schwebendes Abbild, das während eines freien Zugs am Zeiger klebt. Liegt als
 * Portal am `body`, damit keine Transformation eines Vorfahren die
 * `fixed`-Positionierung verbiegt. Ohne laufenden Zug wird nichts gerendert.
 */
export function DragPreview({ children }: { children: React.ReactNode }) {
  const ctx = React.useContext(DragAreaCtx);
  if (!ctx?.activeId || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={ctx.setPreviewNode}
      aria-hidden="true"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        zIndex: 300,
        pointerEvents: "none",
        transform: `translate3d(${Math.round(ctx.previewPosRef.current.x)}px, ${Math.round(ctx.previewPosRef.current.y)}px, 0)`,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
