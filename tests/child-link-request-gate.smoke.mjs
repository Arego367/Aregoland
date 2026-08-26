// Verwalter-Bestätigung beim Verknüpfen (Aufgabe 1353d) — das Empfangs-Gate.
//
// Die Bitte eines Kindes reist über den BLINDEN Inbox-Relay zum Verwalter: in
// `inbox:<id>` kann jeder schreiben, der Server prüft dort nichts und speichert
// nichts (**S2**). Was auf dem Verwalter-Gerät als „Kind möchte sich verknüpfen"
// erscheint, entscheidet darum allein `acceptIncomingChildLinkRequest` — und ein
// Knopf „Bestätigen" unter einer erfundenen Kennung wäre genau die Falle, die
// 1353d schließen soll.
//
// Geprüft wird fail-closed in beide Richtungen:
//   1. Echte, vom Kind unterschriebene Bitte an MICH        → angenommen.
//   2. Schlüssel passt nicht zur behaupteten Kind-Kennung   → verworfen.
//   3. Unterschrift von einem Fremden                       → verworfen.
//   4. Bitte an einen ANDEREN Verwalter (nur mitgehört)     → verworfen.
//   5. Bitte, sich selbst zum Verwalter zu machen           → verworfen.
//   6. Bitte älter als die Frist (24 h)                     → verworfen.
//   7. Pflichtfelder fehlen                                 → verworfen.
//   8. Dieselbe Bitte doppelt zugestellt (der Sender wiederholt absichtlich)
//      → EIN Eintrag, nicht zwei.
//   9. Die Absage des Verwalters trägt dieselbe Härte: echt → erkannt,
//      fremd unterschrieben / an ein anderes Kind gerichtet → verworfen.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): in
// `acceptIncomingChildLinkRequest` die `isKeySelfCertifying`-Zeile entfernen
// → 2 wird rot; die `parentId !== myDeviceId`-Zeile entfernen → 4 wird rot.
//
// Läuft als:  npx tsx tests/child-link-request-gate.smoke.mjs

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
// `relayToInbox` (Absage-Weg) öffnet eine WebSocket — hier nur eine Attrappe,
// gemessen wird die PRÜFUNG, nicht das Senden.
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };

const { subtle } = globalThis.crypto;
const enc = new TextEncoder();

/** Erzeugt eine selbst-zertifizierende Identität wie `src/app/auth/crypto.ts`. */
async function makeIdentity() {
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await subtle.exportKey("jwk", kp.publicKey);
  const raw = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  const hash = new Uint8Array(await subtle.digest("SHA-256", raw));
  const id = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { id, jwk, priv: kp.privateKey };
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.priv, enc.encode(data));
  return Buffer.from(sig).toString("base64");
}
/** Baut den Rahmen, den `child-link-pending.ts` über den Relay schickt. */
async function bitte(child, parentId, { timestamp = new Date().toISOString(), signer = child } = {}) {
  return {
    type: "child_link_request",
    parent_id: parentId,
    child_id: child.id,
    child_public_key_jwk: child.jwk,
    signature: await sign(signer, child.id + "child_link" + parentId + timestamp),
    timestamp,
  };
}

const { acceptIncomingChildLinkRequest, loadIncomingChildLinkRequests, verifyChildLinkDecline } =
  await import("../src/app/lib/child-link-requests.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const verwalter = await makeIdentity();
const kind = await makeIdentity();
const fremder = await makeIdentity();
const andererVerwalter = await makeIdentity();

// 1. Der Normalfall.
ok(await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id)),
  "1 echte Bitte des Kindes wird angenommen");
ok(loadIncomingChildLinkRequests().length === 1, "1 sie liegt danach genau einmal in der Inbox");

// 2. Der Kern des Gates: Ein Fremder gibt seinen EIGENEN Schlüssel bei und
//    unterschreibt auch damit — behauptet aber die Kennung des Kindes. Ohne die
//    Fingerabdruck-Prüfung ginge das glatt durch, denn die Unterschrift passt ja
//    zum mitgeschickten Schlüssel. Sie fällt nur auf, weil die Kennung DER
//    Fingerabdruck des Schlüssels ist.
const untergeschoben = await bitte(kind, verwalter.id, { signer: fremder });
untergeschoben.child_public_key_jwk = fremder.jwk;
ok(!await acceptIncomingChildLinkRequest(verwalter.id, untergeschoben),
  "2 fremder Schlüssel unter fremder Kennung → verworfen");

// 3. Ein Fremder unterschreibt im Namen des Kindes.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id, { signer: fremder })),
  "3 fremde Unterschrift → verworfen");

// 4. Mitgehört: die Bitte gilt einem anderen Verwalter.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, andererVerwalter.id)),
  "4 an einen anderen Verwalter gerichtet → verworfen");

// 5. Sich selbst zum Verwalter machen (spiegelt `self_link` am Server).
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(verwalter, verwalter.id)),
  "5 eigenes Konto als Kind → verworfen");

// 6. Älter als die Frist — der Server nähme sie ohnehin nicht mehr an, ein Knopf
//    dafür wäre einer ins Leere.
const alt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id, { timestamp: alt })),
  "6 abgelaufene Bitte → verworfen");

// 7. Halbe Rahmen.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, { type: "child_link_request", child_id: kind.id }),
  "7 Pflichtfelder fehlen → verworfen");
ok(!await acceptIncomingChildLinkRequest(verwalter.id, {}), "7 leerer Rahmen → verworfen");

// Nach allen Angriffen darf NUR die eine echte Bitte dastehen.
ok(loadIncomingChildLinkRequests().length === 1, "2-7 kein einziger Angriff hat einen Eintrag hinterlassen");

// 8. Der Sender wiederholt absichtlich, bis die Bitte ankommt — das darf die
//    Liste nicht vollschreiben.
ok(await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id)),
  "8 dieselbe Bitte noch einmal wird angenommen");
ok(loadIncomingChildLinkRequests().length === 1, "8 und liegt weiterhin genau einmal da");

// 9. Die Absage zurück ans Kind — gleiche Härte, sonst könnte jeder dem
//    wartenden Kind ein „abgelehnt" unterschieben.
async function absage(guardian, childId, { signer = guardian, timestamp = new Date().toISOString() } = {}) {
  return {
    type: "child_link_declined",
    parent_id: guardian.id,
    child_id: childId,
    guardian_public_key_jwk: guardian.jwk,
    signature: await sign(signer, guardian.id + "child_link_declined" + childId + timestamp),
    timestamp,
  };
}
ok(await verifyChildLinkDecline(kind.id, await absage(verwalter, kind.id)) === verwalter.id,
  "9 echte Absage des Verwalters wird erkannt");
ok(await verifyChildLinkDecline(kind.id, await absage(verwalter, kind.id, { signer: fremder })) === null,
  "9 fremd unterschriebene Absage → verworfen");
ok(await verifyChildLinkDecline(kind.id, await absage(verwalter, fremder.id)) === null,
  "9 Absage an ein anderes Kind → verworfen");

console.log(failed === 0 ? `\nOK: alle Prüfungen bestanden` : `\nROT: ${failed} gefallen`);
process.exit(failed === 0 ? 0 : 1);
