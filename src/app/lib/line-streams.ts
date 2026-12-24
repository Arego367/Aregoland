/**
 * 6946: every video track a call sends is named under its own stream in each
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
