// Smoke-Test für die Erreichbarkeit frisch verknüpfter Kontakte
// (src/app/lib/contact-link.ts).
//
// Der Fehler, den das hier verhindert: Wer einen Kurzcode/QR EINLÖST, speicherte
// nur den Kontakt — keinen Chat. Die Start-Verbindungen speisen sich aber NUR aus
// der Chat-Liste, also betrat der Einlöser den Pair-Room nie und war dauerhaft
// unerreichbar (Gruppen-Einladung, Momente … verpufften in einem leeren Room).
//
// Abgesichert:
//   • ensureContactChat legt den Chat an + meldet den Pair-Room (Event).
//   • Idempotent: zweiter Lauf legt keinen zweiten Chat an, meldet aber erneut.
//   • Room-Id ist symmetrisch (beide Seiten errechnen dieselbe).
//   • Selbst-/Leerfälle werden abgelehnt.
//   • backfillContactChats heilt Alt-Bestand (Kontakt ohne Chat) und ist ohne
//     Alt-Bestand ein No-Op; 'pending'/'removed'/blockiert bekommen KEINEN Chat.
//
// Läuft als:  npx tsx tests/contact-link.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const { ensureContactChat, backfillContactChats, CONTACT_LINKED_EVENT } =
  await import("../src/app/lib/contact-link.ts");
const { loadPersistedChats } = await import("../src/app/lib/chats.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error("FAIL:", msg); } };

const ME = "devMe";
const ANNA = "devAnna";

// Gemeldete Rooms mitschneiden
let announced = [];
addEventListener(CONTACT_LINKED_EVENT, (e) => announced.push(e.detail?.roomId));

// 1. Einlösen legt Chat an + meldet den Room
const rid = ensureContactChat(ME, { deviceId: ANNA, displayName: "Anna" });
ok(rid === deriveRoomId(ME, ANNA), "Room-Id ist die abgeleitete Pair-Room");
ok(loadPersistedChats().some((c) => c.id === ANNA), "Chat für den Kontakt angelegt");
ok(loadPersistedChats().find((c) => c.id === ANNA)?.roomId === rid, "Chat trägt die Pair-Room");
ok(loadPersistedChats().find((c) => c.id === ANNA)?.isGroup === false, "Chat ist ein 1:1-Chat");
ok(announced.length === 1 && announced[0] === rid, "Pair-Room wird gemeldet (Hörer verbindet ihn)");

// 2. Symmetrie: die Gegenseite errechnet dieselbe Room
ok(deriveRoomId(ANNA, ME) === rid, "Room-Id ist symmetrisch — beide Seiten treffen sich");

// 3. Idempotent
announced = [];
const rid2 = ensureContactChat(ME, { deviceId: ANNA, displayName: "Anna" });
ok(rid2 === rid, "Zweiter Lauf: gleiche Room");
ok(loadPersistedChats().filter((c) => c.id === ANNA).length === 1, "Zweiter Lauf legt KEINEN zweiten Chat an");
ok(announced.length === 1, "Zweiter Lauf meldet den Room erneut (Verbindung nachziehen)");

// 4. Selbst-/Leerfälle
ok(ensureContactChat(ME, { deviceId: ME }) === null, "Eigenes Gerät wird abgelehnt");
ok(ensureContactChat("", { deviceId: ANNA }) === null, "Ohne eigene Id: abgelehnt");
ok(ensureContactChat(ME, { deviceId: "" }) === null, "Ohne Kontakt-Id: abgelehnt");

// 5. Backfill heilt Alt-Bestand
localStorage.clear();
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: "devAlt", displayName: "Alt", addedAt: "x" },
  { deviceId: "devPending", displayName: "Pending", addedAt: "x" },
  { deviceId: "devWeg", displayName: "Weg", addedAt: "x" },
  { deviceId: "devBlocked", displayName: "Blockiert", addedAt: "x" },
  // 2955ey: über den Geräte-Abgleich gekommen — kein Status auf diesem Gerät.
  { deviceId: "devSync", displayName: "Abgleich", addedAt: "x" },
]));
localStorage.setItem("aregoland_contact_status", JSON.stringify({
  devAlt: "mutual", devPending: "pending", devWeg: "removed", devBlocked: "mutual",
}));
localStorage.setItem("aregoland_blocked", JSON.stringify(["devBlocked"]));

const added = backfillContactChats(ME);
const ids = loadPersistedChats().map((c) => c.id);
ok(added === 2, `Backfill: der gegenseitige und der abgeglichene Kontakt nachgezogen, war ${added}`);
ok(ids.includes("devSync"), "Backfill (2955ey): ein Kontakt ohne Status (Zweitgeraet) bekommt Chat und Pair-Room");
ok(ids.includes("devAlt"), "Backfill: gegenseitiger Kontakt bekommt seinen Chat (wieder erreichbar)");
ok(!ids.includes("devPending"), "Backfill: 'pending' bekommt KEINEN Chat");
ok(!ids.includes("devWeg"), "Backfill: 'removed' bekommt KEINEN Chat");
ok(!ids.includes("devBlocked"), "Backfill: blockierter Kontakt bekommt KEINEN Chat");

// 6. Ohne Alt-Bestand ein No-Op
ok(backfillContactChats(ME) === 0, "Backfill: zweiter Lauf ist ein No-Op");
ok(backfillContactChats("") === 0, "Backfill: ohne eigene Id ein No-Op");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
