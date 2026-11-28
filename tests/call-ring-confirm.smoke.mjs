// Ring confirmation for the 1:1 call (caller side).
//
// „Es klingelt …" may only stand when the callee's device really rings. Until
// its `ringing` call signal arrives the caller keeps the connecting screen
// („Sichere Verbindung wird erstellt …", only „Abbrechen"); an older callee
// never sends it, so after RING_CONFIRM_FALLBACK_MS the caller shows
// „Es klingelt …" anyway and is never stuck.
//
// Part 1 drives the gate in the call's state machine (`call-machine.ts`, N2
// 3851j: its `ringConfirm` deadline and `peerRinging`) and the window-state
// helper. Part 3 reads the wiring from the source: the banner path, the
// orchestrator, and that the call window takes its state from the helper.
//
// Counter-checks (each alone → red): drop the `ringConfirm` arm in the
// machine's offerMade; drop the 'ringing' enqueue in its offer; move the
// banner's sendCallSignal above `if (!decision.enabled) return;`; remove the
// `isCaller` condition from the 'ringing' case; pass `callState` straight to
// CallOverlay.
//
// Run:  npx tsx tests/call-ring-confirm.smoke.mjs

import { readFileSync } from "node:fs";
import { dialOverlayState } from "../src/app/lib/call-ring-confirm.ts";
import { CallMachine, RING_CONFIRM_FALLBACK_MS } from "../src/app/lib/call-machine.ts";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ── The machine as the caller and the callee drive it ────────────────────
const SDP = "v=0\r\n";
/** A caller whose offer went out; `events` = every peerRinging command. */
function caller() {
  const m = new CallMachine();
  m.setDeviceIds("AL-A", "AL-B");
  const events = [];
  const act = (ev) => {
    const cmds = m.act(ev);
    for (const c of cmds) if (c.c === "peerRinging") events.push([c.ringing, c.reason]);
    return cmds;
  };
  act({ e: "start", callType: "audio" });
  const gen = m.read().gen;
  act({ e: "outgoingPc", gen });
  const offer = act({ e: "offerMade", gen, sdp: SDP });
  return { m, act, events, offer };
}
const armsConfirm = (cmds) => cmds.some((c) => c.c === "arm" && c.timer === "ringConfirm" && c.ms === RING_CONFIRM_FALLBACK_MS);
const clearsConfirm = (cmds) => cmds.some((c) => c.c === "clear" && c.timer === "ringConfirm");
const remote = (action) => ({ e: "signal", signal: { action, callType: "audio" } });

// ── 1. The gate ───────────────────────────────────────────────────────────
console.log("\n— Gate —");
ok("fallback is a short wait (a few seconds)", RING_CONFIRM_FALLBACK_MS >= 2_000 && RING_CONFIRM_FALLBACK_MS <= 6_000);

{
  const { m, act, events, offer } = caller();
  ok("caller arms the gate right after the offer goes out", armsConfirm(offer) && offer.findIndex((c) => c.c === "sendOffer") < offer.findIndex((c) => c.c === "arm" && c.timer === "ringConfirm"));
  ok("starts unconfirmed", !m.read().peerRinging && events.length === 0);
  const confirm = act(remote("ringing"));
  ok("callee's answer confirms at once", m.read().peerRinging && events.length === 1 && events[0][1] === "peer");
  ok("and stops the fallback timer", clearsConfirm(confirm));
  act(remote("ringing"));
  ok("a second answer (banner + call window) fires nothing new", events.length === 1);
  act({ e: "hangup" });
  ok("cleanup resets the gate: unconfirmed again, one change event", !m.read().peerRinging && events.length === 2 && events[1][0] === false);
}
{
  const { m, act, events } = caller();
  act({ e: "timer", timer: "ringConfirm" });
  ok("old callee (no answer): the fallback opens the gate", m.read().peerRinging && events.length === 1 && events[0][1] === "fallback");
  act(remote("ringing"));
  ok("a late answer after the fallback changes nothing", events.length === 1);
}
{
  const { m, act, events } = caller();
  const end = act({ e: "hangup" });
  act({ e: "timer", timer: "ringConfirm" });
  ok("ended before the fallback: timer gone, no event", clearsConfirm(end) && !m.read().peerRinging && events.length === 0);
}
{
  const { act, events } = caller();
  act({ e: "acceptPending", now: 1 });
  ok("a callaccept (accepted on the locked device) also counts as rung", events.length === 1 && events[0][1] === "peer");
}
{
  // The callee: 'ringing' goes out once its window rings, never as a busy answer.
  const m = new CallMachine();
  const offer = m.act({ e: "signal", signal: { action: "offer", callType: "video", sdp: SDP } });
  const at = (pred) => offer.findIndex(pred);
  ok("callee sends 'ringing' once its window rings ('incoming')",
    at((c) => c.c === "state" && c.state === "incoming") >= 0
      && at((c) => c.c === "enqueue" && c.signal.action === "ringing") > at((c) => c.c === "state" && c.state === "incoming"));
  const busy = m.act({ e: "signal", signal: { action: "offer", callType: "video", sdp: "v=1\r\n" } });
  ok("a busy callee does not send 'ringing'", busy.some((c) => c.c === "send" && c.signal.action === "hangup") && !busy.some((c) => c.c === "enqueue" && c.signal.action === "ringing"));
  const stray = m.act(remote("ringing"));
  ok("only the caller's own ringing attempt is confirmed by the signal", !stray.some((c) => c.c === "peerRinging") && !m.read().peerRinging);
}

// ── 2. What the call window shows ─────────────────────────────────────────
console.log("\n— Window state —");
ok("tapped „Anrufen“, no line yet → dialing", dialOverlayState("idle", true, false) === "dialing");
ok("nothing going on → idle", dialOverlayState("idle", false, false) === "idle");
ok("offer out, callee's device not ringing yet → still dialing", dialOverlayState("ringing", false, false) === "dialing");
ok("callee's device rings → ringing („Es klingelt …“)", dialOverlayState("ringing", false, true) === "ringing");
for (const s of ["incoming", "connecting", "active", "ended"]) {
  ok(`${s} passes through unchanged (with or without the flag)`,
    dialOverlayState(s, false, false) === s && dialOverlayState(s, true, true) === s);
}

// ── 3. Wiring in the source ───────────────────────────────────────────────
console.log("\n— Wiring —");
const orch = read("src/app/lib/call-orchestrator.ts");
const chat = read("src/app/components/ChatScreen.tsx");
const p2p = read("src/app/hooks/use-p2p-handlers.ts");
const sig = read("src/app/lib/p2p-manager.ts");

const between = (src, a, b) => {
  const i = src.indexOf(a);
  if (i < 0) return "";
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? "" : src.slice(i, j);
};

ok("'ringing' is an action of the existing call signal (no new kind)", /action: 'offer' \| 'answer' \| 'ice' \| 'hangup' \| 'ringing'/.test(sig));

// 4932f: which signals open a call for an unknown room is the core's (`fan_out.rs`, `opens`).
const fanOut = read("core/src/cards/app/fan_out.rs");
ok("orchestrator never opens a call from a stray 'ringing'",
  /if \(!fanAsk<boolean>\("opens", \{ action: signal\.action \}\)\) return;/.test(orch)
    && /is\(act, "ringing"\) \|\| is\(act, "accepted"\)/.test(fanOut));
ok("orchestrator: any target that rings counts (fan-out)",
  /m\.onPeerRingingChange\(\(\) => this\.emitPeerRinging\(\)\)/.test(orch));

ok("chat listens to the flag", chat.includes("cm.onPeerRingingChange(setPeerRinging);"));
ok("call window takes its state from the helper",
  chat.includes("callState={dialOverlayState(callState, outgoingDialing, peerRinging)}"));

const offerBranch = between(p2p, "if (signal.action === 'offer') {\n        const chat = loadPersistedChats()", "} else if (signal.action === 'ice' && pendingCallOfferRef.current)");
const gateAt = offerBranch.indexOf("if (!decision.enabled) {");
const bannerAt = offerBranch.indexOf("setIncomingCall({");
const sendAt = offerBranch.indexOf("action: 'ringing'");
ok("banner path sends 'ringing' only after the banner is shown",
  gateAt > 0 && bannerAt > gateAt && sendAt > bannerAt);
const strangerAt = offerBranch.indexOf("routeStrangerForChildLock(");
ok("no 'ringing' before the stranger/child gate", strangerAt > 0 && sendAt > strangerAt);

console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
