/**
 * 6824: how every direct line (RTCPeerConnection) of the app ends.
 *
 * A closed line that still has one listener is never let go by WebKitGTK (the
 * Linux app; measured on 2.52.6: 4 of 4 stayed with a listener, none without):
 * its sockets, threads and memory stayed after every call until the app ended.
 * So the listeners go before the line is closed. Whoever listens with
 * `addEventListener` passes `lineSignal(pc)`, or its listener stays.
 *
 * Even then WebKitGTK clears up only when the page's own data has grown a lot,
 * and what a line holds beside it does not count: 25 files and 10 MB stayed per
 * call, for many calls. So there a moment after a line ended it is told of a big
 * piece of data, which makes it clear up (`promptClearing`).
 */

import { isLinuxWebKit } from '@/app/lib/frame-e2ee';

const listening = new WeakMap<RTCPeerConnection, AbortController>();

/** For `addEventListener` on a line: the listener goes when the line does. */
export function lineSignal(pc: RTCPeerConnection): AbortSignal {
  let ends = listening.get(pc);
  if (!ends) listening.set(pc, (ends = new AbortController()));
  return ends.signal;
}

/** The line is heard no longer: none of its listeners runs again. */
export function quietLine(pc: RTCPeerConnection): void {
  pc.onicecandidate = pc.onicecandidateerror = pc.ondatachannel = pc.ontrack = null;
  pc.onconnectionstatechange = pc.oniceconnectionstatechange = null;
  pc.onicegatheringstatechange = pc.onsignalingstatechange = pc.onnegotiationneeded = null;
  listening.get(pc)?.abort();
  listening.delete(pc);
}

let ended: { at: number; line: WeakRef<RTCPeerConnection> }[] = [];

/** For the test devices: how many of the lines that ended since then the engine still holds. */
export function endedLinesHeld(since: number): number {
  ended = ended.filter((e) => e.line.deref());
  return ended.filter((e) => e.at >= since).length;
}

export function closeLine(pc: RTCPeerConnection): void {
  quietLine(pc);
  pc.close();
  ended = ended.filter((e) => e.line.deref());
  ended.push({ at: Date.now(), line: new WeakRef(pc) });
  promptClearing();
}

/** Until then the call's window is gone, too. */
const CLEARING_AFTER_MS = 5_000;
/** Never written to, so it takes no memory; WebKit counts it all the same. 64 MB were enough (measured: 0 to 1 ms, nine calls in a row stayed flat). */
const CLEARING_BYTES = 64 * 1024 * 1024;
let clearing = false;

export function promptClearing(): void {
  if (clearing || !isLinuxWebKit(navigator.userAgent)) return;
  clearing = true;
  setTimeout(() => {
    clearing = false;
    try { new ArrayBuffer(CLEARING_BYTES); } catch { /* it clears up later by itself */ }
  }, CLEARING_AFTER_MS);
}
