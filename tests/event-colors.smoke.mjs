// 4115 — free colour for appointments (`0 App Module.md` 0.1.42, „Free colour
// for appointments“). What must hold: the eight palette tones stay tone names
// (they move with light/dark); a hex colour is a free colour and keeps its
// value; the lettering on it is black or white by contrast; a free colour that
// equals no ready one is named „≈ <nearest>“; the own row never holds a colour
// twice and never runs empty.
//
// Runs as:  npx tsx tests/event-colors.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis.window ?? { dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} };

const c = await import("../src/app/lib/event-colors.ts");
const de = (await import("../src/i18n/locales/de.json", { with: { type: "json" } })).default;
const t = (key, opts = {}) => {
  let v = key.split(".").reduce((o, k) => (o == null ? o : o[k]), de);
  if (typeof v !== "string") return key;
  for (const [k, x] of Object.entries(opts)) v = v.replaceAll(`{{${k}}}`, String(x));
  return v;
};

// The ready colours.
ok(c.readyColors().length === 41, `41 ready colours: 36 in three shades + 5 greys (${c.readyColors().length})`);
const strong = c.readyColors().filter((x) => x.shade === "strong").map((x) => x.value);
ok(["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"].every((tone) => strong.includes(tone)),
  "the eight palette tones ARE the „Kräftig“ ready colours, stored as tone names");
ok(new Set(c.readyColors().map((x) => x.value)).size === 41, "no ready colour stands twice");

// Stored values.
ok(c.toEventColor("blue") === "blue", "a tone name stays a tone name");
ok(c.toEventColor("#d55c13") === "#D55C13", "a hex colour is a free colour and keeps its value (upper case)");
ok(c.toEventColor("#abc") === "#AABBCC", "short hex is widened");
ok(!c.isFreeColor("from-blue-600 to-cyan-500"), "a legacy gradient is no free colour");

// Lettering by contrast.
ok(c.inkFor("#FFFFFF") === "#000000", "white surface → black lettering");
ok(c.inkFor("#000000") === "#FFFFFF", "black surface → white lettering");
ok(c.inkFor("#FCA0A7") === "#000000", "a light colour (Rot hell) → black lettering");
ok(c.inkFor("#17559B") === "#FFFFFF", "a dark colour (Blau dunkel) → white lettering");
const paint = c.eventColorPaint("#FCA0A7");
ok(paint.style?.backgroundColor === "#FCA0A7" && paint.style?.color === "#000000", "a free colour paints by style with its lettering");
ok(c.eventColorPaint("blue").className.includes("bg-icon-blue-solid") && !c.eventColorPaint("blue").style,
  "a tone paints by its class (moves with the theme)");

// Names.
ok(c.shortColorName("blue", t) === "Blau", "a tone carries its palette name");
ok(c.shortColorName("#FCA0A7", t) === "Rot hell", "a ready hex carries its full name");
ok(c.shortColorName("#8F2E3D", t) === "Rot dunkel", "…also in the dark shade");
ok(c.shortColorName("#FCA0A8", t) === "≈ Rot hell", `a free colour is named after the nearest ready one (${c.shortColorName("#FCA0A8", t)})`);
ok(c.colorSentence("#FCA0A8", t) === "Farbe: ähnlich wie Rot hell", "the sentence under the preview says „ähnlich wie“");
ok(c.colorSentence("#C8C8C8", t) === "Farbe: Hellgrau", "a grey carries its own word");

// The own row.
ok(JSON.stringify(c.loadColorRow()) === JSON.stringify(c.DEFAULT_COLOR_ROW), "never changed: the eight palette tones");
ok(JSON.stringify(c.cleanColorRow(["blue", "#d55c13", "#D55C13", "blue"])) === JSON.stringify(["blue", "#D55C13"]),
  "the row never holds a colour twice");
ok(c.cleanColorRow([]).length === 8, "an empty row falls back to the start row — one always stays");
ok(c.cleanColorRow(["nonsense", 3, null]).length === 8, "junk from another device does not empty the row");
c.saveColorRow(["blue", "#D55C13"]);
ok(JSON.stringify(c.loadColorRow()) === JSON.stringify(["blue", "#D55C13"]), "a saved row reads back");
c.internalApplyColorRow(["green"]);
ok(JSON.stringify(c.loadColorRow()) === JSON.stringify(["green"]), "the row from an own device replaces it");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nevent-colors: all checks green");
