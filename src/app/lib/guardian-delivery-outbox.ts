/**
 * Verwalter→Kind Zustell-Outbox (Aufgabe 483h) — Hold-und-Pull, ganz ohne
 * Server-Speicher.
 *
 * Hintergrund: Bisher hielt der Server eine verschlüsselte 48h-Offline-Queue
 * (`guardian_settings_sync` / `GET /child-settings/pending/:child_id`) für jede
 * Verwalter→Kind-Zustellung, die ein gerade offline-Kind verpasste — Einstellungen
 * (Sprache, Start-Bildschirm, Benachrichtigungen, Ruhezeiten, sichtbare Kalender,
 * FSK), freigegebene Kontakte und freigegebene Kalender-Abos. Das verstößt gegen die
 * eiserne Regel „der Server speichert NICHTS, auch nicht verschlüsselt, auch nicht
 * kurzzeitig" (Aras, 483h). Diese Queue ist ENTFERNT.
 *
 * Ersatz — dasselbe Hold-und-Pull-Muster wie die Kontakt-Widerrufe (454cx,
 * `contact-grants.ts`) und der Geräte-Sync (483g):
 *  - Das VERWALTER-Gerät hält jede Zustellung lokal (`localStorage`), bis das
 *    Kind den Empfang quittiert — überlebt App-Schließen, kein Ablauf.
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
  deriveDeviceIdFromJwk,
  verifyAnyIdentitySignature,
  type SigningKey,
} from "@/app/auth/crypto";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { relayToInbox } from "@/app/lib/inbox-relay";

const KEY = "aregoland_pending_guardian_deliveries";
/** Signatur-Domäne der Empfangs-Quittung (muss Sender- und Empfängerseite teilen). */
const ACK_ACTION = "guardian_delivery_ack";

/**
 * Eine vom Verwalter gehaltene, noch nicht quittierte Zustellung an ein Kind.
 * `message` ist exakt das Relay-Paket, das das Kind erwartet (`child_settings_update`
 * / `child_contact_approved` / `child_calendar_sub_approved`).
 */
export interface GuardianDeliveryItem {
  childId: string;
  /**
   * Dedupe-Schlüssel pro Kind — ein neuer Stand derselben Sache ersetzt den älteren:
   *  - Einstellung:   `setting:<kategorie>`  (eine Sprache/FSK-Stufe je Kategorie)
   *  - Kontakt:       `contact:<contactId>`
   *  - Kalender-Abo:  `calendar:<spaceId>`
   *  - Kind-Profil:   `childprofile:<childId>` (483l — Name, Avatar, Adressen)
   * Das Kind berechnet denselben Schlüssel für die Quittung.
   */
  key: string;
  message: Record<string, unknown>;
  /** Unix-ms, wann zuletzt eingereiht — Replay-Schutz für die Quittung. */
  createdAt: number;
}

export function loadGuardianDeliveries(): GuardianDeliveryItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.filter(
          (i): i is GuardianDeliveryItem =>
            i && typeof i.childId === "string" && typeof i.key === "string" && i.message,
        )
      : [];
  } catch {
    return [];
  }
}

function save(list: GuardianDeliveryItem[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
  } catch {
    /* Quota — Best-Effort */
  }
}

export function hasGuardianDeliveries(): boolean {
  return loadGuardianDeliveries().length > 0;
}

/** Reiht eine Zustellung ein bzw. ersetzt den vorigen Stand (Dedupe pro child+key). */
export function enqueueGuardianDelivery(
  childId: string,
  key: string,
  message: Record<string, unknown>,
): void {
  if (!childId || !key) return;
  const list = loadGuardianDeliveries().filter(
    (i) => !(i.childId === childId && i.key === key),
  );
  list.push({ childId, key, message, createdAt: Date.now() });
  save(list);
}

/** Entfernt eine gehaltene Zustellung (auf Quittung des Kindes). */
export function removeGuardianDelivery(childId: string, key: string): void {
  const list = loadGuardianDeliveries();
  const next = list.filter((i) => !(i.childId === childId && i.key === key));
  if (next.length !== list.length) save(next);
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
  if (next.length !== list.length) save(next);
}

/** Stellt eine gehaltene Zustellung über den Inbox-Relay ans Kind (best-effort). */
function relayDelivery(item: GuardianDeliveryItem): void {
  relayToInbox(item.childId, item.message);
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
): void {
  enqueueGuardianDelivery(childId, key, message);
  relayToInbox(childId, message);
}

/**
 * Stellt offene, gehaltene Zustellungen (erneut) zu. Vom Backoff-Treiber (App.tsx)
 * in wachsenden Abständen aufgerufen und beim Kind-Pull
 * (`child_pull_guardian_settings`) — dann auf das anfragende Kind gefiltert.
 */
export function flushGuardianDeliveries(forChildId?: string): void {
  const pending = loadGuardianDeliveries().filter(
    (i) => !forChildId || i.childId === forChildId,
  );
  for (const item of pending) relayDelivery(item);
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
): Promise<void> {
  if (!identity?.deviceId || !guardianId || !key) return;
  let signingKey: SigningKey;
  try {
    signingKey = getSigningKey(identity);
  } catch {
    return;
  }
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(signingKey, identity.deviceId + ACK_ACTION + key + timestamp);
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
  });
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
}): Promise<void> {
  const childId = typeof msg?.child_id === "string" ? msg.child_id : null;
  const key = typeof msg?.key === "string" ? msg.key : null;
  const childJwk =
    msg?.child_public_key_jwk && typeof msg.child_public_key_jwk === "object"
      ? (msg.child_public_key_jwk as JsonWebKey)
      : null;
  const signature = typeof msg?.signature === "string" ? msg.signature : null;
  const timestamp = typeof msg?.timestamp === "string" ? msg.timestamp : null;
  if (!childId || !key) return;
  if (!childJwk || !signature || !timestamp) {
    console.warn("[483h] guardian_delivery_ack ohne Signatur verworfen");
    return;
  }
  const held = loadGuardianDeliveries().find(
    (i) => i.childId === childId && i.key === key,
  );
  if (!held) return;
  let derived: string;
  try {
    derived = await deriveDeviceIdFromJwk(childJwk);
  } catch {
    return;
  }
  if (derived !== childId) {
    console.warn("[483h] guardian_delivery_ack: Schlüssel passt nicht zum Kind — verworfen");
    return;
  }
  const valid = await verifyAnyIdentitySignature(
    childJwk,
    signature,
    childId + ACK_ACTION + key + timestamp,
  );
  if (!valid) {
    console.warn("[483h] guardian_delivery_ack mit ungültiger Signatur verworfen");
    return;
  }
  const ackTime = Date.parse(timestamp);
  if (Number.isFinite(ackTime) && ackTime < held.createdAt) {
    console.warn("[483h] guardian_delivery_ack: Zeitstempel vor aktueller Zustellung — Replay verworfen");
    return;
  }
  removeGuardianDelivery(childId, key);
}

// ── Schlüssel-Helfer (eine Stelle für Sender und Empfänger) ──────────────────

export function settingDeliveryKey(kategorie: string): string {
  return `setting:${kategorie}`;
}
export function contactDeliveryKey(contactId: string): string {
  return `contact:${contactId}`;
}
export function calendarDeliveryKey(spaceId: string): string {
  return `calendar:${spaceId}`;
}
/**
 * 483l: Schlüssel für die Zustellung des vollen Kind-Profils (Name, Avatar,
 * Adressen …) an das Kind. Genau ein Profil je Kind → der jüngere Stand ersetzt
 * den älteren (Dedupe). Das Kind berechnet denselben Schlüssel für die Quittung.
 */
export function childProfileDeliveryKey(childId: string): string {
  return `childprofile:${childId}`;
}

/** Schickt die Empfangs-Quittung des Kindes aus, sobald die Identität geladen ist. */
export function ackGuardianDelivery(guardianId: string, key: string): void {
  const identity = loadIdentity();
  if (!identity) return;
  void sendGuardianDeliveryAck(identity, guardianId, key);
}
