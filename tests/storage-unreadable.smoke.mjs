// Smoke: „Wenn das Gerät nicht nachsehen konnte" (`0 App Module.md` 0.1.69, cover sheet 2756).
//
// A medium whose storage cannot be opened or read is not „not on this device":
// the device did not look. Secured:
//   • the three reasons the device knows, and they do not merge — `onblocked`
//     → held, no `indexedDB` / `SecurityError` → denied, anything else → failed
//   • the moment store and the diary store hand that reason up instead of
//     answering `null` („liegt nicht") — measured against the real store code,
//     with the browser storage swapped for one that fails the given way
//   • a store that opens and has nothing answers `null` without a failure
//   • the texts of the notice stand in German
//   • what a person sees and does is measured on the rendered screen, not here:
//     `storage-unreadable.spec.ts` (2786f) — no button at `denied`, pressed =
//     disabled + aria-busy + described, the polite area, both diary rows, and
//     the composer's alive guard. Left here as a source point (warn): the
//     moment full view, whose screen (KreisScreen) has no mount of its own.
//
// Run:  npx tsx tests/storage-unreadable.smoke.mjs

import fs from "node:fs";
import path from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";

let failed = 0;
const ok = (label, cond, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

const t = {};
globalThis.localStorage = {
  getItem: (k) => (k in t ? t[k] : null),
  setItem: (k, v) => { t[k] = String(v); },
  removeItem: (k) => { delete t[k]; },
  key: (i) => Object.keys(t)[i] ?? null,
  get length() { return Object.keys(t).length; },
};
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;

const { classifyStorageReadError, readStorage } = await import("../src/app/lib/storage-read.ts");
const { readMomentMediaUrl } = await import("../src/app/lib/moments.ts");
const { getDiaryMediaView } = await import("../src/app/lib/diary-media.ts");

// ── 1. The classifier ────────────────────────────────────────────────────────
ok("`moment_media_db_blocked` → held", classifyStorageReadError(new Error("moment_media_db_blocked")) === "held");
ok("`diary_media_db_blocked` → held", classifyStorageReadError(new Error("diary_media_db_blocked")) === "held");
ok("`…_db_missing` → denied", classifyStorageReadError(new Error("diary_media_db_missing")) === "denied");
ok("SecurityError → denied", classifyStorageReadError(new DOMException("no", "SecurityError")) === "denied");
ok("unknown error stays failed, not guessed into held", classifyStorageReadError(new DOMException("x", "UnknownError")) === "failed");
ok("a thrown non-error stays failed", classifyStorageReadError("boom") === "failed");
ok("readStorage: value", JSON.stringify(await readStorage(async () => "x")) === JSON.stringify({ value: "x", failure: null }));
ok("readStorage: nothing here", JSON.stringify(await readStorage(async () => null)) === JSON.stringify({ value: null, failure: null }));

// ── 2. The real stores, with the browser storage failing on purpose ─────────
const rows = new Map();
const store = {
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  indexNames: { contains: () => true },
  createIndex: () => {},
};
const openingDb = () => ({
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => store,
        transaction: () => ({ objectStore: () => store }),
        onversionchange: null,
      };
      req.onsuccess?.();
    });
    return req;
  },
});
const ways = {
  missing: undefined,
  blocked: { open: () => { const req = {}; queueMicrotask(() => req.onblocked?.()); return req; } },
  security: { open: () => { throw new DOMException("denied", "SecurityError"); } },
  broken: { open: () => { const req = {}; queueMicrotask(() => { req.error = new DOMException("x", "UnknownError"); req.onerror?.(); }); return req; } },
  opens: openingDb(),
};
const use = (way) => {
  if (ways[way] === undefined) delete globalThis.indexedDB;
  else globalThis.indexedDB = ways[way];
};

for (const [way, want] of [["missing", "denied"], ["blocked", "held"], ["security", "denied"], ["broken", "failed"]]) {
  use(way);
  const moment = await readMomentMediaUrl("mm-1");
  ok(`moment store, ${way}: could not check (${want}), not „liegt nicht"`, moment.value === null && moment.failure === want, JSON.stringify(moment));
  use(way);
  const diary = await readStorage(() => getDiaryMediaView("d-1"));
  ok(`diary store, ${way}: could not check (${want}), not „liegt nicht"`, diary.value === null && diary.failure === want, JSON.stringify(diary));
}
use("opens");
const checked = await readMomentMediaUrl("mm-none");
ok("moment store opens, nothing there: checked, no failure", checked.value === null && checked.failure === null, JSON.stringify(checked));
rows.set("mm-2", { id: "mm-2", dataUrl: "data:image/jpeg;base64,AAAA" });
const found = await readMomentMediaUrl("mm-2");
ok("moment store opens, medium there: its address", found.value === "data:image/jpeg;base64,AAAA" && found.failure === null);
const diaryChecked = await readStorage(() => getDiaryMediaView("d-none"));
ok("diary store opens, nothing there: checked, no failure", diaryChecked.value === null && diaryChecked.failure === null);

// ── 3. The texts, and the one source point left (warn) ───────────────────────
{
  const read = (f) => fs.readFileSync(path.resolve(import.meta.dirname, "..", f), "utf8");
  const kreis = read("src/app/components/KreisScreen.tsx");
  const moment = kreis.slice(kreis.indexOf("function MomentFullMedia("), kreis.indexOf("function MomentTileMedia("));
  warnPoint(/settled && \(\s*<StorageCheckNotice/.test(moment) && /failure=\{failure\}/.test(moment), "moment full view: the notice, only after the device looked");
  const de = JSON.parse(read("src/i18n/locales/de.json")).common.notChecked ?? {};
  ok("all texts of the notice stand in German", ["photo", "video", "photos_one", "photos_other", "held", "denied", "failed", "retry"].every((k) => typeof de[k] === "string" && de[k]));
}

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
