/**
 * Verwalter-gesteuerte Kontakt-Freigaben fürs Kind (Kinderschutz, 550a).
 *
 * Der Signaling-Server darf NICHT wissen, wer mit wem befreundet ist
 * („wer mit wem"-Versprechen) und speichert NICHTS. Darum liegt das Anruf-Gate
 * allein auf dem Empfänger-Gerät: ANRUF ist für ALLE kontakte-only (Aras 550q) —
 * ein Fremder kommt nie durch (stiller Abwurf), egal welche FSK-Stufe. Nur ein
 * EUDI-FSK-16+-Konto kann die Fremd-Erreichbarkeit selbst freischalten (zum
 * Live-Gang global aus). Siehe `shouldDropIncomingFrom`/`strangerCallsAllowed`
 * in menschen-unknown.ts und das Geräte-Gate der nativen Hülle (native-call-gate.ts,
 * CallContactsStore.kt). Die frühere „ab FSK 12 entscheidet das Kind selbst"-Linie
 * (550a/550f) ist mit 550q ersetzt.
 *
 * Die früheren Anruf-Erlaubnis-Scheine (84a) sind mit 550a ENTFERNT (Aras: „keine
 * Erlaubnis-Zettel, Server speichert nichts"). Geblieben sind nur:
 * - `approveContactForChild` — fügt einen Kontakt beim Kind ein (Hold-und-Pull über
 *   die Verwalter-Outbox, kein Server-Speicher).
 * - `aregoland_call_grants` — Verwalter-Bookkeeping, welche Kontakte einem Kind
 *   freigegeben sind (UI-Status, Widerruf-Basis).
 * - Kontakt-Entzug (`notifyContactRevoked`) — Hold-und-Pull-Widerruf ans Kind, das
 *   den Kontakt entfernt; danach verwirft sein Gate jeden Anruf/jede Nachricht.
 *
 * Der Speicher-Schlüssel heißt weiter `aregoland_call_grants` und die Typen/Getter
 * weiter `CallGrant`/`loadCallGrants`: der Schlüssel liegt auf echten Verwalter-
 * Geräten, ein Umbenennen ohne Migration würde ihr Bookkeeping stillschweigend
 * verlieren (die UI zeigte „nicht freigegeben", ein Entzug fände nichts mehr zum
 * Widerrufen). Nur der Datei-Name ist gewandert — „permits" beschrieb die
 * ausgebaute Schein-Mechanik, „grants" die gebliebene Freigabe.
 */

import { logGuardianAnswerOut } from "@/app/lib/guardian-bridge-diag";
import { getLearnedSealCert } from "@/app/lib/learned-identity-keys";
import { contactOutboxTables } from "@/app/lib/contact-outbox";
import type { ReleaseAnswer, ReleaseState } from "@/app/lib/release-answer";
import type { ShareableName } from "@/app/lib/shareable-name";
import {
  signData,
  verifyAnyIdentitySignature,
  type SigningKey,
} from "@/app/auth/crypto";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { sendGuardianDelivery, removeGuardianDelivery, contactDeliveryKey, waitingDeliveryKeys } from "@/app/lib/guardian-delivery-outbox";
import { acceptPendingChildRequest, loadPendingChildRequests } from "@/app/lib/parent-inbox-requests";
import { contactApprovalSignedData } from "@/app/lib/guardian-grant-signing";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { ownChildGivenName } from "@/app/lib/guardian-children";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { definePot, registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";
import { isResurrection } from "@/app/lib/device-sync-tombstones";

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const GRANTS_KEY = localKey("aregoland_call_grants", { travels: "pot", pot: "call_grant" });

/**
 * 1707: Die Freigaben reisen. Bis hierher lagen sie nur auf dem Verwalter-Gerät,
 * auf dem freigegeben wurde — der zweite Verwalter sah keine, und zurücknehmen
 * konnte er darum auch keine (1707k). Zwei Wege füllen die Liste jetzt: der
 * Geräte-Abgleich für die eigenen Geräte (dieser Topf) und die Rückmeldung des
 * Kindes für jeden Verwalter ({@link adoptReportedGrant}, `child-guardian-state.ts`).
 * LWW über `issuedAt`, ein Zurücknehmen hinterlässt eine Lösch-Notiz.
 */
const POT_GRANT = definePot<CallGrant>("call_grant");

// 4456f: the rules of this file (both stores, which report is newer, the
// pot's upsert and removal, what an acknowledgement must carry and which
// revoke it clears, the signed strings, the pairs a revoke goes to, the
// minutes of a limit) run in the core (card 2, part `contactGrants`,
// `core/src/cards/account/contact_grants.rs`, start module). Here stay
// signing and verifying, whether a key certifies a child (card 4), the
// deletion notes, which children are mine, the relay, the requests, the
// times and the events.
function grantsAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { contactGrants: question });
}
function grantsAct<T>(action: Record<string, unknown>): T {
  const out = actCard<T>(CoreCard.Account, { contactGrants: action });
  if (REVOKE_OPS.has(String(action.op ?? ""))) mirrorRevokes();
  return out;
}

/** 4351d: the core's writes that touch the held revokes. */
const REVOKE_OPS: ReadonlySet<string> = new Set(["enqueue", "dequeue", "dropForChildren", "removeForContact", "ackClear"]);
/** A stored list that is none throws a `TypeError`, as reading it did. */
function grantsActJs<T>(action: Record<string, unknown>): T {
  try {
    return grantsAct<T>(action);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw msg.includes("TypeError") ? new TypeError(msg.replace(/^.*?TypeError: /, "")) : err;
  }
}

function grantId(childId: unknown, contactId: unknown): string {
  return childId && contactId ? grantsAsk<string>({ q: "grantId", child: String(childId), contact: String(contactId) }) : "";
}

// ── Verwalter-Seite: erteilte Freigaben merken (UI-Status, Widerruf-Basis) ────

export interface CallGrant {
  childId: string;
  contactId: string;
  contactDisplayName?: string;
  contactPublicKeyJwk?: JsonWebKey;
  /** Zeitpunkt der Freigabe (Unix-ms). */
  issuedAt: number;
  /** 6682: what the person answered to the child's contact request; absent = the child never said. */
  answer?: ReleaseAnswer;
  /** 6682x: when the child asked them (unix ms), beside „waiting". */
  askedAt?: number;
}

/**
 * 6682: one answer per person over the devices of one child — accepted before
 * switched off before waiting. `null` = no device of the child knows any.
 * 6682x: asked seven days ago without an answer reads „silent" — the request is
 * tried no longer than that. A block reads the same: the server tells none.
 */
export function releaseAnswerOf(childIds: Iterable<string>, contactId: string, now = Date.now()): ReleaseState | null {
  const devices = new Set(childIds);
  const grants = loadCallGrants().filter((g) => g.contactId === contactId && devices.has(g.childId));
  const answer = (["accepted", "off", "waiting"] as const).find((a) => grants.some((g) => g.answer === a)) ?? null;
  if (answer !== "waiting") return answer;
  const { maxAgeMs } = contactOutboxTables();
  return grants.every((g) => g.answer !== "waiting" || (!!g.askedAt && now >= g.askedAt + maxAgeMs)) ? "silent" : answer;
}

/**
 * 6682: the certificates I hold for people released to `childId` who have not
 * accepted yet, by contact id — for releases made before the certificate
 * travelled with them, or before I learned it.
 */
export function openReleaseSealCerts(childId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const g of loadCallGrants()) {
    if (g.childId !== childId || g.answer === "accepted" || !g.contactPublicKeyJwk || Object.keys(out).length >= 8) continue;
    const cert = getLearnedSealCert(g.contactId, g.contactPublicKeyJwk);
    if (cert) out[g.contactId] = cert;
  }
  return out;
}

export function loadCallGrants(): CallGrant[] {
  return JSON.parse(grantsAsk<string>({ q: "grants" })) as CallGrant[];
}

function recordCallGrant(grant: Omit<CallGrant, "issuedAt"> & { issuedAt?: number }): boolean {
  const out = grantsActJs<{ stored: boolean; grant?: string }>({ op: "record", grant: JSON.stringify(grant), now: Date.now() });
  if (!out.stored || !out.grant) return false;
  syncUpsert(POT_GRANT, JSON.parse(out.grant) as CallGrant);
  return true;
}

function dropCallGrant(childId: string, contactId: string): boolean {
  return grantsActJs<{ stored: boolean }>({ op: "drop", child: String(childId), contact: String(contactId) }).stored;
}

/**
 * Entfernt eine Freigabe (Verwalter nimmt einen freigegebenen Kontakt zurück).
 * `false` = die Freigabe steht noch da (1445).
 */
export function removeCallGrant(childId: string, contactId: string): boolean {
  if (!dropCallGrant(childId, contactId)) return false;
  syncRemove(POT_GRANT, grantId(childId, contactId));
  return true;
}

/**
 * 1707: Was das Kind über eine Freigabe zurückmeldet, in die eigene Liste
 * übernehmen. `atMs` ist der Zeitpunkt, den der handelnde Verwalter
 * unterschrieben hat — beim Freigeben wie beim Zurücknehmen. Ein älterer Stand
 * überschreibt nie einen neueren, in keiner Richtung. `true`, wenn sich die
 * Liste geändert hat.
 */
export function adoptReportedGrant(report: {
  childId: string;
  contactId: string;
  granted: boolean;
  atMs: number;
  contactDisplayName?: string;
  contactPublicKeyJwk?: JsonWebKey;
  answer?: ReleaseAnswer;
  askedAt?: number;
}): boolean {
  const { childId, contactId, granted, atMs } = report;
  const id = grantId(childId, contactId);
  // The deletion note is the web's (asked only where the rule reads it).
  const resurrected = !!granted && !!id && typeof atMs === "number" && Number.isFinite(atMs) && atMs > 0 && isResurrection(POT_GRANT, id, atMs);
  const out = grantsActJs<{ did: boolean; grant?: string; removedId?: string; removedAt?: number }>({ op: "adopt", report: JSON.stringify(report), resurrected });
  if (!out.did) return false;
  if (out.grant) syncUpsert(POT_GRANT, JSON.parse(out.grant) as CallGrant);
  else if (out.removedId) syncRemove(POT_GRANT, out.removedId, out.removedAt);
  return true;
}

let grantSyncWired = false;

/**
 * Meldet die Freigaben am Geräte-Abgleich an (1707). `isMyChild` kommt als
 * Parameter: `guardian-children` hängt über die Kontakte schon an dieser Datei,
 * ein Import zurück schlösse den Kreis. Aufgerufen von `initGuardianMirrorSync`.
 */
export function initCallGrantSync(isMyChild: (childId: string) => boolean): void {
  if (grantSyncWired) return;
  grantSyncWired = true;
  registerSyncPot<CallGrant>({
    pot: POT_GRANT,
    idOf: (g) => grantId(g?.childId ?? "", g?.contactId ?? ""),
    updatedAtOf: (g) => (Number.isFinite(g?.issuedAt) ? new Date(g.issuedAt).toISOString() : ""),
    // Nur für eigene Kinder — ein entferntes Kind kommt über ein
    // Geschwister-Gerät nicht zurück (**R6**).
    accept: (g) => !!g && typeof g.contactId === "string" && isMyChild(g.childId),
    applyUpsert: (g) => grantsActJs<{ applied: boolean }>({ op: "potUpsert", grant: JSON.stringify(g) }).applied,
    applyRemove: (id) => grantsActJs<{ applied: boolean }>({ op: "potRemove", id: String(id) }).applied,
    readState: loadCallGrants,
    afterApply: (applied, removed) => {
      if ((applied.length || removed.length) && typeof window !== "undefined") {
        window.dispatchEvent(new Event(CALL_GRANTS_UPDATED_EVENT));
      }
    },
  });
}

/** Feuert, wenn Freigaben von außen (eigenes Gerät oder Kind) hereinkamen. */
export const CALL_GRANTS_UPDATED_EVENT = "aregoland-call-grants-updated";

/**
 * 454i: Entfernt ALLE Freigaben dieses Kontakts über ALLE Kinder — fürs Entfernen
 * oder Blockieren eines Kontakts. Die Anruf-Freigabe soll die Kontakt-Beziehung
 * nicht überleben. Gibt die entfernten Freigaben zurück (Basis für die gezielte
 * Widerruf-Zustellung pro Kind). Auf Nicht-Verwalter-Geräten ein No-op.
 */
export function removeCallGrantsForContact(contactId: string): CallGrant[] {
  const out = grantsActJs<{ removed: string; stored: boolean }>({ op: "removeForContact", contact: String(contactId ?? "") });
  const removed = JSON.parse(out.removed) as CallGrant[];
  if (out.stored) {
    for (const g of removed) syncRemove(POT_GRANT, grantId(g.childId, g.contactId));
  }
  return removed;
}

/**
 * Alle Freigaben der Kinder, auf die `match` zutrifft, lokal verwerfen (ohne
 * Sync-Löschung) — die Zahl der verworfenen.
 */
export function dropCallGrantsForChildren(match: (childId: string) => boolean): number {
  // Which children the predicate names is the web's; the drop is the core's.
  // 4616b: a revoke held for such a child goes with it (nobody left to reach).
  const named = [...loadCallGrants().map((g) => g.childId), ...loadPendingContactRevokes().map((p) => p.childId)];
  const children = [...new Set(named)].filter((c): c is string => typeof c === "string" && match(c));
  if (!children.length) return 0;
  const out = grantsActJs<{ count: number; revokes?: number }>({ op: "dropForChildren", children });
  if ((out.revokes ?? 0) > 0) heldRevokesChanged();
  return out.count;
}

// ── Widerruf client-gehalten: Hold-und-Pull (454cx, ersetzt 454ar/454z-Best-Effort) ──
//
// Aras-Linie (454cu): Der Server hält/merkt/sperrt über Widerrufe NICHTS. Ein
// Kontakt-Entzug bleibt auf dem VERWALTER-Gerät liegen, solange nötig (kein Ablauf,
// kein Server-Speicher), und wird dem Kind beim Online-Gehen zugestellt. Der frühere
// einmalige ~9s-Best-Effort (454z) wird damit zur dauerhaften, gedrosselten
// Wiederhol-Zustellung:
//  - Das Verwalter-Gerät merkt jeden Widerruf in `aregoland_pending_contact_revokes`.
//  - Es relayed ihn sofort und danach in WACHSENDEN Abständen erneut (Backoff,
//    App-Treiber), bis das Kind quittiert (`child_contact_revoked_ack`) — dann fällt
//    der Eintrag weg.
//  - Kommt das Kind online, fragt es seine Verwalter aktiv nach offenen Updates
//    (`child_pull_contact_revokes`); der Verwalter relayed dann seine offenen
//    Widerrufe für dieses Kind erneut (Pull).
// 550a: Einen ablaufenden Schein als Backstop gibt es nicht mehr — der Widerruf gilt,
// sobald das Kind ihn entgegennimmt, und wird bis dahin gehalten. „Server weiß nicht,
// wer mit wem" bleibt gewahrt: der Relay leitet nur durch, speichert nichts.

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
// 4351d: the held revokes travel to the guardian's own devices (pot
// `contact_revoke_pending`, {@link initContactRevokeSync}) — any of his devices
// signs and delivers a waiting revoke, not only the one that made it.
export const PENDING_CONTACT_REVOKES_KEY = localKey("aregoland_pending_contact_revokes", { travels: "pot", pot: "contact_revoke_pending" });

/** Ein vom Verwalter gehaltener, noch nicht quittierter Kontakt-Widerruf. Die
 *  Signatur wird bei jeder Zustellung frisch erzeugt (das Kind prüft keine
 *  Zeit-Frische), darum genügt es, child+contact+Zeitpunkt zu speichern. */
export interface PendingContactRevoke {
  childId: string;
  contactId: string;
  /** Zeitpunkt des Widerrufs (Unix-ms) — nur fürs Protokoll/Backoff-Start. */
  createdAt: number;
  /**
   * 4616c: das Kind hat gemeldet, dass das Entfernen bei ihm nicht gelungen
   * ist. Der Widerruf bleibt gehalten und geht weiter raus; der Verwalter
   * sieht es an der Zeile.
   */
  failed?: boolean;
}

function loadPendingContactRevokes(forChildId?: string): PendingContactRevoke[] {
  return JSON.parse(grantsAsk<string>({ q: "pending", ...(forChildId ? { child: forChildId } : {}) })) as PendingContactRevoke[];
}

/** 4616c: a held revoke came, went or changed its state — the family page redraws. */
export const HELD_REVOKES_CHANGED_EVENT = "aregoland-held-revokes-changed";

function heldRevokesChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(HELD_REVOKES_CHANGED_EVENT));
}

/**
 * 4616c: the revokes this guardian device still holds for the given child
 * devices — not yet answered by the child, or answered „did not work". The
 * family page shows them, so a revoke is never silently on its way.
 */
export function loadHeldContactRevokes(childIds: Iterable<string>): PendingContactRevoke[] {
  const mine = new Set(childIds);
  return loadPendingContactRevokes().filter((p) => mine.has(p.childId));
}

export function hasPendingContactRevokes(): boolean {
  return loadPendingContactRevokes().length > 0;
}

// ── 4351d: the held revokes on the guardian's own devices ──────────────────
//
// A held revoke carries no signature (it is signed fresh at every delivery,
// see {@link PendingContactRevoke}), so a sister device that takes it in
// signs and relays it as itself — the child takes a revoke from any proven
// device of its guardian and acks the device that signed it; that device
// drops the revoke, and the drop travels on. Each revoke is one pot entry,
// its id the child and the contact. The child's „did not work" (`failed`) is
// this device's reading of its own delivery and does not travel.

/** One held revoke as it travels. */
export type TravellingRevoke = Pick<PendingContactRevoke, "childId" | "contactId" | "createdAt">;
const POT_REVOKE = definePot<TravellingRevoke>("contact_revoke_pending");
const mirroredRevokes = new Map<string, string>();
let revokePotWired = false;
let adoptingRevoke = false;

/** The pot id of a held revoke. */
export function revokePotId(r: Pick<PendingContactRevoke, "childId" | "contactId">): string {
  return `${r.childId}|${r.contactId}`;
}

function travellingRevokes(): TravellingRevoke[] {
  try {
    return loadPendingContactRevokes()
      .filter((r) => !!r && typeof r.childId === "string" && typeof r.contactId === "string")
      .map((r) => ({ childId: r.childId, contactId: r.contactId, createdAt: r.createdAt }));
  } catch {
    return [];
  }
}

function mirrorRevokes(): void {
  if (!revokePotWired) return;
  const now = new Map(travellingRevokes().map((r) => [revokePotId(r), r]));
  for (const [id, r] of now) {
    const text = JSON.stringify(r);
    if (mirroredRevokes.get(id) === text) continue;
    mirroredRevokes.set(id, text);
    if (!adoptingRevoke) syncUpsert(POT_REVOKE, r);
  }
  for (const id of [...mirroredRevokes.keys()]) {
    if (now.has(id)) continue;
    mirroredRevokes.delete(id);
    if (!adoptingRevoke) syncRemove(POT_REVOKE, id);
  }
}

/** 4351d: a revoke a sister device holds. `true` = it is held here now. */
export function adoptSiblingContactRevoke(r: TravellingRevoke): boolean {
  if (!r || typeof r.childId !== "string" || !r.childId || typeof r.contactId !== "string" || !r.contactId) return false;
  if (loadPendingContactRevokes(r.childId).some((p) => p.contactId === r.contactId)) return false;
  adoptingRevoke = true;
  try {
    grantsActJs({ op: "enqueue", child: r.childId, contact: r.contactId, now: Number.isFinite(r.createdAt) ? r.createdAt : Date.now() });
    heldRevokesChanged();
    return loadPendingContactRevokes(r.childId).some((p) => p.contactId === r.contactId);
  } finally {
    adoptingRevoke = false;
  }
}

/** 4351d: a sister device's revoke was acked (or dropped) there. */
export function forgetSiblingContactRevoke(potId: string): boolean {
  const cut = String(potId ?? "").indexOf("|");
  if (cut <= 0) return false;
  const child = potId.slice(0, cut);
  const contact = potId.slice(cut + 1);
  if (!loadPendingContactRevokes(child).some((p) => p.contactId === contact)) return false;
  adoptingRevoke = true;
  try {
    removePendingContactRevoke(child, contact);
    return !loadPendingContactRevokes(child).some((p) => p.contactId === contact);
  } finally {
    adoptingRevoke = false;
  }
}

/**
 * 4351d: the held revokes' pot at the device sync. `isMyChild` as a parameter,
 * as for {@link initCallGrantSync} (the import back would close a cycle).
 * Idempotent; called once at app start.
 */
export function initContactRevokeSync(isMyChild: (childId: string) => boolean): void {
  if (revokePotWired) return;
  revokePotWired = true;
  for (const r of travellingRevokes()) mirroredRevokes.set(revokePotId(r), JSON.stringify(r));
  registerSyncPot<TravellingRevoke>({
    pot: POT_REVOKE,
    idOf: (r) => (r && typeof r.childId === "string" && typeof r.contactId === "string" ? revokePotId(r) : ""),
    updatedAtOf: (r) => (Number.isFinite(r?.createdAt) ? new Date(r.createdAt).toISOString() : ""),
    // Only for own children — a removed child does not come back over a sister (**R6**).
    accept: (r) => !!r && typeof r.childId === "string" && isMyChild(r.childId),
    readState: () => travellingRevokes(),
    applyUpsert: (r) => adoptSiblingContactRevoke(r),
    applyRemove: (id) => forgetSiblingContactRevoke(id),
  });
}

function enqueuePendingContactRevoke(childId: string, contactId: string): boolean {
  const stored = grantsActJs<{ stored: boolean }>({ op: "enqueue", child: String(childId ?? ""), contact: String(contactId ?? ""), now: Date.now() }).stored;
  heldRevokesChanged();
  return stored;
}

function removePendingContactRevoke(childId: string, contactId: string): void {
  grantsActJs({ op: "dequeue", child: String(childId ?? ""), contact: String(contactId ?? "") });
  heldRevokesChanged();
}

/**
 * 4616c: the child's answer goes into this guardian's own record of the
 * child (the family page's „Aktivität", own devices through its pot; not to
 * the child — it did the removing). Only the outcome and the contact's name
 * as this device knows it; nothing of the child's contacts beyond that one.
 */
async function noteRevokeOutcome(childId: string, contactId: string, outcome: "removed" | "self"): Promise<void> {
  const me = loadIdentity();
  if (!me?.deviceId) return;
  let detail = "";
  try {
    const { loadContacts } = await import("@/app/auth/contacts");
    const c = loadContacts().find((x) => x.deviceId === contactId);
    const name = typeof c?.displayName === "string" ? c.displayName : "";
    detail = name && name !== contactId ? name : "";
  } catch { /* without a name the kind and the date still stand */ }
  const at = new Date().toISOString();
  const { recordGuardianAudit } = await import("@/app/lib/guardian-audit-local");
  recordGuardianAudit({
    id: `revoke:${childId}:${contactId}:${Date.parse(at)}`,
    childId,
    guardianId: me.deviceId,
    kategorie: "contact_approval",
    aktion: outcome === "self" ? "revoke_self" : "revoke_removed",
    detail,
    zeitstempel: at,
  });
}

interface Need { key: string; fn: string; args: (string | null)[] }

export async function handleContactRevokedAck(msg: {
  child_id?: unknown;
  contact_device_id?: unknown;
  child_public_key_jwk?: unknown;
  signature?: unknown;
  timestamp?: unknown;
  delivery_at?: unknown;
  outcome?: unknown;
}): Promise<void> {
  const plan = grantsAsk<{ unsigned?: true; child: string; contact: string; jwk: JsonWebKey; signature: string; timestamp: string; deliveryAt: string; outcome: string; data: string } | null>({ q: "ack", msg: msg ?? null });
  if (!plan) return;
  if (plan.unsigned) {
    console.warn("[454dc] child_contact_revoked_ack ohne Signatur verworfen");
    return;
  }
  // Id↔key binding: the delivered key MUST yield the child. 1949: through the
  // canonical answer — the raw comparison that stood here judged the FORMAT of
  // the id, so a stock `AC-` child could never clear its own revoke.
  if (!(await isKeySelfCertifying(plan.child, plan.jwk))) {
    console.warn("[454dc] child_contact_revoked_ack: fremder Schlüssel unter der Kind-Kennung — Quittung verworfen");
    return;
  }
  if (!(await verifyAnyIdentitySignature(plan.jwk, plan.signature, plan.data))) {
    console.warn("[454dc] child_contact_revoked_ack mit ungültiger Signatur verworfen");
    return;
  }
  // 2943 D11: a stamped ack names the held revoke it answers; an unstamped
  // one (an older child) clears unless its stamp is older (the core's).
  const answers: Record<string, unknown> = {};
  for (;;) {
    const out = grantsAct<{ cleared: boolean; why?: string; outcome?: "removed" | "self"; failed?: true; changed?: boolean } | { need: Need[] }>({ op: "ackClear", child: plan.child, contact: plan.contact, deliveryAt: plan.deliveryAt, timestamp: plan.timestamp, outcome: plan.outcome, answers });
    if ("need" in out) {
      for (const n of out.need) {
        const ms = Date.parse(JSON.parse(n.args[0] ?? "null") as string);
        answers[n.key] = Number.isNaN(ms) ? null : ms;
      }
      continue;
    }
    // 4616c: the outcome reaches the guardian — removed or „decides itself"
    // into the record, „did not work" onto the held row (it stays and goes out
    // again). Never silent (Aras 4690h).
    if (out.cleared && out.outcome) {
      logGuardianAnswerOut("child_contact_revoked", `${out.outcome} · ${plan.contact.slice(0, 6)}`);
      heldRevokesChanged();
      void noteRevokeOutcome(plan.child, plan.contact, out.outcome);
    }
    if (out.failed) {
      logGuardianAnswerOut("child_contact_revoked", `failed · ${plan.contact.slice(0, 6)}`);
      if (out.changed) heldRevokesChanged();
    }
    if (out.why === "other") console.warn("[454dc] child_contact_revoked_ack: Quittung für einen anderen Widerruf — verworfen");
    if (out.why === "older") console.warn("[454dc] child_contact_revoked_ack: Zeitstempel vor aktuellem Widerruf — Replay verworfen");
    return;
  }
}


/**
 * 2943 D11: what the child signs in its revoke ack. With the package stamp
 * (`delivery_at` = the guardian's createdAt of the held revoke) it is bound in;
 * without it (older guardian) the string is the old one.
 */
export function contactRevokeAckSignedData(childId: string, contactId: string, timestamp: string, deliveryAt: string, outcome: "" | "self" | "failed" = ""): string {
  return grantsAsk<string>({ q: "signed", kind: "ack", child: String(childId), contact: String(contactId), ts: String(timestamp), deliveryAt: String(deliveryAt ?? ""), ...(outcome ? { outcome } : {}) });
}

export function revokeDeliveryAt(raw: unknown): string {
  return grantsAsk<string>({ q: "deliveryAt", raw: raw ?? null });
}

// ── Relay-Zustellung (reine Server-Vermittlung, kein Speicher) ────────────────

// 483h: relayToInbox lebt in `inbox-relay.ts` (zyklusfrei für
// guardian-delivery-outbox.ts) und wird oben importiert, weil relayRevokeFor es
// nutzt. Die frühere Re-Export-Zeile ist weg — wer nur den Relay braucht,
// importiert ihn direkt aus `inbox-relay.ts`.

/**
 * Relayed EINEN Kontakt-Widerruf (child+contact) ans Kind. Frisch signiert: das Kind
 * prüft die Verwalter-Signatur und entfernt den Kontakt (sein Empfänger-Gate verwirft
 * danach jeden Anruf/jede Nachricht dieses Kontakts) und quittiert
 * (`child_contact_revoked_ack`).
 *
 * 550a: Die frühere zweite Zustellung an den Anrufer (`call_permit_revoked`) entfällt
 * — es gibt keine Anruf-Erlaubnis-Scheine mehr, die der Anrufer löschen müsste. Der
 * Schutz ist allein das Kind-Gate: ist der Kontakt beim Kind entfernt, verwirft das
 * Gate jeden weiteren Anruf — egal was der Anrufer noch versucht.
 */
async function relayRevokeFor(
  signingKey: SigningKey, guardianId: string, guardianJwk: JsonWebKey, childId: string, contactId: string,
  createdAt?: number,
): Promise<void> {
  const ts = new Date().toISOString();
  // Signatur deckt child + Aktion + Kontakt + Zeit — das Kind bindet den Widerruf
  // eindeutig auf genau diesen Kontakt und verwirft Fälschungen.
  let childSig: string;
  try { childSig = await signData(signingKey, grantsAsk<string>({ q: "signed", kind: "revoke", child: childId, contact: contactId, ts, deliveryAt: "" })); }
  catch { return; }
  relayToInbox(childId, {
    type: "child_contact_revoked",
    parent_id: guardianId,
    // 467: Verwalter-Key mitschicken (self-zertifizierend), falls das Kind den
    // Verwalter nicht als Kontakt kennt — sonst scheiterte die Widerruf-Signatur-
    // prüfung still und der Kontakt bliebe trotz Widerruf bestehen.
    parent_public_key_jwk: guardianJwk,
    child_id: childId,
    contact_device_id: contactId,
    signature: childSig,
    timestamp: ts,
    // 2943 D11: names the held revoke; the child signs it back into its ack.
    ...(typeof createdAt === "number" && Number.isFinite(createdAt) ? { delivery_at: String(createdAt) } : {}),
  });
}

/**
 * 454cx: Meldet einen Widerruf an und stellt ihn sofort zu. Der Widerruf wird
 * dauerhaft gemerkt (Hold) und sofort relayed; bleibt das Kind offline, holen ihn
 * der Backoff-Treiber (`flushPendingContactRevokes`) und der Kind-Pull nach.
 */
export async function notifyContactRevoked(
  grants: Array<{ childId: string; contactId?: string }>,
): Promise<void> {
  // Each child and contact once, both set (the core's): the positions.
  const keep = grantsAsk<number[]>({ q: "revokePairs", grants });
  for (const g of keep.map((i) => grants[i]) as Array<{ childId: string; contactId: string }>) {
    // 835: Eine noch nicht quittierte FREIGABE-Zustellung für genau diesen
    // child+contact ist mit dem Widerruf gegenstandslos — sie muss aus der
    // Verwalter-Outbox raus. Sonst stellt das Verwalter-Gerät sie endlos weiter zu:
    // das Kind verwirft sie seit dem Replay-Schutz (guardian-grant-ledger.ts) als zu
    // alten Stand und quittiert sie nie, der Eintrag bliebe für immer hängen (nur bei
    // offline erteilter, nie zugestellter Freigabe möglich; eine schon quittierte ist
    // ohnehin weg). Symmetrisch zu removePendingContactRevoke beim (Re-)Freigeben.
    removeGuardianDelivery(g.childId, contactDeliveryKey(g.contactId));
    enqueuePendingContactRevoke(g.childId, g.contactId);
    // 2955hc: a revoke takes the contact away at the child — say so where the
    // release itself is logged, with the contact's short id.
    logGuardianAnswerOut("child_contact_revoked", `queued · ${g.contactId.slice(0, 6)}`);
  }
  await flushPendingContactRevokes();
}

/**
 * 454cx: Stellt offene, gehaltene Widerrufe (erneut) zu. Vom Backoff-Treiber
 * (App.tsx) in wachsenden Abständen aufgerufen und beim Kind-Pull
 * (`child_pull_contact_revokes`) — dann auf das anfragende Kind gefiltert. No-op
 * ohne offene Widerrufe oder ohne Identität.
 */
export async function flushPendingContactRevokes(forChildId?: string): Promise<void> {
  const pending = loadPendingContactRevokes(forChildId);
  if (!pending.length) return;
  const id = loadIdentity();
  if (!id?.deviceId) return;
  let signingKey: SigningKey;
  try { signingKey = getSigningKey(id); } catch { return; }
  for (const p of pending) {
    await relayRevokeFor(signingKey, id.deviceId, id.publicKeyJwk, p.childId, p.contactId, p.createdAt);
  }
}

// ── Verwalter-Freigabe ans Kind pushen (gemeinsamer Pfad) ────────────────────

/**
 * Gibt einen Kontakt beim Kind frei: signiert die Freigabe, merkt sie lokal
 * (Verwalter-Bookkeeping) und pusht sie über `/child-settings/approve-contact` ans
 * Kind-Gerät (markiert ihn dort guardians-genehmigt). 550a: KEIN Anruf-Erlaubnis-
 * Schein mehr — das Anruf-Gate liegt allein auf dem Empfänger-Gerät (Kontaktliste).
 *
 * Gemeinsam genutzt von:
 * - Verwalter-Inbox: fremde Anfrage annehmen (FamilyTab).
 * - „Beim Kind einfügen" im Kontakt-Profil (Aufgabe 81) — eigener Kontakt
 *   direkt beim Kind eingesetzt, ohne Umweg über die Inbox.
 *
 * Der Server verifiziert die Verwalter-Signatur und dass `parent_id` ein
 * Verwalter des Kindes ist — die eigentliche Schutzgrenze liegt also serverseitig.
 */
/**
 * 2958lx: the server refused an approval because the guardian device's hourly
 * budget is used up. `retryAfterSec` = when the next one goes through (null
 * when the server did not say).
 */
export class ApprovalRateLimited extends Error {
  constructor(readonly retryAfterSec: number | null) {
    super("approve-contact: rate limited");
  }
  /** Whole minutes until the next try, at least 1 — null when unknown. */
  get minutes(): number | null {
    return this.retryAfterSec === null ? null : grantsAsk<{ minutes: number | null }>({ q: "rateLimit", body: { retry_after: this.retryAfterSec } }).minutes;
  }
}

export async function approveContactForChild(args: {
  signingKey: SigningKey;
  guardianId: string;
  childId: string;
  contactDeviceId: string;
  contactDisplayName: ShareableName;
  contactPublicKeyJwk?: JsonWebKey | null;
  /**
   * 368c: Identitäts-Public-Key des Kindes (PWCv1-Anker, über
   * `getChildPublicKey`). Damit wird der Kontakt-Anzeigename
   * Ende-zu-Ende fürs Kind verschlüsselt, sodass der Server ihn nicht im
   * Klartext zu sehen bekommt. Fehlt er, wird der Name weggelassen (das Kind
   * fällt auf die Kontakt-ID zurück) — niemals als Klartext gesendet.
   */
  childPublicKeyJwk?: JsonWebKey | null;
  /**
   * 6460: called the moment the server took the signed yes — before the local
   * bookkeeping, so a caller can mark the request answered even if a later
   * step throws.
   */
  onServerAccepted?: () => void;
  /** 6682: false for a guardian's own device — nobody has to answer there. */
  asksContact?: boolean;
}): Promise<void> {
  const { signingKey, guardianId, childId, contactDeviceId, contactDisplayName, contactPublicKeyJwk, childPublicKeyJwk, onServerAccepted, asksContact = true } = args;
  // 454cx: Eine (erneute) Freigabe macht einen gehaltenen Widerruf für genau diesen
  // child+contact gegenstandslos — sonst würde das Verwalter-Gerät dem Kind weiter
  // „entfernen" zustellen, obwohl es den Kontakt gerade wieder erlaubt.
  // 2943 D9: removed only AFTER the server accepted the approval (below) —
  // a refused re-approval left neither grant nor revoke, and the child kept
  // the contact.
  const ts = new Date().toISOString();
  // Erst verschlüsseln, DANN signieren: der Ciphertext ist Teil des signierten
  // Strings (siehe unten), muss also vorher feststehen.
  // 3329as: is the contact one of MY OWN children, the name I gave it goes —
  // its shared profile name is usually hidden, and the child saw an AL-ID.
  const nameToSend = ownChildGivenName(contactDeviceId) ?? contactDisplayName;
  let displayNameEncrypted = '';
  if (childPublicKeyJwk && nameToSend) {
    try {
      displayNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, nameToSend);
    } catch {
      displayNameEncrypted = '';
    }
  }
  // 3329as (Aras: „Das sollte in Diagnose Daten sichtbar sein"): a release
  // without a name says so, and why — the child will show an identifier.
  if (!displayNameEncrypted) {
    logGuardianAnswerOut('child_contact_approved', !nameToSend ? 'name_missing · no_name' : !childPublicKeyJwk ? 'name_missing · no_child_key' : 'name_missing · seal_failed');
  }
  // Der verschlüsselte Name gehört IN die Signatur. Sonst deckt sie nur
  // child+contact+Zeit ab, und der Server könnte einen ECHTEN, für dieses Kind
  // gültigen Namens-Blob aus einer ANDEREN Freigabe umhängen (er sieht alle
  // Pakete durchs Relay laufen): Blob aus „Oma" an die Freigabe für „Lena"
  // gehängt → das Kind entschlüsselt sauber und zeigt „Oma" bei Lenas ID, die
  // Signatur bliebe gültig. Der leere Ciphertext ('') wird mitsigniert — so kann
  // der Server auch dann keinen Blob nachschieben, wenn der Verwalter mangels
  // Kind-Schlüssel gar keinen Namen mitschickt.
  const sig = await signData(signingKey, contactApprovalSignedData(childId, contactDeviceId, ts, displayNameEncrypted));
  // 467: Den eigenen Verwalter-Public-Key mitschicken. Das Kind kennt den
  // Verwalter oft NICHT als Kontakt — dann scheiterte die Signaturprüfung still
  // und der Kontakt kam nie an. Der Schlüssel ist self-zertifizierend an die
  // Verwalter-ID gebunden (Fingerabdruck = ID), das Kind rechnet das nach
  // (resolveGuardianPublicKey → isKeySelfCertifying), bevor es ihn nutzt.
  const me = loadIdentity();
  const parentPublicKeyJwk = me && me.deviceId === guardianId ? me.publicKeyJwk : null;
  // 6682: a person whose identity key lies in their phone's hardware opens only
  // what is sealed to their seal key. The server gives the child no certificate
  // for somebody who does not hold it, so mine travels along (6473n does the
  // same for a recommendation) — else they read the child as „Unbekannt". The
  // child checks it against the person's own key.
  const sealCert = contactPublicKeyJwk ? getLearnedSealCert(contactDeviceId, contactPublicKeyJwk) : null;
  const resp = await fetch("/child-settings/approve-contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parent_id: guardianId,
      child_id: childId,
      contact_device_id: contactDeviceId,
      display_name_encrypted: displayNameEncrypted,
      contact_public_key_jwk: contactPublicKeyJwk ?? null,
      ...(sealCert ? { contact_seal_cert: sealCert } : {}),
      parent_public_key_jwk: parentPublicKeyJwk,
      signature: sig,
      timestamp: ts,
    }),
  });
  // 467: Lehnt der Server die Freigabe ab (Rate-Limit, Signatur-Versatz,
  // not_guardian …), darf sie NICHT als Erfolg gelten — sonst zeigt das
  // Verwalter-Gerät „freigegeben" und merkt die Freigabe lokal als erteilt,
  // während beim Kind NIE ein Kontakt ankommt (genau der gemeldete Befund).
  // Hart abbrechen, bevor irgendetwas lokal als erteilt
  // festgehalten wird; die aufrufenden UIs (FamilyTab „Kontakte freigeben",
  // ContactDetailModal „Beim Kind einfügen", Inbox-Annehmen) fangen den Fehler
  // und zeigen ihn an.
  if (!resp.ok) {
    // 2958lx: the guardian limit slides over an hour — the server says when
    // the next approval goes through, and the card names that time.
    if (resp.status === 429) {
      const body = await resp.json().catch(() => null) as unknown;
      const header = resp.headers.get("Retry-After");
      const { sec } = grantsAsk<{ sec: number | null }>({ q: "rateLimit", body: body ?? null, ...(header === null ? {} : { header }) });
      throw new ApprovalRateLimited(sec);
    }
    throw new Error(`approve-contact fehlgeschlagen: HTTP ${resp.status}`);
  }
  onServerAccepted?.();
  removePendingContactRevoke(childId, contactDeviceId);
  // Erst NACH bestätigter Server-Annahme die Freigabe lokal merken. So bleibt kein
  // „Phantom-Grant" einer abgelehnten Freigabe zurück, der die Liste fälschlich als
  // „schon freigegeben" markieren würde.
  recordCallGrant({
    childId,
    contactId: contactDeviceId,
    contactDisplayName,
    contactPublicKeyJwk: contactPublicKeyJwk ?? undefined,
    // 1707: der unterschriebene Zeitpunkt — derselbe, den das Kind zurückmeldet.
    issuedAt: Date.parse(ts),
    ...(asksContact ? { answer: "waiting" as const, askedAt: Date.parse(ts) } : {}),
  });
  // 483h: Kein Server-Offline-Puffer mehr (guardian_settings_sync). Die Freigabe
  // wird lokal gehalten und über den Inbox-Relay (Hold-und-Pull, Weck-Ruf +
  // Backoff) ans Kind geschickt, bis es quittiert — auch wenn es offline ist.
  // 368c: Der Relay reicht das Paket UNVERSCHLÜSSELT über den Server durch — ein
  // Klartext-Name wäre für ihn lesbar. Der Anzeigename reist hier deshalb nur als
  // Ciphertext, und der ist oben mitsigniert (also weder les- noch austauschbar).
  // Ohne Kind-Schlüssel bleibt der Name weg und das Kind zeigt die Kontakt-ID,
  // bis der Schlüssel gelernt ist (374).
  sendGuardianDelivery(childId, contactDeliveryKey(contactDeviceId), {
    type: "child_contact_approved",
    parent_id: guardianId,
    child_id: childId,
    contact_device_id: contactDeviceId,
    display_name_encrypted: displayNameEncrypted,
    contact_public_key_jwk: contactPublicKeyJwk ?? null,
    ...(sealCert ? { contact_seal_cert: sealCert } : {}),
    parent_public_key_jwk: parentPublicKeyJwk,
    signature: sig,
    timestamp: ts,
  });
  // 1375h/i: Der Vorgang kommt in beide Verläufe — den eigenen und den des
  // Kindes. Nicht mehr an der Server-Zeilen-Nummer aufgehängt: der Verlauf zieht
  // vom Server auf die Geräte (Aras 1375g), und der Klartext-Name bleibt dabei
  // wie bisher allein hier (368g, Weg A). Ohne Namen wird der Eintrag trotzdem
  // geschrieben — Art und Datum sind das, worauf es dem Kind ankommt.
  noteGuardianAction({ deviceId: guardianId }, childId, "contact_approval", "approve_contact", {
    detail: contactDisplayName || "",
    signedTimestamp: ts,
  });
  // 6682aw: whichever page released — the request of this person that lies in
  // the inbox for this child is answered with it. After the delivery is held,
  // so the card stays with „Antwort in Zustellung" until the child's receipt.
  for (const r of loadPendingChildRequests()) {
    if (r.childId === childId && r.fromDeviceId === contactDeviceId) acceptPendingChildRequest(r.id);
  }
}

/**
 * 6682aw: requests that came before a release that stands: answered by it. For
 * the cards left from before {@link approveContactForChild} answered them, and
 * for a release a sister device gave without having the card.
 */
export function answerReleasedChildRequests(): void {
  const open = loadPendingChildRequests().filter((r) => !r.answeredAt);
  if (!open.length) return;
  const grants = loadCallGrants();
  for (const r of open) {
    if (grants.some((g) => g.childId === r.childId && g.contactId === r.fromDeviceId && g.issuedAt >= r.receivedAt)) acceptPendingChildRequest(r.id);
  }
}

/**
 * 6682aw: is a request arriving now already answered by a release? Yes while
 * the release still waits for the child, or when the child asked (`askedAt`,
 * its clock) before it was given. A request made after the child took the
 * release means it lost the contact — that one is shown.
 */
export function releaseAnswersRequest(childId: string, contactId: string, askedAt?: unknown): boolean {
  const grant = loadCallGrants().find((g) => g.childId === childId && g.contactId === contactId);
  if (!grant) return false;
  if (typeof askedAt === "number" && askedAt <= grant.issuedAt) return true;
  const key = contactDeliveryKey(contactId);
  return waitingDeliveryKeys([childId], key).has(key);
}
