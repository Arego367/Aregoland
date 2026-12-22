/**
 * 5661d — the media half of `house.node-call` (card 6.73 „A house call over
 * the house's node, measured"): what a device reads of the sound that runs
 * over the node's own TURN and its own SFU. Statistics only, nothing is kept.
 */

type Stat = Record<string, unknown> & { id: string; type: string };

const statsOf = (report: RTCStatsReport | null): Stat[] => {
  const all: Stat[] = [];
  report?.forEach((s) => all.push(s as Stat));
  return all;
};

/** The hosts the node's TURN addresses name (`turn:host:port?…`) — the node's own machine. */
export function relayHosts(iceServers: readonly RTCIceServer[]): string[] {
  const hosts = iceServers.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]))
    .map((u) => /^turns?:(\[[^\]]+\]|[^:?]+)/i.exec(u)?.[1]?.replace(/^\[|\]$/g, '').toLowerCase())
    .filter((h): h is string => !!h);
  return [...new Set(hosts)];
}

/** The sound that arrived: its packets, and the samples decoded from it (not filled in for missing ones). */
export function countSound(report: RTCStatsReport | null): { packets: number; decoded: number } {
  let packets = 0;
  let decoded = 0;
  for (const s of statsOf(report)) {
    if (s.type !== 'inbound-rtp' || (s.kind ?? s.mediaType) !== 'audio') continue;
    packets += Number(s.packetsReceived ?? 0);
    decoded += Number(s.totalSamplesReceived ?? 0) - Number(s.concealedSamples ?? 0);
  }
  return { packets, decoded };
}

/** The two ends of the pair the line runs over, or null while none is chosen. */
export function chosenEnds(report: RTCStatsReport | null): { local: { type: string; address: string }; remote: { type: string; address: string } } | null {
  const all = statsOf(report);
  const chosen = all.find((s) => s.type === 'transport' && s.selectedCandidatePairId)?.selectedCandidatePairId;
  const pair = all.find((s) => s.type === 'candidate-pair' && (chosen ? s.id === chosen : s.selected === true));
  if (!pair) return null;
  const end = (id: unknown) => {
    const c = all.find((s) => s.id === id);
    return { type: String(c?.candidateType ?? '?'), address: String(c?.address ?? c?.ip ?? '').toLowerCase() };
  };
  return { local: end(pair.localCandidateId), remote: end(pair.remoteCandidateId) };
}

/**
 * This device's own microphone from one line to another, both allowed only
 * the node's relay: what arrives has gone through the node's TURN. Resolves
 * with what the receiving end read; the caller judges it.
 */
export async function soundOverRelay(
  iceServers: RTCIceServer[], track: MediaStreamTrack, waitMs: number, signal: AbortSignal,
): Promise<{ packets: number; ends: ReturnType<typeof chosenEnds>; ice: string }> {
  const config: RTCConfiguration = { iceServers, iceTransportPolicy: 'relay' };
  const from = new RTCPeerConnection(config);
  const to = new RTCPeerConnection(config);
  try {
    // Candidates wait until the other end has its description.
    const early = new Map<RTCPeerConnection, RTCIceCandidate[]>([[from, []], [to, []]]);
    const give = (target: RTCPeerConnection, c: RTCIceCandidate) => {
      if (target.remoteDescription) void target.addIceCandidate(c).catch(() => {});
      else early.get(target)!.push(c);
    };
    const described = async (pc: RTCPeerConnection, d: RTCSessionDescriptionInit) => {
      await pc.setRemoteDescription(d);
      for (const c of early.get(pc)!.splice(0)) void pc.addIceCandidate(c).catch(() => {});
    };
    from.onicecandidate = (e) => { if (e.candidate) give(to, e.candidate); };
    to.onicecandidate = (e) => { if (e.candidate) give(from, e.candidate); };
    from.addTrack(track);
    const offer = await from.createOffer();
    await from.setLocalDescription(offer);
    await described(to, offer);
    const answer = await to.createAnswer();
    await to.setLocalDescription(answer);
    await described(from, answer);
    const until = Date.now() + waitMs;
    let packets = 0;
    let ends: ReturnType<typeof chosenEnds> = null;
    while ((packets < 20 || !ends) && Date.now() < until && !signal.aborted) {
      await new Promise((r) => setTimeout(r, 500));
      const report = await to.getStats();
      packets = countSound(report).packets;
      ends = chosenEnds(report);
    }
    return { packets, ends, ice: to.iceConnectionState };
  } finally {
    from.close();
    to.close();
  }
}
