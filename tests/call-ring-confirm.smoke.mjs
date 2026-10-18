// Ring confirmation for the 1:1 call (caller side).
//
// „Es klingelt …" may only stand when the callee's device really rings. Until
// its `ringing` call signal arrives the caller keeps the connecting screen
// („Sichere Verbindung wird erstellt …", only „Abbrechen"); an older callee
// never sends it, so after RING_CONFIRM_FALLBACK_MS the caller shows
// „Es klingelt …" anyway and is never stuck.
//
// Part 1 drives the pure gate and the window-state helper with fake timers.
// Part 2 reads the wiring from the source: who sends the signal, who may open
// the gate, and that the call window takes its state from the helper.
//
// Counter-checks (each alone → red): drop `this.ringConfirm.arm()` from
// startCall; drop the 'ringing' enqueue in handleOffer; move the banner's
// sendCallSignal above `if (!decision.enabled) return;`; remove the `isCaller`
// condition from the 'ringing' case; pass `callState` straight to CallOverlay.
//
// Run:  npx tsx tests/call-ring-confirm.smoke.mjs

import { readFileSync } from "node:fs";
import {
  RingConfirmGate,
  RING_CONFIRM_FALLBACK_MS,
  dialOverlayState,
} from "../src/app/lib/call-ring-confirm.ts";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ── Fake timers ───────────────────────────────────────────────────────────
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const pending = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; pending.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (id) => { pending.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...pending]) {
        if (t.at <= now) { pending.delete(id); t.fn(); }
      }
    },
    count: () => pending.size,
  };
}
function gate() {
  const timers = fakeTimers();
  const events = [];
  const g = new RingConfirmGate((on, reason) => events.push([on, reason]), timers);
  return { g, timers, events };
}

// ── 1. The gate ───────────────────────────────────────────────────────────
console.log("\n— Gate —");
ok("fallback is a short wait (a few seconds)", RING_CONFIRM_FALLBACK_MS >= 2_000 && RING_CONFIRM_FALLBACK_MS <= 6_000);

{
  const { g, timers, events } = gate();
  ok("starts unconfirmed", !g.isConfirmed());
  g.arm();
  timers.advance(RING_CONFIRM_FALLBACK_MS - 1);
  ok("armed: still unconfirmed just before the fallback", !g.isConfirmed() && events.length === 0);
  g.confirm();
  ok("callee's answer confirms at once", g.isConfirmed() && events.length === 1 && events[0][1] === "peer");
  ok("and stops the fallback timer", timers.count() === 0);
  g.confirm();
  ok("a second answer (banner + call window) fires nothing new", events.length === 1);
  g.reset();
  ok("reset after the call: unconfirmed again, one change event", !g.isConfirmed() && events.length === 2 && events[1][0] === false);
}
{
  const { g, timers, events } = gate();
  g.arm();
  timers.advance(RING_CONFIRM_FALLBACK_MS);
  ok("old callee (no answer): the fallback opens the gate", g.isConfirmed() && events.length === 1 && events[0][1] === "fallback");
  g.confirm();
  ok("a late answer after the fallback changes nothing", events.length === 1);
}
{
  const { g, timers, events } = gate();
  g.arm();
  g.reset();
  timers.advance(RING_CONFIRM_FALLBACK_MS * 2);
  ok("ended before the fallback: timer gone, no event", !g.isConfirmed() && events.length === 0 && timers.count() === 0);
}
{
  const { g, timers } = gate();
  g.arm();
  g.arm();
  ok("arming twice keeps one timer", timers.count() === 1);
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
const cmSrc = read("src/app/lib/call-manager.ts");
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

const startCall = between(cmSrc, "async startCall(", "async handleSignal(");
ok("caller arms the gate right after the offer goes out",
  /enqueueSignal\(this\.offerSignal\);[\s\S]{0,200}this\.ringConfirm\.arm\(\)/.test(startCall));

const handleOffer = between(cmSrc, "private async handleOffer(", "async acceptCall(");
ok("callee sends 'ringing' once its window rings ('incoming')",
  /this\.setState\('incoming'\);[\s\S]{0,400}enqueueSignal\(\{ _t: 'call', action: 'ringing'/.test(handleOffer));
const busy = between(handleOffer, "} else if (this.state !== 'idle') {", "return;");
ok("a busy callee does not send 'ringing'", busy !== "" && !busy.includes("'ringing'"));

ok("only the caller's own ringing attempt is confirmed by the signal",
  /case 'ringing':[\s\S]{0,300}if \(this\.state === 'ringing' && this\.isCaller\) \{?\s*this\.ringConfirm\.confirm\(\);/.test(cmSrc));
ok("a callaccept (accepted on the locked device) also counts as rung",
  /noteRemoteAcceptPending\(\): void \{[\s\S]{0,400}this\.ringConfirm\.confirm\(\)/.test(cmSrc));
ok("cleanup resets the gate", /private cleanup\(\): void \{[\s\S]{0,1200}this\.ringConfirm\.reset\(\)/.test(cmSrc));

ok("orchestrator never opens a call from a stray 'ringing'",
  /signal\.action === "ringing"( \|\| signal\.action === "accepted")?\) return;/.test(orch));
ok("orchestrator: any target that rings counts (fan-out)",
  /m\.onPeerRingingChange\(\(\) => this\.emitPeerRinging\(\)\)/.test(orch));

ok("chat listens to the flag", chat.includes("cm.onPeerRingingChange(setPeerRinging);"));
ok("call window takes its state from the helper",
  chat.includes("callState={dialOverlayState(callState, outgoingDialing, peerRinging)}"));

const offerBranch = between(p2p, "if (signal.action === 'offer') {\n        const chat = loadPersistedChats()", "} else if (signal.action === 'ice' && pendingCallOfferRef.current)");
const gateAt = offerBranch.indexOf("if (!decision.enabled) return;");
const bannerAt = offerBranch.indexOf("setIncomingCall({");
const sendAt = offerBranch.indexOf("action: 'ringing'");
ok("banner path sends 'ringing' only after the banner is shown",
  gateAt > 0 && bannerAt > gateAt && sendAt > bannerAt);
const strangerAt = offerBranch.indexOf("routeStrangerForChildLock(");
ok("no 'ringing' before the stranger/child gate", strangerAt > 0 && sendAt > strangerAt);

console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
