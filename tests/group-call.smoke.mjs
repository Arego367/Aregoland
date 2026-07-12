// Smoke-Test für den Gruppen-Anruf-Unterbau (src/app/lib/group-call.ts).
//
// Abgesichert:
//   • generateGroupCallSpaceId: Format `group:<24hex>`, je Aufruf frisch.
//   • buildGroupCallE2EE: eigener 32-Byte-Key entsteht beim Bauen; distribute
//     schickt ihn an alle Peers außer mir; rotateAndDistribute erzeugt einen
//     NEUEN Key, feuert das Change-Event (eigener Worker zieht nach) und
//     verteilt an die Verbleibenden (Forward Secrecy).
//   • applyIncomingGroupCallKey: nur `call:group:`-Channels werden übernommen;
//     danach liefert loadPeerKey die Bytes.
//   • cleanupGroupCallKeys: eigener + empfangene Keys des Calls sind weg.
//
// Läuft als:  npx tsx tests/group-call.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
const listeners = new Map();
globalThis.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
};
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (ev) => {
  for (const fn of listeners.get(ev.type) ?? []) fn(ev);
  return true;
};
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const {
  generateGroupCallSpaceId, isGroupCallSpaceId, groupCallChannelId,
  buildGroupCallE2EE, applyIncomingGroupCallKey, cleanupGroupCallKeys,
  MAX_GROUP_CALL_MEMBERS,
} = await import("../src/app/lib/group-call.ts");
const { loadOwnSenderKey, loadReceivedSenderKey } = await import("../src/app/lib/sender-keys.ts");

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

const ME = "AC-ME";
const A = "AC-AAAA";
const B = "AC-BBBB";

// 1) Id-Format
const id1 = generateGroupCallSpaceId();
const id2 = generateGroupCallSpaceId();
check("Id-Format group:<24hex>", /^group:[0-9a-f]{24}$/.test(id1));
check("Ids je Aufruf frisch", id1 !== id2);
check("isGroupCallSpaceId erkennt group:", isGroupCallSpaceId(id1) && !isGroupCallSpaceId("space-1"));
check("Cap ist die Mesh-Grenze 8", MAX_GROUP_CALL_MEMBERS === 8);

// 2) E2EE-Bridge: eigener Key + Verteilung
const sent = [];
const e2ee = buildGroupCallE2EE(id1, ME, (peer, msg) => sent.push({ peer, msg }));
const chan = groupCallChannelId(id1);
const own = await e2ee.loadOwnKey();
check("Eigener Key entsteht (32 Bytes)", own instanceof Uint8Array && own.length === 32);
check("Key liegt unter call:<callSpaceId>", loadOwnSenderKey(chan) !== null);

await e2ee.distribute([A, B, ME]);
check("distribute schickt an alle Peers außer mir", sent.length === 2 && sent.some((s) => s.peer === A) && sent.some((s) => s.peer === B));
check("Key-Paket trägt Channel + Absender", sent[0].msg._t === "group_call_key" && sent[0].msg.channelId === chan && sent[0].msg.senderDeviceId === ME);

// 3) Empfang: nur call:group:-Channels
applyIncomingGroupCallKey({ _t: "group_call_key", channelId: "call:space-1", senderDeviceId: A, keyBase64: "Zm9v", generatedAt: "x" });
check("Fremder Channel wird ignoriert", loadReceivedSenderKey(A, "call:space-1") === null);
applyIncomingGroupCallKey({ _t: "group_call_key", channelId: chan, senderDeviceId: A, keyBase64: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))), generatedAt: "x" });
const peerKey = await e2ee.loadPeerKey(A);
check("Empfangener Key ist ladbar (32 Bytes)", peerKey instanceof Uint8Array && peerKey.length === 32 && peerKey[0] === 7);

// 4) Rotation: neuer Key, Event, Verteilung an Verbleibende
let changedChannel = null;
const unsub = e2ee.subscribeKeyChanges((c) => { changedChannel = c; });
const before = loadOwnSenderKey(chan).keyBase64;
sent.length = 0;
await e2ee.rotateAndDistribute([A]);
const after = loadOwnSenderKey(chan).keyBase64;
check("Rotation erzeugt neuen Key", before !== after);
check("Rotation feuert das Change-Event", changedChannel === chan);
check("Rotation verteilt nur an Verbleibende", sent.length === 1 && sent[0].peer === A && sent[0].msg.keyBase64 === after);
unsub();

// 5) Aufräumen nach Call-Ende
cleanupGroupCallKeys(id1);
check("Eigener Key ist weg", loadOwnSenderKey(chan) === null);
check("Empfangene Keys des Calls sind weg", loadReceivedSenderKey(A, chan) === null);

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
