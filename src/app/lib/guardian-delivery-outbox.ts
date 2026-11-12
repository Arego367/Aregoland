/**
 * Verwalter→Kind Zustell-Outbox (Aufgabe 483h) — Hold-und-Pull, ganz ohne
 * Server-Speicher.
 *
 * Hintergrund: Bisher hielt der Server eine verschlüsselte 48h-Offline-Queue
 * (`guardian_settings_sync` / `GET /child-settings/pending/:child_id`) für jede
 * Verwalter→Kind-Zustellung, die ein gerade offline-Kind verpasste — Einstellungen
 * (Sprache, Start-Bildschirm, Benachrichtigungen, Ruhezeiten, sichtbare Kalender,
 * FSK), freigegebene Kontakte (und bis 3791 freigegebene Kalender-Abos). Das verstößt gegen die
 * eiserne Regel „der Server speichert NICHTS, auch nicht verschlüsselt, auch nicht
 * kurzzeitig" (Aras, 483h). Diese Queue ist ENTFERNT.
 *
 * Ersatz — dasselbe Hold-und-Pull-Muster wie die Kontakt-Widerrufe (454cx,
 * `contact-grants.ts`) und der Geräte-Sync (483g):
 *  - Das VERWALTER-Gerät hält jede Zustellung lokal (`localStorage`), bis das
 *    Kind den Empfang quittiert — überlebt App-Schließen, kein Ablauf. Dass es
 *    keinen gibt, ist seit 1874 eine ENTSCHEIDUNG mit aufgeschriebenem Grund
 *    und kein offener Punkt: siehe {@link GUARDIAN_DELIVERY_EXPIRY}.
 *  - Sofort beim Ändern UND in wachsenden Abständen (Backoff-Treiber in App.tsx)
 *    wird die Zustellung über den Inbox-Relay erneut an das Kind geschickt.
 *    `relayToInbox` löst beim offline-Kind server-seitig einen INHALTSLOSEN
 *    Weck-Ruf aus (wakeupTargetDevices) — reine Vermittlung, kein Speicher.
 *  - Kommt das Kind online, fragt es seine Verwalter aktiv nach offenen
 *    Zustellungen (`child_pull_guardian_settings`) → Verwalter flusht erneut (Pull).
 *  - Das Kind quittiert nach erfolgreicher Übernahme SIGNIERT
 *    (`guardian_delivery_ack`); der Verwalter prüft die Signatur und löscht den
 *    Eintrag. Bricht ein Nutzer den Kontakt ab, wird die ganze gehaltene Outbox
 *    für dieses Kind gelöscht (siehe clearGuardianDeliveriesForChild).
 *
 * Folge wie gewollt: Die Zustellung kommt an, sobald das Kind mal erreichbar ist —
 * egal ob Minuten oder Jahre später. Die FSK-Stufe bleibt zusätzlich server-
 * autoritativer Anker (erlaubte Ausnahme) und greift dort sofort; die lokale
 * Übernahme am Kind-Gerät läuft über genau diese Outbox mit.
 */

import {
  signData,
  verifyAnyIdentitySignature,
  type SigningKey,
} from "@/app/auth/crypto";
import { loadIdentity, getSigningKey, isVerwalterConfirmedByServer, type UserIdentity } from "@/app/auth/identity";
import { readLocal, localKey, type LocalPlacement } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { deliveryKind, logGuardianAnswerOut } from "@/app/lib/guardian-bridge-diag";
import { relayToInbox } from "@/app/lib/inbox-relay";
import type { ExpiryRule } from "@/app/lib/delivery-pipeline";
import {
  contactApprovalSignedData,
  spaceJoinApprovalSignedData,
  groupJoinApprovalSignedData,
  calendarInviteApprovalSignedData,
  groupCreateApprovalSignedData,
  guardianSettingSignedData,
  guardianSettingFskField,
} from "@/app/lib/guardian-grant-signing";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";

// 3900q: the held packages, the waiting questions, the pull resend and the
// timed rounds, the receipt's and the refusal's strings and every check of
// them are the core's (card 2, part `guardianOutbox`, start module). Here stay
// the relay and the own line, the stale check over the approval strings,
// re-signing and re-sealing, the flush's order around them, and the words.
function outboxAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianOutbox: question });
}
function outboxAct<T>(action: Record<string, unknown>): T {
  const done = actCard<{ answer: T; notices: number }>(CoreCard.Account, { guardianOutbox: action });
  if (done.notices && typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_DELIVERIES_CHANGED_EVENT)); } catch { /* noop */ }
  }
  // 4351b: every write (the core counts them as notices) is compared with what
  // the own devices were last told.
  if (done.notices) mirrorDeliveries();
  return done.answer;
}

// ── 4351b: the outbox on the guardian's own devices ────────────────────────
//
// Until 4351b a held package waited on the one device that built it; switched
// off, the child got nothing from its guardian until that very device came
// back. Now each package is one entry of the pot `guardian_delivery_pending`,
// its id the child, the key and the package's own `createdAt` — so the end of
// one package never removes a newer one of the same thing on a sister.
//
// WHAT A SISTER SENDS: the package as it was built and signed — the child
// checks the SIGNER's signature (`parent_id`/`guardian_id`, self-certifying),
// never the transport, so a verbatim copy is the guardian's word from any of
// his devices. It adds `via` (its own id, outside every signature): the child
// sends its signed ack to the signer AND to `via` when that is a proven device
// of its guardian ({@link sendGuardianDeliveryAck}), so the device that
// actually delivered can end the package and the end travels on. The profile
// goes over the sister's own proven line, where the server names it as `from`.
// The stale self-check ({@link isDeliveryStale}) already reads a foreign
// package by its signer's self-certifying key (1855c) and keeps what it cannot
// check — it does not drop a sister's package.

const POT_DELIVERY = definePot<GuardianDeliveryItem>("guardian_delivery_pending");
const mirroredDeliveries = new Map<string, string>();
let deliveryPotWired = false;
let adoptingDelivery = false;

/** The pot id of one held package. */
export function guardianDeliveryPotId(item: Pick<GuardianDeliveryItem, "childId" | "key" | "createdAt">): string {
  return `${item.childId}/${item.key}/${item.createdAt}`;
}

function travellingDeliveries(): GuardianDeliveryItem[] {
  try {
    return loadGuardianDeliveries().filter((i) => !!i && typeof i.childId === "string" && typeof i.key === "string" && Number.isFinite(i.createdAt));
  } catch {
    return [];
  }
}

function mirrorDeliveries(): void {
  if (!deliveryPotWired) return;
  const now = new Map(travellingDeliveries().map((i) => [guardianDeliveryPotId(i), i]));
  for (const [id, item] of now) {
    const text = JSON.stringify(item);
    if (mirroredDeliveries.get(id) === text) continue;
    mirroredDeliveries.set(id, text);
    if (!adoptingDelivery) syncUpsert(POT_DELIVERY, item);
  }
  for (const id of [...mirroredDeliveries.keys()]) {
    if (now.has(id)) continue;
    mirroredDeliveries.delete(id);
    if (!adoptingDelivery) syncRemove(POT_DELIVERY, id);
  }
}

/** 4351b: take a package a sister device of the guardian holds. `true` = this device's outbox changed. */
export function adoptSiblingGuardianDelivery(item: GuardianDeliveryItem): boolean {
  adoptingDelivery = true;
  try {
    return outboxAct<{ taken?: boolean }>({ op: "adopt", entry: JSON.stringify(item ?? {}) }).taken === true;
  } catch {
    return false;
  } finally {
    adoptingDelivery = false;
  }
}

/** 4351b: a sister device ended this package (pot id `child/key/createdAt`). */
export function forgetSiblingGuardianDelivery(potId: string): boolean {
  const m = /^([^/]*)\/(.*)\/(\d+)$/.exec(String(potId ?? ""));
  if (!m) return false;
  const [, child, key, at] = m;
  adoptingDelivery = true;
  try {
    return outboxAct<{ taken?: boolean }>({ op: "forget", child, key, createdAt: Number(at) }).taken === true;
  } catch {
    return false;
  } finally {
    adoptingDelivery = false;
  }
}

/** 4351b: the outbox's pot at the device sync. Idempotent; called once at app start. */
export function initGuardianDeliverySync(): void {
  if (deliveryPotWired) return;
  deliveryPotWired = true;
  for (const i of travellingDeliveries()) mirroredDeliveries.set(guardianDeliveryPotId(i), JSON.stringify(i));
  registerSyncPot<GuardianDeliveryItem>({
    pot: POT_DELIVERY,
    idOf: (i) => (i && typeof i.childId === "string" && typeof i.key === "string" && Number.isFinite(i.createdAt) ? guardianDeliveryPotId(i) : ""),
    updatedAtOf: (i) => {
      const at = Math.max(Number(i?.createdAt) || 0, Number(i?.refusedAt) || 0);
      return at > 0 ? new Date(at).toISOString() : "";
    },
    readState: () => travellingDeliveries(),
    applyUpsert: (i) => adoptSiblingGuardianDelivery(i),
    applyRemove: (id) => forgetSiblingGuardianDelivery(id),
  });
}
/** Where a write landed: the core says stored or not, the shelf here says if it holds the text. */
function placement(r: { stored?: boolean; text?: string | null } | null): LocalPlacement {
  if (!r) return "nowhere";
  if (r.stored) return "stored";
  return r.text != null && readLocal(GUARDIAN_DELIVERY_KEY) === r.text ? "shelved" : "nowhere";
}
const kindOf = (text: string | null | undefined): string => (text ? deliveryKind(JSON.parse(text) as Record<string, unknown>) : "?");
import { isMyGuardianDevice, isClaimedGuardianDevice } from "@/app/lib/share-consent";

/**
 * 1874 G — DIESE WARTESCHLANGE TRÄGT KEINE UHR, und das ist entschieden, nicht
 * offen. Der Grund steht im Typ selbst (`ExpiryRule`, dritte Form): sie wartet,
 * und ihr Ende ist ein Ereignis.
 *
 * Sie steht hier und nicht in `DELIVERY_RULES`, weil eine volle Zeile dort eine
 * Spalte verlangt, die auf sie nicht ehrlich passt: der Weckruf. Das Wecken
 * macht hier der RELAY selbst als Teil der Vermittlung (inhaltslos, beim
 * offline-Kind), nicht das Gerät über `sendWakeup` — und „gar kein Weckruf"
 * wäre falsch. Geraten wird die Spalte nicht (**A17**); die Frist-Aussage
 * steht trotzdem im selben Typ wie bei allen anderen, statt als Prosa daneben.
 */
export const GUARDIAN_DELIVERY_EXPIRY: ExpiryRule = {
  ends: "event",
  by: "Die signierte Quittung des Kindes (`guardian_delivery_ack`) — ersatzweise der Selbst-Check des Verwalters (ein Paket, dessen eigene Unterschrift nach einer Format-Änderung nicht mehr verifiziert) und das Lösen der Verknüpfung, das die ganze gehaltene Outbox dieses Kindes räumt. Die signierte endgültige Absage des Kindes (`guardian_delivery_refused`, 3356b) beendet nur das Versuchen: das Paket bleibt als „Nicht zugestellt“ an seiner Zeile stehen, bis der Verwalter „Erneut senden“ drückt.",
  why: "Das Ende hängt an der Beziehung, nicht an einer Woche: solange die Verwalterschaft besteht, soll ankommen, was der Verwalter eingestellt oder freigegeben hat. Eine Uhr nähme und gäbe hier nichts — eine verfallende FREIGABE ließe den sicheren Zustand stehen (das wäre in Ordnung), eine verfallende VERLAUFS-NOTIZ nähme dem KIND, was es erfahren soll (**R2**), und eine Frist über die ganze Schlange träfe beide gleich. Dazu: ein Kind-Gerät ist wochenlang weg (Ferien, kaputtes Display, eingezogenes Telefon) — genau der Fall, für den die sieben Tage ausdrücklich NICHT gegriffen wurden. Und niemand sieht diese Schlange: eine Frist wäre hier lautloser Verlust ohne Weg zurück (**P16**).",
};

/** Der Schlüssel der gehaltenen Zustellungen.
 *
 *  Exportiert für `storage-watch-keys.ts`: die Absage bei vollem Speicher fragt
 *  genau über ihn ab (`0 App Module.md` 0.48). Hier hängt der teuerste Verlust —
 *  was der Verwalter einstellt oder freigibt, wartet unter diesem Schlüssel,
 *  bis das Kind quittiert. */
// 4351b: the outbox travels to the guardian's own devices (pot
// `guardian_delivery_pending`, {@link initGuardianDeliverySync}) — any device of
// the guardian delivers a held package while the one that signed it is off.
export const GUARDIAN_DELIVERY_KEY = localKey("aregoland_pending_guardian_deliveries", { travels: "pot", pot: "guardian_delivery_pending" });
/** Signatur-Domäne der Empfangs-Quittung (muss Sender- und Empfängerseite teilen). */

/**
 * Eine vom Verwalter gehaltene, noch nicht quittierte Zustellung an ein Kind.
 * `message` ist exakt das Relay-Paket, das das Kind erwartet (`child_settings_update`
 * / `child_contact_approved` / …).
 */
export interface GuardianDeliveryItem {
  childId: string;
  /**
   * Dedupe-Schlüssel pro Kind — ein neuer Stand derselben Sache ersetzt den älteren:
   *  - Einstellung:   `setting:<kategorie>`  (eine Sprache/FSK-Stufe je Kategorie)
   *  - Kontakt:       `contact:<contactId>`
   *  - Kalender-Abo:  `calendar:<spaceId>` (bis 3791; ein gehaltenes geht beim
   *    nächsten Zustell-Lauf, siehe {@link flushGuardianDeliveries})
   *  - Haus-Beitritt: `spacejoin:<spaceId>` (1129a)
   *  - Gruppe:        `groupjoin:<groupId>` (1730)
   *  - Gruppe anlegen: `groupcreate:<requestId>` (1730o)
   *  - Kind-Profil:   `childprofile:<childId>` (483l — Name, Avatar, Adressen)
   * Das Kind berechnet denselben Schlüssel für die Quittung.
   */
  key: string;
  message: Record<string, unknown>;
  /** Unix-ms, wann zuletzt eingereiht — Replay-Schutz für die Quittung. */
  createdAt: number;
  /**
   * 3356b: Unix-ms, when the child refused exactly this package for good
   * (signed `guardian_delivery_refused`, {@link handleGuardianDeliveryRefusal}).
   * The trying ends — no resend, no wake-up — but the entry stays: it is what
   * the guardian's row reads as „Nicht zugestellt" with „Erneut senden"
   * (0.1.88 → 0.1.68's X). Gone only by „Erneut senden", a newer state of the
   * same key, or the end of the link.
   */
  refusedAt?: number;
}

/** 3356b: Is the outbox still trying this one? A refused package waits for a person, not for the child. */
function isTrying(item: GuardianDeliveryItem): boolean {
  return !item.refusedAt;
}

export function loadGuardianDeliveries(): GuardianDeliveryItem[] {
  return JSON.parse(outboxAsk<string>({ q: "items" })) as GuardianDeliveryItem[];
}

/**
 * 1445: Meldet ehrlich, ob die Warteschlange jetzt so daliegt. `false` heißt,
 * der Speicher hat sie nicht angenommen — dann ist die Zustellung NICHT
 * gehalten und gilt als nicht abgeschickt (**P16**). Sie bleibt trotzdem
 * liegen: `readLocalList` liest den abgelehnten Stand vom Nachhol-Brett, also
 * findet der Backoff-Treiber sie diese Sitzung über weiter, und
 * `hasGuardianDeliveries()` meldet nicht fälschlich „nichts offen".
 */

/**
 * 2170: For how many of this child's OTHER devices the same thing is held right
 * now — the one number the probe carries ({@link logGuardianAnswerOut}).
 *
 * The delivery key is per SUBJECT and not per device (`groupjoin:<groupId>`),
 * so counting the entries under it counts devices. It is the answer to the
 * question a guardian cannot otherwise ask: he confirms on his screen, and his
 * child holds two devices — did the yes go to the one being used? Since the
 * request carries the device it came FROM (`req.childId` in `FamilyTab.tsx`),
 * the answer today is „one", and this line is what makes that readable instead
 * of guessable (**A17**).
 *
 * A count, never an identifier (**R2**): whose devices they are is not in it.
 */
function heldDeviceCount(key: string): number {
  return outboxAsk<number>({ q: "count", key });
}

/** 1707: Feuert, wenn sich die gehaltenen Zustellungen geändert haben. */
export const GUARDIAN_DELIVERIES_CHANGED_EVENT = "aregoland-guardian-deliveries-changed";

/**
 * 1707: Wie lange eine frisch eingereihte Zustellung als „unterwegs" gilt und
 * noch nicht als „wartet". Ist das Kind erreichbar, quittiert es in Sekunden;
 * ohne diese Spanne stünde nach jedem Speichern kurz ein Warte-Hinweis da, der
 * gleich wieder verschwindet (**P13**).
 */
export const GUARDIAN_DELIVERY_WAIT_GRACE_MS = 15_000;

/**
 * 1707: Welche dieser Kind-Geräte eine Zustellung noch nicht quittiert haben —
 * je Sorte über den Vorsatz des Dedupe-Schlüssels (`childprofile:`, `setting:`,
 * `contact:`), und nur, wenn sie länger als {@link GUARDIAN_DELIVERY_WAIT_GRACE_MS}
 * liegt. Das ist der Zustand, den der Verwalter sehen muss: gespeichert, aber
 * beim Kind noch nicht angekommen (**P14**, **P16**). `nextChangeInMs` sagt,
 * wann eine noch junge Zustellung die Spanne überschreitet — dann ist neu zu
 * fragen; `null`, wenn keine mehr jung ist.
 */
export function waitingGuardianDeliveries(
  childDeviceIds: readonly string[],
  keyPrefix: string,
  now: number = Date.now(),
): { devices: Set<string>; nextChangeInMs: number | null } {
  const w = outboxAsk<{ devices: string[]; nextChangeInMs: number | null }>({ q: "waiting", devices: [...childDeviceIds].map(String), prefix: String(keyPrefix), keysOnly: false, now });
  return { devices: new Set(w.devices), nextChangeInMs: w.nextChangeInMs };
}

/**
 * 1979e: WHICH held deliveries of these child devices are on their way — the
 * dedupe keys, not a device count (0.1.88). One held delivery carries
 * `setting:<kategorie>` / `spacejoin:<spaceId>` / … , one per subject, newest
 * replacing older — so the key IS the Sendung, and the place it was made is
 * the row that carries it.
 *
 * Several child devices are several recipients of ONE Sendung, which is why
 * this collapses them: 0.1.68 settles it in one sentence — no „3 von 5", no
 * names, no list on tap.
 */
export function waitingDeliveryKeys(
  childDeviceIds: readonly string[],
  keyPrefix: string,
  now: number = Date.now(),
): Set<string> {
  return new Set(outboxAsk<string[]>({ q: "waiting", devices: [...childDeviceIds].map(String), prefix: String(keyPrefix), keysOnly: true, now }));
}

/**
 * 3356b: WHICH held deliveries of these child devices the child refused for
 * good — the X of 0.1.68 at the row that made them (0.1.88: „it is 0.1.68's X
 * with „Erneut senden", at this same line"). Several devices fold like the
 * clock: one refused device is the X of the one Sendung. No reason travels to
 * the screen (**P18**); the reason stays in the probe line.
 */
export function refusedDeliveryKeys(childDeviceIds: readonly string[], keyPrefix = ""): Set<string> {
  return new Set(outboxAsk<string[]>({ q: "refused", devices: [...childDeviceIds].map(String), prefix: String(keyPrefix) }));
}

/**
 * 1979e: Dieselbe Frage OHNE die Unterwegs-Spanne — welche Sendungen liegen
 * hier überhaupt noch?
 *
 * Die Spanne gibt es, damit nach jedem Speichern nicht kurz eine Marke
 * aufblitzt, die gleich wieder verschwindet (**P13**). An einer beantworteten
 * BITTE gibt es nichts zu blitzen: die Karte wechselt einmal ihre Form und geht
 * dann — und ob sie noch dasteht, hängt daran, ob das Ja noch hier liegt. Mit
 * Spanne gelesen wäre eine frisch beantwortete Bitte 15 Sekunden lang
 * „nicht mehr gehalten" und flöge sofort weg.
 */
export function heldDeliveryKeys(childDeviceIds: readonly string[], keyPrefix = ""): Set<string> {
  return new Set(outboxAsk<string[]>({ q: "held", devices: [...childDeviceIds].map(String), prefix: String(keyPrefix) }));
}

/** Is anything still being tried? The backoff driver's question — a refused package is not (3356b). */
export function hasGuardianDeliveries(): boolean {
  return outboxAsk<boolean>({ q: "has" });
}

/**
 * Reiht eine Zustellung ein bzw. ersetzt den vorigen Stand (Dedupe pro
 * child+key). `false` = nicht dauerhaft gehalten (voller/gesperrter Speicher).
 */
export function enqueueGuardianDelivery( // test seam (2943l)
  childId: string,
  key: string,
  message: Record<string, unknown>,
): boolean {
  if (!childId || !key) return false;
  const r = outboxAct<{ stored: boolean; text: string | null; count: number } | null>({ op: "enqueue", child: String(childId), key: String(key), message: JSON.stringify(message) });
  const platz = placement(r);
  logGuardianAnswerOut(
    deliveryKind(message),
    platz === "stored" ? "queued" : platz === "shelved" ? "queued_on_shelf" : "refused_not_stored",
    r?.count ?? 0,
  );
  return platz === "stored";
}

/** Entfernt eine gehaltene Zustellung (auf Quittung des Kindes). */
export function removeGuardianDelivery(childId: string, key: string): void {
  outboxAct({ op: "remove", child: String(childId), key: String(key) });
}

/**
 * Entfernt eine gehaltene Zustellung NUR, wenn sie unverändert die geprüfte ist
 * (gleicher `createdAt`). Der Selbst-Check (`flushGuardianDeliveries`) läuft async
 * (Signaturprüfung) — stellt der Verwalter dieselbe Sache WÄHRENDDESSEN neu ein
 * (frischer, gültiger Stand, ersetzt den alten per Dedupe → neuer `createdAt`),
 * darf der alte „veraltet"-Befund die frische Fassung nicht wegräumen. Der Filter
 * läuft synchron (kein await) → atomar gegen paralleles Einreihen.
 */
function removeGuardianDeliveryIfUnchanged(childId: string, key: string, createdAt: number): void {
  if (typeof createdAt !== "number") return;
  outboxAct({ op: "remove", child: String(childId), key: String(key), createdAt });
}

/**
 * 1707: Räumt eine gehaltene Zustellung, die das Kind nachweislich schon hat
 * oder die überholt ist — belegt durch die UNTERSCHRIEBENE Rückmeldung des
 * Kindes (`child-guardian-state.ts`), dass es für genau diese Sache einen Stand
 * vom Zeitpunkt `atIso` hält.
 *
 * Wofür: Haben zwei Verwalter dieselbe Sache kurz nacheinander gesetzt und kam
 * die ältere zuletzt beim Kind an, verwirft das Kind sie als zu alt
 * (`guardian-grant-ledger.ts`) und quittiert sie nicht. Ohne diesen Weg stellte
 * das Gerät des älteren Verwalters sie für immer weiter zu. Geräumt wird nur,
 * was nicht NEUER ist als der gemeldete Stand; eine Zustellung ohne Zeitstempel
 * bleibt liegen (sie wartet weiter auf die Quittung).
 */
export function dropSupersededGuardianDelivery(childId: string, key: string, atIso: string): boolean {
  const r = outboxAct<{ dropped: boolean; gone?: string[] }>({ op: "supersede", child: String(childId ?? ""), key: String(key ?? ""), at: String(atIso ?? "") });
  for (const m of r.gone ?? []) logGuardianAnswerOut(kindOf(m), "superseded");
  return r.dropped;
}

/**
 * Löscht ALLE gehaltenen Zustellungen für ein Kind — beim Lösen der Verknüpfung
 * (Kontakt-Abbruch): die ausstehende Outbox/Historie für dieses Kind fällt weg
 * (Aras 483h). No-op, wenn nichts offen ist.
 */
export function clearGuardianDeliveriesForChild(childId: string): void {
  if (!childId) return;
  const r = outboxAct<{ gone: string[] }>({ op: "clear", child: String(childId) });
  for (const m of r.gone) logGuardianAnswerOut(kindOf(m), "given_up");
}

/** Stellt eine gehaltene Zustellung ans Kind (best-effort). */
function relayDelivery(item: GuardianDeliveryItem): void {
  deliverToChild(item.childId, withVia(stampDelivery(item)));
}

/**
 * 4351b: a package another device of mine signed goes out with `via` — my own
 * id, outside every signature — so the child's ack reaches the device that
 * delivered it too ({@link sendGuardianDeliveryAck}). A package I signed myself
 * goes out as before.
 */
function withVia(message: Record<string, unknown>): Record<string, unknown> {
  const me = loadIdentity()?.deviceId ?? "";
  const str = (k: string): string => (typeof message[k] === "string" ? (message[k] as string) : "");
  const signer = str("parent_id") || str("guardian_id") || str("from");
  if (!me || !signer || signer === me) return message;
  return { ...message, via: me };
}

/**
 * 1859: The one place a held delivery leaves for the child.
 *
 * The child profile no longer goes over the open relay: the child's app
 * takes a profile only as a frame the server attested, and the server builds
 * that frame only for a proven guardian of this child
 * (`child_profile_sync` in inbox-sender-proof.ts). So it goes out on this
 * device's own proven connection, in the shape the server checks. Is that
 * connection not open right now, nothing goes out and the delivery stays
 * held — the next attempt (backoff, the child's pull) takes it.
 *
 * Everything else still goes over the relay; its receivers verify the
 * guardian's signature themselves.
 */
function deliverToChild(childId: string, message: Record<string, unknown>): void {
  // 2170: what the probe may honestly write differs BETWEEN the two ways, and
  // saying „sent" for both would be the diagnostic line that names its own
  // layer instead of the wire. Over this device's own proven connection we know
  // whether the frame really went out; the relay is best-effort and opens its
  // own socket, so all this layer can say is that the package was handed over.
  if (message.type === "child_profile_sync") {
    const raus = sendChildProfileSyncViaServer(childId, message);
    logGuardianAnswerOut(deliveryKind(message), raus ? "sent_over_own_link" : "not_sent_no_link");
    return;
  }
  relayToInbox(childId, message);
  logGuardianAnswerOut(deliveryKind(message), "handed_to_relay");
}

export function sendChildProfileSyncViaServer(childId: string, message: Record<string, unknown>): boolean {
  const cipher = typeof message.encrypted_profile === "string" ? message.encrypted_profile : "";
  if (!childId || !cipher || typeof window === "undefined") return false;
  try {
    const ws = (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    // 2943 D11: the package stamp travels along; the server has to pass it
    // into the attested frame for the child's ack to be bound to it (until then
    // the ack falls back to the unbound legacy form).
    const deliveryAt = typeof message.delivery_at === "string" ? message.delivery_at : undefined;
    ws.send(JSON.stringify({
      type: "child_profile_sync", child_id: childId, encrypted_profiles: { [childId]: cipher },
      ...(deliveryAt ? { delivery_at: deliveryAt } : {}),
    }));
    return true;
  } catch {
    return false;
  }
}

/**
 * 1707: Das Kind-Profil in die Warteschlange — die EINE Stelle, an der sein
 * Paket gebaut wird (Speichern im Familien-Reiter, Nachliefern nach einem
 * Geräte-Ersatz, Nachreichen eines Bestands-Profils).
 *
 * Der Setz-Zeitpunkt steht dabei auch AUSSEN (`timestamp`), nicht nur im
 * verschlossenen Profil: an ihm räumt {@link dropSupersededGuardianDelivery} die
 * Zustellung, sobald das Kind unterschrieben meldet, dass es diesen Stand oder
 * einen neueren hält. Fehlt er, räumt allein die Quittung — und der
 * Warte-Hinweis im Familien-Reiter stünde, sobald sie ausbleibt, über einem
 * Profil, das längst bei allen ist.
 */
export function sendChildProfileDelivery(args: {
  childId: string;
  from: string;
  encryptedProfile: string;
  updatedAt: string;
  /** Nachgereichtes Bestands-Profil statt eines gespeicherten. */
  report?: boolean;
}): boolean {
  const { childId, from, encryptedProfile, updatedAt, report } = args;
  return sendGuardianDelivery(
    childId,
    report ? childProfileReportDeliveryKey(childId) : childProfileDeliveryKey(childId),
    {
      type: "child_profile_sync",
      child_id: childId,
      from,
      encrypted_profile: encryptedProfile,
      timestamp: updatedAt,
    },
  );
}

/**
 * Reiht eine Zustellung ein UND stellt sie sofort zu. Beim offline-Kind löst der
 * Inbox-Relay server-seitig den inhaltslosen Weck-Ruf aus; bleibt es offline,
 * holen der Backoff-Treiber und der Kind-Pull die Zustellung nach.
 */
export function sendGuardianDelivery(
  childId: string,
  key: string,
  message: Record<string, unknown>,
): boolean {
  const held = enqueueGuardianDelivery(childId, key, message);
  const stamped = outboxAsk<{ message: string } | null>({ q: "stamped", child: String(childId), key: String(key) });
  deliverToChild(childId, stamped ? JSON.parse(stamped.message) as Record<string, unknown> : message);
  return held;
}

/**
 * 2943 D11: The package carries the guardian's own `createdAt` of the held
 * delivery (`delivery_at`). The child signs it back into its ack, and the
 * guardian clears only the delivery with exactly that stamp — an ack for an
 * older package of the same key no longer clears a newer one, and no clock of
 * the child is compared with a clock of the guardian.
 */
function stampDelivery(item: GuardianDeliveryItem): Record<string, unknown> {
  const stamped = outboxAsk<{ message: string } | null>({ q: "stamped", child: String(item.childId), key: String(item.key) });
  return stamped ? JSON.parse(stamped.message) as Record<string, unknown> : { ...item.message, delivery_at: String(item.createdAt) };
}

/**
 * 3356b: What the guardian signed for this package — the one place per kind,
 * read by the self-check below and by the re-signing of „Erneut senden".
 * `null` = a kind that carries no signature.
 *
 * Die Kind-ID im signierten String ist die Zustell-Ziel-ID (`item.childId`, beim
 * Einreihen gesetzt = die ID, über die der Verwalter signiert hat) — NICHT das
 * Wire-Feld `msg.child_id`. Sonst hinge der Check daran, dass das Paketformat die
 * Kind-ID mitschickt; fiele sie je weg, würde der String abweichen und gültige
 * Pakete false-prunen.
 */
function deliverySignedData(childId: string, msg: Record<string, unknown>): string | null {
  const str = (k: string): string => (typeof msg[k] === "string" ? (msg[k] as string) : "");
  const type = str("type");
  if (type === "child_contact_approved") {
    return contactApprovalSignedData(
      childId,
      str("contact_device_id"),
      str("timestamp"),
      str("display_name_encrypted"),
    );
  }
  if (type === "child_group_create_approved") {
    return groupCreateApprovalSignedData(childId, str("request_id"), str("content_digest"), str("timestamp"));
  }
  if (type === "child_calendar_invite_approved") {
    return calendarInviteApprovalSignedData(childId, str("event_id"), str("invite_digest"), str("timestamp"));
  }
  if (type === "child_group_join_approved") {
    return groupJoinApprovalSignedData(childId, str("group_id"), str("roster_digest"), str("timestamp"));
  }
  if (type === "child_space_join_approved") {
    return spaceJoinApprovalSignedData(
      childId,
      str("space_id"),
      str("gruender_id"),
      str("timestamp"),
      str("sealed"),
      str("space_name_encrypted"),
    );
  }
  if (type === "child_settings_update") {
    return guardianSettingSignedData(
      childId,
      str("kategorie"),
      str("timestamp"),
      guardianSettingFskField(msg.fsk_level),
      str("payload_encrypted"),
    );
  }
  return null;
}

/**
 * 836 — Selbst-Check des Verwalters: Ist eine gehaltene Zustellung nach einer
 * Format-Änderung veraltet? ENTSCHEIDER über das Löschen ist allein der
 * Verwalter (nie eine — evtl. server-untergeschobene — Kind-Ablehnung, 836b/c):
 * Er prüft die EIGENE Unterschrift des gehaltenen Pakets gegen das HEUTIGE
 * Signatur-Format (`guardian-grant-signing.ts`). Verifiziert sie nicht mehr,
 * würde jedes heutige Kind das Paket wegen Signatur ablehnen → es ist ein
 * Zombie und fliegt raus (kein Weck-Ruf mehr). Verifiziert sie, bleibt es liegen
 * — egal was reinkommt. So kann ein bösartiger Server keine echte, noch gültige
 * Zustellung abräumen (er kann die Verwalter-Unterschrift nicht fälschen),
 * räumt aber die alten 811-Pakete mit weg.
 *
 * Geprüft werden alle Pakete, die eine Unterschrift tragen: die Freigaben und
 * seit 1855 auch die Einstellungen (`child_settings_update`). Deren Format hat
 * sich geändert — der Wert steht jetzt mit in der Unterschrift —, und ein Kind
 * auf heutigem Stand lehnt eine alte ab. Bei ihnen genügt Wegräumen aber nicht:
 * die Einstellung ist dann nirgends mehr unterwegs. Darum merkt
 * {@link flushGuardianDeliveries} das Gerät zum Nachliefern vor — der gehaltene
 * Stand geht frisch unterschrieben neu raus. Das Kind-Profil trägt keine
 * Unterschrift und wird nie selbst geräumt, ebenso wenig ein Paket, dem sie
 * fehlt.
 *
 * Fail-safe: Lässt sich das Paket NICHT positiv als veraltet erkennen
 * (unbekannter Typ, fehlender Schlüssel/fehlende Signatur, Prüf-Fehler), bleibt
 * es liegen — die eiserne Regel schützt das Warten, im Zweifel nicht wegwerfen.
 */
async function isDeliveryStale(item: GuardianDeliveryItem): Promise<boolean> {
  const msg = item.message;
  const str = (k: string): string => (typeof msg[k] === "string" ? (msg[k] as string) : "");
  const type = str("type");
  const signedData = deliverySignedData(item.childId, msg);
  if (signedData === null) return false; // unsignierter Typ → nie selbst-pruning
  const signature = str("signature");
  // 3356c: A SETTING with nothing to check (built before 1375h: no signature,
  // or no time or signer) passes no child of today — the reports of 17.10.
  // show it refused `no-signature` dozens of times per start, for good. Unlike
  // a yes it can be rebuilt from the mirror: stale, so the flush marks the
  // device and the held state goes out freshly signed.
  if (type === "child_settings_update" && (!signature || !str("timestamp") || !(str("guardian_id") || str("parent_id")))) {
    return true;
  }
  if (!signature) return false; // nichts zu prüfen → liegen lassen
  // 1855c — Welcher Schlüssel gilt, entscheidet die KENNUNG des Unterzeichners,
  // nicht das Paket (**S17**). Ein mitgebrachter Schlüssel zählt nur, wenn er
  // sich selbst auf genau diese Kennung zertifiziert — dieselbe Prüfung wie beim
  // Kind (`resolveGuardianPublicKey` in `use-child-actions.ts`). Sonst gilt der
  // eigene, und zwar nur, wenn das Paket auf dieses Gerät lautet.
  //
  // Bis 1855 wurde der mitgebrachte Schlüssel ungeprüft genommen, mit dem Grund,
  // die Outbox sei geräte-örtlich und das Paket also selbst gebaut. Der Grund
  // stimmt heute noch — aber ein Riegel, der nur hält, solange niemand sonst in
  // die Liste schreibt, hält nicht mehr, sobald sie einen Sync-Topf bekommt
  // (1817). Er steht jetzt, bevor das geschieht.
  //
  // Findet sich kein Schlüssel, bleibt das Paket liegen (fail-safe unten): ob ein
  // fremdes Paket hier überhaupt stehen darf, ist eine andere Frage als seine
  // Echtheit, und sie wird nicht durch Wegwerfen beantwortet.
  const signerId = str("parent_id") || str("guardian_id");
  if (!signerId) return false;
  const embedded =
    msg.parent_public_key_jwk && typeof msg.parent_public_key_jwk === "object"
      ? (msg.parent_public_key_jwk as JsonWebKey)
      : null;
  let verifyKey: JsonWebKey | null = null;
  if (embedded && (await isKeySelfCertifying(signerId, embedded))) {
    verifyKey = embedded;
  } else {
    const me = loadIdentity();
    if (me?.deviceId === signerId && me.publicKeyJwk) verifyKey = me.publicKeyJwk;
  }
  if (!verifyKey) return false; // kein Schlüssel zu dieser Kennung → liegen lassen
  try {
    const valid = await verifyAnyIdentitySignature(verifyKey, signature, signedData);
    return !valid; // heute ungültig → veraltet → raus
  } catch {
    return false; // Prüf-Fehler → liegen lassen (fail-safe)
  }
}

/**
 * Stellt offene, gehaltene Zustellungen (erneut) zu. Vom Backoff-Treiber (App.tsx)
 * in wachsenden Abständen aufgerufen und beim Kind-Pull
 * (`child_pull_guardian_settings`) — dann auf das anfragende Kind gefiltert.
 *
 * 836: VOR jedem (Weck-)Sende-Versuch prüft der Verwalter jedes Paket selbst
 * (`isDeliveryStale`). Ein nach einer Format-Änderung veraltetes Paket wird
 * gelöscht statt zugestellt — so hören die endlosen Weck-Rufe beim Kind beim
 * nächsten Takt von allein auf, ohne dass das Kind etwas melden muss.
 */
/**
 * 3435b — THE TIMED RESEND ENDS WITH THE CHILD'S SILENCE. The backoff driver
 * (App.tsx) comes round every 17 minutes at its ceiling, and this queue has no
 * deadline (see {@link GUARDIAN_DELIVERY_EXPIRY}) — so a guardian whose child
 * device was off resent the same packages, each relay with its server wake-up,
 * every 17 minutes for as long as the app ran (#48: six hours, two child
 * devices, never an answer). After {@link TIMED_ROUNDS_WITHOUT_ANSWER} timed
 * rounds without a word from a child device, the driver leaves that device
 * out. Nothing is given up: the packages stay held, and the child's pull when
 * it comes online (`child_pull_guardian_settings`, to every guardian device
 * since 3329l) brings them, as the start of this app does. The count starts
 * over with every answer of that device (pull, ack), with every new package
 * for it, and with every start (memory only).
 */
export const PULL_RESEND_FIRST_GAP_MS = 60_000;
export const PULL_RESEND_MAX_GAP_MS = 15 * 60_000;

export function pullResendGapMs(n: number): number {
  return outboxAsk<number>({ q: "gap", n });
}

/** 3536g: may a pull send this package again now? Counts it when yes. */
function takePullResend(item: GuardianDeliveryItem): boolean {
  return outboxAct<boolean>({ op: "takePull", child: String(item.childId), key: String(item.key), createdAt: item.createdAt ?? null });
}

/** 3536g: test seam — the pull count starts over (an app start does the same). */
export function resetPullResendsForTests(): void {
  outboxAct({ op: "resetPull" });
}

/** 3435b: the child device spoke (pull, ack) or got a new package — timed resends may go again. */
function childAnswered(childId: string): void {
  outboxAct({ op: "answered", child: String(childId) });
}

export async function flushGuardianDeliveries(forChildId?: string): Promise<void> {
  if (forChildId) childAnswered(forChildId);
  // 2955eb: the child's pull means it is online with its guardian registered —
  // the moment my contact card reaches it for sure (`family-card.ts`). Loaded
  // here, like the resend below: neither module is needed on the backoff tick.
  if (forChildId) {
    const [{ isMyChild }, { handFamilyCardOnPull }] = await Promise.all([
      import("@/app/lib/guardian-children"),
      import("@/app/lib/family-card"),
    ]);
    if (isMyChild(forChildId)) handFamilyCardOnPull(forChildId);
  }
  // 3356b: a package the child refused for good is not tried again — it waits
  // for the guardian's „Erneut senden", not for the next pull.
  // 3900q: the pending list and the timed rounds are the core's.
  const plan = outboxAct<{ pending: string; paused: string[] }>({ op: "flushPlan", ...(forChildId ? { child: String(forChildId) } : {}) });
  const pending = JSON.parse(plan.pending) as GuardianDeliveryItem[];
  for (const childId of plan.paused) {
    for (const item of pending) if (item.childId === childId) logGuardianAnswerOut(deliveryKind(item.message), "timed_resend_paused");
  }
  for (const item of pending) {
    // 3791: there is no in-app calendar subscription any more — a calendar yes
    // or revoke held from before asks for nothing and goes instead of out.
    if (outboxAsk<boolean>({ q: "retired", kind: String(item.message.type ?? "") })) {
      logGuardianAnswerOut(deliveryKind(item.message), "retired_dropped");
      removeGuardianDeliveryIfUnchanged(item.childId, item.key, item.createdAt);
      continue;
    }
    // 3356c: a YES that carries no signature passes no child of today, and a
    // child cannot even answer it when it names no signer. Nothing rebuilds a
    // yes by itself, so the trying ends here — the row shows „Nicht zugestellt"
    // and „Erneut senden" signs it ({@link resendRefusedGuardianDelivery}).
    if (outboxAsk<boolean>({ q: "needsSignature", message: item.message })) {
      markRefused(item, "unsigned_held");
      continue;
    }
    if (await isDeliveryStale(item)) {
      // 1855: Eine veraltete EINSTELLUNG ist nicht erledigt, nur falsch
      // unterschrieben — erst nachliefern vormerken, dann räumen. Hält der
      // Speicher den Merker nicht, bleibt das Paket bis zum nächsten Takt liegen,
      // statt still zu verschwinden (**P16**). Geladen erst hier: das
      // Nachliefern sendet selbst über diese Outbox.
      if (item.message.type === "child_settings_update") {
        const { markChildDeviceForResend } = await import("@/app/lib/child-settings-resend");
        if (!markChildDeviceForResend(item.childId)) continue;
        logGuardianAnswerOut(deliveryKind(item.message), "stale_resend_marked");
      }
      // Dropped because its own signature no longer verifies — for everything
      // but a setting that is the end of this yes, and nothing else says so.
      logGuardianAnswerOut(deliveryKind(item.message), "stale_dropped");
      removeGuardianDeliveryIfUnchanged(item.childId, item.key, item.createdAt);
      continue;
    }
    // 3536g: a pull sends the same package again only on its growing gap.
    if (forChildId && !takePullResend(item)) {
      logGuardianAnswerOut(deliveryKind(item.message), "pull_resend_held");
      continue;
    }
    // `resent` before the handing over, so the two lines read as what they are:
    // this is the backoff driver coming round again, and THAT is what it did.
    logGuardianAnswerOut(deliveryKind(item.message), "resent", heldDeviceCount(item.key));
    relayDelivery(item);
  }
}

/**
 * Kind-Seite: Quittiert dem Verwalter den Empfang einer Zustellung. Signiert
 * `childId + ACK_ACTION + key + timestamp` und reicht den eigenen (self-
 * zertifizierenden) Public-Key mit, damit der Verwalter die Echtheit prüfen kann.
 * Best-effort über den Inbox-Relay des Verwalters.
 */
export async function sendGuardianDeliveryAck(
  identity: UserIdentity,
  guardianId: string,
  key: string,
  /** 2943 D11: the package's `delivery_at` as it arrived; signed into the ack. */
  deliveryAt?: unknown,
  /**
   * 4351b: the package's `via` — the guardian's device that delivered a
   * package another of his devices signed. It gets the same ack, but only
   * when it is a proven device of my guardians ({@link isMyGuardianDevice}).
   */
  via?: unknown,
): Promise<void> {
  if (!identity?.deviceId || !guardianId || !key) return;
  let signingKey: SigningKey;
  try {
    signingKey = getSigningKey(identity);
  } catch {
    return;
  }
  const timestamp = new Date().toISOString();
  const forPackage = outboxAsk<string>({ q: "deliveryAt", ...(deliveryAt === undefined ? {} : { value: deliveryAt }) });
  let signature: string;
  try {
    signature = await signData(signingKey, guardianDeliveryAckSignedData(identity.deviceId, key, timestamp, forPackage));
  } catch {
    return;
  }
  const ack = {
    type: "guardian_delivery_ack",
    child_id: identity.deviceId,
    key,
    child_public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
    ...(forPackage ? { delivery_at: forPackage } : {}),
  };
  relayToInbox(guardianId, ack);
  const sister = typeof via === "string" ? via : "";
  if (sister && sister !== guardianId && isMyGuardianDevice(sister)) relayToInbox(sister, ack);
}


/**
 * 2943 D11: what the child signs. Without a package stamp (an older guardian
 * sent the package) the string is the old one; with it, the stamp is bound in.
 */
export function guardianDeliveryAckSignedData(childId: string, key: string, timestamp: string, deliveryAt: string): string {
  return outboxAsk<string>({ q: "ackData", child: String(childId), key: String(key), timestamp: String(timestamp), deliveryAt: String(deliveryAt) });
}

/**
 * Verwalter-Seite: FÄLSCHUNGSSICHERER Empfang der Kind-Quittung. Wie bei
 * `handleContactRevokedAck` (454dc): der mitgelieferte Kind-Schlüssel MUSS den
 * Kind-Fingerabdruck ergeben (ID↔Schlüssel-Bindung) UND die Signatur über
 * `childId + ACK_ACTION + key + ts` muss stimmen — sonst könnte ein Fremder eine
 * gehaltene Zustellung unterdrücken (fail-open). Replay-Schutz: eine Quittung mit
 * Zeitstempel VOR dem `createdAt` der aktuell gehaltenen Zustellung (z.B. ein
 * frisch nachgereihter neuerer Stand derselben Sache) wird ignoriert.
 */
export async function handleGuardianDeliveryAck(msg: {
  child_id?: unknown;
  key?: unknown;
  child_public_key_jwk?: unknown;
  signature?: unknown;
  timestamp?: unknown;
  delivery_at?: unknown;
}): Promise<void> {
  // 3900q: every check (signature, the child's own key, this package, replay)
  // and the removal are the core's.
  const r = outboxAct<{ outcome: string; kind?: string | null; count?: number }>({ op: "ack", message: msg ?? null });
  if (r.outcome === "ignored") return;
  const kind = kindOf(r.kind);
  if (r.outcome === "ack_unsigned") console.warn("[483h] guardian_delivery_ack ohne Signatur verworfen");
  if (r.outcome === "ack_foreign_key") console.warn("[483h] guardian_delivery_ack: fremder Schlüssel unter der Kind-Kennung — Quittung verworfen");
  if (r.outcome === "ack_bad_signature") console.warn("[483h] guardian_delivery_ack mit ungültiger Signatur verworfen");
  if (r.outcome === "ack_replay") console.warn("[483h] guardian_delivery_ack: Zeitstempel vor aktueller Zustellung — Replay verworfen");
  if (r.outcome === "acked") logGuardianAnswerOut(kind, "acked", r.count ?? 0);
  else logGuardianAnswerOut(kind, r.outcome);
}

// ── 3356b: the child's refusal receipt ─────────────────────────────────────
//
// Until 3356 a refusal went back as nothing: the child dropped the package
// without an ack, the guardian kept it and sent it again on every pull and
// every backoff tick, and the child refused it again — measured in the
// diagnose reports of 17.10. (support-intake #15/#17/#20/#22): the same five
// kinds every 1-4 minutes, for good, while the guardian's row said „In
// Zustellung" about a yes that could never arrive.
//
// Now a refusal that can never succeed ON THIS PACKAGE goes back signed, and
// the guardian ends the trying — but keeps the entry, so its row says what
// happened: 0.1.68's X with „Erneut senden", which 0.1.88 names as the one
// form such an end takes (**P16**: never an end the mark reads as arrival).

/** Signature domain of the refusal receipt — shared by both sides. */

/**
 * Why the child refused for good — a closed set, and it never reaches a screen
 * (**P18**). What stays a retry is not in it: an unconfirmed guardian
 * (`guardian_not_confirmed`, the server has not answered yet), a missing key,
 * a full store, a replay — all of those can still turn.
 *  - `unsigned`        — the package carries no guardian signature (built before 1375h).
 *  - `not_my_guardian` — the signing device is none of my guardians, with my guardian state confirmed.
 *  - `unreadable`      — a setting or the profile (4133) whose envelope does not open with my key.
 */
export const GUARDIAN_REFUSAL_REASONS = ["unsigned", "not_my_guardian", "unreadable"] as const;
export type GuardianRefusalReason = (typeof GUARDIAN_REFUSAL_REASONS)[number];


export function guardianDeliveryRefusalSignedData(
  childId: string,
  key: string,
  timestamp: string,
  deliveryAt: string,
  reason: GuardianRefusalReason,
): string {
  return outboxAsk<string>({ q: "refusalData", child: String(childId), key: String(key), timestamp: String(timestamp), deliveryAt: String(deliveryAt), reason: String(reason) });
}

/** One receipt per package and reason within this span — a burst of pulls brings the same package several times. */

/**
 * Child side: tell the guardian device that this package is refused for good.
 * Only for a STAMPED package (`delivery_at`, 2943 D11): the receipt names
 * exactly that package, and a guardian too old to stamp would not read it.
 *
 * `not_my_guardian` needs `proof` — the package's own signature, checked
 * against the key it carries, which must certify itself for `guardianId` —
 * and a guardian state the server has confirmed („after the guardian pull").
 * Without both no receipt goes: an unconfirmed state can still turn, and a
 * stranger's frame must not make this device answer to any id it names. The
 * other reasons go only to a device of my guardians (3384d).
 *
 * @returns whether a receipt went out.
 */
export async function refuseGuardianDelivery(
  identity: UserIdentity | null | undefined,
  args: {
    guardianId: unknown;
    key: string;
    deliveryAt: unknown;
    reason: GuardianRefusalReason;
    proof?: { jwk: unknown; signature: unknown; signedData: string };
  },
): Promise<boolean> {
  const { key, reason } = args;
  const guardianId = typeof args.guardianId === "string" ? args.guardianId : "";
  if (!identity?.deviceId || !guardianId || !key) return false;
  // 3900q: who may be refused, the proof for „not my guardian" and the
  // one-minute brake are the core's.
  const proof = args.proof ? { jwk: args.proof.jwk ?? null, signature: args.proof.signature ?? null, signedData: String(args.proof.signedData) } : null;
  const may = outboxAct<{ once: string; deliveryAt: string } | null>({
    op: "mayRefuse", guardianId, key: String(key), ...(args.deliveryAt === undefined ? {} : { deliveryAt: args.deliveryAt }), reason: String(reason),
    myGuardian: isMyGuardianDevice(guardianId), claimed: isClaimedGuardianDevice(guardianId), confirmed: isVerwalterConfirmedByServer(),
    ...(proof ? { proof } : {}),
  });
  if (!may) return false;
  const { once, deliveryAt } = may;
  let signingKey: SigningKey;
  try {
    signingKey = getSigningKey(identity);
  } catch {
    return false;
  }
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(signingKey, guardianDeliveryRefusalSignedData(identity.deviceId, key, timestamp, deliveryAt, reason));
  } catch {
    return false;
  }
  outboxAct({ op: "refusalSent", once });
  relayToInbox(guardianId, {
    type: "guardian_delivery_refused",
    child_id: identity.deviceId,
    key,
    reason,
    child_public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
    delivery_at: deliveryAt,
  });
  return true;
}

/** Does the held package itself carry what an `unsigned` refusal says it lacks? */
function heldPackageIsSigned(item: GuardianDeliveryItem): boolean {
  return outboxAsk<boolean>({ q: "packageSigned", message: item.message });
}

/**
 * Guardian side: the child's refusal receipt. Checked like the ack — the key
 * must certify itself for the child id, the signature must hold, the stamp
 * must be the held package's own — and then once more against what THIS
 * device holds (836b/c: the guardian decides, never a refusal alone): an
 * `unsigned` refusal of a package that IS signed means somebody stripped the
 * signature on the way, and the delivery keeps trying; `unreadable` exists
 * only for a setting.
 *
 * Nothing is removed. The entry is marked refused and stays as the X at its
 * row until „Erneut senden" ({@link resendRefusedGuardianDelivery}), a newer
 * state of the same thing, or the end of the link.
 */
export async function handleGuardianDeliveryRefusal(msg: {
  child_id?: unknown;
  key?: unknown;
  reason?: unknown;
  child_public_key_jwk?: unknown;
  signature?: unknown;
  timestamp?: unknown;
  delivery_at?: unknown;
}): Promise<boolean> {
  // 3900q: the checks, the contradiction rule and marking it refused are the core's.
  const r = outboxAct<{ outcome: string; marked: boolean; kind?: string | null; count?: number }>({ op: "refusal", message: msg ?? null });
  if (r.outcome === "ignored") return false;
  if (r.outcome.startsWith("refused · ")) {
    if (r.marked) logGuardianAnswerOut(kindOf(r.kind), r.outcome, heldDeviceCount(String(msg.key)));
    return r.marked;
  }
  logGuardianAnswerOut(kindOf(r.kind), r.outcome);
  return false;
}

/**
 * Ends the trying of exactly this held package (same `createdAt`), keeping it
 * as the X at its row. Synchronous — atomic against a parallel enqueue.
 */
function markRefused(held: GuardianDeliveryItem, probeWord: string): boolean {
  if (!outboxAct<boolean>({ op: "markRefused", child: String(held.childId), key: String(held.key), createdAt: held.createdAt })) return false;
  logGuardianAnswerOut(deliveryKind(held.message), probeWord, heldDeviceCount(held.key));
  return true;
}

/**
 * 3356c: A sealed package to this child device went to its IDENTITY key while
 * the guardian did not know its seal key yet (2952 — a device whose identity
 * key is in hardware opens only with its seal key). The child cannot open it
 * (`apply_null` on #20), and resending the same bytes changes nothing. Called
 * when a seal certificate for `childDeviceId` is newly learned: every held
 * sealed setting for it is rebuilt — the device is marked for re-delivery and
 * the old packages go — and a held profile is re-sealed with it.
 *
 * @returns how many held packages were replaced.
 */
export async function resealHeldDeliveries(childDeviceId: string): Promise<number> {
  const sealed = loadGuardianDeliveries().filter((i) => i.childId === childDeviceId
    && (typeof i.message.payload_encrypted === "string" || typeof i.message.encrypted_profile === "string"));
  if (!sealed.length) return 0;
  const { isMyChild } = await import("@/app/lib/guardian-children");
  if (!isMyChild(childDeviceId)) return 0;
  const { markChildDeviceForResend, flushChildSettingsResend } = await import("@/app/lib/child-settings-resend");
  // The marker first: did the store not take it, the packages stay (**P16**).
  if (!markChildDeviceForResend(childDeviceId)) return 0;
  let n = 0;
  for (const item of sealed) {
    if (item.message.type !== "child_settings_update") continue; // the profile is rebuilt by the marker and replaces itself
    removeGuardianDeliveryIfUnchanged(item.childId, item.key, item.createdAt);
    logGuardianAnswerOut(deliveryKind(item.message), "resealed");
    n++;
  }
  void flushChildSettingsResend();
  return n || sealed.length;
}

/**
 * „Erneut senden" at a refused row (0.1.68's way out, 0.1.88). Takes the
 * refused entries of this key for these child devices and starts them again —
 * a person pressed, so a fresh try is what is asked (and a fresh stamp).
 *
 *  - A SETTING is not sent as it was: its package is what the child could not
 *    take (unsigned, or sealed to a key it no longer has). The entry goes and
 *    the device is marked for re-delivery — the held state goes out freshly
 *    signed and sealed to the key known now (`child-settings-resend.ts`).
 *    The PROFILE goes the same way (4133): the same bytes stay sealed to the
 *    key the child could not open; the marker rebuilds it from the held
 *    profile and seals it anew.
 *  - Every other package goes again, and one without a signature is signed
 *    now — only when it names this device as its signer.
 *
 * @returns how many entries were started again.
 */
export async function resendRefusedGuardianDelivery(
  childDeviceIds: readonly string[],
  key: string,
): Promise<number> {
  const ids = new Set(childDeviceIds);
  const refused = loadGuardianDeliveries().filter((i) => ids.has(i.childId) && i.key === key && !isTrying(i));
  if (!refused.length) return 0;
  if (isResealedOnResend(key)) {
    const { markChildDeviceForResend, flushChildSettingsResend } = await import("@/app/lib/child-settings-resend");
    let n = 0;
    for (const item of refused) {
      // The marker first: did the store not take it, the X stays (**P16**).
      if (!markChildDeviceForResend(item.childId)) continue;
      removeGuardianDeliveryIfUnchanged(item.childId, item.key, item.createdAt);
      logGuardianAnswerOut(deliveryKind(item.message), "resend_pressed", heldDeviceCount(key));
      n++;
    }
    if (n) void flushChildSettingsResend();
    return n;
  }
  let n = 0;
  for (const item of refused) {
    const message = await resignedIfUnsigned(item);
    const fresh = outboxAct<{ stamped: string; count: number } | null>({ op: "replace", child: String(item.childId), key: String(item.key), createdAt: item.createdAt, message: JSON.stringify(message) });
    if (!fresh) continue;
    logGuardianAnswerOut(deliveryKind(message), "resend_pressed", fresh.count);
    deliverToChild(item.childId, JSON.parse(fresh.stamped) as Record<string, unknown>);
    n++;
  }
  return n;
}

/**
 * The sealed packages built from what this guardian holds (a setting, the
 * profile): sent again they are rebuilt and sealed anew, never resent as they
 * were — and only they can be refused as `unreadable`.
 */
function isResealedOnResend(key: string): boolean {
  return outboxAsk<boolean>({ q: "resealed", key: String(key) });
}

/** An unsigned approval this device sent is signed now, under a fresh time; anything else stays as it is. */
async function resignedIfUnsigned(item: GuardianDeliveryItem): Promise<Record<string, unknown>> {
  if (heldPackageIsSigned(item)) return item.message;
  const me = loadIdentity();
  const signer = typeof item.message.parent_id === "string" ? item.message.parent_id : "";
  if (!me?.deviceId || (signer && signer !== me.deviceId)) return item.message;
  const message: Record<string, unknown> = {
    ...item.message,
    parent_id: me.deviceId,
    parent_public_key_jwk: me.publicKeyJwk,
    timestamp: new Date().toISOString(),
  };
  const signedData = deliverySignedData(item.childId, message);
  if (signedData === null) return item.message;
  try {
    return { ...message, signature: await signData(getSigningKey(me), signedData) };
  } catch {
    return item.message;
  }
}

// ── Schlüssel-Helfer (eine Stelle für Sender und Empfänger) ──────────────────

export function settingDeliveryKey(kategorie: string): string {
  return `setting:${kategorie}`;
}
export function contactDeliveryKey(contactId: string): string {
  return `contact:${contactId}`;
}
/** 1129a: Schlüssel der Haus-Beitritts-Zustimmung — eine je Haus. */
export function spaceJoinDeliveryKey(spaceId: string): string {
  return `spacejoin:${spaceId}`;
}
/** 1730: key of the guardian's yes to a group invitation — one per group. */
export function groupJoinDeliveryKey(groupId: string): string {
  return `groupjoin:${groupId}`;
}
/** 4175: key of the guardian's yes to an appointment invitation for a child under 12 — one per appointment. */
export function calendarInviteDeliveryKey(eventId: string): string {
  return `calinvite:${eventId}`;
}
/** 1730o: key of the guardian's yes to a group the child wants to create — one per wish. */
export function groupCreateDeliveryKey(requestId: string): string {
  return `groupcreate:${requestId}`;
}
/**
 * 483l: Schlüssel für die Zustellung des vollen Kind-Profils (Name, Avatar,
 * Adressen …) an das Kind. Genau ein Profil je Kind → der jüngere Stand ersetzt
 * den älteren (Dedupe). Das Kind berechnet denselben Schlüssel für die Quittung.
 */
export function childProfileDeliveryKey(childId: string): string {
  return `childprofile:${childId}`;
}
/**
 * 1707: Das Bestands-Profil, das ein Verwalter-Gerät dem Kind einmal nachreicht,
 * damit es bei den ANDEREN Verwaltern steht (`child-guardian-state.ts`,
 * `resendLegacyProfileForReport`). Eigener Schlüssel: es darf eine gerade
 * wartende echte Profil-Zustellung weder ersetzen noch von ihr ersetzt werden.
 */
export function childProfileReportDeliveryKey(childId: string): string {
  return `childprofilereport:${childId}`;
}

