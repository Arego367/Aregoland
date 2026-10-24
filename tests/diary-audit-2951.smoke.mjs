// Smoke: Tagebuch-Audit 2951 — the lib side of the fixes.
//
//   • malformed entries (no date, bad date, bad mood, no id) are normalised on
//     read and on arrival; the list sorts without throwing (2951h)
//   • the cloud fetch refuses bytes that are not a DataURL (2951e)
//   • a media write whose transaction aborts (quota at commit) rejects instead
//     of hanging; `isDiaryStorageFull` recognises the quota error (2951g/o)
//   • the orphan sweep deletes only old, unreferenced media not in the draft,
//     and drops only old wants no entry refers to (2951f)
//   • deleting an entry withdraws the wants for its media (2951f)
//   • a refused settings write is watched by the diary storage notice (2951j)
//
// Lauf:  npx tsx tests/diary-audit-2951.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const t = {};
let refuseKey = null;
globalThis.localStorage = {
  getItem: (k) => (k in t ? t[k] : null),
  setItem: (k, v) => {
    if (refuseKey && k === refuseKey) {
      const err = new Error("full");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
    t[k] = String(v);
  },
  removeItem: (k) => { delete t[k]; },
  key: (i) => Object.keys(t)[i] ?? null,
  get length() { return Object.keys(t).length; },
};
const events = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };

const rows = new Map();
let abortNext = false;
const cursorOver = (list) => {
  const req = {};
  let i = 0;
  const step = () => queueMicrotask(() => {
    const row = list[i++];
    req.result = row ? { primaryKey: row.id, key: row.storedAt, continue: step } : null;
    req.onsuccess?.();
  });
  step();
  return req;
};
const store = {
  put: (v) => { rows.set(v.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  delete: (k) => { rows.delete(k); return {}; },
  indexNames: { contains: () => true },
  createIndex: () => {},
  index: () => ({ openKeyCursor: () => cursorOver([...rows.values()]) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => store,
        transaction: () => {
          const tx = { objectStore: () => store, error: null };
          const abort = abortNext;
          abortNext = false;
          queueMicrotask(() => {
            if (abort) {
              tx.error = Object.assign(new Error("quota"), { name: "QuotaExceededError" });
              tx.onabort?.();
            } else tx.oncomplete?.();
          });
          return tx;
        },
        onversionchange: null,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

// 3642y: card 12 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const diary = await import("../src/app/lib/diary.ts");
const media = await import("../src/app/lib/diary-media.ts");
const ENTRIES = "aregoland_diary_entries";
const WANTS = "aregoland_diary_media_wants";
const SETTINGS = "aregoland_diary_settings";
const wantIds = () => JSON.parse(localStorage.getItem(WANTS) ?? "[]").map((w) => w.id).sort();
const OLD = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-10-05T12:00:00.000Z");

// ── 2951h: normaliser ────────────────────────────────────────────────────────
localStorage.setItem(ENTRIES, JSON.stringify([
  { id: "no-date", text: "a", mood: 3, photos: [], voices: [], createdAt: "2026-03-04T10:00:00.000Z", updatedAt: "2026-03-04T10:00:00.000Z" },
  { id: "bad-date", date: "gestern", text: "b", mood: 9, createdAt: "2026-05-06T10:00:00.000Z", updatedAt: "2026-05-06T10:00:00.000Z" },
  { text: "no id" },
  { id: "ok", date: "2026-07-08", text: 5, mood: null, photos: ["p", 7], voices: null, createdAt: OLD, updatedAt: OLD },
]));
let list = null;
try { list = diary.loadDiaryEntries(); } catch { list = null; }
ok("malformed entries: the list loads without throwing", Array.isArray(list));
ok("no id: dropped", list?.length === 3);
const byId = Object.fromEntries((list ?? []).map((e) => [e.id, e]));
ok("no date: falls back to the creation day", byId["no-date"]?.date === "2026-03-04");
ok("bad date: falls back to the creation day", byId["bad-date"]?.date === "2026-05-06");
ok("mood outside 1–5: none", byId["bad-date"]?.mood === null);
ok("missing photos/voices: empty lists", Array.isArray(byId["bad-date"]?.photos) && byId["bad-date"].voices.length === 0);
ok("non-string text: empty, non-string media id: dropped", byId.ok?.text === "" && byId.ok.photos.join() === "p");
ok("incoming entry without date is taken normalised",
  diary.applyIncomingDiaryEntry({ id: "remote", text: "r", createdAt: "2026-02-03T08:00:00.000Z", updatedAt: "2026-02-03T08:00:00.000Z" }) === true
  && diary.loadDiaryEntries().find((e) => e.id === "remote")?.date === "2026-02-03");
ok("incoming entry without id is refused", diary.applyIncomingDiaryEntry({ text: "x" }) === false);

// ── 2951e: cloud bytes must be a DataURL ──────────────────────────────────────
ok("cloud answer that is no DataURL: false",
  (await diary.retrieveDiaryMediaFromCloud("cloud-x", "photo", async () => "not-a-data-url")) === false);
ok("…and nothing stored", !rows.has("cloud-x"));

// ── 2951g/o: aborted transaction rejects, quota is recognised ────────────────
abortNext = true;
const outcome = await Promise.race([
  media.putDiaryMedia({ id: "abort", kind: "photo", dataUrl: "data:image/jpeg;base64,AA", storedAt: OLD })
    .then(() => "resolved", (err) => err),
  new Promise((r) => setTimeout(() => r("hung"), 500)),
]);
ok("aborted put: rejects instead of hanging", outcome instanceof Error);
ok("aborted put: recognised as storage full", media.isDiaryStorageFull(outcome));
ok("other errors are not „full\"", !media.isDiaryStorageFull(new Error("boom")));

// ── 2951f: orphan sweep ──────────────────────────────────────────────────────
rows.clear();
localStorage.setItem(ENTRIES, JSON.stringify([
  { id: "e1", date: "2026-10-01", text: "", mood: null, photos: ["ref"], voices: [], createdAt: OLD, updatedAt: OLD },
]));
const fresh = new Date(NOW - 60 * 60 * 1000).toISOString();
for (const [id, storedAt] of [["ref", OLD], ["orphan", OLD], ["fresh", fresh], ["draft", OLD]]) {
  rows.set(id, { id, kind: "photo", dataUrl: "data:image/jpeg;base64,AA", storedAt });
}
localStorage.setItem(WANTS, JSON.stringify([
  { id: "ref", updatedAt: OLD },
  { id: "gone-old", updatedAt: OLD },
  { id: "gone-new", updatedAt: fresh },
]));
const swept = await diary.sweepDiaryOrphans(["draft"], NOW);
ok("sweep: one medium removed", swept === 1);
ok("sweep: the old unreferenced one is gone", !rows.has("orphan"));
ok("sweep: referenced, fresh and draft media stay", rows.has("ref") && rows.has("fresh") && rows.has("draft"));
ok("sweep: only the old unreferenced want is dropped", wantIds().join() === "gone-new,ref");

// ── 2951f: deleting an entry withdraws its wants ─────────────────────────────
ok("delete entry: true", (await diary.deleteDiaryEntry("e1")) === true);
ok("delete entry: its media are gone", !rows.has("ref"));
ok("delete entry: its want is withdrawn", !wantIds().includes("ref"));

// ── 2951f: no sweep when the entries cannot be read ──────────────────────────
// Unreadable entries are not „no entries": a sweep then would take every
// medium. Only a list read in full may decide what is an orphan.
{
  rows.clear();
  rows.set("kept", { id: "kept", kind: "photo", dataUrl: "data:image/jpeg;base64,AA", storedAt: OLD });
  localStorage.setItem(ENTRIES, "{not json");
  ok("unparsable entries: nothing swept", (await diary.sweepDiaryOrphans([], NOW)) === 0 && rows.has("kept"));
  localStorage.setItem(ENTRIES, JSON.stringify({ e1: { id: "e1", photos: ["kept"] } }));
  ok("entries not a list: nothing swept", (await diary.sweepDiaryOrphans([], NOW)) === 0 && rows.has("kept"));
  localStorage.setItem(ENTRIES, JSON.stringify([{ date: "2026-10-01", photos: ["kept"] }]));
  ok("an entry that does not read: nothing swept", (await diary.sweepDiaryOrphans([], NOW)) === 0 && rows.has("kept"));
  localStorage.setItem(ENTRIES, JSON.stringify([
    { id: "e2", date: "2026-10-01", text: "", mood: null, photos: ["kept"], voices: [], createdAt: OLD, updatedAt: OLD },
  ]));
  const getItem = localStorage.getItem;
  localStorage.getItem = () => { const err = new Error("locked"); err.name = "SecurityError"; throw err; };
  const lockedSwept = await diary.sweepDiaryOrphans([], NOW);
  localStorage.getItem = getItem;
  ok("locked storage: nothing swept", lockedSwept === 0 && rows.has("kept"));
  localStorage.setItem(ENTRIES, JSON.stringify([]));
  ok("an empty list read in full does sweep", (await diary.sweepDiaryOrphans([], NOW)) === 1 && !rows.has("kept"));
  localStorage.removeItem(ENTRIES);
}

// ── 2951j: refused settings write ────────────────────────────────────────────
// The storage layer catches a refused write on its shelf (`placeLocal` →
// `shelved`): then the change is there for every read, is announced, and the
// key is in the diary's storage notice.
const store_ = await import("../src/app/lib/local-store.ts");
const watch = await import("../src/app/lib/storage-watch-keys.ts");
events.length = 0;
refuseKey = SETTINGS;
ok("refused but shelved settings write: true", diary.setDiaryQuestionsEnabled(true) === true);
ok("…announced, the shelved state is read back", events.includes(diary.DIARY_EVENT) && diary.loadDiarySettings().questionsEnabled === true);
ok("…and the diary storage notice sees the settings key", store_.localWriteFailure(...watch.DIARY_STORAGE_KEYS) !== null);
refuseKey = null;
ok("settings write: true when stored", diary.setDiaryQuestionsEnabled(false) === true && diary.loadDiarySettings().questionsEnabled === false);

// ── 2951q: a place is a name, no coordinates ─────────────────────────────────
localStorage.setItem(ENTRIES, JSON.stringify([
  { id: "old-place", date: "2026-08-01", text: "", mood: null, photos: [], voices: [], place: { lat: 52.5, lon: 13.4, name: "Berlin" }, createdAt: OLD, updatedAt: OLD },
  { id: "name-only", date: "2026-08-02", text: "", mood: null, photos: [], voices: [], place: { name: "Garten" }, createdAt: OLD, updatedAt: OLD },
]));
const placeOf = (id) => diary.loadDiaryEntries().find((e) => e.id === id)?.place;
ok("place: an older entry keeps its coordinates until saved again", placeOf("old-place")?.lat === 52.5);
ok("place: a name-only place is read", placeOf("name-only")?.name === "Garten");
diary.saveDiaryEntry({ id: "old-place", text: "neu", mood: null, place: { name: "Berlin", lat: 52.5, lon: 13.4 } });
const saved = placeOf("old-place");
ok("place: saving drops the coordinates, keeps the name", saved?.name === "Berlin" && !("lat" in saved) && !("lon" in saved));

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
