/**
 * 5661c — the member's half of `house.node-call` (card 6.73 „A house call
 * over the house's node, measured"): runs inside the partner half
 * (partner-half.ts) on every test device and answers only the founder of the
 * standing Testhaus this device is a member of.
 *
 *   `[Testlauf] house.node-call-join <nonce>` from the Testhaus' founder →
 *   this device waits until its own round is free, joins the Testhaus' call
 *   on its own call engine (`SpaceCallManager`, as `house.node-call` does on
 *   the founder) and reads ON ITS HOUSE LINE that the node seats it
 *   (`space_call_joined`) and hands it the founder's call signals — at least
 *   one `space_call_sdp` and one `space_call_ice` from the founder, for this
 *   device. Then the receipt `<nonce>`; anything else is said as
 *   `[Testlauf-Spur] <nonce> <why>` and the call is left.
 *   `[Testlauf] house.node-call-leave <nonce>` from the same founder → this
 *   device hangs up (the founder reads its `space_call_participant_left`
 *   from the node), then the receipt `<nonce>`. Without it the call is left
 *   after {@link NODE_CALL_HOLD_MS}.
 *
 *   `[Testlauf] house.node-call-third <nonce>` (6784) → the call already
 *   holds two and this device joins it as the third person WITHOUT a call cap
 *   ticket. The node refuses it on the house line (`call_full`, cap 2: it
 *   stays fail-closed), and since 5530ac nobody else seats it: the call ends
 *   here with that word. The founder then sends the ordinary
 *   `house.node-call-join`: this device joins anew, fetches its ticket on the
 *   way, and now the node seats it as the third.
 *   `[Testlauf] house.node-call-sfu <nonce>` (5661d) → the same join, but this
 *   call moves to the node's SFU above one participant: the receipt says this
 *   device is on the SFU and the founder's sound arrives here over it; its own
 *   microphone, off before the move, is still off after it (6831) and only
 *   then switched on, so that the founder hears it.
 *   `[Testlauf] house.node-call-picture <nonce>` (6802) → in that same call
 *   this device turns a drawn camera on; the receipt says the founder's
 *   camera arrives here over the SFU and is decoded.
 *   `[Testlauf] house.node-call-mic <nonce>` (6873) → in that same call this
 *   device's microphone is on, here and at the SFU; the founder asks again
 *   after it has muted this device, which then switches it on itself. The first
 *   time (6831) the microphone is then lost twice over the SFU: once it cannot
 *   be fetched again — the call says so and does not take it for switched off,
 *   a tap brings it back — and once it comes back by itself, unmuted.
 *
 * While it holds the call it answers other partners' calls „busy"
 * (`holdForHouseCall`). Only the Testhaus is ever touched; nothing is sent
 * into it but the call itself.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { houseCallE2EE } from '@/app/lib/testmode/house-call-e2ee';
import { loadSpaces, memberHasDevice, type Space } from '@/app/lib/spaces-domain';
import { isSpaceDead } from '@/app/lib/space-death';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { houseLineOpen, onHouseLineFrame } from '@/app/lib/house-line';
import { onHouseCallFrame } from '@/app/lib/house-call-line';
import { withholdCallCapTicket } from '@/app/lib/call-cap-ticket';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { countPictures, countSound, PICTURES_ENOUGH } from '@/app/lib/testmode/node-call-media';
import { drawnPicture, type DrawnPicture } from '@/app/lib/testmode/drawn-picture';
import type { MicLoss } from '@/app/lib/call-mic';
import { testCallsSilent } from '@/app/lib/test-app';
import { getLineProof } from '@/app/auth/ownership-proof';

export const NODE_CALL_JOIN_SCENARIO = 'house.node-call-join';
export const NODE_CALL_LEAVE_SCENARIO = 'house.node-call-leave';
export const NODE_CALL_THIRD_SCENARIO = 'house.node-call-third';
export const NODE_CALL_SFU_SCENARIO = 'house.node-call-sfu';
export const NODE_CALL_PICTURE_SCENARIO = 'house.node-call-picture';
export const NODE_CALL_MIC_SCENARIO = 'house.node-call-mic';
/** How long the member waits for its own round to end before it joins. */
export const NODE_CALL_FREE_WAIT_MS = 4 * 60_000;
/** How long the node's seat and the founder's signals may take, each. */
export const NODE_CALL_SIGNAL_WAIT_MS = 60_000;
/** How long the member holds the call without the founder's leave. */
export const NODE_CALL_HOLD_MS = 12 * 60_000;

/** The standing Testhaus of `founderId` on this device (as catalog.ts `standingTesthaus`). */
function testhausOf(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.founderId === founderId && s.name === 'Testhaus' && !isSpaceDead(s.id));
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/** The call held for a founder: its end, called by the leave text or the hold's time. */
let held: { peer: string; mgr: SpaceCallManager; camera: DrawnPicture | null; loss: MicLoss | null; /** 6913: a loss was reported since this was cleared. */ lossSeen: boolean; micAsked: boolean; end: () => Promise<void> } | null = null;

/**
 * `house.node-call-join` from `peer`: join its Testhaus' call over the node and
 * read its signals (`sfu`: its sound over the node's SFU; `third`: without a
 * ticket, refused by the node).
 */
export async function nodeCallJoin(peer: string, nonce: string, how: 'signals' | 'sfu' | 'third' = 'signals'): Promise<void> {
  const sfu = how === 'sfu';
  const third = how === 'third';
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const { identity, calls } = getTestBridge();
  const sp = testhausOf(peer);
  if (!sp || !sp.members.some((m) => memberHasDevice(m, identity.deviceId))) return say('dieses Gerät ist kein Mitglied im Testhaus dieses Gründers');
  if (idHex(hausIdentity(sp.id)?.deviceId) !== idHex(identity.deviceId)) return say('die Hausleitung des Testhauses spricht hier nicht als dieses Gerät');
  if (!houseLineOpen(sp.id)) return say('die Hausleitung dieses Geräts zum Knoten steht nicht offen');
  if (held) await held.end();
  holdForHouseCall(Date.now() + NODE_CALL_FREE_WAIT_MS + NODE_CALL_HOLD_MS);
  const giveUp = Date.now() + NODE_CALL_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall()) {
    if (Date.now() > giveUp) {
      holdForHouseCall(null);
      return say(`das Gerät wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : 'ein eigenes Szenario läuft'})`);
    }
    await pause(2_000);
  }
  let sdp = 0;
  let ice = 0;
  let seated = false;
  let refused: string | null = null;
  const errors: string[] = [];
  const offSignals = onHouseCallFrame(sp.id, identity.deviceId, (f) => {
    if (idHex(f.fromId) !== idHex(peer)) return;
    if (f.type === 'space_call_sdp') sdp++;
    if (f.type === 'space_call_ice') ice++;
  });
  const offJoined = onHouseLineFrame((s, f) => {
    if (s === sp.id && f.type === 'space_call_joined' && f.spaceId === sp.id) seated = true;
    if (s === sp.id && f.type === 'space_call_error' && f.spaceId === sp.id) refused = `${String(f.error)} ${String(f.cap ?? '')}`.trim();
  });
  const mgr = new SpaceCallManager({
    onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
    onError: (e) => { errors.push(e.code); },
    onModeratorsChange: () => {},
    onKicked: () => { errors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
    onMicLoss: (loss) => {
      if (held?.mgr !== mgr) return;
      held.loss = loss;
      if (loss) held.lossSeen = true;
    },
  });
  // 6831: `nodeCallMic` ends the microphone by hand; set before the call listens to it.
  const unhear = sfu ? (await import('@/app/lib/testmode/own-trouble-check')).hearMadeEvents() : () => {};
  if (sfu) mgr.setSfuAbove(1);
  const giveTicket = third ? withholdCallCapTicket(identity.deviceId) : () => {};
  // A test device's microphone is off from the start (5144).
  const offBefore = testCallsSilent();
  let ended = false;
  const end = async () => {
    if (ended) return;
    ended = true;
    if (held?.end === end) {
      held.camera?.stop();
      held = null;
    }
    offSignals();
    offJoined();
    unhear();
    giveTicket();
    try { if (mgr.getState() !== 'idle') await mgr.leave(); } catch { /* gone */ }
    mgr.destroy();
    holdForHouseCall(null);
  };
  held = { peer, mgr, camera: null, loss: null, lossSeen: false, micAsked: false, end };
  try {
    void mgr.join(sp.id, identity.deviceId, 'audio', houseCallE2EE(sp.id, identity.deviceId),
      (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
    const until = Date.now() + NODE_CALL_SIGNAL_WAIT_MS;
    while (!(third ? refused && mgr.getState() === 'idle' : seated && mgr.getState() === 'active') && (third || !errors.length) && Date.now() < until) await pause(500);
    if (third) {
      if (seated) throw new Error('der Knoten setzte die dritte Person ohne Deckel-Schein in den Anruf');
      if (!refused) throw new Error('der Knoten sagte zur dritten Person ohne Deckel-Schein nichts');
      if (refused !== 'call_full 2') throw new Error(`der Knoten lehnte die dritte Person ab mit „${refused}“`);
      if (mgr.getState() !== 'idle' || errors.join() !== 'call_full') throw new Error(`nach dem Nein des Knotens steht der Anruf hier auf „${mgr.getState()}“ (gemeldet: ${errors.join(', ') || 'nichts'})`);
      await end();
      return sendText(peer, receiptText(nonce)).then(() => {});
    }
    if (errors.length) throw new Error(`der Haus-Anruf meldete ${errors.join(', ')}`);
    if (!third && !seated) throw new Error(`der Knoten setzte dieses Gerät nicht in den Anruf (kein space_call_joined auf der Hausleitung, Zustand ${mgr.getState()})`);
    if (mgr.getState() !== 'active') throw new Error(`der Haus-Anruf kam nicht zustande (Zustand ${mgr.getState()})`);
    const signalsUntil = Date.now() + NODE_CALL_SIGNAL_WAIT_MS;
    if (sfu) {
      let packets = 0;
      while (packets === 0 && !errors.length && !ended && Date.now() < signalsUntil) {
        await pause(500);
        packets = countSound(await mgr.sfuSoundStats(peer)).packets;
      }
      const way = mgr.sfuWay();
      if (errors.length) throw new Error(`der Haus-Anruf meldete ${errors.join(', ')}`);
      if (way.mode !== 'sfu') throw new Error(`der Anruf ging hier nicht auf den Video-Server des Knotens (${way.error ?? (way.available ? 'kein Wechsel' : 'der Knoten bietet keinen an')}, ${way.tries} Versuche, ${way.failed} gescheitert)`);
      if (packets === 0) throw new Error(`über den Video-Server des Knotens kam hier kein Ton des Gründers an (${NODE_CALL_SIGNAL_WAIT_MS / 1000} s gewartet)`);
      // 6831: LiveKit switched a microphone on that was off when it was handed over.
      // The founder's sound may be here before the own microphone is out there.
      while (mgr.sfuMicMuted() === null && !ended && Date.now() < signalsUntil) await pause(100);
      if (offBefore && (mgr.isMicEnabled() || mgr.sfuMicMuted() !== true)) throw new Error(`das Mikrofon war stumm und ist nach dem Wechsel auf den Video-Server hier ${mgr.isMicEnabled() ? 'an' : 'aus'}, dort ${mgr.sfuMicMuted() ? 'stumm' : 'nicht stumm'}`);
      if (!mgr.isMicEnabled()) mgr.toggleMic();
    }
    while (how === 'signals' && (sdp === 0 || ice === 0) && Date.now() < signalsUntil && !ended) await pause(500);
    if (how === 'signals' && (sdp === 0 || ice === 0)) throw new Error(`über den Knoten kamen vom Gründer ${sdp} SDP und ${ice} ICE (${NODE_CALL_SIGNAL_WAIT_MS / 1000} s gewartet)`);
  } catch (err) {
    await end();
    return say(err instanceof Error ? err.message : String(err));
  }
  await sendText(peer, receiptText(nonce));
  // The founder's leave text ends it; else the hold's time.
  setTimeout(() => { void end(); }, NODE_CALL_HOLD_MS);
}

/** 6802: the drawn camera into a running call — `setCamera` takes a live picture already in the call's stream as it is. */
export async function drawnCameraOn(mgr: SpaceCallManager): Promise<DrawnPicture | null> {
  const stream = mgr.getLocalStream();
  if (!stream) return null;
  const camera = drawnPicture();
  stream.addTrack(camera.stream.getVideoTracks()[0]);
  if (await mgr.setCamera(true)) return camera;
  camera.stop();
  return null;
}

/** `house.node-call-picture` from `peer`: a camera of ours into the call held for it, and its camera decoded here. */
export async function nodeCallPicture(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const call = held;
  if (!call || call.peer !== peer) return say('dieses Gerät hält keinen Anruf dieses Gründers');
  call.camera ??= await drawnCameraOn(call.mgr);
  if (!call.camera) return say(`die Kamera ging im Anruf nicht an (Zustand ${call.mgr.getState()})`);
  if (held !== call) {
    call.camera.stop();
    return say('der Anruf endete vor der Kamera');
  }
  let got = { packets: 0, decoded: 0 };
  const until = Date.now() + NODE_CALL_SIGNAL_WAIT_MS;
  while (got.decoded < PICTURES_ENOUGH && held === call && Date.now() < until) {
    await pause(500);
    got = countPictures(await call.mgr.sfuPictureStats(peer));
  }
  if (got.decoded < PICTURES_ENOUGH) return say(`von der Kamera des Gründers kamen hier über den Video-Server ${got.packets} Pakete an, ${got.decoded} Bilder lesbar (${NODE_CALL_SIGNAL_WAIT_MS / 1000} s gewartet)`);
  // 7089: the own camera has to leave too — the founder alone cannot say why it did not.
  let own = await call.mgr.sfuOwnCamera();
  while (!own?.sent && held === call && Date.now() < until) {
    await pause(500);
    own = await call.mgr.sfuOwnCamera();
  }
  if (!own?.sent) return say(`die eigene Kamera ging hier nicht hinaus (${own?.state ?? `kein Video-Server, ${call.mgr.getMode()}`})`);
  await sendText(peer, receiptText(nonce));
}

/**
 * `house.node-call-mic` from `peer`: the microphone on, here and at the
 * SFU. Asked twice: it is on since the move, the founder mutes it in between,
 * and then the own button switches it on again.
 */
export async function nodeCallMic(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const call = held;
  if (!call || call.peer !== peer) return say('dieses Gerät hält keinen Anruf dieses Gründers');
  const { mgr } = call;
  const first = !call.micAsked;
  call.micAsked = true;
  if (!first && mgr.isMicEnabled()) return say('das Mikrofon ist hier an, es sollte aus sein');
  if (!mgr.isMicEnabled()) mgr.toggleMic();
  const until = Date.now() + NODE_CALL_SIGNAL_WAIT_MS;
  const on = () => mgr.isMicEnabled() && mgr.sfuMicMuted() === false;
  while (!on() && held === call && Date.now() < until) await pause(100);
  if (!on()) return say(`nach dem Einschalten ist das Mikrofon hier ${mgr.isMicEnabled() ? 'an' : 'aus'}, auf dem Video-Server ${mgr.sfuMicMuted() ? 'stumm' : 'nicht stumm'}`);
  // A hidden page may lose its microphone by rule: nothing to see there.
  if (first && document.visibilityState === 'visible') {
    const why = await micLostOverSfu(call, on, () => held === call && Date.now() < until);
    if (why) return say(why);
  }
  await sendText(peer, receiptText(nonce));
}

/** 6831: the microphone of a call over the SFU lost twice (LiveKit mutes it as it ends). What went wrong, or null. */
async function micLostOverSfu(call: NonNullable<typeof held>, on: () => boolean, going: () => boolean): Promise<string | null> {
  const { mgr } = call;
  const { standIn, endByHand } = await import('@/app/lib/testmode/own-trouble-check');
  const mic = () => mgr.getLocalStream()?.getAudioTracks()[0];
  const till = async (ok: () => boolean) => { while (!ok() && going()) await pause(100); return ok(); };
  const back = () => call.loss === null && mic()?.readyState === 'live' && on();
  const now = () => `hier ${mgr.isMicEnabled() ? 'an' : 'aus'}, auf dem Video-Server ${mgr.sfuMicMuted() ? 'stumm' : 'nicht stumm'}, gemeldet ${call.loss ?? 'nichts'}`;
  const lose = () => { const track = mic(); if (track) endByHand(track); };
  const answers: { mic: string | null; camera: string | null } = { mic: 'NotFoundError', camera: null };
  const giveBack = standIn(answers);
  try {
    lose();
    if (!await till(() => call.loss === 'missing')) return `das verlorene Mikrofon wurde nicht gemeldet (${now()})`;
    if (!mgr.isMicEnabled()) return 'das verlorene Mikrofon gilt hier als selbst stumm geschaltet, der Satz im Anruf fehlt damit';
    answers.mic = null;
    mgr.toggleMic();
    if (!await till(back)) return `mit einem Tipp kam das verlorene Mikrofon nicht zurück (${now()})`;
    // 6913: a fresh microphone may be there within milliseconds, between two
    // looks — so what counts is that the loss was reported, not that it still stands.
    call.lossSeen = false;
    lose();
    if (!await till(() => call.lossSeen)) return `der zweite Verlust des Mikrofons wurde nicht bemerkt (${now()})`;
    if (!await till(back)) return `das verlorene Mikrofon kam nicht von selbst wieder an (${now()})`;
    return null;
  } finally {
    giveBack();
  }
}

/** `house.node-call-leave` from `peer`: hang up the call held for it, then the receipt. */
export async function nodeCallLeave(peer: string, nonce: string): Promise<void> {
  if (held && held.peer === peer) await held.end();
  await sendText(peer, receiptText(nonce));
}
