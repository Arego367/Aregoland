/**
 * 6847: a person without a camera (none there, or refused) starts a video call
 * and still gets the other side's picture; later changes of camera and screen
 * on that line leave no picture standing. Part of `calls.cameraless-caller`.
 *
 * Two calls of this page talk to each other. The camera's answer is stood in
 * for while one ask runs — refused for one side, a drawn picture for the other
 * — so it runs on every device; microphone, lines, renegotiation and decoding
 * are the real ones. A picture counts only when it is decoded AND changes, in
 * an element on the WHOLE stream, as the call window has it: with a silent
 * line's track first in the stream the window stays empty, however alive the
 * other one is (6847h).
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import CallOverlay from '@/app/components/CallOverlay';
import type { CallManager } from '@/app/lib/call-manager';
import type { CallSignal } from '@/app/lib/p2p-manager';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { loadFskLevel } from '@/app/lib/child-lock';
import { isLinuxWebKit } from '@/app/lib/frame-e2ee';
import { drawnPicture, type DrawnPicture } from '@/app/lib/testmode/drawn-picture';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import { endedLinesHeld, promptClearing } from '@/app/lib/close-line';

const WAIT_MS = 30_000;
const LOOK_MS = 250;

type Picture = () => MediaStream | null | undefined;

async function until(ok: () => boolean, signal: AbortSignal, ms = WAIT_MS): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end && !signal.aborted;) {
    if (ok()) return true;
    await new Promise((r) => setTimeout(r, LOOK_MS));
  }
  return ok();
}

/** While `ask` runs, a request with a camera gets `camera` beside the real microphone, or is refused under this name. */
export async function cameraIs<T>(camera: DrawnPicture | string, ask: () => Promise<T>): Promise<T> {
  const media = navigator.mediaDevices;
  const own = Object.getOwnPropertyDescriptor(media, 'getUserMedia');
  const real = media.getUserMedia.bind(media);
  Object.defineProperty(media, 'getUserMedia', {
    configurable: true,
    value: async (c: MediaStreamConstraints) => {
      if (!c.video) return real(c);
      if (typeof camera === 'string') throw new DOMException('test', camera);
      const stream = c.audio ? await real({ audio: c.audio }) : new MediaStream();
      stream.addTrack(camera.stream.getVideoTracks()[0]);
      return stream;
    },
  });
  try {
    return await ask();
  } finally {
    if (own) Object.defineProperty(media, 'getUserMedia', own);
    else delete (media as unknown as { getUserMedia?: unknown }).getUserMedia;
  }
}

/** The picture is decoded here and moves: three different colours of the drawn one. */
async function moves(picture: Picture, signal: AbortSignal): Promise<boolean> {
  const view = document.createElement('video');
  view.muted = true;
  view.playsInline = true;
  view.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(view);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const seen = new Set<string>();
  try {
    return await until(() => {
      const stream = picture();
      if (!stream?.getVideoTracks().some((t) => !t.muted) || !g) return false;
      if (view.srcObject !== stream) {
        seen.clear();
        view.srcObject = stream;
        void view.play().catch(() => {});
      }
      if (view.videoWidth > 2) {
        g.drawImage(view, 0, 0, 1, 1);
        seen.add(g.getImageData(0, 0, 1, 1).data.join());
      }
      return seen.size >= 3;
    }, signal);
  } finally {
    view.srcObject = null;
    view.remove();
  }
}

const stateOf = (picture: Picture) => picture()?.getVideoTracks().map((t) => `Spur ${t.readyState}${t.muted ? ', stumm' : ''}`).join(' + ') || 'keine Spur';

/**
 * 6896: the real 1:1 call window of the side with the camera; `says` waits until
 * its status line tells whether the other camera's picture arrives, or, for
 * `null`, until it says nothing: so while a screen is shared (6895). Gets the
 * pictures only — the sound would come out of this device beside its own microphone.
 */
function statusLine(m: CallManager, kind: string, signal: AbortSignal): { says: NonNullable<Pair['says']>; close: () => void } {
  // inert (6766): drawn unseen, it must not count as a call that covers the app.
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:0;top:0;width:320px;height:600px;opacity:0;pointer-events:none;z-index:-1', { inert: '' });
  let pictures: MediaStream | null = null;
  const draw = () => {
    const tracks = m.getRemoteStream()?.getVideoTracks() ?? [];
    const had = pictures?.getVideoTracks() ?? [];
    if (tracks.length !== had.length || tracks.some((t) => !had.includes(t))) pictures = tracks.length ? new MediaStream(tracks) : null;
    flushSync(() => root.render(createElement(CallOverlay, {
      callState: 'active', activeSince: m.getActiveSince(), callType: m.getCallType(), contactName: 'Test', contactAvatar: '',
      onAccept: () => {}, onReject: () => {}, onHangup: () => {},
      localStream: m.getLocalStream(), remoteStream: pictures, remoteScreenStream: m.getRemoteScreenStream(),
    })));
  };
  const shows = (key: string) => !!host.textContent?.includes(i18n.t(key));
  return {
    says: async (arrives, when) => {
      const lines = ['call.remoteVideoAlive', 'call.remoteVideoSilent'];
      const want = arrives == null ? null : lines[arrives ? 0 : 1];
      if (await until(() => { draw(); return lines.every((key) => shows(key) === (key === want)); }, signal)) return;
      const said = lines.filter(shows).map((key) => `„${i18n.t(key)}“`).join(' und ') || 'nichts';
      throw new Error(`${kind}, ${when}: die Statuszeile sagt ${said} statt ${want ? `„${i18n.t(want)}“` : 'nichts'}`);
    },
    close: done,
  };
}

/** What both kinds of call offer to the checks: `less` has no camera at the start, `more` has one. */
interface Pair {
  kind: string;
  less: CallManager | SpaceCallManager;
  more: CallManager | SpaceCallManager;
  /** The other side's camera and screen, as `less` and as `more` get them. */
  atLess: Picture;
  atMore: Picture;
  screenAtMore: Picture;
  running: () => boolean;
  /** 1:1 only: what `more`'s call window says about the picture (`null`: nothing); the house and group window has no such line. */
  says?: (arrives: boolean | null, when: string) => Promise<void>;
  /** 6889: how long the first picture took — a slow device and a broken line read the same without it. */
  firstPictureMs?: number;
}

/** 6889: where the picture stopped — frames sent, received and decoded at both ends (1:1 only; counts, no content). */
async function pathOf(p: Pair): Promise<string> {
  const first = p.firstPictureMs == null ? '' : `; erstes Bild nach ${(p.firstPictureMs / 1000).toFixed(1)} s`;
  if (!('videoReport' in p.less) || !('videoReport' in p.more)) return first;
  return `${first}; ohne Kamera begonnen: ${await p.less.videoReport()}; Gegenseite: ${await p.more.videoReport()}`;
}

async function see(p: Pair, when: string, who: string, picture: Picture, signal: AbortSignal): Promise<void> {
  if (!await moves(picture, signal)) throw new Error(`${p.kind}, ${when}: ${who} (${stateOf(picture)}${p.running() ? '' : ', der Anruf läuft nicht mehr'}${await pathOf(p)})`);
}

async function gone(p: Pair, when: string, who: string, picture: Picture, signal: AbortSignal): Promise<void> {
  if (!await until(() => (picture()?.getVideoTracks() ?? []).every((t) => t.muted || t.readyState === 'ended'), signal)) {
    throw new Error(`${p.kind}, ${when}: ${who} (${stateOf(picture)})`);
  }
}

/** Camera and screen change on the line the call began with; every picture comes and goes where it should. */
async function changeOnThatLine(p: Pair, pictures: DrawnPicture[], signal: AbortSignal): Promise<void> {
  const drawn = () => { const d = drawnPicture(); pictures.push(d); return d; };
  const turnOn = async (m: Pair['less'], who: string) => {
    if (!await cameraIs(drawn(), () => m.setCamera(true))) throw new Error(`${p.kind}: „Kamera an“ ging bei ${who} nicht`);
  };
  const turnOff = async (m: Pair['less'], who: string) => {
    if (!await m.setCamera(false)) throw new Error(`${p.kind}: „Kamera aus“ ging bei ${who} nicht`);
  };
  const shares = SpaceCallManager.screenShareAllowedAt(loadFskLevel());
  const share = async (when: string) => {
    if (!shares) return;
    const screen = drawn();
    await p.less.startScreenShare(async () => screen.stream);
    await see(p, when, 'der Bildschirm kommt nicht an', p.screenAtMore, signal);
    await see(p, when, 'das Bild der Gegenseite ist weg', p.atLess, signal);
  };
  const endShare = async (when: string) => {
    if (!shares) return;
    await p.less.stopScreenShare();
    if (!await until(() => !p.screenAtMore(), signal)) throw new Error(`${p.kind}, ${when}: der Bildschirm bleibt stehen (${stateOf(p.screenAtMore)})`);
    await see(p, when, 'das Bild der Gegenseite ist weg', p.atLess, signal);
  };
  /** The other side's camera may sit on the line our screen came to: it must go and come back all the same. */
  const otherOffAndOn = async (when: string) => {
    await turnOff(p.more, 'der Gegenseite');
    await gone(p, `${when}, nach „Kamera aus“ der Gegenseite`, 'ihr letztes Bild bleibt stehen', p.atLess, signal);
    await turnOn(p.more, 'der Gegenseite');
    await see(p, `${when}, nach erneutem „Kamera an“ der Gegenseite`, 'ihr Bild kommt nicht wieder', p.atLess, signal);
  };
  // 6847h: the whole share while this side has no camera.
  await p.says?.(false, 'ohne Kamera und ohne geteilten Bildschirm');
  await share('ohne Kamera geteilt');
  if (shares) await p.says?.(null, 'ohne Kamera geteilt');
  await otherOffAndOn('ohne Kamera');
  await endShare('ohne Kamera, nach „Teilen beenden“');
  await p.says?.(false, 'ohne Kamera, nach „Teilen beenden“');
  // Then with a camera turned on while sharing, off and on again around the end of the share.
  await share('zum zweiten Mal geteilt');
  await turnOn(p.less, 'dem, der ohne begann');
  await see(p, 'nach „Kamera an“', 'das Bild kommt drüben nicht an', p.atMore, signal);
  await p.says?.(shares ? null : true, shares ? 'mit Kamera geteilt' : 'nach „Kamera an“');
  await see(p, 'nach „Kamera an“', 'das Bild der Gegenseite ist weg', p.atLess, signal);
  await otherOffAndOn('mit Kamera');
  await turnOff(p.less, 'dem, der ohne begann');
  await gone(p, 'nach „Kamera aus“', 'das letzte Bild bleibt drüben stehen', p.atMore, signal);
  await endShare('mit Kamera, nach „Teilen beenden“');
  await turnOn(p.less, 'dem, der ohne begann');
  await see(p, 'nach erneutem „Kamera an“', 'das Bild kommt drüben nicht wieder', p.atMore, signal);
  await p.says?.(true, 'nach dem Teilen, mit Kamera');
  // 6797: waited for — with the Linux app a house line is built anew at every change and is away for that moment.
  if (!await until(p.running, signal)) throw new Error(`${p.kind}: der Anruf endete unterwegs`);
}

/**
 * 6946: both switch their camera within one round trip, so two offers cross;
 * after it both see each other. Neither end did for the rest of the call.
 * `slow` holds the offers and answers back. The one without a camera at the
 * start has none now, either never yet (its line then learns to send in the
 * crossing itself, which is what the house call broke on) or turned off here.
 */
async function bothAtOnce(p: Pair, slow: (ms: number) => void, pictures: DrawnPicture[], signal: AbortSignal): Promise<void> {
  const drawn = () => { const d = drawnPicture(); pictures.push(d); return d; };
  const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`${p.kind}: „${what}“ ging nicht, als beide zugleich umschalteten`); };
  const roundMs = 400;
  const settle = () => new Promise((r) => setTimeout(r, 6 * roundMs)); // all rounds are through: a last old picture counts for nothing
  if (p.less.getLocalStream()?.getVideoTracks().length) must(await p.less.setCamera(false), 'Kamera aus');
  await gone(p, 'vor dem gleichzeitigen Umschalten', 'das letzte Bild bleibt drüben stehen', p.atMore, signal);
  slow(roundMs);
  try {
    const [off, on] = await Promise.all([p.more.setCamera(false), cameraIs(drawn(), () => p.less.setCamera(true))]);
    must(off, 'Kamera aus');
    must(on, 'Kamera an');
    must(await cameraIs(drawn(), () => p.more.setCamera(true)), 'Kamera an'); // before the crossing is over
    await settle();
    await settle();
  } finally {
    slow(0);
  }
  const when = 'nachdem beide zugleich die Kamera umschalteten';
  await see(p, when, 'wer ohne begann, sieht die Gegenseite nicht', p.atLess, signal);
  await see(p, when, 'die Gegenseite sieht den nicht, der ohne begann', p.atMore, signal);
}

/**
 * 6946: the answer to `first`'s „Kamera aus“ gets lost, then `second` switches
 * too. `first` is the end whose offer wins a crossing: with its offer open for
 * good it ignored every later change of the other. Both cameras are on before.
 */
async function answerLost(p: Pair, first: Pair['less'], atFirst: Picture, lose: () => void, pictures: DrawnPicture[], signal: AbortSignal): Promise<void> {
  const second = first === p.less ? p.more : p.less;
  const when = 'nachdem eine Antwort verloren ging';
  const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`${p.kind}: „${what}“ ging nicht, ${when}`); };
  lose();
  must(await first.setCamera(false), 'Kamera aus');
  await new Promise((r) => setTimeout(r, 1000));
  must(await second.setCamera(false), 'Kamera aus');
  await gone(p, when, 'das letzte Bild des anderen bleibt stehen', atFirst, signal);
  for (const m of [first, second]) {
    const camera = drawnPicture();
    pictures.push(camera);
    must(await cameraIs(camera, () => m.setCamera(true)), 'Kamera an');
  }
  await see(p, when, 'wer ohne begann, sieht die Gegenseite nicht', p.atLess, signal);
  await see(p, when, 'die Gegenseite sieht den nicht, der ohne begann', p.atMore, signal);
}

/** 1:1: the caller's camera answers with `refusal`, the called side's is on. `change` goes on with `changeOnThatLine`. */
export async function checkCamerelessCaller(Call: typeof CallManager, refusal: string, change: boolean, signal: AbortSignal): Promise<void> {
  const a = new Call();
  const b = new Call();
  a.setDeviceIds('testlauf-a', 'testlauf-b');
  b.setDeviceIds('testlauf-b', 'testlauf-a');
  let sdpAfterMs = 0;
  let loseAnswerToA = false;
  const across = (to: CallManager, back: () => (s: CallSignal) => Promise<boolean>) => async (s: CallSignal) => {
    if (loseAnswerToA && to === a && s.action === 'answer') { loseAnswerToA = false; return true; }
    const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
    setTimeout(() => { void to.handleSignal(copy, back()); }, s.sdp ? sdpAfterMs : 0);
    return true;
  };
  const sendA: (s: CallSignal) => Promise<boolean> = across(b, () => sendB);
  const sendB: (s: CallSignal) => Promise<boolean> = across(a, () => sendA);
  const pictures = [drawnPicture()];
  const running = () => a.getState() === 'active' && b.getState() === 'active';
  const p: Pair = {
    kind: `Einzelanruf (${refusal})`, less: a, more: b, running,
    atLess: () => a.getRemoteStream(),
    atMore: () => b.getRemoteStream(),
    screenAtMore: () => b.getRemoteScreenStream(),
  };
  try {
    await cameraIs(refusal, () => a.startCall('video', sendA));
    if (!await until(() => b.getState() === 'incoming', signal)) throw new Error(`${p.kind}: es klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
    if (a.getLocalStream()?.getVideoTracks().length) throw new Error(`${p.kind}: der Anrufer hat doch eine Kamera`);
    await cameraIs(pictures[0], () => b.acceptCall());
    if (!await until(running, signal)) throw new Error(`${p.kind}: der Anruf kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
    const asked = Date.now();
    if (!await moves(p.atLess, signal)) {
      throw new Error(`${p.kind}: der Anrufer ohne Kamera sieht die Gegenseite nicht (${stateOf(p.atLess)}; A: ${await a.videoReport()}; B: ${await b.videoReport()})`);
    }
    p.firstPictureMs = Date.now() - asked;
    if (change) {
      const line = statusLine(b, p.kind, signal);
      p.says = line.says;
      try {
        await changeOnThatLine(p, pictures, signal);
        await bothAtOnce(p, (ms) => { sdpAfterMs = ms; }, pictures, signal);
        await answerLost(p, a, p.atLess, () => { loseAnswerToA = true; }, pictures, signal);
      } finally {
        line.close();
      }
    }
  } finally {
    try { a.hangup(); } catch { /* nothing runs */ }
    try { b.hangup(); } catch { /* nothing runs */ }
    await new Promise((r) => setTimeout(r, 300));
    a.destroy();
    b.destroy();
    pictures.forEach((d) => d.stop());
  }
}

/** House and group call (one engine): the one without a camera starts it, or joins the other. */
export async function checkCamerelessInHouse(starts: boolean, signal: AbortSignal): Promise<void> {
  const wire = new HouseCallWire(`testlauf-${crypto.randomUUID()}`);
  const errors: string[] = [];
  const engine = () => new SpaceCallManager({
    onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
    onError: (e) => { errors.push(e.code); },
    onModeratorsChange: () => {}, onKicked: () => {}, onMutedByModerator: () => {}, onScreenShareChange: () => {},
  }, wire.open);
  const [idLess, idMore] = ['testlauf-a', 'testlauf-b'];
  const less = engine();
  const more = engine();
  const pictures = [drawnPicture()];
  const seen = (m: SpaceCallManager, id: string) => m.getParticipants().find((x) => x.deviceId === id);
  const running = () => less.isPeerConnected(idMore) && more.isPeerConnected(idLess);
  const p: Pair = {
    kind: starts ? 'Haus-Anruf, ohne Kamera begonnen' : 'Haus-Anruf, ohne Kamera beigetreten', less, more, running,
    atLess: () => seen(less, idMore)?.stream,
    atMore: () => seen(more, idLess)?.stream,
    screenAtMore: () => seen(more, idLess)?.screenStream,
  };
  const join = async (m: SpaceCallManager, id: string, camera: DrawnPicture | string) => {
    await cameraIs(camera, async () => {
      void m.join(wire.spaceId, id, 'video', wire.e2ee(id));
      if (!await until(() => m.getState() === 'active', signal)) throw new Error(`${p.kind}: ${id} kam nicht in den Anruf (${m.getState()} ${errors.join(', ')})`);
    });
  };
  try {
    if (starts) await join(less, idLess, 'NotAllowedError');
    await join(more, idMore, pictures[0]);
    if (!starts) await join(less, idLess, 'NotAllowedError');
    if (!await until(running, signal)) throw new Error(`${p.kind}: die Leitung stand nicht (${less.peerLineState(idMore)}, ${more.peerLineState(idLess)} ${errors.join(', ')})`);
    const asked = Date.now();
    await see(p, 'von Anfang an', 'wer ohne Kamera dabei ist, sieht die Gegenseite nicht', p.atLess, signal);
    p.firstPictureMs = Date.now() - asked;
    // Not in the Linux app: no change offers there, each change builds the line anew (6800), and the many
    // lines of this step ran its page out of open files (measured on WebKitGTK 2.52.6: the page ended).
    const crosses = !isLinuxWebKit(navigator.userAgent);
    const cross = () => bothAtOnce(p, (ms) => { wire.sdpAfterMs = ms; }, pictures, signal);
    if (crosses && !starts) {
      await cross();
      if (!await less.setCamera(false)) throw new Error(`${p.kind}: „Kamera aus“ ging nach dem gleichzeitigen Umschalten nicht`);
    }
    await changeOnThatLine(p, pictures, signal);
    // 6889: off and on again before the other end's answer is here — the picture stayed away for good.
    wire.sdpAfterMs = 400;
    const again = drawnPicture();
    pictures.push(again);
    if (!await more.setCamera(false)) throw new Error(`${p.kind}: „Kamera aus“ ging bei der Gegenseite nicht`);
    if (!await cameraIs(again, () => more.setCamera(true))) throw new Error(`${p.kind}: „Kamera an“ ging bei der Gegenseite nicht`);
    await new Promise((r) => setTimeout(r, 6 * wire.sdpAfterMs)); // both rounds are through: a last old picture counts for nothing
    await see(p, 'nach schnellem „Kamera aus“ und „an“ der Gegenseite', 'ihr Bild kommt nicht wieder', p.atLess, signal);
    if (crosses && starts) {
      wire.sdpAfterMs = 0;
      await cross();
      await answerLost(p, more, p.atMore, () => { wire.loseAnswerTo = idMore; }, pictures, signal);
    }
  } finally {
    for (const m of [more, less]) {
      if (m.getState() !== 'idle') await m.leave().catch(() => {});
      m.destroy();
    }
    pictures.forEach((d) => d.stop());
  }
}

/** How long the Linux app may take to let go of ended lines: longer than any look at a line still waits. */
const LET_GO_MS = 60_000;

/**
 * 6824: the Linux app lets go of the lines of these calls. Before, each stayed
 * with its sockets, threads and memory until the app ended. One may still be
 * held: the engine finds what it no longer needs by looking, not by counting.
 */
export async function checkLinesLetGo(since: number, signal: AbortSignal): Promise<void> {
  const until = Date.now() + LET_GO_MS;
  let held = endedLinesHeld(since);
  while (held > 1 && Date.now() < until && !signal.aborted) {
    promptClearing();
    await new Promise((r) => setTimeout(r, 7_000));
    held = endedLinesHeld(since);
  }
  if (held > 1) throw new Error(`${held} beendete Leitungen hält die App ${LET_GO_MS / 1000} s nach den Anrufen noch fest`);
}
