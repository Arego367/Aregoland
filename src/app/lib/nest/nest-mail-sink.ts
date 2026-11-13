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
  return sink;
}

/**
 * 4353e: a mail with a body (`nest:body`, 4353d) — the frames the line would
 * have carried are cut from `body` (`NestBodyForm`). Same answer as the sink.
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
