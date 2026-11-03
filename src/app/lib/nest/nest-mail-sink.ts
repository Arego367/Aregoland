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
