// 4015e — the pieces of a download entry run on the core (card 6 part 8e):
// `space-download-chunks.ts` is an adapter. This drives the real adapter over
// the real core with the real AES of a bound piece.
//
//   1 an open entry stays whole up to a gibibyte, a bound one is cut from 8 MiB
//   2 pieces count at least one and lie under `<key>.c<i>`
//   3 an open and a bound piece go out and come back as they were
//   4 a piece read at another place, a shorter piece and a changed byte are refused
//
// MUTANT (tests/mutants/tests/house-download-chunks-adapter.smoke.mjs.patch):
// the adapter skips the check of the opened body → ✗ 4.
//
// Lauf: npx tsx tests/house-download-chunks-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const ch = await import("../src/app/lib/space-download-chunks.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const MiB = 1024 * 1024;
const refused = async (run) => { try { await run(); return ""; } catch (e) { return e.message; } };

// 1
ok(ch.chunkBytesFor("open", 1024 * MiB) === 0 && ch.chunkBytesFor("open", 1024 * MiB + 1) === 8 * MiB, "1 an open entry stays whole up to a gibibyte");
ok(ch.chunkBytesFor("bound", 8 * MiB) === 0 && ch.chunkBytesFor("bound", 8 * MiB + 1) === 8 * MiB && ch.chunkBytesFor("bound", -1) === 0, "1 a bound one is cut from its first full piece");
// 2
ok(ch.chunkCountFor(0, 8) === 1 && ch.chunkCountFor(20, 8) === 3 && ch.storedSizeFor(20, 8) === 20 + 3 * 80, "2 pieces count at least one, each costs 80 bytes");
ok(ch.chunkStorageKey("space-downloads/s/e", 4) === "space-downloads/s/e.c4", "2 a piece lies under <key>.c<i>");
// 3
const key = { keyId: "k1", keyBytes: new Uint8Array(32).map((_, i) => i * 5) };
const plain = new Uint8Array(500).map((_, i) => (i * 13) & 0xff);
const openFrame = new Uint8Array(await (await ch.buildChunkFrame({ index: 1, count: 3, plain, entryKey: null })).arrayBuffer());
const boundFrame = new Uint8Array(await (await ch.buildChunkFrame({ index: 1, count: 3, plain, entryKey: key })).arrayBuffer());
ok(String.fromCharCode(...openFrame.subarray(0, 4)) === "SDC1" && openFrame.length === 48 + 500, "3 an open piece carries its head and its bytes");
const back1 = await ch.readChunkFrame({ frame: openFrame, index: 1, count: 3, entryKey: null, expectedLength: 500 });
const back2 = await ch.readChunkFrame({ frame: boundFrame, index: 1, count: 3, entryKey: key, expectedLength: 500 });
ok(Buffer.from(back1).equals(Buffer.from(plain)) && Buffer.from(back2).equals(Buffer.from(plain)), "3 both come back as they were");
// 4
ok((await refused(() => ch.readChunkFrame({ frame: openFrame, index: 2, count: 3, entryKey: null }))) === "space_download_chunk_wrong_index", "4 a piece read at another place is refused");
const short = new Uint8Array(await (await ch.buildChunkFrame({ index: 1, count: 3, plain: plain.subarray(0, 400), entryKey: null })).arrayBuffer());
ok((await refused(() => ch.readChunkFrame({ frame: short, index: 1, count: 3, entryKey: null, expectedLength: 500 }))) === "space_download_chunk_wrong_length", "4 a shorter piece is refused");
const changed = openFrame.slice();
changed[changed.length - 1] ^= 1;
ok((await refused(() => ch.readChunkFrame({ frame: changed, index: 1, count: 3, entryKey: null }))) === "space_download_chunk_hash_mismatch", "4 a changed byte is refused");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
