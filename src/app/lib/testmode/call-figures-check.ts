/**
 * 7156 (card 4 4.126): reading a call's figures (`getStats`) never ends the
 * page. In the Linux app it did, in two moments: while a line's pictures were
 * just arriving, and when a line closed before its figures were gathered. Part
 * of `calls.figures-read`.
 *
 * Two bare lines of this page talk to each other, over and over, with several
 * pictures at once: the more streams arrive, the more often the reader meets
 * one that is only half there. There is nothing to compare at the end — a page
 * that ends says nothing. The run's own note names the scenario and its step
 * (page-end.ts), so all this has to do is come through.
 */
const PICTURES = 4;
const WAIT_MS = 20_000;
/** WebKit answers from the last report for 300 ms; a read after this gathers anew. */
const FRESH_READ_MS = 350;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Pictures { streams: MediaStream[]; stop: () => void }

/** Small pictures that keep changing, each a stream of its own. */
export function smallPictures(): Pictures {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 120;
  const g = canvas.getContext('2d');
  let n = 0;
  const drawing = setInterval(() => {
    if (!g) return;
    g.fillStyle = `hsl(${(n++ * 9) % 360}, 60%, 50%)`;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }, 66);
  const streams = Array.from({ length: PICTURES }, () => canvas.captureStream(15));
  return {
    streams,
    stop: () => {
      clearInterval(drawing);
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    },
  };
}

/**
 * One line from its offer to its end, its figures read all the while. With
 * `closeWhileReading` it closes with a read still under way. Returns how many
 * reads were answered.
 */
export async function lineReadThroughout(streams: MediaStream[], iceServers: RTCIceServer[], closeWhileReading: boolean, signal: AbortSignal): Promise<number> {
  const a = new RTCPeerConnection({ iceServers });
  const b = new RTCPeerConnection({ iceServers });
  const across = (to: RTCPeerConnection) => (e: RTCPeerConnectionIceEvent) => {
    if (e.candidate) to.addIceCandidate(e.candidate).catch(() => { /* the other end is closed already */ });
  };
  a.onicecandidate = across(b);
  b.onicecandidate = across(a);
  let reading = true;
  let reads = 0;
  let arrived = false;
  const read = async (from: () => Promise<RTCStatsReport>) => {
    while (reading) {
      try {
        const report = await from();
        reads++;
        report.forEach((s) => { if (s.type === 'inbound-rtp' && s.packetsReceived > 0) arrived = true; });
      } catch { /* not every receiver has figures before its stream is there */ }
      await pause(0);
    }
  };
  try {
    for (const s of streams) a.addTrack(s.getVideoTracks()[0], s);
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription!);
    await b.setLocalDescription(await b.createAnswer());
    void read(() => b.getStats());
    for (const receiver of b.getReceivers()) void read(() => receiver.getStats());
    await a.setRemoteDescription(b.localDescription!);
    for (const end = Date.now() + WAIT_MS; !(arrived && b.connectionState === 'connected');) {
      if (signal.aborted) throw new Error('abgebrochen');
      if (Date.now() >= end) throw new Error(`die Leitung trug kein Bild (Zustand ${b.connectionState}, Wegsuche ${b.iceConnectionState}, ${reads} Messwerte gelesen)`);
      await pause(50);
    }
    reading = false;
    if (closeWhileReading) {
      await pause(FRESH_READ_MS);
      b.getStats().catch(() => { /* the line closes before the answer */ });
    }
    return reads;
  } finally {
    reading = false;
    b.close();
    a.close();
  }
}
