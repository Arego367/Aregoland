/**
 * Aregoland — die eigene Aufklapp-Grundlage. Sie trägt alles, was in der App
 * aufklappt: das Menü und das Halte-Menü (`0 App Module.md` 0.1.33) und die Liste
 * des Auswahl-Feldes (0.1.32). Die Grundtechnik darunter (Portal, Esc-Kette,
 * Fokus, Positionierung) teilt sie sich mit den Dialogen — sie steht in
 * `ui/overlay.tsx`.
 *
 * Was hier drin steckt und was ein Menü von einem Dialog unterscheidet:
 *
 *   - **Fläche am Auslöser**, nicht in der Bildschirmmitte. Passt sie unten
 *     nicht, klappt sie nach oben um; was dann noch übersteht, wird zur
 *     gedeckelten Roll-Höhe (`useAnchoredPosition`).
 *   - **Wandernder Fokus statt Fokus-Falle.** In einem Menü ist immer GENAU EIN
 *     Eintrag scharf gestellt; die Pfeile schieben ihn weiter, Tab schließt.
 *     Der scharf gestellte Eintrag trägt `data-highlighted` — daran hängt die
 *     Hervorhebung in den Klassen der Einträge.
 *   - **Ein Fang-Tuch statt eines Schleiers.** Unter der Fläche liegt eine
 *     durchsichtige Ebene über dem ganzen Fenster: sie schluckt den Druck
 *     daneben (Menü zu, und der Klick löst hinten NICHTS aus) und hält
 *     gleichzeitig die Seite dahinter ruhig, solange das Menü offen ist.
 *
 * Aufklappen hängt bei der Maus an `pointerdown`, nicht an `click` — ein Menü
 * soll schon beim Drücken dastehen. Ein Finger oder Stift klappt es erst beim
 * `click` auf ({@link useMenuTrigger}): ein Finger, der auf einem Auswahlfeld
 * aufsetzt, um das Formular zu rollen, öffnete sonst das Feld, und dessen
 * Fang-Tuch schluckte das Rollen — „Speichern" unten im Aufgaben-Blatt war
 * so nicht zu erreichen (3576au). Wer rollt, bekommt kein `click`. Der
 * UI-Standard-Prüfer (0.1.8) rechnet damit: sein Rückfall auf ein blosses
 * Klick-Ereignis (ohne Druck davor) öffnet ein Menü bewusst nicht.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "./utils";
import {
  useAnchoredPosition,
  useAriaHideOutside,
  useBlockOutsidePointerEvents,
  useOverlayHost,
  useOverlayLayer,
  useReturnFocusTo,
  type Align,
  type Side,
} from "./overlay";

/** Alles, was in einem Menü scharf gestellt und ausgelöst werden kann. */
export const MENU_ITEM_SELECTOR = '[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]';

/**
 * 5310: a row that is no action (0.1.33 extension) — a field and a switch
 * inside the menu, such as „Sichtbare Aufgaben [3] [Alle]". Its controls join
 * the arrow walk; keys typed in them stay theirs (no type-ahead, Enter/Space
 * act natively), and the menu stays open while one types.
 */
export const MENU_FIELD_ROW = "data-menu-field";
const MENU_FIELD_CONTROLS = "[data-menu-field] input,[data-menu-field] button,[data-menu-field] textarea";

/** Mindestabstand der Fläche zum Fensterrand. */
const COLLISION_PADDING = 12;

/** Wie lange ein Anfangsbuchstaben-Sprung sammelt, bevor er von vorn anfängt. */
const TYPEAHEAD_MS = 1000;

/**
 * Fläche des Menüs — eine für alle. Aufklapp-Menü, Halte-Menü und die Liste des
 * Auswahl-Feldes sind dieselbe Fläche, also gibt es auch nur EINE Höhen-Regel.
 *
 * `z-[71]`: ein Menü liegt IMMER über dem, was es geöffnet hat — auch über
 * einem gestapelten Blatt (`AppDialog` layer="stacked", z-[70]), aus dem heraus
 * es aufgeht. Gleichzeitig bleibt es UNTER dem Sicherheits-Tor (z-[75]) und dem
 * Sperr-Schirm (z-[80]): erst entsperren, dann bedienen.
 */
export function menuContentClass(className?: string) {
  return cn(
    "min-w-[220px] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-[71]",
    "max-h-[var(--app-menu-available-height)]",
    className,
  );
}

/** Grund-Klassen eines Eintrags. Touch-Ziel ≥ 44 px (EAA). */
export const MENU_ITEM_BASE =
  "group flex items-center gap-3 px-3 py-2.5 min-h-[44px] text-sm rounded-lg outline-none cursor-pointer transition-colors";

/** Zuklappen von innen heraus — jeder Eintrag schließt das Menü, das ihn trägt. */
const MenuCloseContext = createContext<() => void>(() => {});

/**
 * Der Auslöser eines Aufklapp-Menüs: Maus öffnet beim Drücken, Finger und
 * Stift beim `click` (siehe oben). `toggle` klappt auf bzw. zu.
 */
export function useMenuTrigger(toggle: () => void, disabled = false) {
  const touchDown = useRef(false);
  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      touchDown.current = false;
      if (disabled || event.button !== 0 || event.ctrlKey) return;
      if (event.pointerType !== "mouse") {
        touchDown.current = true;
        return;
      }
      toggle();
      // Der Auslöser soll den Fokus NICHT bekommen — die aufklappende
      // Fläche nimmt ihn. Ohne das blitzt der Fokus-Ring am Knopf auf.
      event.preventDefault();
    },
    [toggle, disabled],
  );
  const onClick = useCallback(() => {
    if (!touchDown.current || disabled) return;
    touchDown.current = false;
    toggle();
  }, [toggle, disabled]);
  return { onPointerDown, onClick };
}

export function useMenuClose(): () => void {
  return useContext(MenuCloseContext);
}

function allItems(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR));
}

function isLocked(item: HTMLElement): boolean {
  return item.getAttribute("aria-disabled") === "true";
}

/**
 * What a locked entry is to the roving focus (0.1.33). `reachable`: arrows,
 * Home/End, type-ahead and the pointer all stop on it, so its label — which
 * for a locked action IS the reason (P14) — gets announced; it still triggers
 * nothing. `skipped`: it is not part of the set at all — the select field
 * (0.1.32), where the reachable entries are exactly the values one can pick.
 * No default: every surface answers the question itself.
 */
export type LockedItems = "reachable" | "skipped";

/** The ONE set every key and the pointer walk over — never a second one. */
function focusableItems(root: HTMLElement, lockedItems: LockedItems): HTMLElement[] {
  const items = allItems(root);
  return lockedItems === "reachable" ? items : items.filter((item) => !isLocked(item));
}

/** Items and field-row controls in document order — what the arrows walk over. */
function walkableItems(root: HTMLElement, lockedItems: LockedItems): HTMLElement[] {
  const items = new Set(focusableItems(root, lockedItems));
  return Array.from(root.querySelectorAll<HTMLElement>(`${MENU_ITEM_SELECTOR},${MENU_FIELD_CONTROLS}`)).filter(
    (el) => items.has(el) || (el.closest(`[${MENU_FIELD_ROW}]`) && !(el as HTMLButtonElement).disabled),
  );
}

function inFieldRow(el: Element | null): boolean {
  return !!el?.closest(`[${MENU_FIELD_ROW}]`);
}

export interface MenuSurfaceProps {
  /** Woran das Menü hängt — der Auslöser bzw. das umschlossene Element. */
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  align?: Align;
  side?: Side;
  sideOffset?: number;
  /** Klassen der Fläche — normalerweise {@link menuContentClass}. */
  className?: string;
  /** Zusätzlicher Stil (z.B. Mindestbreite aus der Anker-Breite). */
  style?: CSSProperties;
  /**
   * Was beim Aufklappen scharf gestellt wird. Mit der Maus geöffnet steht die
   * Fläche selbst scharf (`surface`) und kein Eintrag ist hervorgehoben — mit
   * der Tastatur der erste (`first`) bzw. der gehakte Eintrag (`checked`).
   */
  autoFocus?: "surface" | "first" | "checked";
  /** Whether locked entries join the roving focus — see {@link LockedItems}. */
  lockedItems: LockedItems;
  /** Id des Auslösers; die Fläche trägt dann dessen Namen für die Sprachausgabe. */
  labelledBy?: string;
  children: ReactNode;
}

/**
 * Die aufgeklappte Fläche samt Tastatur-Bedienung. Der Aufrufer gibt nur den
 * Anker, den Zustand und die Einträge.
 */
export function MenuSurface({
  anchor,
  open,
  onClose,
  align = "start",
  side = "bottom",
  sideOffset = 4,
  className,
  style,
  autoFocus = "surface",
  lockedItems,
  labelledBy,
  children,
}: MenuSurfaceProps) {
  const host = useOverlayHost(open, anchor?.ownerDocument);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const { style: position } = useAnchoredPosition({
    anchor,
    content,
    open,
    side,
    align,
    sideOffset,
    collisionPadding: COLLISION_PADDING,
  });

  useAriaHideOutside(host, open);
  useBlockOutsidePointerEvents(host, open);
  // Als oberste Ebene angemeldet, aber OHNE Fokus-Falle: in einem Menü fängt
  // Tab nicht, es verlässt (siehe `onKeyDown`). Die Anmeldung sorgt dafür, dass
  // Esc das Menü trifft und nicht den Dialog darunter.
  useOverlayLayer(open, { trap: false, container: () => content, onEscape: onClose });
  useReturnFocusTo(open, anchor);
  // 7136: a press in the banner row acts there and closes the menu, as a press beside it does.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest?.("[data-banner-row]")) onClose();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [open, onClose]);

  // Beim Aufklappen scharf stellen. Läuft NACH dem Messen (Reihenfolge der
  // Hooks) — die Fläche steht also schon an ihrem Platz, wenn der Fokus kommt.
  useLayoutEffect(() => {
    if (!open || !content) return;
    const items = focusableItems(content, lockedItems);
    const target =
      autoFocus === "checked"
        ? (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])
        : autoFocus === "first"
          ? items[0]
          : undefined;
    (target ?? content).focus({ preventScroll: true });
  }, [open, content, autoFocus, lockedItems]);

  // `data-highlighted` an dem Eintrag, der gerade scharf steht — daran hängen
  // die Hervorhebungs-Klassen. Über den echten Fokus statt über einen eigenen
  // Zustand: so stimmen Sprachausgabe und Bild immer überein.
  useEffect(() => {
    if (!open || !content) return;
    const sync = () => {
      for (const item of allItems(content)) {
        if (item === document.activeElement) item.setAttribute("data-highlighted", "");
        else item.removeAttribute("data-highlighted");
      }
    };
    const syncLater = () => queueMicrotask(sync);
    content.addEventListener("focusin", sync);
    content.addEventListener("focusout", syncLater);
    sync();
    return () => {
      content.removeEventListener("focusin", sync);
      content.removeEventListener("focusout", syncLater);
    };
  }, [open, content]);

  const typed = useRef({ text: "", at: 0 });

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      // 7204: React carries keys on to the row the menu was opened from; they
      // are the menu's alone. Only Esc goes on, its chain listens at the document.
      if (event.key !== "Escape") event.stopPropagation();
      if (!content) return;
      const current = document.activeElement as HTMLElement | null;
      // 5310: in a field row only Tab and the up/down arrows are the menu's;
      // everything else (digits, Enter, Space, left/right) is the control's.
      const inField = inFieldRow(current);
      if (inField && !["Tab", "ArrowDown", "ArrowUp"].includes(event.key)) return;
      const items = inField || content.querySelector(`[${MENU_FIELD_ROW}]`) ? walkableItems(content, lockedItems) : focusableItems(content, lockedItems);
      const index = current ? items.indexOf(current) : -1;
      const focusAt = (next: number) => items[next]?.focus({ preventScroll: false });

      switch (event.key) {
        case "Escape":
          // Die Esc-Kette liegt am Dokument (`useEscapeDismiss`) und trifft
          // immer nur die oberste Ebene — hier nichts mehr zu tun.
          return;
        case "Tab":
          // Aus einem Menü tabbt man nicht heraus, man verlässt es.
          event.preventDefault();
          onClose();
          return;
        case "ArrowDown":
          event.preventDefault();
          focusAt(index < 0 ? 0 : Math.min(index + 1, items.length - 1));
          return;
        case "ArrowUp":
          event.preventDefault();
          focusAt(index < 0 ? items.length - 1 : Math.max(index - 1, 0));
          return;
        case "Home":
          event.preventDefault();
          focusAt(0);
          return;
        case "End":
          event.preventDefault();
          focusAt(items.length - 1);
          return;
        case "Enter":
        case " ":
          if (index >= 0) {
            event.preventDefault();
            // A locked entry is reachable, never triggerable: nothing fires,
            // the menu stays open, and nothing is announced a second time —
            // its name was the reason (0.1.33).
            if (!isLocked(items[index])) items[index].click();
          }
          return;
        default:
          break;
      }

      // Anfangsbuchstaben-Sprung: getippte Zeichen sammeln und zum ersten
      // Eintrag springen, der so anfängt. Gesucht wird ab dem NÄCHSTEN Eintrag,
      // damit wiederholtes Tippen desselben Buchstabens durch die Treffer geht.
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      const now = Date.now();
      typed.current.text = now - typed.current.at > TYPEAHEAD_MS ? event.key : typed.current.text + event.key;
      typed.current.at = now;
      const needle = typed.current.text.toLowerCase();
      const start = index < 0 ? 0 : index + (needle.length === 1 ? 1 : 0);
      for (let step = 0; step < items.length; step++) {
        const candidate = items[(start + step) % items.length];
        if ((candidate.textContent ?? "").trim().toLowerCase().startsWith(needle)) {
          event.preventDefault();
          candidate.focus({ preventScroll: false });
          return;
        }
      }
    },
    [content, onClose, lockedItems],
  );

  // Mit der Maus wandert die Hervorhebung unter den Zeiger — ohne das gäbe es
  // beim Überfahren gar keine Rückmeldung.
  // Same set as the keys: where a locked entry is reachable, hovering
  // highlights it too.
  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "mouse") return;
      const item = (event.target as HTMLElement).closest<HTMLElement>(MENU_ITEM_SELECTOR);
      if (!item || (lockedItems === "skipped" && isLocked(item))) return;
      // 5310: a field being typed in keeps the focus under a passing mouse.
      if (document.activeElement instanceof HTMLInputElement && inFieldRow(document.activeElement)) return;
      if (item !== document.activeElement) item.focus({ preventScroll: true });
    },
    [lockedItems],
  );

  const onPointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "mouse") return;
      // 5310: leaving with the mouse never takes the focus out of a field one types in.
      if (inFieldRow(document.activeElement)) return;
      content?.focus({ preventScroll: true });
    },
    [content],
  );

  if (!open || !host) return null;

  return createPortal(
    <MenuCloseContext.Provider value={onClose}>
      {/*
        Das Fang-Tuch. Es schluckt den Druck daneben: das Menü klappt zu, UND
        der Klick löst hinten nichts aus (sonst öffnete jedes Zuklappen
        gleichzeitig das, worauf man gerade gedrückt hat). Es liegt in derselben
        Ebene wie die Fläche, steht aber davor im Baum — die Fläche gewinnt.
      */}
      <div
        className="inset-visible z-[71]"
        aria-hidden="true"
        onPointerDown={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
        <div
          ref={setContent}
          role="menu"
          aria-orientation="vertical"
          aria-labelledby={labelledBy}
          tabIndex={-1}
          data-state="open"
          className={className}
          style={{ ...position, ...style }}
          onKeyDown={onKeyDown}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          // Der Klick-Riegel der Grundlage. Er sitzt in der AUFFANG-Phase, und
          // das ist der ganze Punkt: in der Blasen-Phase hätte der Eintrag
          // seinen eigenen `onClick` längst ausgeführt, bevor die Fläche das
          // Ereignis überhaupt sieht — ein Riegel dort hielte nichts auf.
          // Aufgefangen gilt er für JEDEN Aufrufer, auch für einen künftigen,
          // der keinen eigenen Riegel mitbringt (`AppMenu` bringt einen mit,
          // und der steht zusätzlich dahinter).
          onClickCapture={(event) => {
            const item = (event.target as HTMLElement).closest<HTMLElement>(MENU_ITEM_SELECTOR);
            if (!item || !isLocked(item)) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
        {children}
      </div>
    </MenuCloseContext.Provider>,
    host,
  );
}

/** Trennstrich zwischen zwei Gruppen von Einträgen. */
export function MenuSeparator({ className }: { className?: string }) {
  return <div role="separator" aria-orientation="horizontal" className={className} />;
}
