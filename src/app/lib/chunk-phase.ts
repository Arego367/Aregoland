/**
 * 3836: where a screen's code piece stands — never asked, on its way (how
 * long), there, or failed (why).
 *
 * The grandparents' Mac (25.10) accepted a call, the chat was the open
 * screen — and for 30 s the chat registered no call handler. Its code piece
 * was still coming, failed, or the screen crashed: the call steps could not
 * tell which. The hand-over's „FEHLER" line now carries this answer.
 */

export type ChunkPhase =
  | { phase: 'none' }
  | { phase: 'loading'; since: number }
  | { phase: 'loaded'; at: number; tookMs: number }
  | { phase: 'failed'; at: number; message: string };

/**
 * 4135: how long a call asked for together with its chat waits while the
 * chat's piece is still coming — a cold page after a reload for new code took
 * longer than the 15 s a mounted chat needs to say it listens.
 */
export const CHAT_CALL_PIECE_WAIT_MS = 60_000;

const phases = new Map<string, ChunkPhase>();

/** Wraps a loader so every call (preload or `lazy()`) records its phase. */
export function trackChunk<T>(name: string, load: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  return () => {
    const prev = phases.get(name);
    // The module cache answers a second call at once — keep the first „loaded".
    if (prev?.phase !== 'loaded') phases.set(name, { phase: 'loading', since: prev?.phase === 'loading' ? prev.since : now() });
    return load().then(
      (mod) => {
        const cur = phases.get(name);
        if (cur?.phase === 'loading') phases.set(name, { phase: 'loaded', at: now(), tookMs: now() - cur.since });
        return mod;
      },
      (err: unknown) => {
        phases.set(name, { phase: 'failed', at: now(), message: err instanceof Error ? err.message : String(err) });
        throw err;
      },
    );
  };
}

export function chunkPhase(name: string): ChunkPhase {
  return phases.get(name) ?? { phase: 'none' };
}

/**
 * 4409: what the stall watch (screen-chunks.ts `stallWatch`) last found for a
 * piece still on its way. elternteil's iPhone (06.11) held the chat's piece
 * 1017 s, the server answering other scenarios in that time — and the call
 * line could not tell whether the watch waited on a call, met a silent
 * server, sat in its brake gap, or never ran.
 */
export type StallWatchNote = 'waiting' | 'silent' | 'held' | 'braked' | 'reloading';
const watches = new Map<string, { note: StallWatchNote; at: number; probes: number }>();

export function noteStallWatch(name: string, note: StallWatchNote, now: number = Date.now()): void {
  const prev = watches.get(name);
  watches.set(name, { note, at: now, probes: note === 'waiting' ? 0 : (prev?.probes ?? 0) + 1 });
}

const WATCH_WORDS: Record<StallWatchNote, string> = {
  waiting: 'Wache wartet',
  silent: 'Wache: Server stumm',
  held: 'Wache: Anruf hält Neustart',
  braked: 'Wache: Neustart gebremst',
  reloading: 'Wache: Neustart läuft',
};

function watchText(name: string, now: number): string {
  const w = watches.get(name);
  if (!w) return 'keine Wache';
  const ago = `${((now - w.at) / 1000).toFixed(0)} s`;
  return w.note === 'waiting' ? `${WATCH_WORDS.waiting} (seit ${ago})` : `${WATCH_WORDS[w.note]}, ${w.probes}. Prüfung vor ${ago}`;
}

/** A short phrase for a call step: „Stück unterwegs 31.2 s" and the like. */
export function chunkPhaseText(name: string, now = Date.now()): string {
  const p = chunkPhase(name);
  const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  switch (p.phase) {
    case 'none': return 'Stück nie angefragt';
    case 'loading': return `Stück unterwegs ${s(now - p.since)} (${watchText(name, now)})`;
    case 'loaded': return `Stück da (in ${s(p.tookMs)})`;
    case 'failed': return `Stück fehlgeschlagen: ${p.message.slice(0, 60)}`;
  }
}
