// Smoke: „In deiner Wolke suchen" am Tagebuch (1881k, `0 App Module.md` 0.1.69).
//
// Ein Tagebuch-Medium, das auf diesem Gerät gar nicht liegt, wird auf Antippen
// aus der eigenen Wolke geholt (`retrieveDiaryMediaFromCloud`). Abgesichert:
//   • leere Runde: `false`, nichts abgelegt, der offene Wunsch an die eigenen
//     Geräte bleibt stehen (sonst fragte nie wieder jemand nach den Bytes)
//   • Fund: `true`, die Bytes liegen unter DERSELBEN Id, der Wunsch fällt weg,
//     `DIARY_EVENT` feuert (die offene Stelle liest neu)
//   • liegt schon etwas unter der Id: `true`, die Wolke wird gar nicht gefragt,
//     nichts überschrieben (ein Spiegelbild bleibt Spiegelbild)
//   • wirft die Wolke: `false`, kein Absturz
//   • Sprachnotiz: die Art kommt vom Aufrufer, nicht aus den Bytes
// Die Wolke selbst ist ausgetauscht — geprüft wird der Weg ins Gerät, nicht der
// Anbieter. Browser-Ersatz als Eigenbau wie in chat-media-mirror.
//
// Lauf:  npx tsx tests/diary-cloud-search.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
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
const events = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };

const rows = new Map();
const store = {
  put: (v) => { rows.set(v.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  delete: (k) => { rows.delete(k); return {}; },
  indexNames: { contains: () => true },
  createIndex: () => {},
  index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => store,
        transaction: () => {
          const tx = { objectStore: () => store };
          queueMicrotask(() => tx.oncomplete?.());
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
const WANTS = "aregoland_diary_media_wants";
const PHOTO = "data:image/jpeg;base64,AAAA";
const VOICE = "data:audio/webm;base64,BBBB";
const wantIds = () => JSON.parse(localStorage.getItem(WANTS) ?? "[]").map((w) => w.id);

localStorage.setItem(WANTS, JSON.stringify([
  { id: "p-leer", updatedAt: "2026-09-17T00:00:00.000Z" },
  { id: "p-fund", updatedAt: "2026-09-17T00:00:00.000Z" },
]));

// 1) leere Runde
{
  let asked = 0;
  const got = await diary.retrieveDiaryMediaFromCloud("p-leer", "photo", async () => { asked++; return null; });
  ok("leere Runde: false, die Wolke wurde gefragt", got === false && asked === 1);
  ok("leere Runde: nichts abgelegt", !rows.has("p-leer"));
  ok("leere Runde: der Wunsch an die eigenen Geräte bleibt stehen", wantIds().includes("p-leer"));
}

// 2) Fund
{
  events.length = 0;
  const got = await diary.retrieveDiaryMediaFromCloud("p-fund", "photo", async () => PHOTO);
  ok("Fund: true", got === true);
  const stored = await media.getDiaryMedia("p-fund");
  ok("Fund: die Bytes liegen unter derselben Id, als Foto", stored?.dataUrl === PHOTO && stored?.kind === "photo");
  ok("Fund: im Speicher versiegelt, nicht im Klartext (3406)", !!rows.get("p-fund")?.sealed && rows.get("p-fund")?.dataUrl === undefined);
  ok("Fund: der Wunsch fällt weg", !wantIds().includes("p-fund") && wantIds().includes("p-leer"));
  ok("Fund: DIARY_EVENT feuert, die Stelle liest neu", events.includes(diary.DIARY_EVENT));
}

// 3) liegt schon etwas — auch nur ein Spiegelbild
{
  rows.set("p-spiegel", { id: "p-spiegel", kind: "photo", dataUrl: "", preview: "data:image/jpeg;base64,PREV", storedAt: "x" });
  let asked = 0;
  const got = await diary.retrieveDiaryMediaFromCloud("p-spiegel", "photo", async () => { asked++; return PHOTO; });
  ok("liegt schon: true, die Wolke wird nicht gefragt", got === true && asked === 0);
  ok("liegt schon: nichts überschrieben", rows.get("p-spiegel").dataUrl === "" && rows.get("p-spiegel").preview);
}

// 4) die Wolke wirft
{
  const got = await diary.retrieveDiaryMediaFromCloud("p-wirft", "photo", async () => { throw new Error("offline"); });
  ok("die Wolke wirft: false, nichts abgelegt", got === false && !rows.has("p-wirft"));
}

// 5) Sprachnotiz
{
  const got = await diary.retrieveDiaryMediaFromCloud("v-fund", "voice", async () => VOICE);
  ok("Sprachnotiz: abgelegt mit der Art vom Aufrufer", got === true && rows.get("v-fund")?.kind === "voice");
}

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
