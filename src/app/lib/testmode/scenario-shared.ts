/**
 * What more than one scenario uses (card 0.130). A helper only one scenario
 * needs stands in that scenario's own file (`scenario/<id>.ts`), so that a
 * new scenario changes no file another one changes (7171).
 */

import { scenarioOf, type Scenario, type ScenarioContext, type ScenarioTexts } from '@/app/lib/testmode/scenarios';
import { apiUrl, signalingWsUrl } from '@/app/lib/server-base';
import { getTestBridge, type TestCalls } from '@/app/lib/testmode/app-bridge';
import { isAccountUnverified } from '@/app/lib/child-lock';
import { loadCallLog } from '@/app/lib/calls';
import { CHAT_CALL_PIECE_WAIT_MS, chunkPhase } from '@/app/lib/chunk-phase';
import { callDiagnosticsTrail, callKeyLinesSince, iceTallySince, isCallDiagnosticsEnabled, trailTail } from '@/app/lib/call-diagnostics';
import { announceGaveUpText, callErrorText, houseInviteText, type AnnounceWaits, readTrailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE, TESTHAUS_NAME, type Partner, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { getChildPublicKey, isLinkedChildSelfDetermined, isMyChild, saveLinkedChildrenFromServer } from '@/app/lib/guardian-children';
import { ERROR_MAX } from '@/app/lib/testmode/runner';
import { armedForIncomingCall, busyNonce, pageHidden, pausedNonce, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { getSessionToken } from '@/app/auth/session-token';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nativeCallSourceHeld, getShellInfo } from '@/app/lib/native/bridge';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { encryptStringWithCode } from '@/app/lib/short-code-crypto';
import { houseNodeReadersOf } from '@/app/lib/node-sender-keys';
import { houseLineOpen, houseLineStates, onHouseLineFrame, reconcileHouseLines, type HouseLineFrame } from '@/app/lib/house-line';
import { buildWhoamiUrl, getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { askAccountTruth, askUntilAnswered, type AccountTruth } from '@/app/lib/account-truth';
import { hasVideoInput } from '@/app/lib/camera-capture';
import { CALL_PUSH_FETCH_TIMEOUT_MS, CALL_PUSH_NETWORK_ERROR, CALL_PUSH_NO_ANSWER, PUSH_SIG_V2, TEST_WAKEUP_FETCH_TIMEOUT_MS, WAKEUP_SENT_EVENT, pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { type SpaceFskLevel } from '@/app/auth/fsk';
import { sameDeviceId } from '@/app/lib/nest/nest-card';
import { lastLocalWriteRejection, localKey, measureLocalStore, readLocal, writeLocal } from '@/app/lib/local-store';
import { rawStoreSize } from '@/app/lib/vault/local-vault';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { VIRTUAL_HOST_ROLE, bringOnline, loadVirtualWorld, httpProbe, POST_RESEND_PAUSES_MS, type OnlineWorld, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';
import { closeHouse, issueHouseInvite } from '@/app/lib/house-actions';
import { loadSpaces, memberHasDevice, type Space } from '@/app/lib/spaces-domain';
import { fetchJoinRequests, type JoinRequest } from '@/app/lib/spaces-api';
import { approveJoinRequestFromStore } from '@/app/lib/space-join-approve';
import { isSpaceDead } from '@/app/lib/space-death';
import { tidyTestDeaths } from '@/app/lib/testmode/death-tidy';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { CHAT_EVENTS, hasReceipt, historyWith, isContact, knownRoles, newNonce, partnerContact, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';

/**
 * 6600 (card 10 10.81): my own Nest is a guest place its owner removed — it
 * leaves, read-only, and takes inbox mail without any answer (the sender keeps
 * it). Then a probe mail can never be answered: the skip reason naming the
 * end, else null (also when the settings do not answer — the step says so).
 */
export async function ownNestLeavingReason(nestId: string): Promise<string | null> {
  const t = getNestByteTransport();
  const ep = t.getEndpoints().find((e) => !!e.deviceId && sameDeviceId(e.deviceId, nestId));
  if (!ep) return null;
  const st = await t.fetchNestSettingsState(ep.url, { force: true }).catch(() => null);
  if (st?.kind !== 'ok') return null;
  const { leavingUntil } = await import('@/app/components/cloud/nest-state');
  const until = leavingUntil(st.settings);
  return until == null ? null : `own Nest is a guest place leaving until ${new Date(until).toISOString().slice(0, 10)}: it takes no new mail (10.81)`;
}

/**
 * 3461bn: a call to a partner, announced by a test text that says the wanted
 * answer. `accept`: the partner takes it and hangs up after 8 s — the caller's
 * call log shows an outgoing call that was talked. `reject`: the partner
 * declines — the caller hears it as `aregoland-call-rejected-by-peer`.
 */
/**
 * 3483: a red call names how far it got — the caller's own call steps since it
 * dialled (call-diagnostics.ts), e.g. whether the other end confirmed ringing.
 * Without that „hat nicht angenommen“ could be a call that never arrived, one
 * not taken, or one taken whose line never came up.
 */
export async function withCallTrail(since: number, wait: Promise<void>, peerId: string, signal: AbortSignal): Promise<void> {
  try {
    await wait;
  } catch (e) {
    const failed = e instanceof Error ? e.message : String(e);
    const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
    // 3766: the call's key lines and ICE tally last — the caller's trail keeps its end.
    const withIce = () => {
      const key = callKeyLinesSince(since), ice = iceTallySince(since);
      return [steps, ...(key ? [`Kern: ${key}`] : []), ...(ice ? [`ICE: ${ice}`] : [])].join(' › ');
    };
    if (signal.aborted) throw new Error(callErrorText(failed, withIce(), null, ERROR_MAX));
    // Our own call ends first — it must not ring on while the callee is asked.
    try { getTestBridge().calls.hangup(); } catch { /* nothing runs */ }
    const trail = withIce();
    throw new Error(callErrorText(failed, trail, await askCalleeTrail(peerId, signal), ERROR_MAX));
  }
}

/**
 * 3489: the callee's side of a red call — what its partner half did with the
 * announcement and the incoming call, and its own call steps. Before, only the
 * caller's steps came: „Klingeln bestätigt › Ring-Timeout" said the call rang
 * over there, not why nobody took it. Null when no answer came in 15 s.
 */
export const CALLEE_TRAIL_WAIT_MS = 15_000;

export async function askCalleeTrail(peerId: string, signal: AbortSignal): Promise<string | null> {
  const nonce = newNonce();
  const answer = () => {
    for (const m of historyWith(peerId)) {
      if (m.sender !== 'them') continue;
      const t = readTrailText(m.text.trim(), nonce);
      if (t !== null) return t;
    }
    return null;
  };
  try {
    await sendText(peerId, testText('calls.trail', nonce));
    await waitFor(() => answer() !== null, CHAT_EVENTS, CALLEE_TRAIL_WAIT_MS, signal, 'keine Spur');
    return answer();
  } catch {
    return null;
  }
}

/**
 * 3483: the call announcement and its wait — the partner arms itself when it
 * reads it (partner-half.ts), and its receipt says it is armed. A partner busy
 * with a call of its own says so (`<nonce>b`), and so does this device while
 * another partner's call is due here — then it asks again later. Answers the
 * nonce the partner armed for (5021: its group call receipts answer it).
 */
export async function announceCall(signal: AbortSignal, p: Partner, calls: TestCalls, scenario: string): Promise<string> {
  const giveUp = Date.now() + CALL_BUSY_WAIT_MS;
  // 3592: whose side kept the call back, for the red's error.
  const waits: AnnounceWaits = { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 };
  // 3595: once busy here as a callee, this device holds its place in its own line (`waiting`).
  let placed = false;
  for (;;) {
    // 3483bt: nor while a call still runs here (a partner's, being talked or hung up).
    // 3489: nor while the app is in the background — no microphone there on iOS.
    const armed = armedForIncomingCall(), inCall = calls.inCall(), hidden = pageHidden();
    if (!armed && !inCall && !hidden) {
      const nonce = newNonce();
      setOwnCall('announcing', p.deviceId);
      await sendText(p.deviceId, testText(scenario, nonce));
      try {
        await waitFor(() => hasReceipt(p.deviceId, nonce) || hasReceipt(p.deviceId, busyNonce(nonce)),
          CHAT_EVENTS, 60_000, signal, `${p.role} hat den Anruf-Hinweis nicht bestätigt`);
      } catch (err) {
        // 3603: one announcement lost or late (the partner amid its own call) is
        // asked again inside the same wait, not red at once; silence till the end is red.
        if (signal.aborted) throw err;
        waits.unanswered++;
      }
      // Took the partner's call meanwhile (it announced to us first): ours waits.
      // 5066: taking it clears the arming — the call it took still runs here
      // (`serving`, a group call watched up to 150 s), so that waits ours too.
      const servingHere = servingPartnerCall();
      if (hasReceipt(p.deviceId, nonce) && !servingHere) return nonce;
      if (hasReceipt(p.deviceId, busyNonce(nonce))) {
        waits.partnerBusy++;
        if (hasReceipt(p.deviceId, pausedNonce(nonce))) waits.partnerPaused++;
      }
      else if (hasReceipt(p.deviceId, nonce)) {
        if (armedForIncomingCall()) waits.armedHere++; else waits.inCallHere++;
        placed = true;
      }
      setOwnCall(placed ? 'waiting' : null, p.deviceId);
    } else {
      if (armed) waits.armedHere++;
      if (inCall) waits.inCallHere++;
      if (hidden) waits.hiddenHere++;
      if (armed || inCall) placed = true;
      setOwnCall(placed ? 'waiting' : null, p.deviceId);
    }
    if (Date.now() > giveUp) throw new Error(announceGaveUpText(p.role, Math.round(CALL_BUSY_WAIT_MS / 60_000), waits));
    await pause(15_000 + Math.random() * 30_000, signal);
  }
}

/**
 * 2955iu: what the server answered the ring pushes of a call — red unless it
 * took one. 4279: a ring that got no HTTP answer at all (timeout or thrown
 * request) names the plain health GET with it, like the wake-up (3810, 3939)
 * — so a device whose whole HTTP line stood still (iPhone 02.11., every
 * scenario at once) reads as that, not as a fault of the call.
 */
export async function ringsTaken(rings: string[]): Promise<void> {
  if (rings.every((r) => r === CALL_PUSH_NO_ANSWER)) {
    throw new Error(`der Anruf-Push ging los, der Server antwortete nicht (${CALL_PUSH_FETCH_TIMEOUT_MS / 1000} s); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
  if (rings.every((r) => r === CALL_PUSH_NO_ANSWER || r === CALL_PUSH_NETWORK_ERROR)) {
    throw new Error(`der Anruf-Push brach mit einem Netzfehler ab; ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
  if (!rings.includes('200')) throw new Error(`der Server nahm den Anruf-Push nicht an (${rings.join(', ')})`);
}

export function callScenario(answer: 'accept' | 'reject', type: 'audio' | 'video', texts?: ScenarioTexts): Scenario {
  const id = type === 'video' ? `calls.video-${answer}` : `calls.${answer}`;
  return scenarioOf({
    id,
    texts,
    // 3594: the announce wait (CALL_BUSY_WAIT_MS + its last receipt) and the call after it.
    timeoutMs: 540_000,
    async run(ctx) {
      const p = await ctx.step('partner', () => partnerContact());
      const { calls } = getTestBridge();
      try {
        await ctx.step('announce', () => announceCall(ctx.signal, p, calls, answer === 'accept' ? 'calls.accept' : 'calls.reject'));
        setOwnCall('calling', p.deviceId);
        const since = Date.now();
        let rejected = false;
        const onRejected = () => { rejected = true; };
        // 2955iu: what the server answered the ring push (`sendCallPush`).
        const rings: string[] = [];
        const onWakeSent = (e: Event) => {
          const d = (e as CustomEvent<{ kind?: string; result?: string }>).detail;
          if (d?.kind === 'call' && d.result) rings.push(d.result);
        };
        window.addEventListener('aregoland-call-rejected-by-peer', onRejected);
        window.addEventListener(WAKEUP_SENT_EVENT, onWakeSent);
        try {
          let calledAt = Date.now();
          await ctx.step('call', async () => {
            calls.leave();
            await new Promise((r) => setTimeout(r, 500));
            calledAt = Date.now();
            if (!calls.start(p.deviceId, type)) throw new Error(`${p.role} ist kein Kontakt`);
          });
          await ctx.step('rung', async () => {
            // 4135: the 20 s count from when the chat's piece stood — on a cold
            // page it may still be coming, and the call waits for it (App).
            const pieceSince = () => {
              const piece = chunkPhase('chatConversation');
              return piece.phase === 'loading' ? Infinity : piece.phase === 'loaded' ? Math.max(calledAt, piece.at) : calledAt;
            };
            try {
              await waitFor(() => rings.length > 0 || Date.now() - pieceSince() >= 20_000, [WAKEUP_SENT_EVENT], CHAT_CALL_PIECE_WAIT_MS + 20_000, ctx.signal, 'kein Anruf-Push an den Server gegangen');
              if (rings.length === 0) throw new Error('kein Anruf-Push an den Server gegangen');
            } catch (err) {
              if (ctx.signal.aborted) throw err;
              // 3803: the push has its own 15 s limit — silence here means the
              // call never sent it, not a request the network swallowed.
              // 3934: the call trail says which way out kept it back.
              const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
              const failed = `kein Anruf-Push an den Server gegangen (${Math.round((Date.now() - calledAt) / 1000)} s gewartet)`;
              throw new Error(`${failed} — ${trailTail(steps, ERROR_MAX - failed.length - 3)}`);
            }
            await ringsTaken(rings);
          });
          if (answer === 'accept') {
            await ctx.step('talked', () => withCallTrail(since,
              waitFor(
                () => loadCallLog().some((c) => c.contactId === p.deviceId && c.direction === 'outgoing' && c.timestamp >= since - 5_000 && (c.durationSeconds ?? 0) > 0),
                ['aregoland-call-logged'],
                90_000,
                ctx.signal,
                `${p.role} hat nicht angenommen oder das Gespräch kam nicht zustande`,
              ), p.deviceId, ctx.signal));
            // 5285 (card 4.136): the call started on the way the device chose —
            // relay-only with relay credentials — and, over the relay, this end
            // (the caller) looked for the direct way in the running call; it never
            // refused to open its line. Without the recording there is nothing to
            // read — skipped, not passed.
            if (!isCallDiagnosticsEnabled()) ctx.skip('path', 'Anruf-Diagnose aus');
            else await ctx.step('path', async () => {
              const entries = callDiagnosticsTrail(since).split(' › ');
              const started = entries.find((e) => e.startsWith('Anruf-Weg beim Start'));
              if (!started) throw new Error('kein „Anruf-Weg beim Start" aufgezeichnet');
              const refused = entries.find((e) => e.startsWith('Direktweg nicht freigegeben'));
              if (refused) throw new Error(`Leitung nahm keine direkten Wege an: ${refused.slice(0, 200)}`);
              if (!started.includes('über den Relay')) return; // started direct or without relay — nothing to look for
              // 5479: a WebKitGTK caller (the Linux app) keeps its relay-only line —
              // there setConfiguration rebuilds the running line and the audio stops.
              if (entries.some((e) => e.startsWith('Direktweg bleibt beim Relay'))) return;
              const medium = entries.find((e) => e.startsWith('Medienweg:') || e.startsWith('Medienweg '));
              const looked = entries.some((e) => e.startsWith('Direktweg wird im Gespräch gesucht'));
              // A line already direct at the start (rare with relay-only) makes no look.
              if (!looked && !(medium && medium.includes('direkt:'))) {
                throw new Error(`über den Relay gestartet, aber keine Direktweg-Suche (${trailTail(entries.filter((e) => /Medienweg|Direktweg|Anruf-Weg/.test(e)).join(' › ') || 'kein Medienweg', 300)})`);
              }
            });
          } else {
            await ctx.step('declined', async () => {
              await withCallTrail(since,
                waitFor(() => rejected, ['aregoland-call-rejected-by-peer'], 60_000, ctx.signal, `${p.role} hat nicht abgelehnt`), p.deviceId, ctx.signal);
              // 6821: straight back out of the chat — the shell's ongoing-call
              // service („Anruf läuft") goes with the call, not only with a
              // chat that stays open long enough to draw its end.
              calls.leave();
              await waitFor(() => !nativeCallSourceHeld('p2p').held, [], 5_000, ctx.signal, 'der Anruf-läuft-Dienst blieb nach dem abgelehnten Anruf an');
            });
          }
        } finally {
          window.removeEventListener('aregoland-call-rejected-by-peer', onRejected);
          window.removeEventListener(WAKEUP_SENT_EVENT, onWakeSent);
          try { calls.hangup(); } catch { /* nothing runs */ }
          calls.leave();
        }
      } finally {
        setOwnCall(null);
      }
    },
  });
}

/**
 * 3483: how long a caller asks again while the partner (or this device) is busy with another call.
 * 3594: long enough for four others ahead in the partner's line (`noteWaiting`).
 */
export const CALL_BUSY_WAIT_MS = 330_000;

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); signal.removeEventListener('abort', done); resolve(); }
    signal.addEventListener('abort', done);
  });
}

/**
 * 5812bx (card 0 App Module 0.1.124 „The page pattern", 0.1.61 „Settings per
 * page"; card 4 4.3, 4.55): Menschen after the page pattern. Renders off-screen
 * in this device's bundle; nothing of the person's is written.
 * `list`: Einstellungen › Menschen is one card of five rows in order — Liste,
 * Chat, Kontakte, Profil-Sichtbarkeit, Anrufe — and no group head of its own.
 * `pages`: each page (as a gear opens it) carries its title in the head and
 * only its own group (Kontakte may add „Schutz" on a child account).
 * `add-way` (6298, 4.16): „Kontakt hinzufügen“ is the first button on
 * „Kontakte“ and absent from „Liste“ (the page the Menschen gear opens).
 * `tab-name` (6416, 4.3): „Neuer Reiter" refuses a name a preset list shows
 * („  FREUNDE ") and one of my tabs („aktivität") — trimmed, case ignored —
 * with the field's own error line, the tick disabled and Enter creating
 * nothing; a free name stands without error. Nothing is saved.
 * `back`: a row opens its page, the back arrow returns to the list.
 * `gear`: the chat head's gear is named „Chat einstellen".
 * `delete` (4.55): a made-up contact's page — „Löschen" in the bar asks there
 * („Kontakt „…“ löschen?"), Abbrechen keeps it, the second „Löschen" asks
 * „Bist du sicher?", „Ja, löschen" removes once (a stand-in, nothing deleted).
 * `relic` (4.55): a made-up call whose name is a bare device id stands in the
 * list under the resolved name, never the device id (the list's rules only).
 */
/**
 * 6332: the contact card (ContactDetailModal) sits in the chat's code piece,
 * fetched over the network on a fresh test-app page. On firefox-laptop the
 * first scenario after a reload for new code spent the whole 20 s on that
 * fetch and stood red in step `card` with a bare „timed out". The load is now
 * bounded and named with a plain health GET, and the scenarios that load it
 * carry room for a cold piece on top of their own work.
 */
export const CONTACT_CARD_WAIT_MS = 30_000;

export const CONTACT_CARD_SCENARIO_MS = CONTACT_CARD_WAIT_MS + 20_000;

export async function loadContactCard(): Promise<typeof import('@/app/components/ContactDetailModal')> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      import('@/app/components/ContactDetailModal'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void httpProbe(VIRTUAL_SERVER, 3_000).then((probe) => reject(new Error(`the contact card piece (ContactDetailModal) did not load (${CONTACT_CARD_WAIT_MS / 1000} s waited); ${probe}`)));
        }, CONTACT_CARD_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** 4911 — how long the camera may be busy with another role's run on the same computer. */
export const CAMERA_BUSY_WAIT_MS = 60_000;

/** 4911 — why the camera refuses, by the browser's own error name. */
export async function cameraRefusal(): Promise<string> {
  try {
    const got = await navigator.mediaDevices.getUserMedia({ video: true });
    got.getTracks().forEach((t) => t.stop());
    return 'jetzt frei';
  } catch (err) {
    return (err as Error)?.name || String(err);
  }
}

/** 4912 — how long the device list may take before the camera itself is asked. */
export const CAMERA_LIST_WAIT_MS = 5_000;

/**
 * 4912 — is there a camera? Firefox answers `enumerateDevices` only once its
 * window has the focus (the spec's „device enumeration can proceed"); on the
 * Windows PC four roles share one desktop and only one of them has it, so the
 * list never came and the run hung until its time limit. Without an answer in
 * time the camera itself is asked: only „none there" (NotFoundError /
 * OverconstrainedError) means no camera — busy or refused is a camera.
 */
export async function hasCamera(): Promise<boolean> {
  const listed = await Promise.race([
    hasVideoInput(),
    new Promise<null>((r) => setTimeout(() => r(null), CAMERA_LIST_WAIT_MS)),
  ]);
  if (listed !== null) return listed;
  try {
    const got = await navigator.mediaDevices.getUserMedia({ video: true });
    got.getTracks().forEach((t) => t.stop());
    return true;
  } catch (err) {
    const name = (err as Error)?.name;
    return name !== 'NotFoundError' && name !== 'OverconstrainedError';
  }
}

/**
 * 6150: the call piece is fetched over the network on a fresh test-app page. A fetch
 * that stalled left `calls.screen-share` (kind) on a bare „timed out after 240000 ms"
 * between steps, with the own call already marked. Now it is loaded inside step
 * `free`, before that mark, bounded and named.
 */
export const CALL_PIECE_WAIT_MS = 45_000;

export async function loadCallPiece(): Promise<typeof import('@/app/lib/call-manager')> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      import('@/app/lib/call-manager'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`der Anruf-Teil (call-manager) lud nicht (${CALL_PIECE_WAIT_MS / 1000} s gewartet)`)), CALL_PIECE_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Polls `test` every 2 s until it holds or `timeoutMs` passed; the last answer. */
/**
 * 6764: a call's picture is really decoded here — an element of its own shows
 * it with a width. A live, unmuted track alone says only that data arrives.
 */
export async function pictureDrawn(track: () => MediaStreamTrack | undefined, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const view = document.createElement('video');
  view.muted = true;
  view.playsInline = true;
  view.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(view);
  try {
    for (const end = Date.now() + timeoutMs; Date.now() < end && !signal.aborted;) {
      const t = track();
      if (t && !t.muted) {
        if ((view.srcObject as MediaStream | null)?.getTracks()[0] !== t) { view.srcObject = new MediaStream([t]); void view.play().catch(() => {}); }
        if (view.videoWidth > 0) return true;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  } finally {
    view.srcObject = null;
    view.remove();
  }
}

export async function pollFor(test: () => Promise<boolean>, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await test()) return true;
    if (Date.now() >= end || signal.aborted) return false;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * 3569: the own `/whoami`, asked again when the answer was „nothing reliable"
 * (`unknown`). A dev deploy reloads nginx every few minutes, and the first
 * signed POST after it can die on the dropped connection (grosseltern, Mac:
 * reload 10:57:45, whoami 10:57:52) — that is no statement about the account.
 * A `deleted` or `ok` is never asked twice; a lasting `unknown` stays red.
 */
export async function askOwnAccount(identity: UserIdentity): Promise<AccountTruth> {
  const t = await askUntilAnswered(async () => {
    const answer = await askAccountTruth(identity);
    return answer.status === 'unknown' ? null : answer;
  }, [1500, 4000]);
  return t ?? { status: 'unknown' };
}

/**
 * 3913: the own account as the server holds it, or a red that says what came
 * back. `unknown` is no answer at all (a stalled line, the iPhone's whole HTTP
 * standing still) — it was reported as an account the server does not know and
 * read as a lost account; it names the stall with a plain health GET now.
 */
export async function ownAccountKnown(identity: UserIdentity): Promise<Extract<AccountTruth, { status: 'ok' }>> {
  const t = await askOwnAccount(identity);
  if (t.status === 'ok') return t;
  if (t.status === 'deleted') throw new Error('der Server führt das Konto als gelöscht (deleted)');
  throw new Error(`keine verlässliche Antwort auf /whoami (unknown); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
}

/**
 * 2952mz: the account level as the server holds it (the gates below read that one, not the device's).
 * 3942: read through ownAccountKnown — a lasting `unknown` (the iPhone's HTTP
 * standing still, 26.10 evening) names the stall with the health probe instead
 * of a bare „nennt die Stufe nicht (unknown)".
 */
export async function serverFsk(identity: UserIdentity): Promise<number> {
  return (await ownAccountKnown(identity)).fsk;
}

/**
 * 3480 (card 6.106): the house on the root — what aregoland.eu shows a
 * visitor, asked the way `rootSpaceSlug` asks it: the slug the nginx line
 * names, then whether that house still carries its page. A vanished house
 * sends the root into the app with nothing turning red
 * elsewhere (6.106 „two halves"). Read from the live root: the playground has
 * no root house, and both answers are public.
 */
export const ROOT_SITE = 'https://aregoland.eu';

/**
 * 3834: a read of the live root that a phone's short network gap („Failed to
 * fetch" on the kind Android) does not turn red — the same request is sent
 * again after a pause, as the /code and /whoami reads do (3632, 3569). Every
 * request here is a read or a body the node refuses, so a repeat changes
 * nothing. An HTTP answer of any status counts at once — save a gateway
 * answer while the node restarts (5680, {@link ROOT_SITE_GATEWAY}).
 */
/**
 * 3916: a request that hangs without an answer (the iPhone's HTTP standing
 * still, 26.10) is given up after this long and asked again — it held the
 * whole step until the scenario's timeout, naming nothing. Three asks of it
 * and the pauses fit inside one step of 30 s, with a health GET that names
 * the stall.
 */
export const ROOT_SITE_ASK_MS = 6_000;

/**
 * 5680 (2nd case after 5221): the root's house pages come from its node on the
 * server Haus through nginx (kz-node-page-proxy.conf). That node restarts by
 * itself after every live delivery (aregoland-haus-update, 5529); in the seconds it is away nginx answers
 * 502 — a planned gap, not a fault of the page. So a read of the live root
 * asks again on a gateway answer too; one that stays hands its last answer on.
 */
export const ROOT_SITE_GATEWAY = [502, 503, 504] as const;

export function fetchRootSite(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  return fetchUntilAnswered(`${ROOT_SITE}${path}`, path.split('?')[0], init, signal, ROOT_SITE_GATEWAY);
}

/**
 * 3917: the read of {@link fetchRootSite}, for any URL — a request without an
 * HTTP answer (a network error, or none in {@link ROOT_SITE_ASK_MS}) is asked
 * again; `label` names the read in the red. 4060: `init` may be built afresh
 * for every ask — a signed request carries a new timestamp each time.
 */
export async function fetchUntilAnswered(
  url: string, label: string, init: RequestInit | (() => Promise<RequestInit>), signal: AbortSignal,
  askAgainOn: readonly number[] = [],
): Promise<Response> {
  let hung = 0;
  let gateway = null as Response | null; // set inside the asks; no narrowing to null
  const res = await askUntilAnswered(async () => {
    const one = new AbortController();
    const stop = () => one.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => { hung += 1; one.abort(); }, ROOT_SITE_ASK_MS);
    try {
      const made = typeof init === 'function' ? await init() : init;
      const answer = await fetch(url, { ...made, signal: one.signal });
      if (!askAgainOn.includes(answer.status)) return answer;
      gateway = answer;
      return null;
    } catch (e: unknown) {
      if (signal.aborted) throw e;
      if (one.signal.aborted || e instanceof TypeError) return null;
      throw e;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }, [1500, 4000]);
  if (!res && gateway) return gateway;
  if (!res) {
    const why = hung > 0 ? `${hung}× keine Antwort in ${ROOT_SITE_ASK_MS / 1000} s` : 'network';
    throw new Error(`${label}: no answer (${why}); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
  return res;
}

/**
 * 3510al (card 6.73): pairing a house node — the app's half. A phone has no
 * node at hand, so this device plays one with a throwaway key: it registers a
 * node code at the server (`/code`, kind `node1`, the info sealed with the
 * code, as `daemon/pairing.js` does) and redeems it the way „Hinzufügen" does
 * (`redeemNodePairCode`): the key half must fit and the sealed token must come
 * back. A code registered under ANOTHER key than its second half names must be
 * refused. Nothing is proposed; no house is touched.
 */
export const NODE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export async function throwawayNodeKey(): Promise<{ jwk: JsonWebKey; deviceId: string }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const jwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  return { jwk, deviceId: await deriveDeviceIdFromJwk(jwk) };
}

export async function registerNodeCode(key: { jwk: JsonWebKey; deviceId: string }, token: string, signal: AbortSignal, extra: Record<string, unknown> = {}): Promise<string> {
  const payload = btoa(JSON.stringify({ v: 'node1', deviceId: key.deviceId, publicKeyJwk: key.jwk }));
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = Array.from(bytes, (b) => NODE_CODE_ALPHABET[b % NODE_CODE_ALPHABET.length]).join('');
    const sealed = await encryptStringWithCode(code, JSON.stringify({ ...extra, kind: 'house-node', node_kind: 'main', name: 'Testlauf', token }));
    // 3632: a short network gap („Load failed" on the Mac) is no finding about
    // pairing — the same code is sent again after a pause; had the first one
    // arrived after all, the 409 draws a fresh one. 3952: a POST that never
    // answers (the iPhone's HTTP standing still, 26.10) held the whole step
    // until the scenario's timeout — each ask is given up after its time and
    // a lasting stall is named with the health probe (3917).
    const res = await fetchUntilAnswered(apiUrl('/code'), '/code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, payload, sealed }),
    }, signal);
    if (res.status === 409) continue;
    if (!res.ok) throw new Error(`/code HTTP ${res.status}`);
    return code;
  }
  throw new Error('no free code after five tries');
}

/** The server child `skript-kind`, linked here below 12 — the only one releases can be tried on. */
export async function linkedScriptChild(): Promise<{ id: string; jwk: JsonWebKey }> {
  if (isAccountUnverified()) throw new Error('dieses Gerät ist nicht bestätigt — der Server nimmt keine Freigabe von ihm an');
  const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
  if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
  if (!isMyChild(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist nicht als Kind dieses Kontos verknüpft — erst family.child-setup`);
  if (isLinkedChildSelfDetermined(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} steht hier auf Stufe 12 oder höher — Freigaben gibt es nur darunter; das Konto neu einrichten`);
  const jwk = getChildPublicKey(p.deviceId);
  if (!jwk) throw new Error(`der Schlüssel von ${SCRIPT_CHILD_ROLE} fehlt auf diesem Gerät`);
  return { id: p.deviceId, jwk };
}

/**
 * The failed `send` of a self wake-up, in words (3633: `not_pushed` is the push
 * service's refusal, not the device). 3810: an unanswered POST names a plain
 * health GET with it, so a red tells a wake-up fault from a device whose whole
 * HTTP line stood still (the iPhone's did, on every scenario at once). 3939:
 * a POST that threw outright (`network`) names it too.
 */
export async function wakeRefusal(reason: string | undefined): Promise<string> {
  if (reason === 'timeout') return `/push/wakeup blieb ohne Antwort (${TEST_WAKEUP_FETCH_TIMEOUT_MS / 1000} s gewartet); ${await httpProbe(VIRTUAL_SERVER)}`;
  if (reason === 'no_tokens') return 'dieses Gerät ist beim Server nicht für Weckrufe angemeldet (no_tokens)';
  if (reason === 'not_pushed') return 'der Server hat den Weckruf versucht, aber der Push-Dienst nahm ihn bei keinem Token an (pushed=0)';
  // 3939: a POST that threw (iOS „Load failed") names the same health GET.
  if (reason === 'network') return `/push/wakeup brach mit einem Netzfehler ab; ${await httpProbe(VIRTUAL_SERVER)}`;
  return `der Server nahm den Weckruf nicht an (${reason ?? '?'})`;
}

/**
 * 6462: an Android emulator's FCM link dies silently and only the next GCM
 * heartbeat (up to ~30 min) reconnects it — the server's wake-up is accepted
 * (200) and lands late, at GCM_HB_ALARM, past the 60 s window (kind on
 * emulator-5554: 14.12 23:20Z, 15.12 03:42Z, 15.12 22:12Z; earlier 5187, where
 * -dns-server and Wi-Fi off did not help). That is the emulator's network path,
 * not the app, so the FCM round trip is not judged there: the real Galaxy
 * (android-erwachsen) carries it. Drop this skip once kind is on a real phone.
 * Google's emulator images report the model `sdk_gphone…` (older ones
 * „Android SDK built for …").
 */
export const EMULATOR_MODEL = /sdk_gphone|Android SDK built for/i;

export function emulatorWakeSkip(): string | null {
  const shell = getShellInfo();
  if (shell?.platform !== 'android' || !EMULATOR_MODEL.test(shell.deviceModel ?? '')) return null;
  return `Android emulator (${shell.deviceModel}): its FCM link is held until the GCM heartbeat, so the wake round trip is checked on a real phone only (6462)`;
}

/**
 * 3407an (card 4.117): a wake-up to someone else tells the sender nothing.
 * Signed like any wake-up, aimed at an Arego-ID no device has (derived from a
 * fresh key, so it exists nowhere) — the answer is the bare `{ok:true}`, with
 * no `pushed`, `reason` or `reveal`. Kind `deliver` is silent and takes no
 * sound slot; nobody receives it.
 *
 * 3725: it does share the device's silent pot (5 a minute) with the device's
 * own `deliver`/`sync` wake-ups — a busy phone filled it, and the 429 said
 * nothing about the answer. A full pot is waited out (the server counts one
 * minute) and asked once more; only a second 429 stays red.
 *
 * 3808: the server answers in well under a second; a request that hangs is
 * dropped after {@link WAKE_STRANGER_WAIT_MS} and names itself together with a
 * plain health GET, so a red tells a wake-up fault from a device whose whole
 * HTTP line stood still (the iPhone's did, on every scenario at once).
 *
 * 5962: a send that got no HTTP answer at all (iOS „Load failed", seconds
 * after the page reloaded into a new build; Safari 4964 the same) says nothing
 * about the answer — it goes again, signed afresh, after the pauses of
 * {@link POST_RESEND_PAUSES_MS}, as every scenario POST does (4485). Only a
 * gap that outlasts them stays red, naming the health GET.
 */
export const WAKE_STRANGER_WAIT_MS = 15_000;

export type WakeCtx = { signal: AbortSignal };

/** A fresh Arego-ID no device has (derived from a new key). */
export async function freshStrangerId(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return deriveDeviceIdFromJwk(await crypto.subtle.exportKey('jwk', pair.publicKey));
}

/** One signed silent `deliver` wake to `target`; a network failure comes back as the TypeError. */
export async function sendStrangerWake(ctx: WakeCtx, target: string): Promise<Response | TypeError> {
  const { identity } = getTestBridge();
  const timestamp = new Date().toISOString();
  const kind = 'deliver';
  const signature = await signData(getSigningKey(identity),
    pushSignedStringV2('push-wakeup', [identity.deviceId, target, timestamp, kind, '0', 0]));
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  ctx.signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, WAKE_STRANGER_WAIT_MS);
  try {
    return await fetch(`${signalingBaseUrl()}/push/wakeup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.deviceId, target_device_id: target, kind, signature, timestamp,
        sig_v: PUSH_SIG_V2, public_key_jwk: identity.publicKeyJwk,
      }),
      signal: ctrl.signal,
    });
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    if (ctrl.signal.aborted) {
      throw new Error(`/push/wakeup blieb ohne Antwort (${WAKE_STRANGER_WAIT_MS / 1000} s gewartet); ${await httpProbe(VIRTUAL_SERVER)}`);
    }
    if (!(err instanceof TypeError)) throw err;
    return err;
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', stop);
  }
}

/** 5962: a send without any HTTP answer goes again after a pause, signed afresh. */
export async function sendStrangerWakeAnswered(ctx: WakeCtx, target: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await sendStrangerWake(ctx, target);
    if (r instanceof Response) return r;
    if (attempt >= POST_RESEND_PAUSES_MS.length) {
      throw new Error(`/push/wakeup: keine Antwort (${attempt + 1}× Netzfehler: ${r.message}); ${await httpProbe(VIRTUAL_SERVER)}`);
    }
    await pause(POST_RESEND_PAUSES_MS[attempt], ctx.signal);
  }
}

export const VIRTUAL_WORLD_KEY = localKey('aregoland_testwelt_szenario_konten', {
  stays: 'secret',
  why: 'Die Schlüssel der drei Szenario-Konten der Testwelt (Verwalter, Kind, Haus-Gründer, 2955iz) — sie gehören zu diesem einen Testgerät, das ihre Szenarien fährt, und zu keinem Menschen.',
});

export const VIRTUAL_SERVER: VirtualServer = { url: apiUrl, wsUrl: signalingWsUrl };

/**
 * 2955iz: the scenario accounts online for one scenario — only on the device
 * that keeps their keys (`VIRTUAL_HOST_ROLE`); elsewhere null, and the
 * scenario has nothing to run there.
 */
export async function virtualWorld(ctx: { role: string; step<T>(name: string, fn: () => Promise<T>): Promise<T> }): Promise<OnlineWorld | null> {
  if (ctx.role !== VIRTUAL_HOST_ROLE) return null;
  return ctx.step('world', async () => bringOnline(VIRTUAL_SERVER, await loadVirtualWorld({
    read: () => readLocal(VIRTUAL_WORLD_KEY),
    write: (v) => writeLocal(VIRTUAL_WORLD_KEY, v),
  })));
}

export function partnerSaid(peerId: string, nonce: string): string | null {
  for (const m of historyWith(peerId)) {
    if (m.sender !== 'them') continue;
    const t = readTrailText(m.text.trim(), nonce);
    if (t !== null) return t;
  }
  return null;
}

/** Waits for `userId`'s open request at this house, then approves it as the founder's app does. */
export async function approveWhenAsked(identity: UserIdentity, spaceId: string, userId: string, waitMs: number, signal: AbortSignal, who: string, why?: () => string | null): Promise<void> {
  let row: JoinRequest | undefined;
  const asked = await pollFor(async () => {
    const rows = await fetchJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, getOpeningKey(identity) ?? undefined);
    row = rows?.find((r) => r.user_id === userId && r.space_id === spaceId && r.status === 'pending');
    return !!row || !!why?.();
  }, waitMs, signal);
  if (!asked || !row) {
    const said = why?.();
    throw new Error(`die Beitrittsanfrage von ${who} kam beim Gründer nicht an${said ? `: ${said}` : ` (${Math.round(waitMs / 1000)} s gewartet)`}`);
  }
  if (!(await approveJoinRequestFromStore(identity, row))) throw new Error(`der Server nahm die Zusage für ${who} nicht an`);
  const sp = loadSpaces().find((s) => s.id === spaceId);
  if (!sp?.members.some((m) => m.deviceId === userId)) throw new Error(`nach der Zusage steht ${who} nicht in der Mitgliederliste des Gründers`);
}

/**
 * 3606: the key store refused the house list. „Not saved" alone told nothing;
 * the red names what fills the store — the page's keys, the raw store under the
 * vault, the house list and the three biggest keys — measured, not guessed.
 */
export function houseNotSaved(): Error {
  return storeNotSaved('das neue Haus', 'aregoland_spaces');
}

/** 3606/4850: `what` was refused by the key store — named with what fills it, `own` the key it went to. */
export function storeNotSaved(what: string, own: string): Error {
  const { chars, entries } = measureLocalStore();
  const raw = rawStoreSize();
  const mine = entries.find((e) => e.key === own)?.chars ?? 0;
  const top = entries.slice(0, 3).map((e) => `${e.key} ${e.chars}`).join(', ');
  return new Error(`${what} ließ sich nicht speichern (${lastLocalWriteRejection() ?? 'kein Ablehnungsgrund'}: `
    + `${entries.length} Schlüssel mit ${chars} Zeichen${raw ? `, roh ${raw.keys} mit ${raw.chars}` : ''}, ${own} ${mine}; `
    + `am größten: ${top}${storeFillers()}${keyFamilies(entries)})`);
}

/**
 * 6425: the three biggest keys named only a quarter of a full iPhone store
 * (680k of 2.62M chars over 591 keys). The rest lies spread over many keys of
 * the same kind — one per chat, house or room. So the keys are grouped by
 * their name with every id part written as `*`, and the five heaviest kinds
 * named with their count and chars. Names only, no ids.
 */
export function keyFamilies(entries: ReadonlyArray<{ key: string; chars: number }>): string {
  const families = new Map<string, { n: number; chars: number }>();
  for (const e of entries) {
    const family = e.key.split(/([_:.])/).map((part) => (/\d/.test(part) && part.length >= 6 ? '*' : part)).join('');
    const f = families.get(family) ?? { n: 0, chars: 0 };
    f.n++;
    f.chars += e.chars;
    families.set(family, f);
  }
  const top = [...families].sort((a, b) => b[1].chars - a[1].chars).slice(0, 5)
    .map(([family, f]) => `${family}${f.n > 1 ? ` ${f.n}×` : ''} ${f.chars}`).join(', ');
  return top ? `; nach Art: ${top}` : '';
}

/**
 * 5341b: what lies inside the stores that fill a WebKit device — the deletion
 * notes by pot and the sending ledger by record kind, the five largest counts
 * each. Counts only, no ids.
 */
export function storeFillers(): string {
  const top = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k} ${n}`).join(', ');
  const parts: string[] = [];
  try {
    const notes = JSON.parse(readLocal('aregoland_sync_tombstones') ?? '{}') as Record<string, Record<string, number>>;
    const counts = new Map(Object.entries(notes).map(([pot, set]) => [pot, Object.keys(set ?? {}).length] as [string, number]));
    if (counts.size) parts.push(`Lösch-Notizen: ${top(counts)}`);
  } catch { parts.push('Lösch-Notizen unlesbar'); }
  try {
    const ledger = JSON.parse(readLocal('aregoland_sending_ledger') ?? '[]') as Array<{ id?: string; done?: boolean }>;
    const counts = new Map<string, number>();
    for (const r of Array.isArray(ledger) ? ledger : []) {
      const kind = `${String(r?.id ?? '').split(':')[0]}${r?.done ? '/done' : ''}`;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    if (counts.size) parts.push(`Sende-Buch: ${top(counts)}`);
  } catch { parts.push('Sende-Buch unlesbar'); }
  return parts.length ? `; ${parts.join('; ')}` : '';
}

/** A test house closed by a scenario, then the death book tidied (4860). */
export async function closeTestHouseTidy(identity: UserIdentity, space: Space): Promise<string> {
  const r = await closeHouse(identity, space);
  tidyTestDeaths();
  return r;
}

/**
 * 5794 (card 6.73 „The test house on dev"): the STANDING test house every
 * house check of the test devices lives in — kept, never closed by a run.
 * edge-laptop founds it („Testhaus", age levels 6 and up) and holds it; the
 * name carries no nonce, so the partner halves' tidying of test houses
 * (`isTestHouseName`) never touches it. Each run is upkeep: what stands is
 * kept, what is missing is built again and named (probe `connection`,
 * `testhaus:<what>`, and the run's figures).
 *  - `house`: the founder's house is there (found again by name, else founded
 *    through the app's own steps and anchored at the server);
 *  - `level`: its levels are 6/12/16/18 as the server holds them (set by the
 *    founder himself when not);
 *  - `node` (5794k): the house-wide node paired to the house (by
 *    `house.testhaus-pair`) gets its grant from the founder's own duty
 *    (`maintainNodeGrants`, forced) and must stand granted at the server,
 *    named as reader in the house, with a house line address, and online;
 *    missing → red naming the pairing recipe (card 6.73);
 *  - `members` (5794e/f): on the founder every role not yet a member gets a
 *    fresh invite code over the partner half (`[Testlauf-Haus]`,
 *    house-partner.ts `joinOnInvite`), joins through its app and is taken in
 *    by the founder (`approveWhenAsked`); who is still missing is named in the
 *    red and the diagnosis. kind and kind2 too (5794f): they stand at 12 and
 *    decide for themselves (6.91), so the child's own join gate on its device
 *    lets them knock like an adult; a child below 12 would be refused there by
 *    name („… Zustimmung eines Verwalters …"), never pushed through. On every
 *    other role the step shows whether this device stands in the Testhaus'
 *    roster (skipped with its reason when not yet — the founder takes it in on
 *    its own run);
 *  - `line` (5794g): on every member device, the founder too, its house
 *    line to the node is dialled again (`reconcileHouseLines`) and must stand
 *    open within 45 s; else red naming the line's state (`houseLineStates`)
 *    or why it is not dialled at all, and `testhaus:line-<state>` in the
 *    diagnosis (the line's own entries `house-line:<state>` stand beside it).
 * Once a day per device (`every_ms` DAY in core/src/testmode/table.rs).
 */
export const TESTHAUS_LEVELS: SpaceFskLevel[] = [6, 12, 16, 18];

/** How long the founder waits for a partner's join request, and then for the house to stand there. */
export const TESTHAUS_ASK_WAIT_MS = 150_000;

export const TESTHAUS_ARRIVE_WAIT_MS = 120_000;

/** 5794g: how long a device's house line to the node may take to stand open. */
export const TESTHAUS_LINE_WAIT_MS = 45_000;

/** The founder's standing test house on this device (the oldest when there are more), or null. */
export function standingTesthaus(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.founderId === founderId && s.name === TESTHAUS_NAME && !isSpaceDead(s.id));
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

/**
 * 6525 (5795, card 6.73 „The test house on dev"): the standing Testhaus as a
 * moved card-6 check reads it — the house, its founder, this device's row in
 * it and the other members' rows (founder first). When this device is not a
 * member yet, every step is skipped with that reason (not a finding, as
 * `house.transport`) and the answer is null. The returned context names the
 * house line to the node in the diagnosis per step
 * (`testhaus:<scenario>:<step> line-<state>`), as `house.transport` does.
 * Probe objects of a moved check carry „Prüf-…" names and go at the end of
 * the run; nothing ends a member's or the founder's place.
 */
export interface TesthausInput {
  sp: Space;
  /**
   * The founder's device id. On the founder's own device (`TESTHAUS_FOUNDER_ROLE`)
   * it equals `me` — a step about a FOREIGN house takes another id there (6812).
   */
  founder: string;
  /** This device's row id in the roster. */
  me: string;
  /** The other rows' device ids, the founder first. */
  others: string[];
  /** A member that is neither founder nor this device, or null. */
  member: string | null;
  ctx: ScenarioContext;
}

export async function testhausInput(ctx: ScenarioContext, scenario: string, steps: readonly string[]): Promise<TesthausInput | null> {
  const { identity } = getTestBridge();
  const founderId = ctx.role === TESTHAUS_FOUNDER_ROLE
    ? identity.deviceId
    : (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE)?.deviceId;
  const sp = founderId ? standingTesthaus(founderId) : null;
  const row = (sp?.members ?? []).find((m) => memberHasDevice(m, identity.deviceId));
  if (!sp || !row) {
    for (const step of steps) ctx.skip(step, `not a member of ${TESTHAUS_FOUNDER_ROLE}'s Testhaus yet — house.testhaus takes it in`);
    return null;
  }
  const others = (sp.members ?? []).map((m) => m.deviceId).filter((id) => id && id !== row.deviceId)
    .sort((a, b) => (a === sp.founderId ? -1 : b === sp.founderId ? 1 : a.localeCompare(b)));
  const short = scenario.replace(/^[a-z]+\./, '');
  const lined: ScenarioContext = {
    role: ctx.role,
    signal: ctx.signal,
    skip: (name, why) => ctx.skip(name, why),
    ...(ctx.figures ? { figures: (m: Readonly<Record<string, number | null>>) => ctx.figures!(m) } : {}),
    step: (name, fn) => ctx.step(name, () => {
      const line = houseLineOpen(sp.id) ? 'open' : (houseLineStates().find((l) => l.space === shortId(sp.id))?.state ?? 'none');
      testhausDiag(`${short}:${name} line-${line}`, sp.id);
      return fn();
    }),
  };
  return { sp, founder: sp.founderId, me: row.deviceId, others, member: others.find((id) => id !== sp.founderId) ?? null, ctx: lined };
}

/**
 * 6525: `n` rows of the Testhaus other than this device's, the founder
 * first; where the house has fewer, „pruef-…" probe rows fill up (they live
 * only in the calling step).
 */
export function testhausRows(th: TesthausInput, n: number): string[] {
  const rows = th.others.slice(0, n);
  while (rows.length < n) rows.push(`pruef-mitglied-${rows.length}-${newNonce()}`);
  return rows;
}

/** 5794: what the upkeep did, in the device's diagnosis. */
export function testhausDiag(what: string, spaceId?: string): void {
  logDiag('connection', `testhaus:${what}`, spaceId ? `house=${shortId(spaceId)}` : undefined);
}

/** 5794e: `deviceId` stands in the house's roster on this device. */
export function testhausHas(spaceId: string, deviceId: string): boolean {
  return (loadSpaces().find((s) => s.id === spaceId)?.members ?? []).some((m) => memberHasDevice(m, deviceId));
}

/** 5794g: this device's house line to the Testhaus' node — dialled again, it must stand open. */
export async function testhausLine(spaceId: string, signal: AbortSignal): Promise<void> {
  await reconcileHouseLines(true);
  const until = Date.now() + TESTHAUS_LINE_WAIT_MS;
  while (!houseLineOpen(spaceId) && Date.now() < until) {
    if (signal.aborted) throw new Error('abgebrochen');
    await new Promise((r) => setTimeout(r, 1_000));
  }
  if (houseLineOpen(spaceId)) {
    testhausDiag('line-open', spaceId);
    return;
  }
  const line = houseLineStates().find((l) => l.space === shortId(spaceId));
  testhausDiag(`line-${line?.state ?? 'none'}`, spaceId);
  if (line) throw new Error(`die Hausleitung zum Knoten ${line.node} steht auf „${line.state}" (${TESTHAUS_LINE_WAIT_MS / 1000} s gewartet)`);
  throw new Error(houseNodeReadersOf(spaceId).length
    ? 'dieses Gerät wählt keine Hausleitung — für den Knoten des Testhauses kennt es keine Adresse'
    : 'das Testhaus nennt auf diesem Gerät keinen Knoten als Leser');
}

/**
 * 5794e: the founder takes one partner in — a fresh code over the
 * partner half, the partner's join request approved as the request toast does,
 * then its receipt that the house stands there with it in the roster.
 */
/**
 * 6525m: the founder takes the partner `peerId` into its standing Testhaus as
 * `house.testhaus` step `members` does (member-join-partner.ts: J's main
 * identity comes back after its probe profile left).
 */
export async function testhausTakeInPeer(peerId: string, signal: AbortSignal): Promise<void> {
  const { identity } = getTestBridge();
  const house = standingTesthaus(identity.deviceId);
  if (!house) throw new Error('dieses Gerät gründet kein Testhaus');
  // 6527n: a role asleep may ask too, woken for a check.
  const p = (await knownRoles(Date.now(), peerId)).find((x) => x.deviceId === peerId);
  if (!p) throw new Error('der Partner steht nicht in der Partner-Liste');
  if (testhausHas(house.id, p.deviceId)) return;
  if (!isContact(p.deviceId)) throw new Error('kein Kontakt des Gründers');
  await testhausTakeIn(hausIdentity(house.id) ?? identity, house, p, signal);
}

export async function testhausTakeIn(identity: UserIdentity, house: Space, p: Partner, signal: AbortSignal): Promise<void> {
  const now = loadSpaces().find((s) => s.id === house.id) ?? house;
  const r = await issueHouseInvite(identity, now, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
  if (!r.ok) throw new Error(`kein Einladungscode (${r.error})`);
  if (r.qrOnly) throw new Error('das Testhaus bekam den Vor-Ort-QR statt des Kurzcodes');
  const nonce = newNonce();
  await sendText(p.deviceId, houseInviteText(nonce, r.code));
  await approveWhenAsked(identity, house.id, p.deviceId, TESTHAUS_ASK_WAIT_MS, signal, p.role, () => partnerSaid(p.deviceId, nonce));
  try {
    await waitFor(() => hasReceipt(p.deviceId, nonce) || partnerSaid(p.deviceId, nonce) !== null,
      CHAT_EVENTS, TESTHAUS_ARRIVE_WAIT_MS, signal, 'das Haus kam nicht an');
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error(`das Haus kam dort nicht an (${TESTHAUS_ARRIVE_WAIT_MS / 1000} s gewartet)`);
  }
  if (!hasReceipt(p.deviceId, nonce)) throw new Error(partnerSaid(p.deviceId, nonce) ?? 'keine Quittung');
}

/** Waits for the first house-line frame of `spaceId` that `match` takes; registered before `send` runs. */
export async function houseLineAnswer(spaceId: string, match: (f: HouseLineFrame) => boolean, send: () => unknown, waitMs: number, signal: AbortSignal, what: string): Promise<HouseLineFrame> {
  let off: () => void = () => {};
  try {
    return await new Promise<HouseLineFrame>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${what} kam nicht über die Leitung des Knotens (${waitMs / 1000} s gewartet)`)), waitMs);
      const abort = () => { clearTimeout(timer); reject(new Error('abgebrochen')); };
      signal.addEventListener('abort', abort, { once: true });
      off = onHouseLineFrame((sp, frame) => {
        if (sp !== spaceId || !match(frame)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(frame);
      });
      try {
        if (send() === false) { clearTimeout(timer); reject(new Error(`${what}: die Leitung nahm den Rahmen nicht an`)); }
      } catch (err) { clearTimeout(timer); reject(err); }
    });
  } finally {
    off();
  }
}

/**
 * 6525bw (card 6.50/6.73 „A deleted chat goes for every member, measured",
 * P10; 2957, 5922): a chat the founder deletes disappears at a member that is
 * online and at one that was away, and does not come back — measured between
 * two devices of the standing Testhaus. Runs on {@link CHAT_DELETE_ROLE}
 * (the member); the founder edge-laptop (Prüf-A) answers in
 * chat-delete-partner.ts:
 *  - `line`: this device's house line to the node stands open;
 *  - `made`: the founder adds „Prüf-Kanal <nonce>" and „Prüf-Kanal <nonce>
 *    weg" (readable by this member's role, not public); within 60 s (asking
 *    the founder every 15 s, as an open house does) both stand in this
 *    device's copy of the Testhaus and its role may read them;
 *  - `online`: the founder deletes the first while this device is on; within
 *    60 s of its word (asking every 15 s) it is gone here and its id stands
 *    in this copy's deletion list — no reload;
 *  - `away`: this device steps off the server (away.ts) for
 *    {@link CHAT_DELETE_AWAY_MS}; the founder deletes the second meanwhile;
 *    back, the house line stands open again;
 *  - `back`: within 60 s of the return the second chat is gone here too — the
 *    return's own ask (`askHouseStateOnReturn`, 5922), then every 15 s;
 *  - `stays`: 30 s later, after one more ask, neither probe chat came back;
 *  - `others`: every other chat this device held before the run is still
 *    there (new ones of other runs do not count);
 *  - `founder-back`: the founder deleted whatever probe chat still stood and
 *    answered with its receipt — the standing house keeps nothing.
 * Not here: the dialog's „Abbrechen" stage (`house.delete-stages` `chat`) and
 * the posts in the chat (P10 „Prüf-B writes"; a post is not needed for the
 * list). Once a day. Figures: `onlineMs` (founder's word → gone here), `backMs`
 * (return → gone here).
 */
export const CHAT_DELETE_ROLE: TestRoleName = 'grosseltern';

/**
 * The app's dialogs that are open now. A closed AppDialog stays in the DOM
 * with `data-state="closed"` while its exit animation runs (200–300 ms; WebKit
 * off-screen may skip it, Chromium and Firefox do not) — counting it as still
 * standing made `house.delete-stages` red on every Chromium/Firefox device
 * (6129). Every scenario asking „is a question still there?" or clicking a
 * dialog button reads through this.
 */
export const openDialogs = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role="alertdialog"],[role="dialog"]'))
  .filter((d) => d.getAttribute('data-state') !== 'closed');

/**
 * 3278k (card 6.25): the house call on the device's own engine, against the
 * real server. This device founds a test house, joins its call the way the
 * house screen does (`SpaceCallManager`, the line proof as call auth, its own
 * microphone), and the server seats it: the joined frame names it, the call
 * starts as mesh (a test house has no node, so no SFU), and the house's call
 * info counts one. Then it hangs up — the seat is free again — and closes the
 * house.
 *
 * Alone in the call: no second device joins, so no media flows and no key is
 * handed on (that is the 1:1 call scenarios' and the rig's part). What it
 * measures is what only a device can: the house call's join through this
 * device's WebView — microphone, socket, proof — and its clean hang-up.
 *
 * Runs on the founding device of the house scenarios (elternteil, level 18)
 * once an hour, like `house.family` (each run anchors a house). While the
 * microphone belongs to a partner's 1:1 call, it waits; during its own call
 * the partner half answers announcements „busy" (`setOwnCall`).
 */
export const HOUSE_CALL_WAIT_MS = 300_000;

export async function houseCallInfo(spaceId: string): Promise<number | null> {
  const token = getSessionToken();
  if (!token) return null;
  try {
    const res = await fetch(apiUrl(`/space-call/${encodeURIComponent(spaceId)}/info`), { headers: { 'x-session-token': token } });
    if (!res.ok) return null;
    const j = await res.json();
    return typeof j?.participantCount === 'number' ? j.participantCount : null;
  } catch {
    return null;
  }
}

/** The guardian's own view of its children (signed /whoami, as FamilyTab loads it); the cache follows it. */
export async function linkedChildRows(identity: UserIdentity): Promise<Array<{ child_id: string; group_id?: string | null; fsk_stufe?: number }>> {
  const r = await fetch(await buildWhoamiUrl(identity));
  if (!r.ok) throw new Error(`der Server gab die eigenen Kinder nicht heraus (${r.status})`);
  const rows = ((await r.json()) as { linked_children?: unknown }).linked_children;
  if (!Array.isArray(rows)) return [];
  saveLinkedChildrenFromServer(rows);
  return rows as Array<{ child_id: string; group_id?: string | null; fsk_stufe?: number }>;
}
