/**
 * 6764: a house call between calls of ONE page (`calls.mid-call-media`). The
 * wire stands in for the server's call line: it seats each call, names it to
 * the others and carries their sealed SDP and ICE and the
 * moderator's mute (6873) — nothing else. The calls,
 * their mesh lines, the renegotiation and the frame encryption are the real ones.
 */
import type { SpaceCallE2EE } from '@/app/lib/space-call-manager';

type Frame = Record<string, unknown> & { type?: string };

export class HouseCallWire {
  private seats = new Map<string, WireSocket>();
  private keys = new Map<string, Uint8Array>();
  /** 6818: no address of one call reaches another, so no line finds a way (`calls.unreachable`). */
  noWay = false;
  /** 6889: every offer and answer takes this long, in order, so a second change comes while the first is still unanswered. */
  sdpAfterMs = 0;
  /** 6946: the next answer to this device id gets lost. */
  loseAnswerTo: string | null = null;
  /** 5686: every join is refused with this word. */
  refuse: string | null = null;
  constructor(readonly spaceId: string) {}

  /** The line of one call, as `SpaceCallManager` opens it. */
  open = (): WebSocket => new WireSocket(this) as unknown as WebSocket;

  /** Each call seals under a key of its own, known to the others. */
  e2ee(deviceId: string): SpaceCallE2EE {
    this.keys.set(deviceId, crypto.getRandomValues(new Uint8Array(32)));
    const keyOf = async (id: string) => this.keys.get(id)?.slice() ?? null;
    return {
      loadOwnKey: () => keyOf(deviceId),
      loadPeerKey: keyOf,
      distribute: async () => {},
      rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };
  }

  take(from: WireSocket, f: Frame): void {
    const { spaceId } = this;
    if (f.type === 'ping') return from.give({ type: 'pong' });
    if (f.type === 'auth') { from.deviceId = String(f.deviceId); return from.give({ type: 'auth_ok' }); }
    if (f.type === 'join') {
      if (this.refuse) return from.give({ type: 'space_call_error', spaceId, error: this.refuse });
      this.seats.set(from.deviceId, from);
      const ids = [...this.seats.keys()];
      const roster = { moderatorIds: [ids[0]], guestIds: [], mode: 'mesh' };
      from.give({ type: 'space_call_joined', spaceId, participants: ids, moderatorId: ids[0], startTime: Date.now(), sfuAvailable: false, sfuThreshold: null, sfuUrl: null, ...roster });
      for (const [id, s] of this.seats) if (id !== from.deviceId) s.give({ type: 'space_call_participant_joined', spaceId, deviceId: from.deviceId, participantCount: ids.length, ...roster });
      return;
    }
    if (f.type === 'space_call_sdp' || f.type === 'space_call_ice') {
      if (this.noWay && f.type === 'space_call_ice') return;
      if (this.loseAnswerTo === f.targetId && f.type === 'space_call_sdp' && f.sdpType === 'answer') {
        this.loseAnswerTo = null;
        return;
      }
      const hand = () => this.seats.get(String(f.targetId))?.give({ ...f, fromId: from.deviceId });
      if (this.sdpAfterMs && f.type === 'space_call_sdp') setTimeout(hand, this.sdpAfterMs);
      else hand();
      return;
    }
    if (f.type === 'space_call_mute_remote') { // 6873: from the moderator, the first one seated
      if (from.deviceId !== [...this.seats.keys()][0]) return;
      this.seats.get(String(f.targetId))?.give({ type: 'space_call_muted_by_moderator', spaceId, targetId: f.targetId, moderatorId: from.deviceId, track: f.track });
      return;
    }
    if (f.type === 'space_call_leave') this.gone(from);
  }

  /** 7007: the server's line of these calls drops under them, as when a network blips (several at once: the server started anew). Each comes back by itself. */
  dropLines(deviceIds: string[]): void {
    const dropped = deviceIds.map((id) => this.seats.get(id)).filter((s): s is WireSocket => !!s);
    for (const s of dropped) this.seats.delete(s.deviceId);
    for (const s of dropped) {
      for (const left of this.seats.values()) left.give({ type: 'space_call_participant_left', spaceId: this.spaceId, deviceId: s.deviceId, participantCount: this.seats.size, reason: 'disconnected' });
      s.drop();
    }
  }
  /** 5686: one frame to one call, as the house's node says it. */
  tell(deviceId: string, type: string): void { this.seats.get(deviceId)?.give({ type, spaceId: this.spaceId }); }
  seated(deviceId: string): boolean { return this.seats.has(deviceId); }

  gone(from: WireSocket): void {
    if (this.seats.get(from.deviceId) !== from) return;
    this.seats.delete(from.deviceId);
    for (const s of this.seats.values()) s.give({ type: 'space_call_participant_left', spaceId: this.spaceId, deviceId: from.deviceId, participantCount: this.seats.size });
  }
}

/** The part of a WebSocket the call engine uses. */
class WireSocket {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  deviceId = '';
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;

  constructor(private readonly wire: HouseCallWire) {
    setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } }, 0);
  }
  send(text: string): void { if (this.readyState === 1) this.wire.take(this, JSON.parse(text) as Frame); }
  /** Later, never in the sender's own breath — as over a line. */
  give(f: Frame): void {
    const data = JSON.stringify(f);
    setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data }); }, 0);
  }
  drop(): void {
    this.readyState = 3;
    setTimeout(() => this.onclose?.({ code: 1006, reason: '' }), 0);
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.wire.gone(this);
    setTimeout(() => this.onclose?.({ code: 1000, reason: '' }), 0);
  }
}
