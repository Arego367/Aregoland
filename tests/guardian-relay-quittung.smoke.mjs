// Aufgabe 1824i — DIE QUITTUNG HÄNGT AM ABLEGEN, NICHT AM ANKOMMEN.
//
// DER BEFUND (gemessen 1824h, 12a/12b). `handleGuardianRelay` quittierte nach dem
// `switch`, auch wenn der Unter-Handler vorher ausgestiegen war: eine Sorte, die
// dieses Verwalter-Gerät nicht kennt (`default`), und eine unzulässige
// Stufen-Bitte (FSK 16) wurden beide quittiert, es lag nichts, und die
// Warteschlange des Kindes war danach leer. Ein Ja der App muss wahr sein
// (**P16**) — was ein Gerät nicht ablegen kann, bleibt beim Kind liegen.
//
// WAS HIER LÄUFT: die ECHTE Empfangs-Verdrahtung des Verwalter-Geräts, also
// `createChildActionHandlers(...).handleGuardianRelay` aus `use-child-actions.ts`
// — ohne React-Montage, sonst derselbe Code. Genau diese Hälfte fuhr bis 1824i
// kein Test (1824f, eigene Restfläche). Der Umschlag wird mit dem echten
// `sealForRecipients` gebaut, die Quittung mit dem echten `handleGuardianRelayAck`
// des Kindes geprüft. Kein Server, kein Netz: `relayToInbox` läuft gegen eine
// WebSocket-Attrappe, die mitschreibt, was auf die Leitung ginge.
//
//   1  Bitte um Haus-Beitritt      → abgelegt, quittiert, Kind nimmt an
//   2  Sorte unbekannt (`default`) → NICHTS abgelegt, KEINE Quittung
//   3  Stufen-Bitte 16 (unzulässig)→ NICHTS abgelegt, KEINE Quittung
//   4  Gegenprobe Stufe 12         → abgelegt, quittiert
//   5  Pflichtfeld fehlt           → NICHTS abgelegt, KEINE Quittung
//   6  Entscheidung ungültig       → NICHTS abgelegt, KEINE Quittung
//   7  fremdes Kind                → NICHTS abgelegt, KEINE Quittung
//   8  Speicher weist ab (1445)    → NICHTS abgelegt, KEINE Quittung
//   9  Quittung geht GENAU EINMAL raus (vorher 4× über `relayToInbox`)
//  10  Anmeldung beim Kind: EINMAL JE LEITUNG (vorher: einmal je Minute)
//  11  … und jede Anmeldung trägt ihre eigene Kennung (`pull_id`)
//
// Lauf:  npx tsx tests/guardian-relay-quittung.smoke.mjs

// ── Browser-Umgebung ─────────────────────────────────────────────────────────
const store = new Map();
let schreibSperre = null; // Schlüssel-Teil, dessen Schreiben scheitert (Fall 8)
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (schreibSperre && k.includes(schreibSperre)) {
      const err = new Error("QuotaExceededError");
      err.name = "QuotaExceededError";
      throw err;
    }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// 1989f: Der Server beantwortet die Frage eines Geräts nach seinem EIGENEN
// Cluster (`/identity/list`) — die stellt die Quittung seitdem, statt der
// eigenen, womöglich noch nicht abgeglichenen Konto-Liste zu glauben.
let eigenerCluster = [];
globalThis.fetch = async (url) => {
  if (String(url).includes("/identity/list")) {
    return {
      ok: true, status: 200,
      json: async () => ({ linked_identities: eigenerCluster.map((id) => ({ device_id: id, is_separated: 0 })) }),
    };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

// WS-Attrappe: `relayToInbox` baut eine frische Leitung auf. Wir schreiben mit,
// was hineingeht — der `join` und die Quittung.
const relayed = [];
class FakeWebSocket {
  static OPEN = 1;
  constructor() {
    this.readyState = 1;
    this.onopen = null;
    this.onerror = null;
    setTimeout(() => { try { this.onopen?.(); } catch { /* egal */ } }, 0);
  }
  send(text) { try { relayed.push(JSON.parse(text)); } catch { relayed.push(text); } }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = FakeWebSocket;

const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const { sealForRecipients } = await import("../src/app/lib/guardian-relay-crypto.ts");
const relay = await import("../src/app/lib/guardian-relay-outbox.ts");
const { loadPendingChildSpaceJoinRequests, loadPendingChildFskRequests, loadPendingChildRequests } =
  await import("../src/app/lib/parent-inbox.ts");
const { loadChildDecisionLog } = await import("../src/app/lib/child-decision-log.ts");
const { setProbeEnabled, clearProbe, getProbeText } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits for the STATE, not the clock: the sign-in with the child is
// asynchronous, and under gate load a fixed 60 ms is sometimes not enough —
// the same flake 2490e took out of guardian-relay-outbox.smoke.mjs.
async function until(cond, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await cond()) return true;
    await sleep(40);
  }
  return !!(await cond());
}

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
async function makeDevice() {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

const child = await makeDevice();
const guardian = await makeDevice();

/** Das Gerät des Verwalters sein — mit diesem Kind in der server-gelieferten Liste. */
function beGuardian({ withChild = true } = {}) {
  store.clear();
  schreibSperre = null;
  localStorage.setItem("aregoland_identity", JSON.stringify(guardian));
  localStorage.setItem("aregoland_linked_children", JSON.stringify(
    withChild ? [{ childId: child.deviceId, displayName: "Kind", fsk_stufe: 6 }] : [],
  ));
  // 1989f: seine eigene Konto-Geräte-Liste und sein Konto-Anker — ohne beides
  // hat seine Quittung keinen Grund, eine Konto-Größe zu nennen.
  localStorage.setItem("aregoland_account_devices", JSON.stringify({
    [guardian.deviceId]: { deviceId: guardian.deviceId, publicKeyJwk: guardian.publicKeyJwk, isMain: true },
  }));
  localStorage.setItem("aregoland_eudi_hash", "eudi-1824i");
  eigenerCluster = [guardian.deviceId];
}

/** Das Kind sein — mit diesem Verwalter-Gerät als verankertem Empfänger. */
function beChild() {
  store.clear();
  schreibSperre = null;
  localStorage.setItem("aregoland_identity", JSON.stringify({ ...child, guardians: [guardian.deviceId] }));
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: guardian.deviceId, displayName: "Mama", publicKeyJwk: guardian.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
    [guardian.deviceId]: {
      devices: [{ deviceId: guardian.deviceId, publicKeyJwk: guardian.publicKeyJwk, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" }],
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  }));
  relay.resetGuardianRelayOnlineState();
}

/**
 * Einen Umschlag bauen (wie das Kind) und ihn dem ECHTEN Empfangs-Zweig des
 * Verwalter-Geräts vorlegen. Liefert die Quittungen, die dabei auf die Leitung
 * gingen.
 */
async function zustellen(payload, { relayId = "abcdef0123456789abcdef01" } = {}) {
  const sealed = await sealForRecipients(
    [{ deviceId: guardian.deviceId, jwk: guardian.publicKeyJwk }],
    { ...payload, child_id: child.deviceId, relay_id: relayId },
  );
  relayed.length = 0;
  // `identity` des Verwalter-Geräts: der Handler-Bau liest sie aus dem ctx, die
  // Zweige aus dem Speicher. Darum die Handler mit der Verwalter-Identität neu
  // bauen — genau das tut die App beim Laden der Identität auch.
  const gHandlers = createChildActionHandlers({
    identity: { ...guardian, displayName: "Mama", createdAt: "2026-01-01T00:00:00.000Z", keyType: "jwk" },
    manager: {},
    updateContactStatus: () => {},
    setContactsVersion: () => {},
    setChatListVersion: () => {},
  });
  setProbeEnabled("guardian", true);
  clearProbe("guardian");
  gHandlers.handleGuardianRelay({ child_id: child.deviceId, sealed });
  // 2558: wait for the handler's own verdict line, then — if it acked — for
  // the receipt on the wire (limit 10 s each). Until 2558 a fixed 120 ms stood
  // here; under the gate's load the unseal overran it, section 1 went red and
  // a late receipt leaked into the next section.
  const bis = Date.now() + 10_000;
  const urteil = () => getProbeText("guardian", "smoke").match(/\b(acked|not_acked|not_stored|not_for_me|dropped_child_mismatch)\b/)?.[1];
  while (!urteil() && Date.now() < bis) await sleep(10);
  while (urteil() === "acked" && !relayed.some((f) => f?.type === "guardian_relay_ack") && Date.now() < bis) await sleep(10);
  await sleep(120);
  return relayed.filter((f) => f?.type === "guardian_relay_ack");
}

const JOIN = { t: "space_join_request", space_id: "haus-1824i", space_name: "Verein", gruender_id: "gruender-1824i" };

// ── 1) Bitte um Haus-Beitritt: abgelegt, quittiert, Kind nimmt an ────────────
beGuardian();
{
  const acks = await zustellen(JOIN);
  ok(loadPendingChildSpaceJoinRequests().length === 1, "1: die Bitte liegt in der Verwalter-Inbox");
  ok(acks.length === 1, "1: genau EINE Quittung geht raus");
  ok(acks[0]?.relay_id === "abcdef0123456789abcdef01" && acks[0]?.device_id === guardian.deviceId,
     "1: die Quittung nennt Stand und Gerät");

  // Und das Kind nimmt sie an — echte Prüfkette, kein Nachbau.
  beChild();
  relay.enqueueGuardianRelay({ ...JOIN });
  const wartend = relay.loadGuardianRelays()[0];
  const kindStand = new Map(store);
  // Unterschrift über den echten wartenden Stand — wie das Verwalter-Gerät sie
  // baut, also AUF SEINEM Stand: seit 1989f liest die Quittung seine eigene
  // Konto-Liste und fragt den Server nach seinem eigenen Cluster.
  beGuardian();
  const gebaut = await relay.buildGuardianRelayAck(
    { ...guardian, displayName: "Mama", createdAt: "2026-01-01T00:00:00.000Z", keyType: "jwk" },
    child.deviceId, wartend.relayId,
  );
  store.clear();
  for (const [k, v] of kindStand) store.set(k, v);
  ok(await relay.handleGuardianRelayAck(gebaut), "1: das Kind nimmt die Quittung dieses Geräts an");
  ok(relay.loadGuardianRelays().length === 0, "1: damit ist die Bitte erledigt");
}

// ── 2) Sorte, die dieses Gerät nicht kennt ───────────────────────────────────
beGuardian();
{
  const acks = await zustellen({ t: "brandneue_sorte", irgendwas: "x" });
  ok(acks.length === 0, "2: unbekannte Sorte → KEINE Quittung (vorher: quittiert)");
  ok(loadPendingChildSpaceJoinRequests().length === 0 && loadPendingChildRequests().length === 0,
     "2: und nichts liegt irgendwo");
}

// ── 3) Stufen-Bitte 16 — die Ablage nimmt sie nicht ──────────────────────────
beGuardian();
{
  const acks = await zustellen({ t: "fsk_request", level: 16 });
  ok(acks.length === 0, "3: unzulässige Stufen-Bitte → KEINE Quittung (vorher: quittiert)");
  ok(loadPendingChildFskRequests().length === 0, "3: und nichts liegt in der Inbox");
}

// ── 4) Gegenprobe: Stufe 12 ──────────────────────────────────────────────────
beGuardian();
{
  const acks = await zustellen({ t: "fsk_request", level: 12 });
  ok(loadPendingChildFskRequests().length === 1, "4: Stufe 12 liegt in der Inbox");
  ok(acks.length === 1, "4: … und wird quittiert");
}

// ── 5) Pflichtfeld fehlt (Haus-Bitte ohne Gründer) ───────────────────────────
beGuardian();
{
  const acks = await zustellen({ t: "space_join_request", space_id: "haus-x", space_name: "Ohne Gründer" });
  ok(acks.length === 0, "5: Pflichtfeld fehlt → KEINE Quittung");
  ok(loadPendingChildSpaceJoinRequests().length === 0, "5: und nichts liegt in der Inbox");
}

// ── 6) Entscheidung mit unbekanntem Wert ─────────────────────────────────────
beGuardian();
{
  const acks = await zustellen({ t: "child_request_decision", from_device_id: "beef00beef00beef00beef00", decision: "vielleicht" });
  ok(acks.length === 0, "6: ungültige Entscheidung → KEINE Quittung");
  ok(loadChildDecisionLog().length === 0, "6: und nichts steht im Entscheidungs-Log");
}

// ── 7) Fremdes Kind ──────────────────────────────────────────────────────────
beGuardian({ withChild: false });
{
  const acks = await zustellen(JOIN);
  ok(acks.length === 0, "7: fremdes Kind → KEINE Quittung");
  ok(loadPendingChildSpaceJoinRequests().length === 0, "7: und nichts liegt in der Inbox");
}

// ── 8) Der Speicher weist das Ablegen ab (1445) ──────────────────────────────
beGuardian();
{
  schreibSperre = "space_join_inbox";
  const acks = await zustellen(JOIN);
  schreibSperre = null;
  ok(acks.length === 0, "8: abgewiesener Schreibvorgang → KEINE Quittung");
  ok(loadPendingChildSpaceJoinRequests().length === 0, "8: und die Bitte liegt wirklich nicht");
}

// ── 9) Die Quittung geht GENAU EINMAL raus ───────────────────────────────────
beGuardian();
{
  relayed.length = 0;
  const acks = await zustellen(JOIN);
  ok(acks.length === 1, "9: eine Quittung, nicht vier (relayToInbox `once`)");
  await sleep(1200); // die alte Bauform hätte hier den zweiten Rahmen geschickt
  const spaeter = relayed.filter((f) => f?.type === "guardian_relay_ack");
  ok(spaeter.length === 1, "9: auch nach der ersten Wiederholungs-Zeit bleibt es bei einer");
}

// ── 10/11) Die Anmeldung beim Kind: einmal je LEITUNG, mit eigener Kennung ───
// Hier stand `PULL_GAP_MS = 60_000`: Wer innerhalb einer Minute zurückkam, fragte
// nicht nach — und meldete sich damit beim Kind nicht an, sodass eine wartende
// Kinderschutz-Meldung liegen blieb (gemessen 1824h).
{
  const { pullChildGuardianStates } = await import("../src/app/lib/child-guardian-state.ts");
  beGuardian();
  const anmeldungen = () => relayed.filter((f) => f?.type === "guardian_pull_child_state");

  relayed.length = 0;
  const leitungA = {};
  pullChildGuardianStates(leitungA);
  await until(() => anmeldungen().length >= 1);
  const ersteRunde = anmeldungen();
  ok(ersteRunde.length >= 1, "10: eine neue Leitung meldet sich beim Kind an");
  ok(ersteRunde.every((f) => f.child_id === child.deviceId), "10: … bei genau diesem Kind");

  pullChildGuardianStates(leitungA);
  await sleep(60);
  ok(anmeldungen().length === ersteRunde.length, "10: dieselbe Leitung meldet sich nicht zweimal an");

  relayed.length = 0;
  const leitungB = {};              // Wiederverbinden — sofort, nicht erst nach 60 s
  pullChildGuardianStates(leitungB);
  await until(() => anmeldungen().length >= 1);
  const zweiteRunde = anmeldungen();
  ok(zweiteRunde.length >= 1, "10: die NEUE Leitung meldet sich sofort an (vorher: 60 s Sperre)");
  ok(typeof zweiteRunde[0]?.pull_id === "string" && zweiteRunde[0].pull_id.length > 0,
     "11: die Anmeldung trägt eine Kennung");
  ok(zweiteRunde[0].pull_id !== ersteRunde[0].pull_id,
     "11: jede Anmeldung eine eigene — daran erkennt das Kind die Wiederholung");
  ok(new Set(zweiteRunde.map((f) => f.pull_id)).size === 1,
     "11: die Wiederholungen DERSELBEN Anmeldung tragen dieselbe Kennung");
}

// ── 12) A real receipt gives the child's own Bitte its Haken (2786e) ────────
// `markDelivered` → `noteGuardianBitteReached`: the record learns that one
// guardian device has it — through the real receipt chain, not by calling the
// note by hand.
{
  const bitten = await import("../src/app/lib/guardian-bitten.ts");
  const bitteState = await import("../src/app/lib/guardian-bitte-state.ts");
  beChild();
  bitteState.askGuardiansForContact({ fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea" });
  const [record] = bitten.loadGuardianBitten();
  ok(record?.kind === "contact" && !!record.relayId && !record.reached, "12: the Bitte is recorded at its entry, not yet reached");
  const kindStand = new Map(store);
  beGuardian();
  const gebaut = await relay.buildGuardianRelayAck(
    { ...guardian, displayName: "Mama", createdAt: "2026-01-01T00:00:00.000Z", keyType: "jwk" },
    child.deviceId, record.relayId,
  );
  store.clear();
  for (const [k, v] of kindStand) store.set(k, v);
  ok(await relay.handleGuardianRelayAck(gebaut), "12: the child takes the guardian device's receipt");
  ok(bitten.loadGuardianBitten()[0]?.reached === true, "12: the record is reached — the Haken stands");
  ok(relay.loadGuardianRelays().length === 0, "12: and the entry went, every guardian device has it");
}

console.log(failed === 0 ? "\nguardian-relay-quittung: ALL PASS" : `\n✗ guardian-relay-quittung: ${failed} Prüfung(en) rot`);
process.exit(failed === 0 ? 0 : 1);
