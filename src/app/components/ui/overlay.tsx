/**
 * Aregoland — die gemeinsame Grundtechnik für alles, was sich ÜBER die Seite
 * legt: das Menü und das Halte-Menü (`0 App Module.md` 0.1.33), die aufgeklappte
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
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MutableRefObject,
  type RefObject,
} from "react";
import { bannerRowBottom } from "@/app/lib/banner-row-inset";
import { isTyping } from "@/app/lib/keyboard-inset";
import { callCovers, coverApp, OverCallContext, subscribeCallCover } from "@/app/components/ui/call-cover";

/** Marke jeder Portal-Ebene — daran findet der UI-Standard-Prüfer sie (0.1.8). */
export const OVERLAY_HOST_ATTR = "data-app-overlay";

/** 7134: on what stays usable above every open layer: the hosts of `above-dialogs.tsx`, and the banner row (7136). */
export const ABOVE_DIALOGS_ATTR = "data-above-dialogs";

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
 * Steht der Baum, aus dem diese Ebene stammt, gerade hinter einer Vollbild-Sperre
 * (1605)? Eine Portal-Ebene hängt am Dokument-Rumpf und liegt damit AUSSERHALB
 * der Stillstellung — im Baum ist sie aber ein Kind dessen, der sie aufgemacht
 * hat. Genau diese Zugehörigkeit reicht der Zusammenhang durch.
 *
 * Warum nicht einfach alle Ebenen am Rumpf stilllegen, wenn gesperrt ist: dann
 * träfe es auch eine Ebene, die der SPERR-SCHIRM SELBST aufmacht — und wer zu
 * weit sperrt, sperrt die Entsperrung mit aus. Am Zusammenhang ist die
 * Unterscheidung geschenkt: was unter der Sperre gezeichnet wird, steht im
 * Anbieter; was die Sperre selbst zeichnet, steht daneben und bleibt frei.
 */
export const ShieldedContext = createContext(false);

/**
 * 6766: is this layer out of reach — behind a lock, or behind a running call's
 * window that did not open it? Then it gives everything back it holds (Tab, Esc,
 * the page's `aria-hidden` and pointer block), or the call could not be used.
 */
function useBehindCover(): boolean {
  const locked = useContext(ShieldedContext);
  const ofTheCall = useContext(OverCallContext);
  const callOpen = useSyncExternalStore(subscribeCallCover, callCovers, callCovers);
  return locked || (callOpen && !ofTheCall);
}

/**
 * 6766: `ref` is a call window over the whole app — what it covers is out of
 * reach while it stands (`call-cover.ts`). Not behind a lock (there the window
 * itself is still), and not where the test devices draw it unseen or in a frame.
 * The window takes the focus, so it needs `tabIndex={-1}`. Asked at every draw:
 * a window whose root element is replaced (joining → active) is covered for
 * anew, else the new one would itself count as covered.
 */
export function useCallWindow(ref: RefObject<HTMLElement | null>, active = true): void {
  const locked = useContext(ShieldedContext);
  const held = useRef<{ node: HTMLElement; release: () => void } | null>(null);
  useLayoutEffect(() => {
    const node = active && !locked ? ref.current : null;
    if (held.current?.node === node) return;
    held.current?.release();
    held.current = null;
    if (!node || node.ownerDocument !== document || node.closest("[inert]")) return;
    held.current = { node, release: coverApp(node, `[${OVERLAY_HOST_ATTR}]`) };
  });
  useLayoutEffect(() => () => {
    held.current?.release();
    held.current = null;
  }, []);
}

/**
 * Legt eine Portal-Ebene am Dokument-Rumpf an, solange `active` gilt, und räumt
 * sie danach weg. Rückgabe ist der Knoten für `createPortal` — solange er `null`
 * ist, wird nichts gezeichnet.
 *
 * Ist der aufmachende Baum stillgelegt (1605), bekommt die Ebene dieselben zwei
 * Riegel wie er: `inert` (raus aus Fokus, Zeiger und dem echten
 * Zugänglichkeits-Baum) und `aria-hidden` (raus aus dem Baum, den ein
 * Prüfwerkzeug liest). Das ist der Fall „ein Dialog stand offen, als die Sperre
 * zuging" — die App legt sich von selbst schlafen (`useAutoLock`), der Dialog
 * bliebe sonst am Rumpf hängen und läge vor der Sperre offen da.
 *
 * 6864: `doc` is the document the opener stands in. Only the test devices draw
 * into another one, a frame of a given window size; there the layer belongs too.
 */
export function useOverlayHost(active: boolean, doc: Document = document): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const abgeschirmt = useBehindCover();

  useEffect(() => {
    if (!host || !abgeschirmt) return;
    host.setAttribute("inert", "");
    // Über denselben Zähler wie `useAriaHideOutside`: eine Ebene, die der
    // Sperr-Schirm selbst aufmacht, blendet diese Ebene auch aus — wer zuerst
    // loslässt, darf den Wert des anderen nicht mitnehmen.
    hideFromReaders(host);
    // Und nicht mehr gezeichnet: `inert` nimmt die Ebene aus Fokus und Zeiger,
    // aber nicht aus dem Bild. Gemessen stand ein Menü (z-[71]) sichtbar über
    // der Konto-Sperre (`AccountLockedModal`, z-[70]) — S16 ist „niemand SIEHT etwas",
    // nicht nur „niemand bedient etwas". Über die Stapel-Höhe ist das nicht zu
    // lösen, eine Ebene aus einem gestapelten Blatt liegt immer darüber.
    const visibilityBefore = host.style.visibility;
    host.style.visibility = "hidden";
    return () => {
      host.removeAttribute("inert");
      releaseFromReaders(host);
      host.style.visibility = visibilityBefore;
    };
  }, [host, abgeschirmt]);

  useLayoutEffect(() => {
    if (!active) {
      setHost(null);
      return;
    }
    const node = doc.createElement("div");
    node.setAttribute(OVERLAY_HOST_ATTR, "");
    doc.body.appendChild(node);
    setHost(node);
    return () => {
      node.remove();
      setHost(null);
    };
  }, [active, doc]);

  return host;
}

// ----------------------------------------------------- Sprachausgabe-Modus -

/**
 * Wer ein Element gerade ausblendet — gezählt, nicht gestapelt. Der Wert, den
 * das Element VOR dem ersten Ausblenden trug, kommt erst zurück, wenn der
 * letzte losgelassen hat.
 *
 * Gezählt statt „jeder merkt sich den Wert davor", weil die Reihenfolge nicht
 * mehr fest ist, seit eine Ebene ihre Riegel unter einer Sperre zurückzieht
 * (1732): React legt die Riegel nach dem Entsperren Kind vor Eltern wieder an —
 * ein Menü in einem Dialog also VOR seinem Dialog. Mit gemerkten Vorwerten
 * hätte das Menü danach „ausgeblendet" als Vorwert des Dokuments notiert und
 * beim Zuklappen den Dialog-Rumpf still im Vorlese-Baum stehen lassen oder
 * umgekehrt. Ein Zähler kennt keine Reihenfolge.
 */
const readerHidden = new Map<Element, { count: number; before: string | null }>();

function hideFromReaders(el: Element): void {
  let entry = readerHidden.get(el);
  if (!entry) {
    entry = { count: 0, before: el.getAttribute("aria-hidden") };
    readerHidden.set(el, entry);
  }
  entry.count += 1;
  el.setAttribute("aria-hidden", "true");
}

function releaseFromReaders(el: Element): void {
  const entry = readerHidden.get(el);
  if (!entry) return;
  entry.count -= 1;
  if (entry.count > 0) return;
  readerHidden.delete(el);
  if (entry.before === null) el.removeAttribute("aria-hidden");
  else el.setAttribute("aria-hidden", entry.before);
}

/**
 * Blendet alles außer der eigenen Ebene für die Sprachausgabe aus — das ist es,
 * was eine Überlagerung überhaupt erst modal macht: der Vorleser läuft nicht
 * hinter dem offenen Menü weiter.
 *
 * WELCHE Elemente, wird beim Aufgehen festgelegt und bleibt so. Nur so überlebt
 * der Fall „Menü in einem Dialog": das Menü blendet die Dialog-Ebene aus, der
 * Dialog das Menü aber nie — es gab es noch nicht, als er aufging.
 *
 * **Unter einer Sperre zieht die Ebene den Riegel zurück (1732).** Der
 * Sperr-Schirm liegt in `#root`, und `#root` ist eines der Elemente, die hier
 * ausgeblendet werden. Stand beim Sperren ein Menü offen, lag der ganze
 * Sperr-Schirm samt Notfall-Knopf unter einem fremden `aria-hidden` — im
 * Vorlese-Baum hielt ihn nur noch Chromiums Notbremse („Blocked aria-hidden …
 * descendant retained focus"). Still bleibt die App darunter trotzdem: sie
 * liegt in `LockShield`, und die Ebene selbst trägt dann `inert` und
 * `aria-hidden` (`useOverlayHost`). Nach dem Entsperren kommt der Riegel über
 * dieselben Elemente zurück.
 */
export function useAriaHideOutside(host: HTMLElement | null, active: boolean): void {
  const abgeschirmt = useBehindCover();
  const outside = useRef<Element[] | null>(null);

  useEffect(() => {
    if (!active || !host) return;
    outside.current = Array.from(host.ownerDocument.body.children).filter(
      (el) =>
        el !== host &&
        !el.contains(host) &&
        el.tagName !== "SCRIPT" &&
        el.tagName !== "STYLE" &&
        el.tagName !== "LINK",
    );
    return () => {
      outside.current = null;
    };
  }, [host, active]);

  useEffect(() => {
    const roots = outside.current;
    if (!roots || abgeschirmt) return;
    // 7136: the banner row stands inside the app's root and stays readable. A
    // hidden parent cannot be undone below it, so on the way down to the row
    // everything beside it is hidden instead. The app goes on behind the layer:
    // what appears on these levels later is hidden, too.
    const hidden = new Set<Element>();
    const observer = new MutationObserver(() => settle());
    const settle = () => {
      const next = new Set<Element>();
      const levels: Element[] = [];
      const visit = (el: Element) => {
        if (el.hasAttribute(ABOVE_DIALOGS_ATTR)) return;
        if (!el.querySelector(`[${ABOVE_DIALOGS_ATTR}]`)) {
          next.add(el);
          return;
        }
        levels.push(el);
        Array.from(el.children).forEach(visit);
      };
      roots.forEach(visit);
      for (const el of next) if (!hidden.has(el)) hideFromReaders(el);
      for (const el of hidden) if (!next.has(el)) releaseFromReaders(el);
      hidden.clear();
      next.forEach((el) => hidden.add(el));
      observer.disconnect();
      for (const level of levels) observer.observe(level, { childList: true });
    };
    settle();
    return () => {
      observer.disconnect();
      for (const el of hidden) releaseFromReaders(el);
    };
  }, [host, active, abgeschirmt]);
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
  const abgeschirmt = useBehindCover();

  useEffect(() => {
    // Unter einer Sperre gibt die Ebene den Rumpf frei (1732). Der Riegel sitzt
    // am `body` und erbt damit bis in den Sperr-Schirm — gemessen war dessen
    // Notfall-Knopf sichtbar und nicht zu drücken, bis die Seite neu lud. Die
    // App darunter hält `LockShield` (`inert` + Ereignis-Fang), die Ebene
    // selbst `inert` aus `useOverlayHost`; dieser Riegel wird dafür nicht
    // gebraucht. Gezählt wird nur, wer wirklich sperrt — die Reihenfolge, in
    // der Ebenen danach wieder zugreifen, spielt für den Zähler keine Rolle.
    if (!active || !host || abgeschirmt) return;
    host.style.pointerEvents = "auto";
    // 6864: a layer in a frame leaves the page around it alone.
    if (host.ownerDocument !== document) return;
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
  }, [host, active, abgeschirmt]);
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
  /** Liegt die Ebene gerade unter einer Vollbild-Sperre oder einem Anruf-Fenster? Erst zur Ereignis-Zeit gelesen. */
  shielded: () => boolean;
}

const layerStack: OverlayLayer[] = [];
let keysBound = false;

/**
 * Die oberste Ebene, die gerade bedient werden darf. Eine Ebene unter einer
 * Sperre bleibt an ihrer Stelle im Stapel (nach dem Entsperren ist sie wieder
 * genau dort), bekommt aber weder Esc noch Tab (1732): sonst fing ein offener
 * Dialog unter der Sperre den Tabulator ab, und Esc schlösse ein Menü, das
 * hinter dem Sperr-Schirm liegt — eine Bedienung der gesperrten App.
 */
function topLayer(): OverlayLayer | undefined {
  for (let i = layerStack.length - 1; i >= 0; i--) {
    if (!layerStack[i].shielded()) return layerStack[i];
  }
  return undefined;
}

/**
 * Esc entscheidet die Ebene erst, wenn der Tastendruck durch ist: ein innerer
 * Teil (die Vorschlagsliste eines Feldes, ein laufendes Ziehen) beansprucht Esc
 * mit `preventDefault` und schließt nur sich selbst (P5-3, Aufgabe 3205). Der
 * Abgriff am Dokument (Einfang-Phase) läuft vor allen anderen und merkt sich
 * nur, welche Ebene oben lag; entschieden wird am Fenster (Aufstiegs-Phase,
 * nach allen inneren Teilen) — oder gleich danach, wenn ein innerer Teil das
 * Weiterlaufen angehalten hat, ohne Esc für sich zu beanspruchen.
 */
let pendingEscape: { event: KeyboardEvent; layer: OverlayLayer } | null = null;

function settleEscape(event: KeyboardEvent): void {
  const pending = pendingEscape;
  if (!pending || pending.event !== event) return;
  pendingEscape = null;
  if (event.defaultPrevented) return;
  if (!layerStack.includes(pending.layer) || pending.layer.shielded()) return;
  event.preventDefault();
  pending.layer.escape()?.();
}

function handleOverlayKeyLate(event: KeyboardEvent): void {
  if (event.key === "Escape") settleEscape(event);
}

function handleOverlayKey(event: KeyboardEvent): void {
  const top = topLayer();
  if (!top) return;

  if (event.key === "Escape") {
    if (event.defaultPrevented) return;
    pendingEscape = { event, layer: top };
    setTimeout(() => settleEscape(event), 0);
    return;
  }

  if (event.key !== "Tab" || !top.trap) return;
  const node = top.container();
  if (!node) return;
  const items = focusableIn(node);
  const current = document.activeElement as HTMLElement | null;
  // 7134: what stands above the layer (a ringing call, a toast) belongs to the
  // round: from the last button of the dialog to it, and from there back in.
  const above = focusableAbove(node.ownerDocument);
  if (above.length > 0) {
    const inside = items.length > 0 ? items : [node];
    const ring = [...inside, ...above];
    const at = current ? ring.indexOf(current) : -1;
    const step = event.shiftKey ? -1 : 1;
    // Between two fields of the dialog the browser walks by itself.
    if (current && node.contains(current) && inside.includes(ring[at + step])) return;
    if (current && current !== node && node.contains(current) && at < 0) return;
    event.preventDefault();
    const next = at < 0 ? (event.shiftKey ? ring.length - 1 : 0) : (at + step + ring.length) % ring.length;
    ring[next].focus({ preventScroll: true });
    return;
  }
  if (items.length === 0) {
    event.preventDefault();
    node.focus({ preventScroll: true });
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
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
 * 3529: die oberste bedienbare Ebene für die Android-Zurück-Taste — ihr Kasten
 * und ihr Esc-Ausgang (`null` = kein Ausgang, die Taste bleibt hier stehen).
 */
export function topOverlayForBack(): { container: HTMLElement | null; escape: (() => void) | null } | null {
  const top = topLayer();
  return top ? { container: top.container(), escape: top.escape() } : null;
}

/**
 * 7136: closes every open layer, the top one first — for a button above the
 * layers that leads to another screen, which a layer would go on covering. A
 * layer without a way out (work running, a choice still owed) stays.
 */
export function closeOpenLayers(): void {
  for (const layer of [...layerStack].reverse()) {
    if (!layer.shielded()) layer.escape()?.();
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
  const abgeschirmt = useRef(false);
  abgeschirmt.current = useBehindCover();

  useEffect(() => {
    if (!active) return;
    const entry: OverlayLayer = {
      trap: latest.current.trap,
      container: () => latest.current.container(),
      escape: () => latest.current.onEscape,
      shielded: () => abgeschirmt.current,
    };
    layerStack.push(entry);
    if (!keysBound) {
      document.addEventListener("keydown", handleOverlayKey, true);
      window.addEventListener("keydown", handleOverlayKeyLate);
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

/** 7134: the buttons of what stands above every layer — a ringing call, a toast, the banner row (not behind a lock). */
export function focusableAbove(doc: Document = document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(`[${ABOVE_DIALOGS_ATTR}]`))
    .filter((el) => !el.closest("[inert]"))
    .flatMap(focusableIn);
}

/**
 * 7165: where the focus may go when a layer closes, best place first. A dialog
 * opened from a menu or from another dialog starts at a button that is gone by
 * then, so it carries on the places of the layer it came from.
 */
type FocusTrail = HTMLElement[];

/**
 * Joins places, best first, each once. A window opened before the last one gave
 * the focus back carries on `returning`, and closing adds its trail to it again:
 * with repeats kept, the list doubled with every window until a picture was drawn
 * (7195: 26 windows in one go, „Out of memory" on every Apple device).
 */
function joinTrail(...places: (HTMLElement | null)[]): FocusTrail {
  return [...new Set(places)].filter((el): el is HTMLElement => !!el);
}

/** The trails of all open layers, the newest last. */
const openTrails: FocusTrail[] = [];

/** What just closed and has not given the focus back yet (one picture). */
let returning: FocusTrail = [];

/** WebKit leaves the focus where it was when a button is pressed: the press itself says where one was. */
let lastPressed: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (event) => {
      const pressed = (event.target as Element | null)?.closest?.<HTMLElement>(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (pressed) lastPressed = pressed;
    },
    true,
  );
}

/** Inside a dialog that fades out: it holds the focus it is about to lose. */
function isLeaving(el: Element): boolean {
  return !!el.closest('[role="dialog"][data-state="closed"], [role="alertdialog"][data-state="closed"]');
}

/** On a touch screen the focus in a text field brings the keyboard back up, over what the person wants to see. */
function opensKeyboard(el: HTMLElement): boolean {
  return isTyping(el) && !(el as HTMLInputElement).readOnly && window.matchMedia("(pointer: coarse)").matches;
}

function takeFocus(el: HTMLElement): boolean {
  if (!el.isConnected || isLeaving(el) || opensKeyboard(el)) return false;
  el.focus({ preventScroll: true });
  return el.ownerDocument.activeElement === el;
}

/**
 * Fokus zurückgeben — aber erst im nächsten Bild und nur, wenn ihn in der
 * Zwischenzeit niemand anders genommen hat: ein Menü-Eintrag, der einen Dialog
 * öffnet, soll den Fokus dem Dialog lassen und ihn ihm nicht wieder wegziehen.
 */
function restoreFocusSoon(trail: FocusTrail): void {
  const first = returning.length === 0;
  returning = joinTrail(...returning, ...trail);
  if (!first || returning.length === 0) return;
  requestAnimationFrame(() => {
    const places = returning;
    returning = [];
    const current = document.activeElement;
    if (current && current !== document.body && !isLeaving(current)) return;
    // With a window still open below, only a place in it (or above all windows) counts.
    const below = topLayer()?.container();
    const reachable = (el: HTMLElement) => !below || below.contains(el) || !!el.closest(`[${ABOVE_DIALOGS_ATTR}]`);
    if (places.some((el) => reachable(el) && takeFocus(el))) return;
    // 7136: the button is gone meanwhile — then into the window still open below.
    if (below) (focusableIn(below).find((el) => !opensKeyboard(el)) ?? below).focus({ preventScroll: true });
  });
}

/**
 * Dialoge: merkt sich beim Öffnen, wer den Fokus hatte, und gibt ihn beim
 * Schließen dorthin zurück — sonst landet die Tastatur-Bedienung nach jedem
 * Dialog wieder ganz am Anfang der Seite (WCAG 2.4.3).
 */
export function useReturnFocus(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const had = document.activeElement as HTMLElement | null;
    // The body is no place, and neither is a box around the button that was pressed.
    const holder = had && had !== document.body && !(lastPressed && had !== lastPressed && had.contains(lastPressed)) ? had : null;
    const trail = joinTrail(holder, lastPressed, ...returning, ...(openTrails[openTrails.length - 1] ?? []));
    return keepTrail(trail, () => trail);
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
    const own = targetRef.current ? [targetRef.current] : [];
    const trail = [...own, ...(openTrails[openTrails.length - 1] ?? [])];
    return keepTrail(trail, () => (targetRef.current ? [targetRef.current, ...trail] : trail));
  }, [active]);
}

/** Holds the trail while the layer is open; the returned function closes it and gives the focus back. */
function keepTrail(trail: FocusTrail, atClose: () => FocusTrail): () => void {
  openTrails.push(trail);
  return () => {
    openTrails.splice(openTrails.indexOf(trail), 1);
    restoreFocusSoon(atClose());
  };
}

// ------------------------------------------------------------ Positionieren -

/** Zwei Namen für dieselbe Sache — die Fläche liest ihre Maße als CSS-Variablen. */
export const AVAILABLE_HEIGHT_VAR = "--app-menu-available-height";
export const ANCHOR_WIDTH_VAR = "--app-menu-anchor-width";

/** Marke des Fühlers, an dem die System-Streifen gemessen werden. */
export const SAFE_AREA_PROBE_ATTR = "data-app-safe-area";

/** Die vier Kanten des sichtbaren Fensterteils, in Fenster-Koordinaten. */
interface VisibleBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Der Fühler für die System-Streifen — ein 0×0-Kästchen, dessen Polsterung auf
 * `env(safe-area-inset-*)` steht. Angelegt beim ersten Messen, danach bleibt es
 * liegen.
 *
 * **Warum ein Kästchen und keine eigene CSS-Variable.** Ob eine Browser-Kraft
 * `env()` innerhalb einer *Custom Property* ersetzt, ist von Engine zu Engine
 * verschieden — bliebe es stehen, läse sich der Wert als 0 und der Fehler wäre
 * unsichtbar. Eine echte `padding`-Eigenschaft löst jede Engine auf, und
 * `getComputedStyle` gibt sie in px zurück.
 */
let safeAreaProbe: HTMLElement | null = null;

function insetProbe(): HTMLElement {
  if (safeAreaProbe?.isConnected) return safeAreaProbe;
  const el = document.createElement("div");
  el.setAttribute(SAFE_AREA_PROBE_ATTR, "");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);" +
    "padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left)";
  document.body.appendChild(el);
  safeAreaProbe = el;
  return el;
}

function px(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Der Teil des Fensters, den man wirklich sieht — als Rechteck in
 * Fenster-Koordinaten.
 *
 * **Warum das nicht `clientWidth`/`clientHeight` ist.** Auf Android zeichnet die
 * Hülle randlos (`viewport-fit=cover` in `index.html`, 0.3): die Layout-Fläche
 * reicht UNTER die Statusleiste oben und die System-Navigationsleiste unten.
 * `document.documentElement.clientHeight` zählt diese Streifen mit — wer damit
 * rechnet, hält verdeckte Fläche für frei. Genau daran hing der letzte Eintrag
 * eines aufgeklappten Auswahl-Feldes hinter der Navigationsleiste fest
 * (Support #103: die „10" der Priorität war nicht zu treffen).
 *
 * **Die Bildschirm-Tastatur steht hier bewusst NICHT drin** (`--kb-inset`,
 * `app/lib/keyboard-inset.ts`). Eine Fläche nimmt beim Aufklappen den Fokus an
 * sich, das Schreibfeld verliert ihn, und die Tastatur fährt herunter — sie ist
 * also nie dauerhaft oben, solange eine Fläche offen ist. Sie einzurechnen
 * brächte darum nichts und schadete: der Wert wird erst im nächsten Rahmen
 * geschrieben, also läge hier während des Herunterfahrens der alte, viel zu
 * große Wert an, und die Fläche bliebe danach unnötig klein.
 */
function visibleViewport(doc: Document): VisibleBox {
  const root = doc.documentElement;
  // 6864: a frame has no system bars and no banner row of its own.
  if (doc !== document) return { top: 0, right: root.clientWidth, bottom: root.clientHeight, left: 0 };
  const style = getComputedStyle(insetProbe());
  return {
    // 1966af: Oben endet der Platz auch am Hinweis „Nachrichten kommen gerade
    // nicht an" — eine nach oben klappende Fläche legt sich nicht darüber.
    top: Math.max(px(style.paddingTop), bannerRowBottom()),
    right: root.clientWidth - px(style.paddingRight),
    bottom: root.clientHeight - px(style.paddingBottom),
    left: px(style.paddingLeft),
  };
}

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
    // Gerechnet wird im SICHTBAREN Teil des Fensters, nicht in der ganzen
    // Layout-Fläche: was hinter der System-Navigationsleiste liegt, ist kein
    // Platz.
    const view = visibleViewport(anchor.ownerDocument);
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
      const below = view.bottom - pad - (rect.bottom + sideOffset);
      const above = rect.top - sideOffset - pad - view.top;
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
        left: clamp(rawLeft, view.left + pad, view.right - pad - width),
        top: clamp(rawTop, view.top + pad, view.bottom - pad - height),
        availableHeight,
        anchorWidth: rect.width,
        side: placed,
      };
    } else {
      const right = view.right - pad - (rect.right + sideOffset);
      const left = rect.left - sideOffset - pad - view.left;
      let placed: Side = side;
      if (side === "right" && width > right && left > right) placed = "left";
      if (side === "left" && width > left && right > left) placed = "right";
      const availableHeight = Math.max(0, view.bottom - view.top - 2 * pad);
      const height = Math.min(naturalHeight, availableHeight);
      const rawLeft = placed === "right" ? rect.right + sideOffset : rect.left - sideOffset - width;
      const rawTop =
        align === "start"
          ? rect.top
          : align === "center"
            ? rect.top + rect.height / 2 - height / 2
            : rect.bottom - height;
      next = {
        left: clamp(rawLeft, view.left + pad, view.right - pad - width),
        top: clamp(rawTop, view.top + pad, view.bottom - pad - height),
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
    const view = anchor.ownerDocument.defaultView ?? window;
    view.addEventListener("scroll", measure, true);
    view.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      view.removeEventListener("scroll", measure, true);
      view.removeEventListener("resize", measure);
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
