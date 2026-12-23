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

/** 6802: the pictures that arrived: their packets, and how many were decoded (a sealed one that does not open is never decoded). */
export function countPictures(report: RTCStatsReport | null): { packets: number; decoded: number } {
  let packets = 0;
  let decoded = 0;
  for (const s of statsOf(report)) {
    if (s.type !== 'inbound-rtp' || (s.kind ?? s.mediaType) !== 'video') continue;
    packets += Number(s.packetsReceived ?? 0);
    decoded += Number(s.framesDecoded ?? 0);
  }
  return { packets, decoded };
}

/** 6802: so many decoded pictures count as „the camera arrives". */
export const PICTURES_ENOUGH = 3;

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
 * 5661an: does the SFU's end of the line stand on the node's machine? null =
 * yes, else what was read (kinds only, no address). The machine has an IPv6
 * address too: the SFU announces both, the browser prefers IPv6, and the
 * node's TURN address names only the IPv4 one. All announced addresses belong
 * to the one SFU, so its own (`host`) address counts when the node's is among them.
 */
export function notOnNode(report: RTCStatsReport | null, nodeHosts: readonly string[]): string | null {
  const ends = chosenEnds(report);
  if (!ends) return 'keine Leitung gewählt';
  if (ends.local.type === 'relay' && ends.local.address && !nodeHosts.includes(ends.local.address)) return 'über ein fremdes Relais';
  const { type, address } = ends.remote;
  if (nodeHosts.includes(address)) return null;
  const announced = statsOf(report).filter((s) => s.type === 'remote-candidate')
    .map((s) => String(s.address ?? s.ip ?? '').toLowerCase());
  const named = announced.some((a) => nodeHosts.includes(a));
  if (type === 'host' && named) return null;
  const family = !address ? 'ohne Adresse' : address.includes(':') ? 'IPv6' : 'IPv4';
  return `Gegenstelle ${type}, ${family}; der Video-Server nennt die Adresse des Knotens ${named ? 'auch' : 'nicht'} (${announced.length} genannt)`;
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
