// 3901b — card 6's house store on the core (start module), as the web uses it.
//
// The house store, the appearance, the list records, the ids, the emojis and
// the network helper run in `core/src/cards/house/`; the web files are
// adapters through `src/app/lib/core/house-core.ts`. The core's own tests
// prove the rules against the web's vectors (vectors_house_store.rs) and
// under attack (attack_house_store.rs). This smoke holds what the core keeps
// as its own copy EQUAL to what the web still names:
//
// HOLDS:
//   H1  every accent × ground of theme.ts is a house look, nothing beside them
//   H2  a stored house without features reads ALL_FEATURES_ON
//   H3  every field of ERBFOLGE_ALTFELDER leaves a loaded house
//   H4  the deleted-id record keeps MAX_LIST_DELETED ids
//   H5  the emoji limits: 200 entries, a data URL of 256 KiB taken and one
//       more refused (since 5202at the web names them only through
//       emojiLimits(), the core's answer)
//   H6  an icon of APPEARANCE_IMAGE_MAX_CHARS taken, one more refused
//   H7  the adapters read and write the store through the core: a save is
//       read back, the change event fires once
//   H8  a house id binds its founder (the server hashes the same text)
//
// Runs as:  npx tsx tests/house-core.smoke.mjs
// Mutant:   tests/mutants/tests/house-core.smoke.mjs.patch — theme.ts gains a
//           ninth accent the core does not know: H1 goes red.

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
}

const D = await import("../src/app/lib/spaces-domain.ts");
const { ACCENT_CHOICES, TINT_CHOICES } = await import("../src/app/lib/theme.ts");
const { sanitizeSpaceLook } = await import("../src/app/lib/space-look.ts");
const { noteListDeleted, MAX_LIST_DELETED } = await import("../src/app/lib/space-list-deleted.ts");
const E = await import("../src/app/lib/space-custom-emojis.ts");
const { createSpaceId, spaceIdBindsTo, isBoundSpaceId } = await import("../src/app/lib/space-id.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };

// H1
let all = true;
for (const accent of ACCENT_CHOICES) for (const background of TINT_CHOICES) {
  const got = sanitizeSpaceLook({ accent, background });
  if (got?.accent !== accent || got?.background !== background) all = false;
}
const strangers = ["orange", "red", "grey", "neutral", "warm", "Blue", "__proto__"].filter((x) => !ACCENT_CHOICES.includes(x));
const groundStrangers = ["amber", "teal", "pink", "Neutral", "constructor"].filter((x) => !TINT_CHOICES.includes(x));
ok(all && strangers.every((a) => sanitizeSpaceLook({ accent: a, background: "neutral" }) === undefined)
  && groundStrangers.every((b) => sanitizeSpaceLook({ accent: ACCENT_CHOICES[0], background: b }) === undefined),
  `H1 the core's looks are exactly theme.ts's ${ACCENT_CHOICES.length} × ${TINT_CHOICES.length}`);

// H2, H3
const old = { id: "s1", name: "Alt", createdAt: "2026-01-01T00:00:00.000Z" };
for (const f of D.ERBFOLGE_ALTFELDER) old[f] = 1;
localStorage.setItem("aregoland_spaces", JSON.stringify([old]));
const [h] = D.loadSpaces();
ok(JSON.stringify(h.features) === JSON.stringify(D.ALL_FEATURES_ON), "H2 a house without features reads ALL_FEATURES_ON");
ok(D.ERBFOLGE_ALTFELDER.every((f) => !(f in h)), "H3 the succession fields leave a loaded house");

// H4
const many = Array.from({ length: MAX_LIST_DELETED + 9 }, (_, i) => `id-${i}`);
ok(noteListDeleted(undefined, many)?.length === MAX_LIST_DELETED, `H4 the deleted record keeps ${MAX_LIST_DELETED} ids`);

// H5
const png = "data:image/png;base64,";
const e = (i, data = `${png}AAAA`) => ({ id: `e${i}`, spaceId: "s1", shortcode: `c${i}`, imageData: data, mime: "image/png", createdAt: "2026-01-01T00:00:00.000Z" });
const EL = E.emojiLimits();
const atCap = png + "A".repeat(256 * 1024 - png.length);
ok(EL.dataUrlMaxChars === 256 * 1024 && EL.perSpace === 200
  && E.sanitizeCustomEmojis(Array.from({ length: 205 }, (_, i) => e(i)), "s1").length === 200
  && E.sanitizeCustomEmojis([e(1, atCap)], "s1").length === 1
  && E.sanitizeCustomEmojis([e(1, `${atCap}A`)], "s1").length === 0,
  "H5 the emoji limits stand as they did");

// H6
const icon = (n) => D.sanitizeAppearance({ icon: { type: "image", value: "x".repeat(n) } });
ok(icon(D.APPEARANCE_IMAGE_MAX_CHARS)?.icon && icon(D.APPEARANCE_IMAGE_MAX_CHARS + 1) === undefined, "H6 the icon limit is the web's");

// H7
events.length = 0;
const saved = D.saveSpaces([{ ...h, name: "Neu" }]);
ok(saved && D.loadSpaces()[0].name === "Neu" && events.filter((t) => t === "aregoland:spaces-changed").length === 1,
  "H7 a save is read back through the core, the change event fires once");

// H8
const founder = "a1b2c3d4e5f6a1b2c3d4e5f6";
const id = await createSpaceId(founder);
ok(isBoundSpaceId(id) && await spaceIdBindsTo(id, `AC-${founder.toUpperCase()}`) && !(await spaceIdBindsTo(id, "b".repeat(24))),
  "H8 a new house id binds its founder and nobody else");

if (failed) { console.error(`house-core: ${failed} failed`); process.exit(1); }
console.log("house-core: all held");
