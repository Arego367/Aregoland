// 3892v — a moment's medium above the catch-up budget does not ride along
// live to the account's own devices.
//
// On the Galaxy the test app's WebView died of a V8 OOM right when a 54 MB
// moment video had come in: the receive handed the whole 74-M-character data
// URL to the own-device sync (`mirrorMoment(…, true, incoming)`), which
// serialized and sealed it in several copies at once. The catch-up round
// (`pushMomentMediaToOwnDevices`) always skipped media above its budget
// (`SYNC_MEDIA_BUDGET`, 6 M characters) — the live mirror did not.
//
// Measured at the wire, as chat-mirror-writers.smoke.mjs does: `broadcast` of
// the device sync is caught, and what would go to the own devices is read.
//   [core] a small photo still travels with its bytes (live, `vol`)
//   [core] a video above the budget travels as the entry only — no bytes,
//          its media id and size stay on it
//
// Runs as:  npx tsx tests/moment-mirror-budget.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz (Eigenbau, wie chat-history-quota) ───────────────────────
let quotaLimit = Infinity;
function makeLocalStorage() {
  return new Proxy({}, {
    get(t, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => {
        const others = Object.keys(t).reduce((s, kk) => (kk === key ? s : s + kk.length + t[kk].length), 0);
        if (others + key.length + String(v).length > quotaLimit) {
          const err = new Error("quota");
          err.name = "QuotaExceededError";
          throw err;
        }
        t[key] = String(v);
      };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      if (k === "length") return Object.keys(t).length;
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
    },
  });
}

const rows = new Map();
function makeIndexedDB() {
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
    index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
  };
  return {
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
}

globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = makeIndexedDB();
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = makeIndexedDB();
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { addOwnMoment, initMomentSync } = await import("../src/app/lib/moments.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");

const sent = [];
getDeviceSync().broadcast = async (event) => { sent.push(event); };
initMomentSync();
const momentPakete = () => sent.filter((e) => e.pot === "moment" && e.op === "upsert");

const post = async (media) => {
  const before = momentPakete().length;
  const res = await addOwnMoment({
    authorDeviceId: "a1", authorName: "Ich", text: "hallo", recipients: [{ deviceId: "b2", name: "Ben" }], ...media,
  });
  const bis = Date.now() + 10_000;
  while (momentPakete().length === before && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 30));
  return { res, pakete: momentPakete().slice(before) };
};

// ── a small photo ─────────────────────────────────────────────────────────
{
  const photo = "data:image/jpeg;base64," + "A".repeat(4_000);
  const { res, pakete } = await post({ photo });
  ok("Vorbereitung: das Foto liegt", !!res.done);
  ok("a small photo goes to the own devices with its bytes", pakete.length === 1 && pakete[0].item?.photo === photo);
  ok("… live only (vol)", pakete[0]?.vol === true);
}

// ── a video above the budget ──────────────────────────────────────────────
{
  const video = "data:video/webm;base64," + "A".repeat(8_000_000);
  const { res, pakete } = await post({ video });
  ok("Vorbereitung: das Video liegt", !!res.done && !!res.done.mediaId);
  ok("a large video goes to the own devices as the entry only", pakete.length === 1 && !pakete[0].item?.video && !pakete[0].item?.photo);
  ok("… with its media id and size on it", pakete[0]?.item?.mediaId === res.done?.mediaId && pakete[0]?.item?.mediaBytes === 6_000_000);
}

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
