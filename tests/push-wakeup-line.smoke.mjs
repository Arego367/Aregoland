// 5207h — a locked phone sends its wake-ups over the proven line.
//
// THE FINDING (diagnose #286, 20.11.): a phone woken while locked could not
// sign (3712, `device_locked`), so it woke neither its peers nor the sender;
// a family round waited 5 h 31 min until the phone was opened. Its line stood
// on the kept proof the whole time.
//
// HOLDS (sendWakeup run for real, the line and fetch faked):
//   W1  locked + proven line → the `push_wakeup` frame goes, no HTTP request;
//       the frame carries sender, target, kind and no signature
//   W2  … the result is the line's status ("200")
//   W3  a refused frame keeps its status (429 stays 429, not swallowed)
//   W4  locked + no proven line → „Netzfehler" as before (the job is kept)
//   W5  unlocked → the signed HTTP request as before, no frame
//
// Runs as:  npx tsx tests/push-wakeup-line.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

class FakeLine {
  static OPEN = 1;
  constructor(status) { this.readyState = 1; this.status = status; this.sent = []; this.listeners = { message: new Set(), close: new Set() }; }
  addEventListener(t, fn) { this.listeners[t]?.add(fn); }
  removeEventListener(t, fn) { this.listeners[t]?.delete(fn); }
  send(raw) {
    const msg = JSON.parse(raw);
    this.sent.push(msg);
    setTimeout(() => {
      for (const fn of [...this.listeners.message]) fn({ data: JSON.stringify({ type: "push_wakeup_result", req: msg.req, status: this.status }) });
    }, 5);
  }
}
globalThis.WebSocket = FakeLine;
let fetched = 0;
globalThis.fetch = async () => { fetched++; return new Response("{}", { status: 200 }); };

const { noteProvenLine, resetProvenLineForTests } = await import("../src/app/lib/signal/line-wake.ts");
const { sendWakeup } = await import("../src/app/lib/signal/push-wakeup.ts");

// A key whose signature fails as a locked phone's does.
const locked = { get privateKeyJwk() { throw new Error("device_locked"); } };
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const unlocked = { privateKeyJwk: await crypto.subtle.exportKey("jwk", kp.privateKey) };
const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
const me = "a".repeat(24);
let n = 0;
const target = () => `${(++n).toString(16).padStart(24, "0")}`;

const line = new FakeLine(200);
noteProvenLine(line, true);
const r1 = await sendWakeup(me, locked, target(), pub, "revoke");
const frame = line.sent[0];
ok("W1 the frame went", line.sent.length === 1 && frame?.type === "push_wakeup");
ok("W1 … no HTTP request", fetched === 0);
ok("W1 … sender, target, kind, no signature", frame?.device_id === me && typeof frame?.target_device_id === "string" && frame?.kind === "revoke" && !("signature" in frame) && !("public_key_jwk" in frame));
ok("W2 the result is the line's status", r1 === "200");

const busy = new FakeLine(429);
noteProvenLine(busy, true);
ok("W3 a refused frame keeps its status", (await sendWakeup(me, locked, target(), pub, "message")) === "429");

resetProvenLineForTests();
ok("W4 no line → „Netzfehler“ as before", (await sendWakeup(me, locked, target(), pub, "message")) === "Netzfehler");

noteProvenLine(line, true);
const before = line.sent.length;
const r5 = await sendWakeup(me, unlocked, target(), pub, "message");
ok("W5 unlocked → the signed request", fetched === 1 && r5 === "200");
ok("W5 … no frame", line.sent.length === before);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
