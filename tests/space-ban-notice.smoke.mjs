// The ban notice and the signed ban string on the app side (3299, card 6.71).
//
// Checked:
//   • `spaceBanSetCanonical` is word for word the v3 form the server checks
//     (read from signaling-server/server.js, not copied by hand).
//   • `spaceBanNoticeFrom` takes the three answer forms (invite/join 403 body,
//     directory `ban` mark) and nothing else.
//   • `spaceBanNoticeText` says the fact, the end in the app language and
//     where objections go — the house's contact, or the fallback sentence —
//     and nothing more.
//   • the texts exist in `de`; the reason field's texts are gone in all 27.
//
// Runs as:  npx tsx tests/space-ban-notice.smoke.mjs

import { readFileSync, readdirSync } from "node:fs";
import i18n from "../src/i18n/i18n.ts";
import { spaceBanSetCanonical, spaceBanNoticeFrom, spaceBanNoticeText } from "../src/app/lib/space-bans.ts";

let fail = 0;
const ok = (cond, name) => { if (cond) console.log(`✓ ${name}`); else { fail++; console.error(`✗ ${name}`); } };
const eq = (a, b, name) => ok(a === b, `${name}${a === b ? "" : `: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`}`);

// ── The signed string, against the server's own template ───────────────────
const server = readFileSync("signaling-server/server.js", "utf8");
const tpl = /const canonicalV3 = `([^`]+)`/.exec(server)?.[1];
ok(!!tpl, "the server's v3 template is found");
const input = { space_id: "H1", device_id: "D1", until: "2026-12-31T22:59:59.999Z", objection_contact: "a | b@c ä", set_by: "C1" };
const serverForm = tpl
  .replace("${callerId}", "C1").replace("${space_id}", "H1").replace("${device_id}", "D1")
  .replace("${typeof until === 'string' ? until : ''}", input.until)
  .replace("${encodeURIComponent(typeof objection_contact === 'string' ? objection_contact : '')}", encodeURIComponent(input.objection_contact))
  .replace("${timestamp}", "42");
eq(spaceBanSetCanonical("C1", input, 42), serverForm, "app and server sign the same v3 string");
eq(spaceBanSetCanonical("C1", { ...input, until: null }, 42).split("|")[4], "", "open-ended signs an empty end");

// ── Reading the answer ───────────────────────────────────────────────────────
eq(JSON.stringify(spaceBanNoticeFrom({ error: "space_banned", space_id: "H1", banned_until: "2026-12-31T22:59:59.999Z", objection_contact: " AL-1 " })),
  JSON.stringify({ bannedUntil: "2026-12-31T22:59:59.999Z", objectionContact: "AL-1" }), "403 body read");
eq(JSON.stringify(spaceBanNoticeFrom({ banned_until: null, objection_contact: null })),
  JSON.stringify({ bannedUntil: null, objectionContact: null }), "directory mark read");
eq(spaceBanNoticeFrom({ error: "not_found" }), null, "another error is no notice");
eq(spaceBanNoticeFrom(null), null, "nothing is no notice");
eq(spaceBanNoticeFrom({ error: "space_banned", banned_until: "kaputt" })?.bannedUntil, null, "an unreadable end is left out, not shown");

// ── The words ────────────────────────────────────────────────────────────────
await i18n.changeLanguage("de");
const t = i18n.t.bind(i18n);
eq(spaceBanNoticeText(t, { bannedUntil: null, objectionContact: null }),
  "Du bist aus diesem Haus gesperrt. Einwände richtest du an das Haus über seinen eigenen Kontakt.", "open-ended, no contact");
eq(spaceBanNoticeText(t, { bannedUntil: new Date(2026, 11, 31, 23, 59).toISOString(), objectionContact: "AL-H-1" }),
  "Du bist aus diesem Haus gesperrt — bis 31.12.2026. Einwände richtest du an das Haus: AL-H-1", "until a day, with contact");

// ── The texts ────────────────────────────────────────────────────────────────
const de = JSON.parse(readFileSync("src/i18n/locales/de.json", "utf8")).spaces;
for (const k of ["banNotice", "banNoticeUntil", "banNoticeContact", "banNoticeNoContact", "discoverBanned",
  "permanentBanDurationOpen", "permanentBanDurationUntil", "permanentBanContactLabel", "permanentBanSheetHintPerson", "permanentBanSheetHintLimit", "permanentBanNoAnchor"]) {
  ok(typeof de[k] === "string" && de[k].length > 0, `de has spaces.${k}`);
}
ok(/^Ehrliche Grenze:/.test(de.permanentBanSheetHintLimit), "the setter's sheet names the honest limit");
const gone = ["permanentBanReasonLabel", "permanentBanReasonPlaceholder", "permanentBanBagatelleBody", "permanentBanBagatelleContinue", "permanentBanSheetHint", "permanentBanConfirm"];
for (const f of readdirSync("src/i18n/locales").filter((n) => n.endsWith(".json"))) {
  const sp = JSON.parse(readFileSync(`src/i18n/locales/${f}`, "utf8")).spaces ?? {};
  ok(gone.every((k) => !(k in sp)), `${f}: the reason field and the „dauerhaft" sentences are gone`);
}

console.log(fail === 0 ? "\nAll green." : `\n${fail} failed.`);
process.exit(fail === 0 ? 0 : 1);
