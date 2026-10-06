// Emoji picker German search words — regression net.
//
// Covered:
//   • every id in the German list exists in @emoji-mart/data;
//   • for German the merged data carries the German words (heart/joy/cat) and
//     keeps the English ones; the original data object is not mutated;
//   • for any other language the very same data object comes back;
//   • emoji-mart's own search (the real SearchIndex, fed the merged data)
//     finds "herz", "lachen" and "katze".
//
// Runs as:  npx tsx tests/emoji-keywords-de.smoke.mjs

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import data from "@emoji-mart/data";
import { EMOJI_KEYWORDS_DE, withGermanKeywords } from "../src/app/lib/emoji-keywords-de.ts";

let failed = 0;
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed++;
};

const ids = Object.keys(EMOJI_KEYWORDS_DE);
const missing = ids.filter((id) => !data.emojis[id]);
check(ids.length >= 200, `list covers ${ids.length} emoji (>= 200)`);
check(missing.length === 0, `all ids exist in @emoji-mart/data${missing.length ? ": " + missing.join(", ") : ""}`);
const bad = Object.entries(EMOJI_KEYWORDS_DE).flatMap(([id, w]) => w.filter((x) => /\s/.test(x) || x !== x.toLowerCase()).map((x) => `${id}:${x}`));
check(bad.length === 0, `keywords are single lowercase words${bad.length ? ": " + bad.join(", ") : ""}`);

const englishHeart = [...data.emojis.heart.keywords];
const de = withGermanKeywords(data, "de");
check(de !== data && de.emojis !== data.emojis, "German gets a copy");
check(de.emojis.heart.keywords.includes("herz") && englishHeart.every((k) => de.emojis.heart.keywords.includes(k)), "heart: herz + English kept");
check(de.emojis.joy.keywords.includes("lachen"), "joy: lachen");
check(de.emojis.cat.keywords.includes("katze"), "cat: katze");
check(JSON.stringify(data.emojis.heart.keywords) === JSON.stringify(englishHeart) && !data.emojis.heart.keywords.includes("herz"), "original data untouched");
check(withGermanKeywords(data, "de-AT").emojis.cat.keywords.includes("katze"), "de-AT counts as German");
for (const lang of ["en", "fr", "tr", undefined]) check(withGermanKeywords(data, lang) === data, `${lang ?? "no language"}: same data object`);

// The real emoji-mart search, resolved next to @emoji-mart/react (it is not a direct dependency).
const req = createRequire(import.meta.url);
const reactEntry = req.resolve("@emoji-mart/react");
const emojiMartPath = createRequire(reactEntry).resolve("emoji-mart");
globalThis.window ??= globalThis;
const emojiMart = await import(pathToFileURL(emojiMartPath).href);
const { init, SearchIndex } = emojiMart.init ? emojiMart : emojiMart.default;
await init({ data: de, i18n: {}, set: "native", locale: "de" });
for (const [word, id] of [["herz", "heart"], ["lachen", "joy"], ["katze", "cat"], ["daumen", "+1"], ["heart", "heart"]]) {
  const hits = ((await SearchIndex.search(word)) ?? []).map((e) => e.id);
  check(hits.includes(id), `search "${word}" finds ${id} (${hits.length} hits, first: ${hits.slice(0, 4).join(", ")})`);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall emoji-keywords-de checks passed");
