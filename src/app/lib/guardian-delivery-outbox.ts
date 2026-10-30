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
import { readLocalList, placeLocalList, localKey, type LocalPlacement } from "@/app/lib/local-store";
import { deliveryKind, logGuardianAnswerOut } from "@/app/lib/guardian-bridge-diag";
import { relayToInbox } from "@/app/lib/inbox-relay";
import type { ExpiryRule } from "@/app/lib/delivery-pipeline";
import {
  contactApprovalSignedData,
  spaceJoinApprovalSignedData,
  groupJoinApprovalSignedData,
  groupCreateApprovalSignedData,
  guardianSettingSignedData,
  guardianSettingFskField,
} from "@/app/lib/guardian-grant-signing";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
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
export const GUARDIAN_DELIVERY_KEY = localKey("aregoland_pending_guardian_deliveries", {
  stays: "transport",
  why: "Outbox Verwalter an Kind: jede Zustellung wartet, bis das Kind signiert quittiert.",
});
const KEY = GUARDIAN_DELIVERY_KEY;
/** Signatur-Domäne der Empfangs-Quittung (muss Sender- und Empfängerseite teilen). */
const ACK_ACTION = "guardian_delivery_ack";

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
  return readLocalList<GuardianDeliveryItem>(KEY).filter(
    (i): i is GuardianDeliveryItem =>
      !!i && typeof i.childId === "string" && typeof i.key === "string" && !!i.message,
  );
}

/**
 * 1445: Meldet ehrlich, ob die Warteschlange jetzt so daliegt. `false` heißt,
 * der Speicher hat sie nicht angenommen — dann ist die Zustellung NICHT
 * gehalten und gilt als nicht abgeschickt (**P16**). Sie bleibt trotzdem
 * liegen: `readLocalList` liest den abgelehnten Stand vom Nachhol-Brett, also
 * findet der Backoff-Treiber sie diese Sitzung über weiter, und
 * `hasGuardianDeliveries()` meldet nicht fälschlich „nichts offen".
 */
function save(list: GuardianDeliveryItem[]): LocalPlacement {
  const platz = placeLocalList(KEY, list);
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_DELIVERIES_CHANGED_EVENT)); } catch { /* noop */ }
  }
  return platz;
}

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
  const devices = new Set<string>();
  for (const item of loadGuardianDeliveries()) if (item.key === key) devices.add(item.childId);
  return devices.size;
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
  const ids = new Set(childDeviceIds);
  const devices = new Set<string>();
  let nextChangeInMs: number | null = null;
  for (const item of loadGuardianDeliveries()) {
    if (!ids.has(item.childId) || !item.key.startsWith(keyPrefix) || !isTrying(item)) continue;
    const age = now - (Number.isFinite(item.createdAt) ? item.createdAt : 0);
    if (age >= GUARDIAN_DELIVERY_WAIT_GRACE_MS) {
      devices.add(item.childId);
    } else {
      const rest = GUARDIAN_DELIVERY_WAIT_GRACE_MS - age;
      nextChangeInMs = nextChangeInMs === null ? rest : Math.min(nextChangeInMs, rest);
    }
  }
  return { devices, nextChangeInMs };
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
  const ids = new Set(childDeviceIds);
  const keys = new Set<string>();
  for (const item of loadGuardianDeliveries()) {
    if (!ids.has(item.childId) || !item.key.startsWith(keyPrefix) || !isTrying(item)) continue;
    const age = now - (Number.isFinite(item.createdAt) ? item.createdAt : 0);
    if (age >= GUARDIAN_DELIVERY_WAIT_GRACE_MS) keys.add(item.key);
  }
  return keys;
}

/**
 * 3356b: WHICH held deliveries of these child devices the child refused for
 * good — the X of 0.1.68 at the row that made them (0.1.88: „it is 0.1.68's X
 * with „Erneut senden", at this same line"). Several devices fold like the
 * clock: one refused device is the X of the one Sendung. No reason travels to
 * the screen (**P18**); the reason stays in the probe line.
 */
export function refusedDeliveryKeys(childDeviceIds: readonly string[], keyPrefix = ""): Set<string> {
  const ids = new Set(childDeviceIds);
  const keys = new Set<string>();
  for (const item of loadGuardianDeliveries()) {
    if (ids.has(item.childId) && item.key.startsWith(keyPrefix) && !isTrying(item)) keys.add(item.key);
  }
  return keys;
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
  const ids = new Set(childDeviceIds);
  const keys = new Set<string>();
  for (const item of loadGuardianDeliveries()) {
    if (ids.has(item.childId) && item.key.startsWith(keyPrefix)) keys.add(item.key);
  }
  return keys;
}

/** Is anything still being tried? The backoff driver's question — a refused package is not (3356b). */
export function hasGuardianDeliveries(): boolean {
  return loadGuardianDeliveries().some(isTrying);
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
  const list = loadGuardianDeliveries().filter(
    (i) => !(i.childId === childId && i.key === key),
  );
  list.push({ childId, key, message, createdAt: Date.now() });
  const platz = save(list);
  childAnswered(childId);
  // 1885k's lesson, on this side of the bridge: `false` from the key store is
  // not „lies nowhere". Did the catch-up shelf take it, the yes IS waiting and
  // the backoff driver finds it — the probe has to say that and not the
  // opposite (**P14**). The RETURN value stays the narrow question it always
  // was (`stored`), because the guardian's screen hangs on it.
  logGuardianAnswerOut(
    deliveryKind(message),
    platz === "stored" ? "queued" : platz === "shelved" ? "queued_on_shelf" : "refused_not_stored",
    heldDeviceCount(key),
  );
  return platz === "stored";
}

/** Entfernt eine gehaltene Zustellung (auf Quittung des Kindes). */
export function removeGuardianDelivery(childId: string, key: string): void {
  const list = loadGuardianDeliveries();
  const next = list.filter((i) => !(i.childId === childId && i.key === key));
  if (next.length !== list.length) save(next);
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
  const list = loadGuardianDeliveries();
  const next = list.filter(
    (i) => !(i.childId === childId && i.key === key && i.createdAt === createdAt),
  );
  if (next.length !== list.length) save(next);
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
  const at = Date.parse(atIso);
  if (!childId || !key || !Number.isFinite(at)) return false;
  const list = loadGuardianDeliveries();
  const raeumte: string[] = [];
  const next = list.filter((i) => {
    if (i.childId !== childId || i.key !== key) return true;
    const held = Date.parse(typeof i.message.timestamp === "string" ? i.message.timestamp : "");
    if (Number.isFinite(held) && held <= at) { raeumte.push(deliveryKind(i.message)); return false; }
    return true;
  });
  if (next.length === list.length) return false;
  for (const kind of raeumte) logGuardianAnswerOut(kind, "superseded");
  return save(next) === "stored";
}

/**
 * Löscht ALLE gehaltenen Zustellungen für ein Kind — beim Lösen der Verknüpfung
 * (Kontakt-Abbruch): die ausstehende Outbox/Historie für dieses Kind fällt weg
 * (Aras 483h). No-op, wenn nichts offen ist.
 */
export function clearGuardianDeliveriesForChild(childId: string): void {
  if (!childId) return;
  const list = loadGuardianDeliveries();
  const next = list.filter((i) => i.childId !== childId);
  if (next.length === list.length) return;
  // The link was dissolved: everything still waiting for this child is given
  // up, and never arrives. Without this line that is the quietest loss on the
  // bridge — the yes simply stops existing (**P16**).
  for (const item of list) {
    if (item.childId !== childId) continue;
    logGuardianAnswerOut(deliveryKind(item.message), "given_up");
  }
  save(next);
}

/** Stellt eine gehaltene Zustellung ans Kind (best-effort). */
function relayDelivery(item: GuardianDeliveryItem): void {
  deliverToChild(item.childId, stampDelivery(item));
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
  const item = loadGuardianDeliveries().find((i) => i.childId === childId && i.key === key);
  deliverToChild(childId, item ? stampDelivery(item) : message);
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
  return { ...item.message, delivery_at: String(item.createdAt) };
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
const TIMED_ROUNDS_WITHOUT_ANSWER = 6;
const timedRoundsWithoutAnswer = new Map<string, number>();

/**
 * 3536g — A PULL RESENDS THE SAME PACKAGE ON A GROWING GAP. The pull bypasses
 * the pause above on purpose: it means the child device is online right now.
 * But a child device whose inbox line logs in again every minute (a phone a
 * wake thaws for 45 s, then freezes) pulls every minute, and a package it never
 * answers went out every minute for hours (#100, #107: the same profile and
 * audit notes every 60 s). So the n-th pull resend of the SAME package (same
 * child device, key and `createdAt`) without an answer waits
 * {@link pullResendGapMs}: 1, 2, 4, 8 minutes, at most
 * {@link PULL_RESEND_MAX_GAP_MS}. A new package of that key starts at once (its
 * `createdAt` differs), an ack or refusal ends it, and a start of this app
 * forgets the count (memory only) — the timed driver is untouched.
 */
export const PULL_RESEND_FIRST_GAP_MS = 60_000;
export const PULL_RESEND_MAX_GAP_MS = 15 * 60_000;
const pullResends = new Map<string, { n: number; at: number }>();

/** 3536g: the gap after the n-th pull resend of one package (n ≥ 1). */
export function pullResendGapMs(n: number): number {
  return Math.min(PULL_RESEND_FIRST_GAP_MS * 2 ** Math.max(0, n - 1), PULL_RESEND_MAX_GAP_MS);
}

/** 3536g: may a pull send this package again now? Counts it when yes. */
function takePullResend(item: GuardianDeliveryItem, now: number): boolean {
  const id = `${item.childId}|${item.key}|${item.createdAt}`;
  const last = pullResends.get(id);
  if (last && now - last.at < pullResendGapMs(last.n)) return false;
  pullResends.set(id, { n: (last?.n ?? 0) + 1, at: now });
  if (pullResends.size > 256) pullResends.delete(pullResends.keys().next().value!);
  return true;
}

/** 3536g: test seam — the pull count starts over (an app start does the same). */
export function resetPullResendsForTests(): void {
  pullResends.clear();
}

/** 3435b: the child device spoke (pull, ack) or got a new package — timed resends may go again. */
function childAnswered(childId: string): void {
  timedRoundsWithoutAnswer.delete(childId);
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
  const pending = loadGuardianDeliveries().filter(
    (i) => (!forChildId || i.childId === forChildId) && isTrying(i)
      && (!!forChildId || (timedRoundsWithoutAnswer.get(i.childId) ?? 0) < TIMED_ROUNDS_WITHOUT_ANSWER),
  );
  // 3435b: a timed round counts once per child device it went to.
  if (!forChildId) {
    for (const childId of new Set(pending.map((i) => i.childId))) {
      const rounds = (timedRoundsWithoutAnswer.get(childId) ?? 0) + 1;
      timedRoundsWithoutAnswer.set(childId, rounds);
      if (rounds !== TIMED_ROUNDS_WITHOUT_ANSWER) continue;
      for (const item of pending) if (item.childId === childId) logGuardianAnswerOut(deliveryKind(item.message), "timed_resend_paused");
    }
  }
  for (const item of pending) {
    // 3791: there is no in-app calendar subscription any more — a calendar yes
    // or revoke held from before asks for nothing and goes instead of out.
    if (item.message.type === "child_calendar_sub_approved" || item.message.type === "child_calendar_sub_revoked") {
      logGuardianAnswerOut(deliveryKind(item.message), "retired_dropped");
      removeGuardianDeliveryIfUnchanged(item.childId, item.key, item.createdAt);
      continue;
    }
    // 3356c: a YES that carries no signature passes no child of today, and a
    // child cannot even answer it when it names no signer. Nothing rebuilds a
    // yes by itself, so the trying ends here — the row shows „Nicht zugestellt"
    // and „Erneut senden" signs it ({@link resendRefusedGuardianDelivery}).
    if (item.message.type !== "child_settings_update"
      && deliverySignedData(item.childId, item.message) !== null && !heldPackageIsSigned(item)) {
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
    if (forChildId && !takePullResend(item, Date.now())) {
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
): Promise<void> {
  if (!identity?.deviceId || !guardianId || !key) return;
  let signingKey: SigningKey;
  try {
    signingKey = getSigningKey(identity);
  } catch {
    return;
  }
  const timestamp = new Date().toISOString();
  const forPackage = typeof deliveryAt === "string" && DELIVERY_AT_RE.test(deliveryAt) ? deliveryAt : "";
  let signature: string;
  try {
    signature = await signData(signingKey, guardianDeliveryAckSignedData(identity.deviceId, key, timestamp, forPackage));
  } catch {
    return;
  }
  relayToInbox(guardianId, {
    type: "guardian_delivery_ack",
    child_id: identity.deviceId,
    key,
    child_public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
    ...(forPackage ? { delivery_at: forPackage } : {}),
  });
}

const DELIVERY_AT_RE = /^\d{1,16}$/;

/**
 * 2943 D11: what the child signs. Without a package stamp (an older guardian
 * sent the package) the string is the old one; with it, the stamp is bound in.
 */
export function guardianDeliveryAckSignedData(childId: string, key: string, timestamp: string, deliveryAt: string): string {
  return deliveryAt
    ? childId + ACK_ACTION + key + timestamp + "|" + deliveryAt
    : childId + ACK_ACTION + key + timestamp;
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
  const deliveryAt = typeof msg?.delivery_at === "string" && DELIVERY_AT_RE.test(msg.delivery_at) ? msg.delivery_at : "";
  const childId = typeof msg?.child_id === "string" ? msg.child_id : null;
  const key = typeof msg?.key === "string" ? msg.key : null;
  const childJwk =
    msg?.child_public_key_jwk && typeof msg.child_public_key_jwk === "object"
      ? (msg.child_public_key_jwk as JsonWebKey)
      : null;
  const signature = typeof msg?.signature === "string" ? msg.signature : null;
  const timestamp = typeof msg?.timestamp === "string" ? msg.timestamp : null;
  if (!childId || !key) return;
  // 2170: WHICH kind an acknowledgement belongs to is only known from the held
  // delivery — the receipt itself carries the key, and the key never travels
  // into the probe. So the kind is read where it stands, and where nothing
  // stands there is nothing to name.
  const held = loadGuardianDeliveries().find(
    (i) => i.childId === childId && i.key === key,
  );
  const kind = held ? deliveryKind(held.message) : "?";
  if (!childJwk || !signature || !timestamp) {
    console.warn("[483h] guardian_delivery_ack ohne Signatur verworfen");
    logGuardianAnswerOut(kind, "ack_unsigned");
    return;
  }
  if (!held) {
    // Nothing is held under this key any more: an acknowledgement that came
    // twice, or one for something already cleared. Harmless, and the only line
    // that distinguishes it from „the receipt never came".
    logGuardianAnswerOut(kind, "ack_unknown");
    return;
  }
  // 1949: THE one door for „does this key belong to this id" — the raw
  // `derived !== childId` that stood here read a pure FORMAT difference (an
  // `AC-` stock id carries the same 12 hash bytes in upper-case groups) as a
  // foreign key and threw away the child's own receipt. For `spacejoin:`,
  // `groupjoin:`, `groupcreate:` and the audit notes this ack is the ONLY
  // routine clearing path — there it would have hung silently forever.
  if (!(await isKeySelfCertifying(childId, childJwk))) {
    console.warn("[483h] guardian_delivery_ack: fremder Schlüssel unter der Kind-Kennung — Quittung verworfen");
    logGuardianAnswerOut(kind, "ack_foreign_key");
    return;
  }
  const valid = await verifyAnyIdentitySignature(
    childJwk,
    signature,
    guardianDeliveryAckSignedData(childId, key, timestamp, deliveryAt),
  );
  if (!valid) {
    console.warn("[483h] guardian_delivery_ack mit ungültiger Signatur verworfen");
    logGuardianAnswerOut(kind, "ack_bad_signature");
    return;
  }
  // 2943 D11: a stamped ack names its package — it clears exactly that one,
  // compared on the guardian's own clock. An ack for an older package of the
  // same key is not an ack for this one.
  if (deliveryAt) {
    if (deliveryAt !== String(held.createdAt)) {
      logGuardianAnswerOut(kind, "ack_other_package");
      return;
    }
    logGuardianAnswerOut(kind, "acked", heldDeviceCount(key));
    childAnswered(childId);
    removeGuardianDelivery(childId, key);
    return;
  }
  // Unstamped ack (child on an older version): the old comparison stays.
  const ackTime = Date.parse(timestamp);
  if (Number.isFinite(ackTime) && ackTime < held.createdAt) {
    console.warn("[483h] guardian_delivery_ack: Zeitstempel vor aktueller Zustellung — Replay verworfen");
    logGuardianAnswerOut(kind, "ack_replay");
    return;
  }
  // The one proof that the yes ARRIVED — counted BEFORE the removal, so the
  // number says how many devices were still waiting when this one answered.
  logGuardianAnswerOut(kind, "acked", heldDeviceCount(key));
  childAnswered(childId);
  removeGuardianDelivery(childId, key);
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
const REFUSAL_ACTION = "guardian_delivery_refused";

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

function isRefusalReason(v: unknown): v is GuardianRefusalReason {
  return typeof v === "string" && (GUARDIAN_REFUSAL_REASONS as readonly string[]).includes(v);
}

export function guardianDeliveryRefusalSignedData(
  childId: string,
  key: string,
  timestamp: string,
  deliveryAt: string,
  reason: GuardianRefusalReason,
): string {
  return childId + REFUSAL_ACTION + key + timestamp + "|" + deliveryAt + "|" + reason;
}

/** One receipt per package and reason within this span — a burst of pulls brings the same package several times. */
const REFUSAL_REPEAT_MS = 60_000;
const refusalsSent = new Map<string, number>();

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
  const deliveryAt = typeof args.deliveryAt === "string" && DELIVERY_AT_RE.test(args.deliveryAt) ? args.deliveryAt : "";
  if (!identity?.deviceId || !guardianId || !key || !deliveryAt) return false;
  if (reason !== "not_my_guardian") {
    // 3384d: `unsigned`/`unreadable` name the guardian from the frame itself,
    // which nothing authenticates — only a device of my guardians gets one,
    // or a stranger's frame makes this device sign to any id it names.
    if (!isMyGuardianDevice(guardianId) && !isClaimedGuardianDevice(guardianId)) return false;
  } else {
    if (!isVerwalterConfirmedByServer()) return false;
    const jwk = args.proof?.jwk && typeof args.proof.jwk === "object" ? (args.proof.jwk as JsonWebKey) : null;
    const sig = typeof args.proof?.signature === "string" ? args.proof.signature : "";
    if (!jwk || !sig || !(await isKeySelfCertifying(guardianId, jwk))) return false;
    if (!(await verifyAnyIdentitySignature(jwk, sig, args.proof!.signedData).catch(() => false))) return false;
  }
  const once = `${guardianId}|${key}|${deliveryAt}|${reason}`;
  const last = refusalsSent.get(once);
  if (last !== undefined && Date.now() - last < REFUSAL_REPEAT_MS) return false;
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
  refusalsSent.set(once, Date.now());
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
  const m = item.message;
  const has = (k: string) => typeof m[k] === "string" && (m[k] as string).length > 0;
  return has("signature") && has("timestamp") && (has("parent_id") || has("guardian_id"));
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
  const childId = typeof msg?.child_id === "string" ? msg.child_id : null;
  const key = typeof msg?.key === "string" ? msg.key : null;
  const deliveryAt = typeof msg?.delivery_at === "string" && DELIVERY_AT_RE.test(msg.delivery_at) ? msg.delivery_at : "";
  const childJwk =
    msg?.child_public_key_jwk && typeof msg.child_public_key_jwk === "object"
      ? (msg.child_public_key_jwk as JsonWebKey)
      : null;
  const signature = typeof msg?.signature === "string" ? msg.signature : null;
  const timestamp = typeof msg?.timestamp === "string" ? msg.timestamp : null;
  if (!childId || !key) return false;
  const held = loadGuardianDeliveries().find((i) => i.childId === childId && i.key === key);
  const kind = held ? deliveryKind(held.message) : "?";
  if (!isRefusalReason(msg.reason) || !childJwk || !signature || !timestamp || !deliveryAt) {
    logGuardianAnswerOut(kind, "refusal_malformed");
    return false;
  }
  const reason = msg.reason;
  if (!held) { logGuardianAnswerOut(kind, "refusal_unknown"); return false; }
  if (deliveryAt !== String(held.createdAt)) { logGuardianAnswerOut(kind, "refusal_other_package"); return false; }
  if (!(await isKeySelfCertifying(childId, childJwk))) { logGuardianAnswerOut(kind, "refusal_foreign_key"); return false; }
  const valid = await verifyAnyIdentitySignature(
    childJwk,
    signature,
    guardianDeliveryRefusalSignedData(childId, key, timestamp, deliveryAt, reason),
  ).catch(() => false);
  if (!valid) { logGuardianAnswerOut(kind, "refusal_bad_signature"); return false; }
  if ((reason === "unsigned" && heldPackageIsSigned(held))
    || (reason === "unreadable" && !isResealedOnResend(held.key))) {
    logGuardianAnswerOut(kind, `refusal_contradicted · ${reason}`);
    return false;
  }
  return markRefused(held, `refused · ${reason}`);
}

/**
 * Ends the trying of exactly this held package (same `createdAt`), keeping it
 * as the X at its row. Synchronous — atomic against a parallel enqueue.
 */
function markRefused(held: GuardianDeliveryItem, probeWord: string): boolean {
  const list = loadGuardianDeliveries();
  let marked = false;
  const next = list.map((i) => {
    if (i.childId !== held.childId || i.key !== held.key || i.createdAt !== held.createdAt || i.refusedAt) return i;
    marked = true;
    return { ...i, refusedAt: Date.now() };
  });
  if (!marked) return false;
  logGuardianAnswerOut(deliveryKind(held.message), probeWord, heldDeviceCount(held.key));
  save(next);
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
    const list = loadGuardianDeliveries();
    const at = list.findIndex((i) => i.childId === item.childId && i.key === item.key && i.createdAt === item.createdAt);
    if (at < 0) continue;
    const fresh: GuardianDeliveryItem = { childId: item.childId, key: item.key, message, createdAt: Date.now() };
    list[at] = fresh;
    save(list);
    logGuardianAnswerOut(deliveryKind(message), "resend_pressed", heldDeviceCount(key));
    relayDelivery(fresh);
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
  return key.startsWith("setting:") || key.startsWith("childprofile:");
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

