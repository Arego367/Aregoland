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

/** 6946: how often a change offer without an answer is sent again. */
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
 * the 1:1 call would drop it as a double. An ICE restart is not repeated: it
 * is dropped, and the line runs on as it was.
 */
export function holdUntilAnswered(
  offer: { sdp: string; options?: RTCOfferOptions },
  answerMs: number,
  way: { open: () => boolean; again: (sdp: string) => void; drop: () => void },
): void {
  const wait = (sent: number) => {
    setTimeout(() => {
      if (!way.open()) return;
      if (offer.options?.iceRestart || sent > REPEATS) { way.drop(); return; }
      way.again(offer.sdp.replace(/^(o=\S+ \S+ )(\d+)/m, (_, head: string, version: string) => `${head}${Number(version) + sent}`));
      wait(sent + 1);
    }, answerMs);
  };
  wait(1);
}

/**
 * 6946: a held change offer and its answer go onto the line in one move. Both
 * are called without a pause: a candidate of the other side that arrives in
 * between then waits for the answer it belongs to, instead of being refused
 * (after an ICE restart). An answer that does not fit leaves the line free
 * again, not standing in our offer for the rest of the call.
 */
export async function applyHeldOffer(pc: RTCPeerConnection, offer: string, answer: string): Promise<void> {
  try {
    await Promise.all([
      pc.setLocalDescription({ type: 'offer', sdp: offer }),
      pc.setRemoteDescription({ type: 'answer', sdp: answer }),
    ]);
  } catch (err) {
    if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
    throw err;
  }
}
