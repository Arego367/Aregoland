/**
 * Eine Staffel für jeden Weg, der mehrere Paar-Räume auf einmal hochzieht.
 *
 * Zwei Wege nehmen sie: der Kaltstart (`App.tsx`, alle gespeicherten Chats) und
 * die Rückkehr (`flushAllPending` in `use-p2p-handlers.ts` — Netz wieder da, App
 * nach vorn geholt, Handy entsperrt). Bis 1826 staffelte nur der Kaltstart; die
 * Rückkehr zog jeden Raum mit Wartendem im selben Durchlauf hoch — gemessen
 * zwölf wartende Räume, zwölf Aufbauten auf einen Schlag, jeder womöglich über
 * den Notweg. Die Regel steht darum hier und nicht in einer der beiden Dateien:
 * wer einen dritten Weg baut, der viele Räume anstößt, nimmt diese Funktion und
 * bekommt die Staffel mit, statt sie zu vergessen.
 *
 * Die Regel:
 * - Der erste Raum sofort, synchron — was vorne steht, wartet nicht (**P10**).
 * - Jeder weitere 150 ms später als sein Vorgänger.
 * - Der letzte spätestens nach 2,5 s. Passen nicht alle Räume mit 150 ms in
 *   dieses Fenster, rücken sie gleichmäßig enger zusammen. Die frühere
 *   Kaltstart-Formel `Math.min(i * 150, 2_500)` stapelte stattdessen jeden Raum
 *   ab dem 18. auf genau 2,5 s — bei einer großen Gruppe (ein Paar-Raum je
 *   Mitglied) also wieder ein Schub, nur später. Kein Raum kommt dabei später
 *   dran als unter der alten Formel.
 * - Derselbe Raum zweimal in der Liste zählt einmal.
 *
 * Was sie NICHT tut: sie spart keinen einzigen Aufbau. Jeder Raum mit Wartendem
 * braucht seine Leitung; die Staffel nimmt den Schub, nicht die Menge.
 */

export const CONNECT_STAGGER_STEP_MS = 150;
export const CONNECT_STAGGER_WINDOW_MS = 2_500;

/** Verzug für den `index`-ten von `total` Räumen (0 = sofort). */
export function connectStaggerDelayMs(index: number, total: number): number {
  if (index <= 0 || total <= 1) return 0;
  const step = Math.min(CONNECT_STAGGER_STEP_MS, CONNECT_STAGGER_WINDOW_MS / (total - 1));
  return Math.round(index * step);
}

/**
 * Stellt die bevorzugten Räume nach vorn, sonst bleibt die Reihenfolge. Doppelte
 * fallen weg. Genutzt von der Rückkehr: der Raum des gerade offenen Chats
 * bekommt den sofortigen ersten Platz.
 */
export function preferRooms(roomIds: readonly string[], preferred: ReadonlySet<string>): string[] {
  const unique = [...new Set(roomIds)];
  return [...unique.filter((r) => preferred.has(r)), ...unique.filter((r) => !preferred.has(r))];
}

export interface ConnectStagger {
  /** Noch nicht ausgelöste Räume fallen weg; ausgelöste bleiben ausgelöst. */
  cancel(): void;
}

export interface StaggerTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const browserTimers: StaggerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Ruft `connect` für jeden Raum nach der Regel oben. Ein Raum, dessen Aufruf
 * wirft, hält die übrigen nicht auf.
 */
export function staggerConnects(
  roomIds: readonly string[],
  connect: (roomId: string) => void,
  timers: StaggerTimers = browserTimers,
): ConnectStagger {
  const unique = [...new Set(roomIds)];
  let cancelled = false;
  const handles: unknown[] = [];
  const run = (roomId: string) => {
    if (cancelled) return;
    try { connect(roomId); } catch (err) { console.warn('[connect-stagger] Anstoß fehlgeschlagen:', roomId, err); }
  };
  unique.forEach((roomId, i) => {
    if (i === 0) { run(roomId); return; }
    handles.push(timers.set(() => run(roomId), connectStaggerDelayMs(i, unique.length)));
  });
  return {
    cancel() {
      cancelled = true;
      for (const h of handles) timers.clear(h);
    },
  };
}
