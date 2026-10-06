// Verwalter verworfen (1725, Karte 0.1.91) — der Vermerk, an dem die Ansage auf
// der Karte „Deine Familie" hängt, statt „Noch keine Verwalter verknüpft.".
//
// Das Kind HATTE einen Verwalter; dieses Gerät hat ihn nur mangels bezeugtem
// Anker nicht übernommen (834/1628). Die Oberfläche fragt genau eine Funktion,
// `isGuardianDropShown()` — dieselbe, die `KreisScreen` liest.
//
// HALTE:
//   H1  Eingang `applyRecoverState` (echter Aufruf über `addThisDeviceToEudi`):
//       Server nennt einen nie bezeugten Verwalter → Ansage steht
//   H2  … und der Vermerk schaltet NICHTS frei: kein Verwalter, kein Anker
//   H3  ehrlicher Erstfall: Kind ohne Verwalter, Server nennt keinen → keine
//       Ansage (der alte Satz bleibt)
//   H4  bezeugter Verwalter → übernommen, keine Ansage
//   H5  Anker kommt nach (erneuter Scan / Geräte-Abgleich) → Verwalter sofort
//       wieder da, Ansage weg — ohne neue Anmeldung
//   H6  Eingang `auth_ok` (`noteClaimedGuardians`, wie der Listener ihn ruft):
//       die bewiesene Antwort ERSETZT den Vermerk — was der Server nicht mehr
//       nennt, ist weg; `is_child: false` leert ihn
//   H7  gelöst (`child_unlinked`) → aus dem Vermerk, kein Rückweg über die
//       Reparatur für eine ID, die der Server nicht mehr nennt
//
// Gegenprobe: tests/mutants/tests/guardian-drop-note.smoke.mjs.patch (der
// Eingang in `applyRecoverState` entfernt → H1 rot).
//
// Läuft als:  npx tsx tests/guardian-drop-note.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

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

// Wie `recover-guardian-anchor.smoke.mjs`: `/identity/link` gelingt, alles
// andere fliegt auf, damit kein stiller Netz-Weg mitläuft.
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/identity/link")) {
    return { ok: true, status: 200, clone: () => ({ json: async () => ({ linked_identities: [] }) }) };
  }
  if (u.includes("/whoami") || u.includes("/eudi/")) {
    return { ok: false, status: 404, json: async () => ({}) };
  }
  throw new Error("offline");
};

const IDENTITY_KEY = "aregoland_identity";

const { addThisDeviceToEudi, getVerwalter } = await import("../src/app/auth/identity.ts");
const { isChildAccount } = await import("../src/app/lib/child-lock.ts");
const { addGuardianAnchor, isGuardianAnchored } = await import("../src/app/lib/guardian-anchors.ts");
const { loadDroppedGuardians, noteClaimedGuardians, clearDroppedGuardians, forgetDroppedGuardian, GUARDIAN_DROP_NOTE_EVENT } =
  await import("../src/app/lib/guardian-drop-note.ts");
const { isGuardianDropShown, initGuardianDropRepair } = await import("../src/app/lib/guardian-drop.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

const HASH = "c0ffee".padEnd(64, "0");
const VERWALTER = "a1b2c3d4e5f6a1b2c3d4e5f6";
const ANDERER = "f6e5d4c3b2a1f6e5d4c3b2a1";

function recoverAntwort(guardianIds) {
  return {
    deviceId: "",
    alId: null,
    fskLevel: 6,
    profile: { displayName: "Kind" },
    isChild: true,
    guardianIds,
    callsEnabled: true,
    maxCallParticipants: 2,
  };
}

async function wiederherstellen({ bezeugt = [], serverMeldet = [] } = {}) {
  store.clear();
  for (const g of bezeugt) addGuardianAnchor(g);
  await addThisDeviceToEudi(HASH, recoverAntwort(serverMeldet), "Ersatz-Handy");
  return JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}");
}

let signale = 0;
addEventListener(GUARDIAN_DROP_NOTE_EVENT, () => { signale++; });

// ── Vorbedingung: das Wiederherstellen legt überhaupt ein Kind ab ────────────
{
  const blob = await wiederherstellen({ serverMeldet: [VERWALTER] });
  ok(typeof blob.deviceId === "string" && blob.deviceId.length > 0, "Vorbedingung: Identität abgelegt");
  ok(isChildAccount(), "Vorbedingung: das Gerät ist danach ein Kind-Konto (is_child sperrt bedingungslos)");
}

// ── H1/H2: Eingang applyRecoverState ─────────────────────────────────────────
{
  signale = 0;
  await wiederherstellen({ serverMeldet: [VERWALTER] });
  ok(isGuardianDropShown(), "H1 nie bezeugter Verwalter beim Wiederherstellen → Ansage steht");
  ok(loadDroppedGuardians().includes(VERWALTER), "H1 … der Vermerk nennt genau ihn");
  ok(signale > 0, "H1 … und meldet sich (die Karte abonniert das Signal)");
  ok(getVerwalter().length === 0, "H2 der Vermerk macht ihn NICHT zum Verwalter");
  ok(!isGuardianAnchored(VERWALTER), "H2 … und NICHT zum Anker");
}

// ── H3: der ehrliche Erstfall ────────────────────────────────────────────────
{
  await wiederherstellen({ serverMeldet: [] });
  ok(!isGuardianDropShown(), "H3 Server nennt keinen Verwalter → keine Ansage, der alte Satz bleibt");
  store.clear();
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ is_child: true, guardians: [] }));
  ok(!isGuardianDropShown(), "H3 Kind ohne Vermerk → keine Ansage");
}

// ── H4: bezeugter Verwalter ──────────────────────────────────────────────────
{
  await wiederherstellen({ bezeugt: [VERWALTER], serverMeldet: [VERWALTER] });
  ok(getVerwalter().includes(VERWALTER), "H4 bezeugter Verwalter übernommen");
  ok(loadDroppedGuardians().length === 0, "H4 … nichts vermerkt");
  ok(!isGuardianDropShown(), "H4 … keine Ansage");
}

// ── H5: der Anker kommt nach ─────────────────────────────────────────────────
{
  await wiederherstellen({ serverMeldet: [VERWALTER] });
  initGuardianDropRepair();
  ok(isGuardianDropShown(), "H5 Vorbedingung: Ansage steht");
  // KreisScreen refreshes its snapshot on the note's event — at that moment the
  // guardian must already stand in the list, or the card goes and the row is
  // missing until the next refresh.
  let seenOnEvent = null;
  const onNote = () => { seenOnEvent = { list: getVerwalter().slice(), shown: isGuardianDropShown() }; };
  addEventListener(GUARDIAN_DROP_NOTE_EVENT, onNote);
  addGuardianAnchor(VERWALTER); // erneuter Scan (`requestGuardianLink`) bzw. Abgleich
  removeEventListener(GUARDIAN_DROP_NOTE_EVENT, onNote);
  ok(getVerwalter().includes(VERWALTER), "H5 Anker nachgereicht → Verwalter sofort wieder da");
  ok(seenOnEvent && seenOnEvent.list.includes(VERWALTER) && !seenOnEvent.shown, "H5 … beim Vermerk-Signal (Kreis liest neu) steht der Verwalter schon, die Ansage nicht mehr");
  ok(!isGuardianDropShown(), "H5 … Ansage weg, ohne neue Anmeldung");
  ok(loadDroppedGuardians().length === 0, "H5 … Vermerk leer");
}

// ── H6: Eingang auth_ok — die bewiesene Antwort ersetzt ──────────────────────
{
  store.clear();
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ is_child: true, guardians: [] }));
  noteClaimedGuardians([VERWALTER, ANDERER, VERWALTER, 7, ""]);
  const v = loadDroppedGuardians();
  ok(v.length === 2 && v.includes(VERWALTER) && v.includes(ANDERER), "H6 auth_ok nennt zwei unbezeugte → beide vermerkt, ohne Doppel und Müll");
  ok(isGuardianDropShown(), "H6 … Ansage steht");
  noteClaimedGuardians([ANDERER]);
  ok(!loadDroppedGuardians().includes(VERWALTER), "H6 nächste Antwort nennt ihn nicht mehr → aus dem Vermerk");
  noteClaimedGuardians([]);
  ok(!isGuardianDropShown(), "H6 Server nennt keinen → Ansage weg");
  noteClaimedGuardians([VERWALTER]);
  clearDroppedGuardians();
  ok(!isGuardianDropShown(), "H6 is_child: false → Vermerk leer");
}

// ── H7: gelöst ───────────────────────────────────────────────────────────────
{
  store.clear();
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ is_child: true, guardians: [] }));
  noteClaimedGuardians([ANDERER]);
  forgetDroppedGuardian(ANDERER);
  ok(!isGuardianDropShown(), "H7 child_unlinked → aus dem Vermerk");
  addGuardianAnchor(ANDERER);
  ok(!getVerwalter().includes(ANDERER), "H7 … ein später Anker macht eine nicht (mehr) genannte ID nicht zum Verwalter");
}

console.log(`\n${pass} bestanden, ${fail} rot`);
if (fail) process.exit(1);
