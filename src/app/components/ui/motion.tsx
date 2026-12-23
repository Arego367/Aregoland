// Bewegungen — Eigenbau (Aufgabe 991b). Ersetzt das `motion`-Paket.
//
// Die Namen nach außen bleiben unverändert (`motion.div`, `AnimatePresence`,
// `useReducedMotion`, `MotionConfig`), darum musste keine der rund 18
// aufrufenden Dateien in ihrer Struktur angefasst werden — nur der Import-Pfad.
// Gleiche Linie wie beim Dialog-/Menü-Ersatz (`ui/overlay.tsx`, 984).
//
// Unterbau ist die im Browser eingebaute Web-Animations-Technik
// (`element.animate`). Sie kann genau das, was wir hier brauchen: eine
// Bewegung starten, ihr Ende abwarten (das braucht das Ausblenden vor dem
// Entfernen) und danach die Ruhelage der Stil-Angabe überlassen (`fill: none`).
//
// NACHGEBAUT ist nur, was die App wirklich nutzt (nachgezählt in 991b):
//   Werte      opacity, x, y, scale, height (inkl. "auto")
//   Zeit       duration, delay, ease, repeat, type:"spring" (damping/stiffness)
//   Sonstiges  whileHover/whileTap, drag (das schwebende Eigenbild im Anruf),
//              layout (die Kachel-Umordnung im Haus-Anruf)
// Alles andere aus dem Fremd-Paket (Varianten, Bewegungswerte, Scroll-Bindung,
// Pfad-Zeichnen …) kam nirgends vor und ist darum auch nicht nachgebaut.
//
// Sortierbare Listen (früher `Reorder`) laufen NICHT hier, sondern über den
// eigenen Zieh-Baustein `ui/DragDrop.tsx` (0.1.44) — der kann dasselbe und
// zusätzlich Tastatur-Bedienung.

import * as React from "react";

/* ------------------------------------------------------------------ Werte */

/** Die Ziel-Werte einer Bewegung. Nur das, was die App wirklich animiert. */
export interface MotionTarget {
  opacity?: number;
  /** Zahl = px, Zeichenkette = beliebige CSS-Länge (z. B. "100%"). */
  x?: number | string;
  y?: number | string;
  scale?: number;
  /** "auto" wird vor dem Start gemessen — CSS kann von 0 nicht nach auto. */
  height?: number | "auto";
}

export interface MotionTransition {
  /** Sekunden (wie im abgelösten Paket). */
  duration?: number;
  delay?: number;
  ease?: "linear" | "easeIn" | "easeOut" | "easeInOut";
  /** `Infinity` für Dauerschleife (der Puls am Anruf-Banner). */
  repeat?: number;
  type?: "spring" | "tween";
  damping?: number;
  stiffness?: number;
}

/** Neutrale Ruhelage je Wert — was gilt, wenn eine Seite ihn nicht nennt. */
const NEUTRAL: Required<MotionTarget> = { opacity: 1, x: 0, y: 0, scale: 1, height: "auto" };

const DEFAULT_MS = 300;
const EASING: Record<string, string> = {
  linear: "linear",
  easeIn: "cubic-bezier(0.42, 0, 1, 1)",
  easeOut: "cubic-bezier(0.22, 0.61, 0.36, 1)",
  easeInOut: "cubic-bezier(0.42, 0, 0.58, 1)",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easingOf(t?: MotionTransition): string {
  return EASING[t?.ease ?? "easeOut"] ?? EASING.easeOut;
}

function durationOf(t?: MotionTransition): number {
  if (typeof t?.duration === "number") return Math.max(0, t.duration * 1000);
  if (t?.type === "spring") {
    // Grobe, aber gutmütige Umrechnung einer Feder in eine Dauer: je steifer,
    // desto schneller; je stärker gedämpft, desto länger das Ausschwingen.
    // Für die einzige Feder in der App (damping 30 / stiffness 350) sind das
    // ~340 ms — dasselbe Gefühl wie vorher.
    const damping = t.damping ?? 26;
    const stiffness = t.stiffness ?? 170;
    return clamp(Math.round((4000 * damping) / stiffness), 150, 800);
  }
  return DEFAULT_MS;
}

function lengthOf(value: number | string): string {
  return typeof value === "number" ? `${value}px` : value;
}

/** Natürliche Höhe messen — für `height: "auto"`. */
function autoHeight(el: HTMLElement): number {
  const before = el.style.height;
  el.style.height = "auto";
  const measured = el.getBoundingClientRect().height;
  el.style.height = before;
  return measured;
}

function transformOf(target: MotionTarget): string | undefined {
  const parts: string[] = [];
  if (target.x !== undefined) parts.push(`translateX(${lengthOf(target.x)})`);
  if (target.y !== undefined) parts.push(`translateY(${lengthOf(target.y)})`);
  if (target.scale !== undefined) parts.push(`scale(${target.scale})`);
  return parts.length ? parts.join(" ") : undefined;
}

type ValueKey = keyof MotionTarget;

/**
 * Ein Bild der Bewegung. Beide Seiten müssen dieselben Eigenschaften nennen,
 * sonst rät der Browser die fehlende Seite aus der Ruhelage — darum wird über
 * die Vereinigungsmenge aufgefüllt.
 */
function frameOf(target: MotionTarget, keys: ValueKey[], el: HTMLElement): Keyframe {
  const full: MotionTarget = {};
  for (const key of keys) {
    const value = target[key];
    (full as Record<string, unknown>)[key] = value !== undefined ? value : NEUTRAL[key];
  }
  const frame: Keyframe = {};
  const transform = transformOf(full);
  if (transform) frame.transform = transform;
  if (full.opacity !== undefined) frame.opacity = String(full.opacity);
  if (full.height !== undefined) {
    frame.height = full.height === "auto" ? `${autoHeight(el)}px` : lengthOf(full.height);
  }
  return frame;
}

/** Die Ruhelage in die Stil-Angabe schreiben — sie überlebt jedes Neu-Zeichnen. */
function applyResting(el: HTMLElement, target: MotionTarget | undefined): void {
  if (!target) return;
  if (target.x !== undefined || target.y !== undefined || target.scale !== undefined) {
    el.style.transform = transformOf(target) ?? "";
  }
  if (target.opacity !== undefined) el.style.opacity = String(target.opacity);
  if (target.height !== undefined) {
    // "auto" heißt: die Stil-Angabe wieder loslassen, damit der Inhalt zählt.
    el.style.height = target.height === "auto" ? "" : lengthOf(target.height);
  }
}

/** Werte, die bei „weniger Bewegung" wegfallen (alles, was verschiebt/zoomt). */
const MOTION_KEYS: ValueKey[] = ["x", "y", "scale"];

function withoutMotion(target: MotionTarget): MotionTarget {
  const out: MotionTarget = { ...target };
  for (const key of MOTION_KEYS) delete out[key];
  return out;
}

/**
 * Eine Bewegung starten. Gibt `null` zurück, wenn es nichts zu bewegen gibt —
 * dann muss der Aufrufer sofort weitermachen (z. B. das Element entfernen).
 */
function run(
  el: HTMLElement,
  from: MotionTarget,
  to: MotionTarget,
  transition: MotionTransition | undefined,
  reduced: boolean,
  fill: FillMode = "backwards",
): Animation | null {
  const fromValues = reduced ? withoutMotion(from) : from;
  const toValues = reduced ? withoutMotion(to) : to;
  const keys = Array.from(
    new Set([...Object.keys(fromValues), ...Object.keys(toValues)] as ValueKey[]),
  );
  if (keys.length === 0) return null;

  const duration = durationOf(transition);
  const repeat = transition?.repeat ?? 0;
  if (duration === 0 && !repeat) return null;

  try {
    return el.animate([frameOf(fromValues, keys, el), frameOf(toValues, keys, el)], {
      duration,
      delay: (transition?.delay ?? 0) * 1000,
      easing: easingOf(transition),
      iterations: repeat === Infinity ? Infinity : repeat + 1,
      // "backwards": während einer Verzögerung gilt schon das ERSTE Bild — ohne
      // das blitzte eine gestaffelte Kachel (transition.delay) erst fertig auf
      // und spränge dann zurück auf unsichtbar. Danach gilt wieder die
      // Stil-Angabe, und die trägt bereits die Ruhelage; das erspart
      // `commitStyles` samt seinen Nebenwirkungen. Nur das Ausblenden hält mit
      // "both" das letzte Bild, weil das Element gleich darauf entfernt wird.
      fill,
    });
  } catch {
    // Kein Browser mit dieser Technik (sehr alte Ansicht) — dann eben ohne
    // Bewegung; die Ruhelage steht ja schon.
    return null;
  }
}

/* --------------------------------------------------- Weniger Bewegung */

interface MotionConfigValue {
  reducedMotion: "always" | "never" | "user";
}

const MotionConfigCtx = React.createContext<MotionConfigValue>({ reducedMotion: "user" });

function systemPrefersReduced(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Gilt „weniger Bewegung"? Berücksichtigt BEIDES: den eigenen Schalter der App
 * (Erscheinungsbild → Animationen, über `MotionConfig`) und die Einstellung des
 * Betriebssystems. Eine reine `matchMedia`-Abfrage sähe nur das System.
 */
export function useReducedMotion(): boolean {
  const config = React.useContext(MotionConfigCtx);
  const [system, setSystem] = React.useState(systemPrefersReduced);

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setSystem(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  if (config.reducedMotion === "always") return true;
  if (config.reducedMotion === "never") return false;
  return system;
}

export function MotionConfig({
  reducedMotion = "user",
  children,
}: {
  reducedMotion?: "always" | "never" | "user";
  children: React.ReactNode;
}) {
  const value = React.useMemo(() => ({ reducedMotion }), [reducedMotion]);
  return <MotionConfigCtx.Provider value={value}>{children}</MotionConfigCtx.Provider>;
}

/* ------------------------------------------------------ An-/Abwesenheit */

interface PresenceValue {
  /** Dieses Kind ist aus der Liste geflogen und soll jetzt ausblenden. */
  isExiting: boolean;
  /** Beim Ausblenden aus dem Fluss nehmen, damit der Rest sofort nachrückt. */
  popLayout: boolean;
  /** Beim ersten Aufbau NICHT einblenden (`AnimatePresence initial={false}`). */
  skipInitial: boolean;
  /** „Ich blende aus, warte auf mich." Gibt die Abmeldung zurück. */
  register: () => () => void;
  /** „Ich bin fertig." */
  onExited: () => void;
}

const PresenceCtx = React.createContext<PresenceValue | null>(null);

interface Entry {
  key: React.Key;
  element: React.ReactElement;
  exiting: boolean;
}

function childList(children: React.ReactNode): React.ReactElement[] {
  return React.Children.toArray(children).filter(React.isValidElement) as React.ReactElement[];
}

function keysOf(list: { key: React.Key | null }[]): string {
  return list.map((c) => String(c.key)).join("\u0000");
}

/**
 * Hält ein Kind noch im Baum, bis seine Ausblend-Bewegung durch ist. Ohne das
 * wäre es beim Entfernen sofort weg und niemand sähe das `exit`.
 *
 * Kinder ohne Ausblend-Bewegung verschwinden sofort — es meldet sich niemand.
 */
export function AnimatePresence({
  children,
  mode = "sync",
  initial = true,
}: {
  children?: React.ReactNode;
  mode?: "sync" | "wait" | "popLayout";
  initial?: boolean;
}) {
  const incoming = childList(children);
  const incomingKeys = keysOf(incoming);

  const [rendered, setRendered] = React.useState<Entry[]>(() =>
    incoming.map((element) => ({ key: element.key as React.Key, element, exiting: false })),
  );
  const [seenKeys, setSeenKeys] = React.useState(incomingKeys);
  const firstRenderRef = React.useRef(true);

  // Stelltafel je Kind: wer blendet aus, und wer wartet auf wen.
  const waitersRef = React.useRef(new Map<React.Key, { count: number }>());
  // Per key, so that `remove` drops a gone child's contexts with it — each one
  // holds its entry and with it the child's element (3201, audit P4-5: every
  // toast of a session stayed reachable).
  const ctxCacheRef = React.useRef(new Map<React.Key, Map<string, PresenceValue>>());

  // 2958im: the last COMMITTED element per key. `rendered` only takes a new
  // element when the key set changes, so a child that kept its key holds the
  // element from when it appeared. A leaving child must fade out with what was
  // on screen a moment ago — not with that first version (the call overlay's
  // hiding control bar showed the incoming-call buttons again).
  const latestRef = React.useRef(new Map<React.Key, React.ReactElement>());
  React.useLayoutEffect(() => {
    for (const element of incoming) latestRef.current.set(element.key as React.Key, element);
  });

  const remove = React.useCallback((key: React.Key) => {
    waitersRef.current.delete(key);
    latestRef.current.delete(key);
    ctxCacheRef.current.delete(key);
    setRendered((list) => list.filter((entry) => entry.key !== key));
  }, []);

  // Abgleich beim Rendern (nicht im Effekt) — sonst blitzte das entfernte Kind
  // für ein Bild weg, bevor das Ausblenden startet.
  if (seenKeys !== incomingKeys) {
    setSeenKeys(incomingKeys);
    const latest = latestRef.current;
    setRendered((previous) => mergeEntries(previous, incoming, latest));
  }

  // Kind ist raus, aber niemand hat sich gemeldet (kein `exit`) → sofort weg.
  React.useEffect(() => {
    for (const entry of rendered) {
      if (!entry.exiting) continue;
      const waiter = waitersRef.current.get(entry.key);
      if (!waiter || waiter.count === 0) remove(entry.key);
    }
  });

  React.useEffect(() => {
    firstRenderRef.current = false;
  }, []);

  const skipInitial = initial === false && firstRenderRef.current;
  const anyExiting = rendered.some((entry) => entry.exiting);

  const contextFor = (entry: Entry): PresenceValue => {
    const id = `${entry.exiting}|${skipInitial}`;
    let perKey = ctxCacheRef.current.get(entry.key);
    if (!perKey) {
      perKey = new Map();
      ctxCacheRef.current.set(entry.key, perKey);
    }
    const cached = perKey.get(id);
    if (cached) return cached;
    const value: PresenceValue = {
      isExiting: entry.exiting,
      popLayout: mode === "popLayout",
      skipInitial,
      register: () => {
        const waiter = waitersRef.current.get(entry.key) ?? { count: 0 };
        waiter.count += 1;
        waitersRef.current.set(entry.key, waiter);
        return () => {
          waiter.count -= 1;
        };
      },
      onExited: () => remove(entry.key),
    };
    perKey.set(id, value);
    return value;
  };

  // `mode="wait"`: Neues erst zeigen, wenn das Alte durch ist.
  const visible = mode === "wait" && anyExiting ? rendered.filter((e) => e.exiting) : rendered;

  // Der gemerkte Zustand hält nur Reihenfolge und „blendet aus" fest. Ein Kind,
  // das noch da ist, wird IMMER frisch gerendert — sonst fröre jede Änderung
  // ein, die nicht am Schlüssel hängt (ein umbeschrifteter Knopf im Anruf-
  // Overlay etwa blieb auf seinem alten Text stehen). Nur die ausblendenden
  // Kinder behalten ihre letzte Fassung; die gibt es ja nicht mehr.
  const fresh = new Map(incoming.map((element) => [element.key as React.Key, element]));

  return (
    <>
      {visible.map((entry) => (
        <PresenceCtx.Provider key={entry.key} value={contextFor(entry)}>
          {entry.exiting ? entry.element : fresh.get(entry.key) ?? entry.element}
        </PresenceCtx.Provider>
      ))}
    </>
  );
}

/**
 * Merges the old and the new children. The children that are there stand in
 * the order the caller gives now, so a child that kept its key moves along
 * (6752: „Du" goes from last in the grid to first in the row under a shared
 * screen). A leaving one stays before the neighbour it stood in front of.
 */
function mergeEntries(
  previous: Entry[],
  incoming: React.ReactElement[],
  latest: Map<React.Key, React.ReactElement>,
): Entry[] {
  const out: Entry[] = incoming.map((element) => ({ key: element.key as React.Key, element, exiting: false }));
  const present = new Set(out.map((entry) => entry.key));

  let next: React.Key | null = null;
  for (let i = previous.length - 1; i >= 0; i--) {
    const entry = previous[i]!;
    if (!present.has(entry.key)) {
      // Leaving now: freeze the version that was last on screen.
      const leaving = entry.exiting ? entry : { ...entry, element: latest.get(entry.key) ?? entry.element, exiting: true };
      const at = next === null ? -1 : out.findIndex((other) => other.key === next);
      out.splice(at < 0 ? out.length : at, 0, leaving);
    }
    next = entry.key;
  }
  return out;
}

/* ------------------------------------------------------- Das Element selbst */

export interface MotionProps {
  initial?: MotionTarget | false;
  animate?: MotionTarget;
  exit?: MotionTarget;
  transition?: MotionTransition;
  whileHover?: MotionTarget;
  whileTap?: MotionTarget;
  /** Rückt weich an die neue Stelle, wenn sich das Layout ändert. */
  layout?: boolean;
  /** Frei verschiebbar (das schwebende Eigenbild im Anruf). */
  drag?: boolean;
  dragConstraints?: React.RefObject<HTMLElement | null>;
  dragElastic?: number;
  dragMomentum?: boolean;
}

const MOTION_PROP_NAMES = [
  "initial",
  "animate",
  "exit",
  "transition",
  "whileHover",
  "whileTap",
  "layout",
  "drag",
  "dragConstraints",
  "dragElastic",
  "dragMomentum",
] as const;

function splitProps<P extends Record<string, unknown>>(props: P): [MotionProps, Record<string, unknown>] {
  const motionProps: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(props)) {
    if ((MOTION_PROP_NAMES as readonly string[]).includes(name)) motionProps[name] = value;
    else rest[name] = value;
  }
  return [motionProps as MotionProps, rest];
}

/** Beim Ausblenden aus dem Fluss nehmen und dort festnageln, wo es steht. */
function pinInPlace(el: HTMLElement): void {
  const parent = el.offsetParent as HTMLElement | null;
  const rect = el.getBoundingClientRect();
  const base = parent ? parent.getBoundingClientRect() : { top: 0, left: 0 };
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
  el.style.top = `${rect.top - base.top + (parent?.scrollTop ?? 0)}px`;
  el.style.left = `${rect.left - base.left + (parent?.scrollLeft ?? 0)}px`;
  el.style.position = "absolute";
  el.style.pointerEvents = "none";
}

/** Zurück in den Fluss — wenn das Ausblenden unterbrochen wurde. */
function unpin(el: HTMLElement): void {
  el.style.position = "";
  el.style.top = "";
  el.style.left = "";
  el.style.width = "";
  el.style.height = "";
  el.style.pointerEvents = "";
}

/**
 * How far everything around the element is scrolled. An element taken out of
 * the flow does not scroll along, so for it this counts nothing.
 */
function scrolledAround(el: HTMLElement): { x: number; y: number; moves: boolean } {
  let x = 0;
  let y = 0;
  for (let up = el.parentElement; up; up = up.parentElement) {
    x += up.scrollLeft;
    y += up.scrollTop;
  }
  const { position } = getComputedStyle(el);
  return { x, y, moves: position !== "absolute" && position !== "fixed" };
}

/**
 * Where the element lies at rest: its box without the movement running on it.
 * A redraw in the middle of a slide would else take the place on the way for
 * its own, and the next one slid it in again.
 */
function restingPlace(el: HTMLElement): { left: number; top: number } {
  const rect = el.getBoundingClientRect();
  const { transform } = getComputedStyle(el);
  const moved = transform && transform !== "none" ? new DOMMatrixReadOnly(transform) : null;
  return {
    left: rect.left + (rect.width - el.offsetWidth) / 2 - (moved?.m41 ?? 0),
    top: rect.top + (rect.height - el.offsetHeight) / 2 - (moved?.m42 ?? 0),
  };
}

function useMotionBehaviour(
  nodeRef: React.MutableRefObject<HTMLElement | null>,
  props: MotionProps,
) {
  const { initial, animate, exit, transition, whileHover, whileTap, layout } = props;
  const presence = React.useContext(PresenceCtx);
  const reduced = useReducedMotion();

  // Die Ruhelage — von hier aus startet jede nächste Bewegung.
  const restingRef = React.useRef<MotionTarget>(animate ?? (initial === false ? {} : initial ?? {}));
  const busyRef = React.useRef(false);
  const exitedRef = React.useRef(false);
  const runningRef = React.useRef<Animation | null>(null);

  const transitionRef = React.useRef(transition);
  transitionRef.current = transition;
  const reducedRef = React.useRef(reduced);
  reducedRef.current = reduced;

  const skipInitial = presence?.skipInitial ?? false;
  const animateKey = JSON.stringify(animate ?? null);

  // Einblenden beim Aufbau, und jede spätere Änderung an `animate`.
  const previousAnimateRef = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const el = nodeRef.current;
    if (!el) return;
    const first = previousAnimateRef.current === null;
    previousAnimateRef.current = animateKey;

    const target = animate ?? restingRef.current;
    const from = first ? (initial === false ? undefined : initial) : restingRef.current;
    restingRef.current = target;
    applyResting(el, target);

    if (!animate) return;
    if (first && (from === undefined || skipInitial)) return;
    if (!first && from === undefined) return;

    runningRef.current?.cancel();
    busyRef.current = true;
    const animation = run(el, from as MotionTarget, target, transitionRef.current, reducedRef.current);
    runningRef.current = animation;
    if (!animation) {
      busyRef.current = false;
      return;
    }
    const done = () => {
      busyRef.current = false;
      if (runningRef.current === animation) runningRef.current = null;
    };
    animation.addEventListener("finish", done);
    animation.addEventListener("cancel", done);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animateKey, skipInitial]);

  // Ausblenden: erst anmelden, damit AnimatePresence auf uns wartet.
  const hasExit = Boolean(exit);
  React.useEffect(() => {
    if (!presence || !hasExit) return;
    return presence.register();
  }, [presence, hasExit]);

  const isExiting = presence?.isExiting ?? false;
  React.useEffect(() => {
    const el = nodeRef.current;

    // Zurückgekommen, bevor es weg war (Dialog schnell zu und wieder auf). Das
    // laufende Ausblenden abbrechen und in die Ruhelage zurückfahren — ohne das
    // bliebe das Element unsichtbar hängen, weil das letzte Bild („both")
    // stehen bleibt und niemand es je wieder löst.
    if (!isExiting) {
      if (!exitedRef.current) return;
      exitedRef.current = false;
      runningRef.current?.cancel();
      runningRef.current = null;
      if (el) {
        unpin(el);
        applyResting(el, restingRef.current);
        runningRef.current = run(
          el,
          exit ?? {},
          restingRef.current,
          transitionRef.current,
          reducedRef.current,
        );
      }
      return;
    }

    if (!presence || !exit || exitedRef.current) return;
    exitedRef.current = true;
    if (!el) {
      presence.onExited();
      return;
    }
    if (presence.popLayout) pinInPlace(el);
    runningRef.current?.cancel();
    // "both": das letzte Bild bleibt stehen, bis das Element weg ist — sonst
    // blitzt es für ein Bild wieder auf.
    const animation = run(el, restingRef.current, exit, transitionRef.current, reducedRef.current, "both");
    runningRef.current = animation;
    if (!animation) {
      presence.onExited();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      presence.onExited();
    };
    animation.addEventListener("finish", finish);
    animation.addEventListener("cancel", finish);
    // Wird das Ausblenden unterbrochen (oder das Element abgebaut), darf das
    // „ich bin fertig" nicht mehr feuern — sonst nähme AnimatePresence ein
    // Kind aus dem Baum, das gerade wieder da sein soll.
    return () => {
      settled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExiting]);

  // Weich an die neue Stelle rücken (FLIP): erst dorthin springen, wo es war,
  // dann von dort zur neuen Stelle bewegen.
  // 6755: scrolling is no new place. What was scrolled since the last look is
  // taken off, else every redraw after a scroll slid the tiles in again.
  const lastRectRef = React.useRef<{ rect: ReturnType<typeof restingPlace>; scrolled: ReturnType<typeof scrolledAround> } | null>(null);
  React.useLayoutEffect(() => {
    if (!layout) return;
    const el = nodeRef.current;
    if (!el) return;
    const rect = restingPlace(el);
    const previous = lastRectRef.current;
    const scrolled = scrolledAround(el);
    lastRectRef.current = { rect, scrolled };
    if (!previous || busyRef.current || reducedRef.current || isExiting) return;
    const by = previous.scrolled.moves ? previous.scrolled : scrolled;
    const dx = previous.rect.left - rect.left - (scrolled.x - by.x);
    const dy = previous.rect.top - rect.top - (scrolled.y - by.y);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const resting = el.style.transform || "none";
    try {
      el.animate(
        [{ transform: `translate(${dx}px, ${dy}px) ${resting === "none" ? "" : resting}`.trim() },
         { transform: resting }],
        { duration: durationOf(transitionRef.current), easing: easingOf(transitionRef.current), fill: "none" },
      );
    } catch { /* ohne die Technik eben ohne Bewegung */ }
  });

  // Beim Abbauen nichts weiterlaufen lassen.
  React.useEffect(
    () => () => {
      runningRef.current?.cancel();
    },
    [],
  );

  // Anfassen/Überfahren — ein kurzer Griff an dieselbe Ruhelage-Mechanik. Die
  // Ruhelage selbst bleibt unangetastet; `pointerRef` merkt sich nur, welcher
  // Aufschlag gerade obendrauf liegt, damit der Rückweg von dort startet.
  const pointerRef = React.useRef<MotionTarget | null>(null);
  const pointerTarget = React.useCallback(
    (target: MotionTarget | undefined) => {
      const el = nodeRef.current;
      if (!el || reducedRef.current) return;
      const from = { ...restingRef.current, ...(pointerRef.current ?? {}) };
      const to = { ...restingRef.current, ...(target ?? {}) };
      pointerRef.current = target ?? null;
      applyResting(el, to);
      run(el, from, to, { duration: 0.15 }, reducedRef.current);
    },
    [nodeRef],
  );

  const hoverHandlers = whileHover
    ? {
        onPointerEnter: () => pointerTarget(whileHover),
        onPointerLeave: () => pointerTarget(undefined),
      }
    : {};
  const tapHandlers = whileTap
    ? {
        onPointerDown: () => pointerTarget(whileTap),
        onPointerUp: () => pointerTarget(whileHover),
        onPointerCancel: () => pointerTarget(undefined),
      }
    : {};

  return { hoverHandlers, tapHandlers };
}

/** Freies Verschieben mit dem Finger/der Maus, begrenzt auf einen Rahmen. */
function useDrag(
  nodeRef: React.MutableRefObject<HTMLElement | null>,
  props: MotionProps,
) {
  const { drag, dragConstraints, dragElastic = 0, initial } = props;
  const start: MotionTarget = initial || {};
  const posRef = React.useRef({
    x: typeof start.x === "number" ? start.x : 0,
    y: typeof start.y === "number" ? start.y : 0,
  });

  React.useEffect(() => {
    const el = nodeRef.current;
    if (!drag || !el) return;

    let active = false;
    let pointerId = -1;
    let grabX = 0;
    let grabY = 0;
    let base = { x: 0, y: 0 };
    let bounds: { minX: number; maxX: number; minY: number; maxY: number } | null = null;

    const paint = () => {
      el.style.transform = `translateX(${posRef.current.x}px) translateY(${posRef.current.y}px)`;
    };

    const limit = (value: number, min: number, max: number) => {
      if (value < min) return min + (value - min) * dragElastic;
      if (value > max) return max + (value - max) * dragElastic;
      return value;
    };

    const onDown = (event: PointerEvent) => {
      if (active) return;
      active = true;
      pointerId = event.pointerId;
      grabX = event.clientX;
      grabY = event.clientY;
      base = { ...posRef.current };
      const frame = dragConstraints?.current;
      if (frame) {
        const outer = frame.getBoundingClientRect();
        const inner = el.getBoundingClientRect();
        bounds = {
          minX: base.x + (outer.left - inner.left),
          maxX: base.x + (outer.right - inner.right),
          minY: base.y + (outer.top - inner.top),
          maxY: base.y + (outer.bottom - inner.bottom),
        };
      } else {
        bounds = null;
      }
      el.setPointerCapture?.(event.pointerId);
    };

    const onMove = (event: PointerEvent) => {
      if (!active || event.pointerId !== pointerId) return;
      event.preventDefault();
      let x = base.x + (event.clientX - grabX);
      let y = base.y + (event.clientY - grabY);
      if (bounds) {
        x = limit(x, Math.min(bounds.minX, bounds.maxX), Math.max(bounds.minX, bounds.maxX));
        y = limit(y, Math.min(bounds.minY, bounds.maxY), Math.max(bounds.minY, bounds.maxY));
      }
      posRef.current = { x, y };
      paint();
    };

    const onUp = (event: PointerEvent) => {
      if (!active || event.pointerId !== pointerId) return;
      active = false;
      el.releasePointerCapture?.(event.pointerId);
      // Nach dem elastischen Überziehen zurück in den Rahmen.
      if (bounds) {
        const x = Math.min(Math.max(posRef.current.x, Math.min(bounds.minX, bounds.maxX)), Math.max(bounds.minX, bounds.maxX));
        const y = Math.min(Math.max(posRef.current.y, Math.min(bounds.minY, bounds.maxY)), Math.max(bounds.minY, bounds.maxY));
        if (x !== posRef.current.x || y !== posRef.current.y) {
          posRef.current = { x, y };
          paint();
        }
      }
    };

    paint();
    el.style.touchAction = "none";
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };
  }, [drag, dragConstraints, dragElastic, nodeRef]);
}

type Tag = "div" | "span" | "button";

function createMotionComponent<T extends Tag>(tag: T) {
  const Component = React.forwardRef<HTMLElementTagNameMap[T], React.ComponentPropsWithoutRef<T> & MotionProps>(
    function MotionElement(props, forwardedRef) {
      const nodeRef = React.useRef<HTMLElement | null>(null);
      const [motionProps, rest] = splitProps(props as Record<string, unknown>);
      const { hoverHandlers, tapHandlers } = useMotionBehaviour(nodeRef, motionProps);
      useDrag(nodeRef, motionProps);

      const setRef = React.useCallback(
        (node: HTMLElement | null) => {
          nodeRef.current = node;
          if (typeof forwardedRef === "function") forwardedRef(node as HTMLElementTagNameMap[T]);
          else if (forwardedRef) {
            (forwardedRef as React.MutableRefObject<HTMLElement | null>).current = node;
          }
        },
        [forwardedRef],
      );

      return React.createElement(tag, {
        ...rest,
        ...hoverHandlers,
        ...tapHandlers,
        ref: setRef,
      });
    },
  );
  Component.displayName = `motion.${tag}`;
  return Component;
}

/**
 * Die animierbaren Elemente. Bewusst nur die drei, die die App braucht — wer
 * ein viertes will, trägt es hier ein (und sieht dabei, was der Baustein kann).
 */
export const motion = {
  div: createMotionComponent("div"),
  span: createMotionComponent("span"),
  button: createMotionComponent("button"),
};
