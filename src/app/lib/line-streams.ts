/**
 * 6946: what both call engines need for a change on a running line.
 *
 * Every video track a call sends is named under its own stream in each
 * offer and answer: the camera under the call's stream, a shared screen under
 * the screen's. The other side tells camera and screen apart by that name.
 *
 * Chromium keeps a `setStreams` for one round only (measured in 1234): a line
 * that once carried a screen and now carries the camera goes out under the
 * screen's stream again from the next answer on, and the other side then shows
 * the camera as a shared screen. So the names are set before each description.
 */
export function nameSentStreams(pc: RTCPeerConnection, own: readonly (MediaStream | null)[]): void {
  for (const sender of pc.getSenders()) {
    const { track } = sender;
    if (track?.kind !== 'video') continue;
    const stream = own.find((s) => s?.getTracks().includes(track));
    if (stream) sender.setStreams?.(stream);
  }
}

/** 6946: how a change offer is made; `once` is not sent again (the search for the direct way: without an answer the line stays as it is). */
export type ChangeOptions = RTCOfferOptions & { once?: boolean };

/** 6946: a change offer that is out, applied only with its answer. */
export interface HeldOffer {
  sdp: string;
  options?: ChangeOptions;
  /**
   * The line has it already: the restart of a line that lost its way. Held
   * until its answer, Chromium gave the line up ('failed') 10 s after it broke
   * and the call hung up; applied, it goes on looking until the answer is here.
   */
  applied?: boolean;
  /** How often it went out. */
  sent: number;
}

/** 6946: puts the restart of a lost line onto it at once; every other change waits for its answer. */
export async function newHeldOffer(pc: RTCPeerConnection, sdp: string, options?: ChangeOptions): Promise<HeldOffer> {
  const applied = !!options?.iceRestart && !options.once;
  if (applied) await pc.setLocalDescription({ type: 'offer', sdp });
  return { sdp, options, applied, sent: 1 };
}

/** 6946: an offer goes without an answer. Only one the line has already is taken back from it. */
export async function forgetHeldOffer(pc: RTCPeerConnection, held: HeldOffer | null | undefined): Promise<void> {
  if (held?.applied && pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' });
}

/** 6946: how often a change offer without an answer is sent again: with the wait after the last one longer than a lost 1:1 connection is waited for (15 s). */
const REPEATS = 2;

/**
 * 6946: a held offer never stands for good. One whose answer was lost would,
 * and the end whose offer wins a crossing would then ignore every later change
 * of the other side for the rest of the call.
 *
 * It is the SAME offer that goes again, not a new one: a new video line has no
 * number of its own before its offer is applied, so Chromium gives it another
 * one in each `createOffer`, and an end that took the first offer refuses the
 * second („order of m-lines"). Only the version in the `o=` line counts up, or
 * the 1:1 call would drop it as a double. An ICE restart goes again as well:
 * the other end has taken its new names already and keeps them.
 */
export function holdUntilAnswered(
  offer: HeldOffer,
  answerMs: number,
  way: { open: () => boolean; again: (sdp: string) => void; drop: () => void },
): void {
  setTimeout(() => {
    if (!way.open()) return;
    if (offer.options?.once || offer.sent > REPEATS) { way.drop(); return; }
    way.again(offer.sdp.replace(/^(o=\S+ \S+ )(\d+)/m, (_, head: string, version: string) => `${head}${Number(version) + offer.sent}`));
    offer.sent++;
    holdUntilAnswered(offer, answerMs, way);
  }, answerMs);
}

/** What an answer says: per line its number, direction and ICE names; addresses may differ between two answers to one offer. */
const answerKey = (sdp: string) => (sdp.match(/^a=(?:mid:.*|sendrecv|sendonly|recvonly|inactive|ice-ufrag:.*)$/gm) ?? []).join();

/**
 * 6946: an offer that went out more than once may be answered more than once,
 * and the further answers come when the next offer is already out. Taken for
 * that one's they broke it (an ICE restart got the old names). One per repeat
 * is let go when it says the same as the answer already taken.
 */
export class RepeatedAnswers {
  private key = '';
  private due = 0;
  taken(offer: HeldOffer, answer: string): void {
    this.key = answerKey(answer);
    this.due = offer.sent - 1;
  }
  isOne(answer: string): boolean {
    if (!this.due || answerKey(answer) !== this.key) return false;
    this.due--;
    return true;
  }
}

/**
 * 6946: a held change offer and its answer go onto the line in one move. Both
 * are called without a pause: a candidate of the other side that arrives in
 * between then waits for the answer it belongs to, instead of being refused
 * (after an ICE restart). An answer that does not fit leaves the line free
 * again, not standing in our offer for the rest of the call.
 */
export async function applyHeldOffer(pc: RTCPeerConnection, held: HeldOffer, answer: string): Promise<void> {
  try {
    await Promise.all([
      held.applied ? undefined : pc.setLocalDescription({ type: 'offer', sdp: held.sdp }),
      pc.setRemoteDescription({ type: 'answer', sdp: answer }),
    ]);
  } catch (err) {
    if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
    throw err;
  }
}
