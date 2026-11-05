// 4014b — the house chat's records run on the core (card 6 part 7b): the
// record and wire rules of `space-chats.ts` are adapters. This drives the
// real adapters over the real core.
//
//   1 the door: a neighbour channel's message stays out, unknown fields do not travel
//   2 a message is saved once — a replay with a fresh id is the same message — and the change event fires
//   3 a malformed decrypted payload throws SpaceChatPayloadInvalidError with its sentence
//   4 the pending buffer holds one entry per id and gives back how many it removed
//   5 the back-fill plan: another channel's entry is left out, my own goes with my key
//
// MUTANT (tests/mutants/tests/house-chat-records-adapter.smoke.mjs.patch):
// the door hands the frame back as it came → ✗ 1.
//
// Lauf: npx tsx tests/house-chat-records-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.CustomEvent ??= class CustomEvent extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const C = await import("../src/app/lib/space-chats.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const A = "a1a1a1a1a1a1a1a1a1a1a1a1";
const CH = "ch-general";
const signed = (o = {}) => ({
  id: "m-1", channelId: CH, authorId: A, authorName: "", text: "", timestamp: "2026-11-05T10:00:00.000Z",
  sig: "c2lnLTE=", sig2: "c2lnLTI=", senderPublicKeyJwk: { kty: "EC" }, enc: { algo: "aes-gcm-v1", iv: "aXY=", ct: "Y3Q=" }, ...o,
});

// 1
ok(C.acceptIncomingWire(signed({ channelId: "ch-news" }), CH) === null, "1 a neighbour channel's message stays out");
const kept = C.acceptIncomingWire(signed({ junk: "x".repeat(1000), mediaId: "local" }), CH);
ok(kept && !("junk" in kept) && !("mediaId" in kept) && Object.keys(kept)[0] === "id", "1 unknown fields do not travel", JSON.stringify(kept && Object.keys(kept)));

// 2
events.length = 0;
ok(await C.saveSpaceChatMessage(CH, signed()) === true, "2 a message is saved");
ok(events.includes("aregoland:space-chats-changed"), "2 the change event fires", JSON.stringify(events));
ok(await C.saveSpaceChatMessage(CH, signed({ id: "fresh" })) === true && C.loadSpaceChatMessages(CH).length === 1, "2 a replay with a fresh id is the same message", JSON.stringify(C.loadSpaceChatMessages(CH).map((m) => m.id)));
ok(C.isSpaceChatMessageStored(CH, signed({ id: "other" })) && C.findSpaceChatMessage(CH, "m-1")?.id === "m-1", "2 it is found by its signature and by its id");

// 3
let threw = null;
try { C.applyDecryptedContent(signed(), { text: "a", type: "text/html" }); } catch (e) { threw = e; }
ok(threw instanceof C.SpaceChatPayloadInvalidError && threw.message === "invalid decrypted space-chat payload: unknown type", "3 a malformed payload throws with its sentence", threw?.message);
const filled = C.applyDecryptedContent(signed(), { text: "Hallo", authorName: "Ana", authorId: "forged" });
ok(filled.text === "Hallo" && filled.authorName === "Ana" && filled.authorId === A, "3 a good payload fills the message, never its author");

// 4
ok(C.addPendingDecrypt(CH, signed()) && C.addPendingDecrypt(CH, signed({ text: "again" })) && C.loadPendingDecrypt(CH).length === 1, "4 one entry per id");
ok(C.removePendingDecrypt(CH, ["m-1"]) === 1 && C.removePendingDecrypt(CH, ["m-1"]) === 0, "4 the count of what it removed");

// 5
ok(C.backfillPlan(signed({ channelId: "ch-news" }), CH, A, false) === null, "5 another channel's entry is left out");
const plan = C.backfillPlan(signed(), CH, A, false);
ok(plan?.key === "own" && plan.inline === true && C.backfillPlan(signed({ fileHash: "h" }), CH, "other", false)?.key === "received", "5 my own goes with my key", JSON.stringify(plan));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
