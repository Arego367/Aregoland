/**
 * Lokaler Kontaktspeicher — lokal in localStorage, P2P-gespiegelt über den
 * Daten-Verteiler (sync-engine.ts).
 *
 * 3882a: the store's rules run in the core (card 4, `core/src/cards/people/`:
 * `contacts.rs` the contact store and the nonce ledger, `blocked.rs` the
 * block list and its labels). The functions here are adapters: the exports
 * keep their names and what they answer. What stays here: the distributor
 * (`syncUpsert`/`syncRemove`, its tombstones — the adapter hands the core
 * their time), the removal's companions (call grants, delivery orders, the
 * person queues, Olm sessions, rosters, guardian targets, the notes), the
 * change event, the guardian diagnose probe, the server mirror of a block.
 * The core gets my device id (card 2), my account's devices and — when a rule
 * reaches them (`need`) — which account keys are retired (the lineage memo is
 * this session's, WebCrypto fingerprints).
 */

import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { loadIdentity } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { removeContactRoster } from "@/app/lib/contact-device-rosters";
import { forgetTarget, isCircleOrder } from "@/app/lib/delivery-queue";
import { clearGuardianTarget } from "@/app/lib/signal/guardian-targets";
import { deleteContactNote } from "@/app/lib/contact-notes";
import { registerContactBan, revokeContactBan } from "@/app/lib/contact-bans";
import { removeCallGrantsForContact, notifyContactRevoked } from "@/app/lib/contact-grants";
import {
  clearTombstone,
  tombstonedAt,
} from "@/app/lib/device-sync-tombstones";
import { localKey } from "@/app/lib/local-store";
import { logDiag } from "@/app/lib/diagnostics";
import { isAccountKeyRetiredSync } from "@/app/lib/account-key-lineage";
import type { ShareableName } from "@/app/lib/shareable-name";
import { peopleAct, peopleAsk, num } from "@/app/lib/core/people-core";

// Topf-Namen (zugleich Lösch-Notiz-Töpfe): Kontakte bzw. Blockliste.
const POT_CONTACT = definePot<StoredContact>("contact");
const POT_BLOCKED = definePot<BlockedItem>("blocked");

/** Block-Eintrag auf der Wire — trägt den Block-Zeitpunkt für die LWW-Auflösung. */
interface BlockedItem {
  deviceId: string;
  /** ISO-Zeitpunkt des Blocks; ''/fehlend (Bestand) verliert gegen eine Aufheb-Notiz. */
  blockedAt: string;
  /** Name and AL-ID the blocked person showed when blocked (optional, see {@link BlockedLabel}). */
  displayName?: ShareableName;
  alId?: string;
}

/**
 * What the blocked person was called when they were blocked. A blocked
 * stranger (e.g. from a contact request) is in no other store, so without this
 * the blocked list could only say „Unbekannt". Display only — never a key.
 */
export interface BlockedLabel {
  displayName?: ShareableName;
  alId?: string;
}

export interface StoredContact {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
  /**
   * Aufgabe 359: öffentliche AL-ID des Kontakts (Format „AL-…"), falls beim
   * Hinzufügen bekannt (aus dem Share-Payload / Verzeichnis). Anzeige fällt auf
   * den Fingerabdruck zurück, wenn nicht gesetzt. Rein additiv — Bestands-
   * kontakte ohne Feld bleiben gültig.
   */
  alId?: string;
  /**
   * Aufgabe 635 (Schicht 2): öffentlicher KONTO-Schlüssel des Kontakts (ECDSA-P-256
   * JWK), Trust-on-first-use beim Erst-Koppeln (authentisch im Koppel-Payload). Er
   * ist der STABILE Identitäts-Anker der Person: ab dann prüft jede vom Kontakt
   * geteilte Geräte-Liste ihre Signatur gegen diesen Schlüssel und aktualisiert die
   * Geräte lokal — der Kontakt friert nie wieder auf eine tote Geräte-ID ein.
   * Optional — Bestandskontakte ohne Feld bleiben gültig (TOFU lernt ihn beim
   * nächsten signierten Geräte-Listen-Empfang nach).
   */
  accountKeyJwk?: JsonWebKey;
  /**
   * 1559: die Beglaubigung zu {@link accountKeyJwk} — die Unterschrift des
   * GERÄTE-Schlüssels dieses Kontakts über genau diesen Konto-Schlüssel (834).
   *
   * SIE IST DIE BEDINGUNG, UNTER DER DER ANKER ÜBERHAUPT HIER LIEGT. Bis 1559
   * wurde der Konto-Schlüssel beim Erst-Koppeln ungeprüft aus dem Payload
   * übernommen — ein Feld, das die Gegenseite frei setzt (**S17**) — und der
   * Personen-Hebel 693 führte zwei Kontakte mit demselben Anker als EINE Person
   * zusammen. Seitdem gilt: `accountKeyJwk` liegt hier NUR zusammen mit der
   * Beglaubigung, die es gebunden hat (der Kern, `people/contacts.rs`, räumt jedes
   * Paar ohne sie beim Lesen UND beim Speichern weg — auch das, was der
   * Geräte-Abgleich von einem anderen eigenen Gerät hereinreicht).
   *
   * Damit ist ihr Dasein für den (synchronen) Personen-Index die Antwort auf
   * „ist dieser Anker bewiesen?", ohne dass er Krypto rechnen müsste — und weil
   * sie der Beweis SELBST ist und nicht ein Merker darüber, kann jeder sie
   * nachrechnen (`verifyAccountKeyCertificate`).
   *
   * Optional — Bestandskontakte von vor 1559 tragen sie nicht; ihr Anker fällt
   * damit weg und wird beim nächsten geprüften Geräte-Listen-Empfang bzw. beim
   * nächsten Koppeln neu gebunden (**S15**, benannte Restfläche in
   * {@link provenAccountAnchor}).
   */
  accountKeyCert?: string;
}

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const CONTACTS_KEY = localKey("aregoland_contacts", { travels: "pot", pot: "contact" });
const NONCES_KEY = localKey("aregoland_used_nonces", {
  stays: "transport",
  why: "Schon verbrauchte Einmal-Nonces dieses Geräts als Schutz gegen Wiederholung.",
});
// Declared here for the door list (card 0.78); the core names the key itself.
void NONCES_KEY;

/*
 * The store's rules — now in `core/src/cards/people/contacts.rs`, with their
 * reasons:
 *
 * - 1187 (Forgejo #110) / 3336: the display name is never a device id and
 *   never the AL-ID — it is stored empty, the name cascade falls back on its
 *   own; stored names of that kind are healed once on reading.
 * - 1559: an account key without its certificate is none — dropped on
 *   reading and on saving, at the store's door and not at the ten ways in
 *   (QR, short code, share link, contact request, sym pairing, two
 *   contact_reverse branches, the device list, the distributor, the cloud
 *   restore that writes the raw key, 1559ag). Who adds an eleventh writer must
 *   make it bind key and certificate as a pair. The person index reads the raw
 *   store itself and carries the same condition (`person-identity.ts`).
 * - 428 (#21): never the own device, also not from the stored list; 539a:
 *   never a device of the own account; 370: never what a tombstone covers;
 *   last write wins on `addedAt`; 635: a bound account key is kept against a
 *   newer entry (trust on first use) — 1843: unless it is retired and the new
 *   one is not.
 */

/** My device id (card 2), as the core takes it. */
function myDeviceId(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/** `Object.keys` of a caller's object: a member set to `undefined` keeps its place. */
function keysOf(v: unknown): string[] | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : undefined;
}

export function loadContacts(): StoredContact[] {
  const r = peopleAsk<{ list: string; heal: boolean }>("contacts", { q: "list", me: myDeviceId() });
  // 1187 (S15): a stored device id as name is healed once — one write, no
  // change event (the answer is healed already; an event mid-render would
  // only start loops) and no broadcast (each own device heals its own store).
  if (r.heal) peopleAct("contacts", { op: "heal" });
  return JSON.parse(r.list) as StoredContact[];
}

function notifyContactsChanged(): void {
  window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
}

function nowIso(): string { return new Date().toISOString(); }

/**
 * 2955gc: the contact store's refusals and removals, in the guardian diagnose
 * probe (off unless switched on). A guardian's release was logged `applied` on
 * the child while the contact never stood in its list — nothing said why.
 */
function noteContactStore(ev: string, reason: string, deviceId: string): void {
  logDiag("guardian", `contact ${ev}`, `${reason} · ${deviceId.slice(0, 6)}`);
}

interface SaveAnswer {
  stored?: boolean;
  why?: "self" | "own_account" | "tombstone" | "older" | null;
  /** The contact as stored and mirrored (JSON text). */
  clean?: string;
  /** The account keys (JSON text) whose retirement the rule needs to know. */
  need?: string[];
}

/**
 * The core's save with what it needs from other cards. My account's devices
 * are read before the own-device check (the web read them after it; the
 * answer is the same).
 */
function saveThroughCore(contact: StoredContact): SaveAnswer {
  const base = {
    op: "save",
    contact: JSON.stringify(contact),
    keys: keysOf(contact),
    me: myDeviceId(),
    own: getAccountRoster().map((d) => d.deviceId),
    tomb: num(tombstonedAt(POT_CONTACT, contact.deviceId)),
  };
  let r = peopleAct<SaveAnswer>("contacts", base);
  if (r.need) {
    const retired = r.need.filter((t) => isAccountKeyRetiredSync(JSON.parse(t) as JsonWebKey));
    r = peopleAct<SaveAnswer>("contacts", { ...base, retired });
  }
  if (r.why === "self" || r.why === "own_account") noteContactStore("refused", r.why, contact.deviceId);
  if (r.why === "tombstone") {
    noteContactStore("refused", "tombstone", contact.deviceId);
    // 370: also clear away a stale local copy that may still lie here.
    internalRemoveContact(contact.deviceId, "tombstone");
  }
  if (r.stored) {
    // A legitimate (younger) re-add overtakes the old tombstone.
    clearTombstone(POT_CONTACT, contact.deviceId);
    notifyContactsChanged();
  }
  return r;
}

/** Saves a contact; `false` = the store refused it (own device, own account, tombstone, older). */
export function saveContact(contact: StoredContact): boolean {
  // 1187: stored cleaned AND mirrored cleaned — else the own second device
  // would carry the device id on as a name.
  const r = saveThroughCore(contact);
  syncUpsert(POT_CONTACT, JSON.parse(r.clean as string) as StoredContact);
  return r.stored === true;
}

/** 1187: ONE place for all ways — the distributor's upsert comes through here too. */
function internalSaveContact(incoming: StoredContact): boolean {
  return saveThroughCore(incoming).stored === true;
}

export function isNonceUsed(nonce: string): boolean {
  // 2943: a broken stand counts as empty instead of throwing (the core's rule).
  return peopleAsk<boolean>("contacts", { q: "nonceUsed", nonce });
}

/** 7075: when this contact was last removed, on any own device (0 = never, or added again since). */
export function contactRemovedAt(deviceId: string): number {
  return tombstonedAt(POT_CONTACT, deviceId);
}

/** Entfernt einen einzelnen Kontakt */
export function removeContact(deviceId: string, via: ContactRemovalPath = 'local'): void {
  // 2955hc: `via` only names the path in the guardian diagnose probe.
  internalRemoveContact(deviceId, via);
  // syncRemove hinterlässt die Lösch-Notiz (auch wenn lokal nichts mehr lag).
  syncRemove(POT_CONTACT, deviceId);
}

/**
 * 1875: what still waits for a person outside the delivery pot — handed in by
 * the app (`App.tsx`, module scope), NOT imported here.
 *
 * WHY HANDED IN: the queues live in modules that import this file themselves
 * (the restore flow, the calendar re-sync, the chat store). Importing them here
 * closed a load cycle, measured: seven modules threw „cannot access before
 * initialization" whenever one of them was the first to load, none without it.
 * App.tsx sits above all of them and wires it before anything renders; the
 * guard in `tests/person-queues-forget.smoke.mjs` reads that it does.
 */
let personQueueForgetter: ((deviceId: string) => unknown) | null = null;
let personQueueWarned = false;

export function wirePersonQueues(forget: (deviceId: string) => unknown): void {
  personQueueForgetter = forget;
}

function forgetPersonQueues(deviceId: string): void {
  if (!personQueueForgetter) {
    if (!personQueueWarned) {
      personQueueWarned = true;
      console.warn("[1875] wirePersonQueues was never called — queues outside the delivery pot are not cleared on removal");
    }
    return;
  }
  void personQueueForgetter(deviceId);
}

export type ContactRemovalPath = 'local' | 'sync' | 'tombstone' | 'revoke' | 'sweep' | 'purge' | 'space';

function internalRemoveContact(deviceId: string, via: ContactRemovalPath = 'local'): boolean {
  // 454i: Die Anruf-Freigaben dieses Kontakts gehen mit dem Kontakt — auf dem
  // Verwalter-Gerät wird danach kein Erlaubnis-Schein mehr erneuert. Läuft vor
  // dem Früh-Return, damit es auch greift, wenn der Kontakt-Schnappschuss hier
  // schon weg ist (z.B. device-sync-Reihenfolge).
  // 454cx (Hold-und-Pull): Der Widerruf wird auf dem Verwalter-Gerät gehalten und
  // dem Kind beim Online-Gehen zugestellt (kein Server-Speicher). Kind entfernt den
  // Kontakt, Anrufer löscht den Schein; der Schein läuft als Backstop ≤14 Tage aus.
  const removedGrants = removeCallGrantsForContact(deviceId);
  if (removedGrants.length) {
    void notifyContactRevoked(removedGrants);
  }
  // 1817p: Die Vorstell-Notiz („der hat unsere beglaubigte Liste") samt allem,
  // was noch für ihn im Topf wartet. Zwei Gründe, und der zweite ist der
  // härtere: die Tatsache VERALTET (er vergisst unsere Liste, unsere Notiz
  // behauptete weiter, er könne uns zuordnen — das Tor für die Schwestergeräte
  // stünde auf einer Tatsache offen, die es nicht mehr gibt), und ohne das hier
  // entstünde eine Liste jeder Kennung, der wir uns je vorgestellt haben, ohne
  // Frist, auf allen eigenen Geräten (**R6**). Wer einen Menschen entfernt,
  // schickt ihm nichts mehr.
  // 1875: und dasselbe für die Warteschlangen, die nie in den Topf umgezogen
  // sind (`person-queues.ts`). Beides VOR dem Früh-Return: die weiteren Geräte
  // eines Menschen werden über ihre Kennung entfernt, sind aber nie eigene
  // Kontakt-Zeilen — was an sie wartet, bliebe sonst liegen.
  // 1875e: Die KREIS-Aufträge bleiben. Wer einen Kontakt entfernt, beendet die
  // 1:1-Beziehung, nicht einen gemeinsamen Kreis — der schickt weiter an seine
  // Mitglieder (`buildGroupRecipients` liest die Mitglieder-Liste, nicht die
  // Kontakte). Eine Warteschlange endet mit der Beziehung, der sie dient.
  // 4896: and a house's relay orders (a carried leave, a house copy for the
  // member's cloud) stay too — they serve the house, not the 1:1 relation, and
  // a carried copy's order gone reads as delivered on every own device.
  forgetTarget(deviceId, (o) => isCircleOrder(o) || (o.family === "relay" && ["space-file-copy", "space-leave"].includes(String((o.order as { source?: unknown })?.source))));
  forgetPersonQueues(deviceId);
  // 3534f: and the 1:1 sessions with that device (Olm) — what it still sends on
  // its old session is not read any more. Lazy: no WebAssembly, no cycle.
  void import('@/app/lib/olm/sessions').then((m) => m.dropOlmPeer(deviceId)).catch(() => {});
  if (!peopleAct<boolean>("contacts", { op: "remove", id: deviceId, me: myDeviceId() })) return false;
  // 63b: eigene lokale Notizen zum Kontakt gehen mit dem Kontakt.
  deleteContactNote(deviceId);
  // 506: die vom Kontakt geteilte Geräte-Liste geht mit dem Kontakt.
  removeContactRoster(deviceId);
  // 635 (Schicht 1): flüchtige Verwalter-Geräte-Auflösung dieses Kontakts vergessen.
  clearGuardianTarget(deviceId);
  notifyContactsChanged();
  noteContactStore('removed', via, deviceId);
  return true;
}

/**
 * Aktualisiert NUR den Anzeigenamen-Schnappschuss eines bestehenden Kontakts
 * (Aufgabe 63a — eingefrorenen Namen entschärfen). Quelle ist der `profile_share`-
 * Kanal bzw. der `senderName`-Fallback aus eingehenden Nachrichten. Kein
 * device-sync-Broadcast: jedes eigene Gerät führt den Namen über seinen eigenen
 * Empfangskanal nach, ein Re-Broadcast würde nur Schleifen erzeugen. 1187: auch
 * dieser Weg nimmt keine Kennung als Namen an — ein leerer Name wäre hier kein
 * Nachtrag, sondern ein Löschen des vorhandenen (die Regel ist die des Kerns).
 */
export function updateContactDisplayName(deviceId: string, displayName: string): boolean {
  // The name crosses as JSON text (a person's text may hold half a surrogate pair).
  const name = displayName === undefined ? undefined : JSON.stringify(displayName);
  return changed(peopleAct<boolean>("contacts", { op: "updateName", id: deviceId, name, me: myDeviceId() }));
}

/**
 * 2822i (4.24): Leert den Anzeigenamen-Schnappschuss, wenn der Kontakt sein
 * Profil gelöscht hat. Der Name kam über `profile_share` hierher — bliebe er
 * stehen, sähe man ihn nach der Löschung weiter. Danach löst die Namens-Kaskade
 * auf (eigener Spitzname › AL-ID › „Unbekannt"). Kein Broadcast, wie oben.
 */
export function clearContactDisplayName(deviceId: string): boolean {
  return changed(peopleAct<boolean>("contacts", { op: "clearName", id: deviceId, me: myDeviceId() }));
}

/**
 * Aufgabe 442 (Forgejo #24): Trägt die öffentliche AL-ID eines bestehenden
 * Kontakts nach. Bestandskontakte vor 359 haben keine AL-ID gespeichert — ohne
 * sie zeigte das Kontakt-Profil die interne Geräte-ID als „Name". Quelle ist
 * `GET /whoami/:deviceId` (Feld `al_id`). Kein device-sync-Broadcast: jedes
 * eigene Gerät füllt seinen Kontakt-Schnappschuss über denselben /whoami-Weg.
 */
export function updateContactAlId(deviceId: string, alId: string): boolean {
  return changed(peopleAct<boolean>("contacts", { op: "updateAlId", id: deviceId, alId, me: myDeviceId() }));
}

/**
 * Aufgabe 635 (Schicht 2): Bindet einen Kontakt per Trust-on-first-use an seinen
 * öffentlichen KONTO-Schlüssel. Speichert ihn NUR, wenn noch keiner gebunden ist
 * (erster Kontakt = Vertrauensanker). Ist schon einer gebunden, bleibt er
 * unverändert — ein ABWEICHENDER Schlüssel wird NICHT übernommen (Schutz vor
 * Unterschieben). Gibt `true` zurück, wenn neu gebunden wurde. Kein device-sync-
 * Broadcast: jedes eigene Gerät lernt den Konto-Schlüssel über seinen eigenen
 * Koppel-/Geräte-Listen-Empfang. 1559: OHNE Beglaubigung wird nichts gebunden —
 * der Aufrufer hat die Kette Kennung → Geräte-Schlüssel → Konto-Schlüssel
 * geprüft und reicht den Beleg mit, unter dem sie aufging; er wird
 * mitgespeichert, damit ihn jeder nachrechnen kann.
 */
export function bindContactAccountKey(
  deviceId: string,
  accountKeyJwk: JsonWebKey,
  accountKeyCert: string,
): boolean {
  const jwk = accountKeyJwk === undefined ? undefined : JSON.stringify(accountKeyJwk);
  return changed(peopleAct<boolean>("contacts", { op: "bindKey", id: deviceId, jwk, cert: accountKeyCert, me: myDeviceId() }));
}

/** A writer's answer: `true` = the list was stored anew, the UI hears it. */
function changed(done: boolean): boolean {
  if (done) notifyContactsChanged();
  return done;
}

// ── Blocklist ──

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const BLOCKED_KEY = localKey("aregoland_blocked", { travels: "pot", pot: "blocked" });

export function loadBlocked(): string[] {
  return JSON.parse(peopleAsk<string>("blocked", { q: "list" })) as string[];
}

/** Names of blocked people, keyed by device id; travels with the `blocked` pot. */
export const BLOCKED_LABELS_KEY = localKey("aregoland_blocked_labels", { travels: "pot", pot: "blocked" });

/** Name/AL-ID kept with a block, or null when none was known at block time. */
export function loadBlockedLabel(deviceId: string): BlockedLabel | null {
  const t = peopleAsk<string | null>("blocked", { q: "label", id: deviceId });
  return t === null ? null : (JSON.parse(t) as BlockedLabel);
}

interface BlockAnswer {
  blocked: boolean;
  /** A fresh block overtook the unblock's tombstone (370). */
  clearTomb: boolean;
  /** The label as kept: only plausible display texts (JSON text). */
  label: string | null;
}

/** What follows a block in the core: the tombstone, the event, the call grants. */
function afterBlock(deviceId: string, r: BlockAnswer): void {
  if (r.clearTomb) clearTombstone(POT_BLOCKED, deviceId);
  if (!r.blocked) return;
  notifyContactsChanged();
  // 454i: Blockieren nimmt auch die Anruf-Freigabe(n) dieses Kontakts mit — ein
  // blockierter Kontakt soll ein Kind nicht weiter anrufen/wecken dürfen.
  // 454cx (Hold-und-Pull): Widerruf wird gehalten und dem Kind beim Online-Gehen
  // zugestellt (kein Server-Speicher); Schein läuft als Backstop ≤14 Tage aus.
  const blockedGrants = removeCallGrantsForContact(deviceId);
  if (blockedGrants.length) {
    void notifyContactRevoked(blockedGrants);
  }
}

/**
 * `label` is what the person showed where they were blocked (name, AL-ID) —
 * pass it when they are no contact, so the blocked list can still name them.
 * A block with a time not older than an unblock's tombstone overtakes it; the
 * unblock wins otherwise (370, the core's rule).
 */
export function blockContact(deviceId: string, label?: BlockedLabel): void {
  const r = peopleAct<BlockAnswer>("blocked", {
    op: "block",
    id: deviceId,
    label: label === undefined ? undefined : JSON.stringify(label),
    tomb: num(tombstonedAt(POT_BLOCKED, deviceId)),
  });
  afterBlock(deviceId, r);
  if (r.blocked) {
    syncUpsert(POT_BLOCKED, { deviceId, blockedAt: nowIso(), ...(r.label ? (JSON.parse(r.label) as BlockedLabel) : {}) } satisfies BlockedItem);
  }
  // 418b: Block server-seitig auf EUDI-Hash spiegeln, damit auch ein neues/
  // abgespaltenes Profil derselben Person nicht mehr durchkommt. Best-effort im
  // Hintergrund — der lokale Block greift sofort, unabhängig vom Netz.
  // 2943 (H LOW 10): scheitert die Spiegelung, bleibt sie in contact-bans.ts
  // vorgemerkt und wird erneut versucht (Start, online, nächster Block).
  void registerContactBan(deviceId);
}

export function unblockContact(deviceId: string): void {
  internalUnblockContact(deviceId);
  // syncRemove hinterlässt die Aufheb-Notiz (gegen Wiederbelebung des Blocks).
  syncRemove(POT_BLOCKED, deviceId);
  // 418b: server-seitigen EUDI-Block ebenfalls aufheben (best-effort).
  void revokeContactBan(deviceId);
}

function internalUnblockContact(deviceId: string): boolean {
  return changed(peopleAct<boolean>("blocked", { op: "unblock", id: deviceId }));
}

export function isBlocked(deviceId: string): boolean {
  return peopleAsk<boolean>("blocked", { q: "has", id: deviceId });
}

export function markNonceUsed(nonce: string): void {
  // Max 200 Nonces lokal speichern (the core's cap).
  peopleAct("contacts", { op: "markNonce", nonce });
}

// ── Registrierung am Verteiler ─────────────────────────────────────────────────

let contactSyncWired = false;

/**
 * Registriert die Töpfe `contact` + `blocked` am gemeinsamen Daten-Verteiler.
 * Idempotent — App.tsx ruft das einmal nach startDeviceSync() auf. Fern-Änderungen
 * landen in den internal*-Funktionen (kein Re-Broadcast, sonst Loop) und triggern
 * die UI über das `aregoland-contacts-changed`-Event.
 */
export function initContactSync(): void {
  if (contactSyncWired) return;
  contactSyncWired = true;

  registerSyncPot<StoredContact>({
    pot: POT_CONTACT,
    idOf: (c) => c.deviceId,
    updatedAtOf: (c) => c.addedAt ?? "",
    applyUpsert: internalSaveContact,
    applyRemove: (id: string) => internalRemoveContact(id, 'sync'),
    readState: loadContacts,
  });

  registerSyncPot<BlockedItem>({
    pot: POT_BLOCKED,
    idOf: (b) => b.deviceId,
    // Bestands-Blocks ohne Zeitpunkt zählen als Epoche → eine Aufheb-Notiz gewinnt.
    updatedAtOf: (b) => b.blockedAt ?? "",
    applyUpsert: (b) => {
      // The block time is read off `blockedAt` and the label cleaned in the core.
      const r = peopleAct<BlockAnswer>("blocked", { op: "apply", item: JSON.stringify(b), tomb: num(tombstonedAt(POT_BLOCKED, b.deviceId)) });
      afterBlock(b.deviceId, r);
      return r.blocked;
    },
    applyRemove: internalUnblockContact,
    // Der lokale Speicher hält keine Block-Zeitpunkte (Bestand) — Epoche.
    readState: () => JSON.parse(peopleAsk<string>("blocked", { q: "state" })) as BlockedItem[],
  });
}
