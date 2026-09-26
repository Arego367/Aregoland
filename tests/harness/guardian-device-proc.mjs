// 2138 — ONE guardian device, in a process of its own, with the real receive
// wiring.
//
// WHY A PROCESS OF ITS OWN. The guardian's decision log, its linked-children
// list, its session token and its identity all live in the app's storage and
// module state. In the child's process they would have to be swapped in and out
// around every call (that is what `guardian-relay-zustellung.smoke.mjs` does,
// and why it does not drive `handleGuardianRelay`). Here they are simply this
// process's own, and the only thing that crosses to the child is the wire.
//
// WHAT RUNS HERE IS THE APP'S CODE. A `child_guardian_relay` frame goes into
// `createChildActionHandlers(...).handleGuardianRelay` — opening, filing into
// `child-decision-log.ts`, and the receipt through the real `relayToInbox` on
// Node's own WebSocket. Coming back online announces the device with the real
// `pullChildGuardianStates`, exactly once per line.
//
// PROTOCOL. The parent writes one JSON command per line on stdin; every command
// is answered with `@@RIG {"type":"reply",...}`. Everything else on stdout (app
// logging) is ignored by the parent. The port comes in as `RIG_PORT`.

const PORT = process.env.RIG_PORT;
if (!PORT) throw new Error("RIG_PORT missing");

// ── Browser globals (set before the imports) ────────────────────────────────
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.sessionStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
};
globalThis.window = globalThis;
globalThis.location = {
  protocol: "http:", host: `127.0.0.1:${PORT}`, hostname: "127.0.0.1",
  href: `http://127.0.0.1:${PORT}/`, origin: `http://127.0.0.1:${PORT}`,
};
// The app's same-origin paths (`fetch('/identity/list')`) go to the test server,
// as the page's origin would send them.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  realFetch(typeof input === "string" && input.startsWith("/") ? `http://127.0.0.1:${PORT}${input}` : input, init);
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { online } = await import("../../signaling-server/test-child-identity.mjs");
const { setSessionToken } = await import("../../src/app/auth/session-token.ts");
const { createChildActionHandlers } = await import("../../src/app/hooks/use-child-actions.ts");
const { pullChildGuardianStates } = await import("../../src/app/lib/child-guardian-state.ts");
const { loadChildDecisionLog } = await import("../../src/app/lib/child-decision-log.ts");

const emit = (obj) => process.stdout.write(`@@RIG ${JSON.stringify(obj)}\n`);

let keys = null;       // { id, jwk, priv } for `online()`
let identity = null;   // the app identity
let ws = null;
let envelopes = 0;
let handlers = null;

const commands = {
  /** Become this guardian device: identity, own account, anchor, one linked child. */
  async init({ identity: id, eudi, childId }) {
    identity = id;
    const priv = await crypto.subtle.importKey("jwk", id.privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    keys = { id: id.deviceId, jwk: id.publicKeyJwk, priv };
    localStorage.setItem("aregoland_identity", JSON.stringify(id));
    localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId, displayName: "Kind", fsk_stufe: 12 }]));
    localStorage.setItem("aregoland_account_devices", JSON.stringify({
      [id.deviceId]: { deviceId: id.deviceId, publicKeyJwk: id.publicKeyJwk, isMain: true },
    }));
    localStorage.setItem("aregoland_eudi_hash", eudi);
    handlers = createChildActionHandlers({
      identity: id,
      manager: {},
      updateContactStatus: () => {},
      setContactsVersion: () => {},
      setChatListVersion: () => {},
    });
    return true;
  },
  /** Line up, as the app does on start: sign on, then announce to the children. */
  async up() {
    ws = await online(PORT, keys, { fsk: 18, onAuthOk: (m) => { if (m.session_token) setSessionToken(m.session_token); } });
    ws.on("message", (m) => {
      let msg;
      try { msg = JSON.parse(m.toString()); } catch { return; }
      if (msg.type === "child_guardian_relay") {
        envelopes++;
        handlers.handleGuardianRelay(msg);
      }
    });
    pullChildGuardianStates(ws);
    return true;
  },
  async down() {
    const w = ws;
    ws = null;
    try { w?.close(); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 200));
    return true;
  },
  async state() {
    return { envelopes, log: loadChildDecisionLog() };
  },
};

let chain = Promise.resolve();
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const { id, cmd, args } = JSON.parse(line);
    chain = chain.then(async () => {
      try {
        emit({ type: "reply", id, result: await commands[cmd](args ?? {}) });
      } catch (err) {
        emit({ type: "reply", id, error: String(err?.stack ?? err) });
      }
    });
  }
});
process.stdin.on("end", () => { void chain.then(async () => { await commands.down(); process.exit(0); }); });
emit({ type: "ready" });
