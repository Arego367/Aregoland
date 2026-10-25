/**
 * 3793: „Annehmen" on the banner hands the buffered offer to the chat that the
 * accept opens — once the chat's call handler is registered.
 *
 * Until 3793 the App tried 100 times every 50 ms (~5 s) and then stopped
 * without a word. The chat screen is its own chunk; on the first call after a
 * page start, or on a device busy elsewhere, it took longer than that. The offer
 * then stayed in the App's buffer, nothing answered it, and the caller rang
 * into its timeout — while the callee's notes said „angenommen" and its call
 * steps ended at „Banner klingelt" (the iPhone, 24.10).
 *
 * Now the hand-over waits as long as the caller rings (`RING_TIMEOUT_MS` in
 * call-manager.ts — kept apart here, App must not load the call manager), and
 * writes a call step either way: how long the hand-over took, or that it gave
 * up (a „FEHLER" line, so it stands among the call's key lines).
 */

/** The caller rings this long (`RING_TIMEOUT_MS`); an answer after it reaches nobody. */
export const ACCEPT_HANDOVER_MS = 30_000;
const TICK_MS = 50;

export interface AcceptHandover<H> {
  room: string;
  /** Set when the accept was taken back (hung up, another call's accept). */
  token: { cancelled: boolean };
  /** The chat's registered call handler, or null while it has none. */
  handler(): H | null;
  /** Hands the buffered offer (and its candidates) to the handler. */
  deliver(handler: H): void;
  log(ev: string, detail?: string): void;
  /**
   * 3836: why no handler stood — the chat's code piece and the screen area's
   * last caught error. Asked once, when the hand-over gives up; it stands
   * first in the line, since a red's text keeps only the callee's start.
   */
  why?(): string;
  now?(): number;
  schedule?(fn: () => void, ms: number): void;
  windowMs?: number;
}

export function handOverAcceptedCall<H>(o: AcceptHandover<H>): void {
  const now = o.now ?? Date.now;
  const schedule = o.schedule ?? ((fn: () => void, ms: number) => { setTimeout(fn, ms); });
  const windowMs = o.windowMs ?? ACCEPT_HANDOVER_MS;
  const started = now();
  const tick = () => {
    if (o.token.cancelled) return;
    const h = o.handler();
    const waited = now() - started;
    if (h) {
      o.log('Annehmen an den Chat übergeben', `nach ${(waited / 1000).toFixed(1)} s, room=${o.room}`);
      o.deliver(h);
      return;
    }
    if (waited >= windowMs) {
      let why = '';
      try { why = o.why?.() ?? ''; } catch { /* the reason must not cost the line */ }
      o.log('FEHLER Annehmen: der Chat nahm den Anruf nicht entgegen', `${why ? `${why}; ` : ''}${Math.round(waited / 1000)} s ohne Anruf-Empfänger, room=${o.room}`);
      return;
    }
    schedule(tick, TICK_MS);
  };
  schedule(tick, TICK_MS);
}
