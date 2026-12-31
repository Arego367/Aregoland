/**
 * 4220ba: where a packet taken from the Nest goes — the P2P manager registers
 * its `ingestFromNest` here. Its own module without imports, so the manager
 * and the pickup (`nest-mail-take.ts`) do not import each other.
 */

/** `true` = handled and filed; `false` = leave it at the Nest for the next round. */
export type NestMailSink = (roomId: string, tag: string, payload: string) => Promise<boolean>;

let sink: NestMailSink | null = null;

export function setNestMailSink(fn: NestMailSink | null): void {
  sink = fn;
}

export function getNestMailSink(): NestMailSink | null {
  return sink ? sinkWithProbe(sink) : null;
}

/**
 * 4353e: a mail with a body (`nest:body`, 4353d) — the frames the line would
 * have carried are cut from `body` (`{first, chunks, body: {size, sha}}`). Same answer as the sink.
 */
export type NestBodySink = (
  roomId: string,
  form: { first: { tag: string; payload: string }; chunks: { tag: string; base: Record<string, unknown>; cut: "b64" | "text"; unit: number } },
  body: Blob,
) => Promise<boolean>;

let bodySink: NestBodySink | null = null;

export function setNestBodySink(fn: NestBodySink | null): void {
  bodySink = fn;
}

export function getNestBodySink(): NestBodySink | null {
  return bodySink;
}

/**
 * 5975 C6 (scenario `connection.nest-mail-held`): the tag of a mail this
 * device sends to its own Nest to watch the Nest hold it, answer an ask and
 * receipt it late. The pickup files it as taken and nothing reads it — it
 * never reaches a chat.
 */
export const NEST_MAIL_PROBE_TAG = "testlauf:nest-mail-held";

/** A probe asking for a short hold (`{"holdMs": n}`) is left on the Nest — it is there to run out untaken. */
const wantsShortHold = (payload: string): boolean => {
  try { return typeof (JSON.parse(payload) as { holdMs?: unknown })?.holdMs === "number"; } catch { return false; }
};

/**
 * 5975ci: while the scenario holds its probe (from hand-in to its step
 * `taken`), every pickup leaves it on the Nest — the bridge's own round (every
 * minute, and on each wake) took it before the ask and the Nest answered
 * „ack" instead of „held".
 */
let probeHeld = false;

export function holdNestMailProbe(on: boolean): void {
  probeHeld = on;
}

/** Files a probe mail as taken (one asking for a short hold, or one the scenario still holds, stays); every other packet goes to the registered sink. */
export function sinkWithProbe(s: NestMailSink): NestMailSink {
  return async (roomId, tag, payload) => (tag === NEST_MAIL_PROBE_TAG ? !probeHeld && !wantsShortHold(payload) : s(roomId, tag, payload));
}

/**
 * 7197: asked before the body of a mail is fetched. `drop`: it is settled here
 * (the medium is there, or this device asks first at that size) and leaves the
 * Nest unread; `later`: its time has not come.
 */
export type NestBodyGate = (roomId: string, form: Parameters<NestBodySink>[1]) => Promise<"fetch" | "drop" | "later">;

let bodyGate: NestBodyGate | null = null;

export function setNestBodyGate(fn: NestBodyGate | null): void {
  bodyGate = fn;
}

export function getNestBodyGate(): NestBodyGate | null {
  return bodyGate;
}

/**
 * 5975 C6: the P2P manager's line for the scenario — one frame into a Nest's
 * inbox with this device's inbox joined; every signed Nest answer that comes
 * back goes to `onAnswer` until the returned stop is called.
 */
export type NestMailProbeLine = (
  nestId: string,
  frame: Record<string, unknown>,
  onAnswer: (msg: Record<string, unknown>) => void,
) => Promise<() => void>;

let probeLine: NestMailProbeLine | null = null;

export function setNestMailProbeLine(fn: NestMailProbeLine | null): void {
  probeLine = fn;
}

export function getNestMailProbeLine(): NestMailProbeLine | null {
  return probeLine;
}
