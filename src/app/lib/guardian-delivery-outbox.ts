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
  deriveDeviceIdFromJwk,
  verifyAnyIdentitySignature,
  type SigningKey,
} from "@/app/auth/crypto";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { relayToInbox } from "@/app/lib/inbox-relay";
import type { ExpiryRule } from "@/app/lib/delivery-pipeline";
import {
  contactApprovalSignedData,
  calendarApprovalSignedData,
  spaceJoinApprovalSignedData,
  groupJoinApprovalSignedData,
  groupCreateApprovalSignedData,
} from "@/app/lib/guardian-grant-signing";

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
  by: "Die signierte Quittung des Kindes (`guardian_delivery_ack`) — ersatzweise der Selbst-Check des Verwalters (ein Paket, dessen eigene Unterschrift nach einer Format-Änderung nicht mehr verifiziert) und das Lösen der Verknüpfung, das die ganze gehaltene Outbox dieses Kindes räumt.",
  why: "Das Ende hängt an der Beziehung, nicht an einer Woche: solange die Verwalterschaft besteht, soll ankommen, was der Verwalter eingestellt oder freigegeben hat. Eine Uhr nähme und gäbe hier nichts — eine verfallende FREIGABE ließe den sicheren Zustand stehen (das wäre in Ordnung), eine verfallende VERLAUFS-NOTIZ nähme dem KIND, was es erfahren soll (**R2**), und eine Frist über die ganze Schlange träfe beide gleich. Dazu: ein Kind-Gerät ist wochenlang weg (Ferien, kaputtes Display, eingezogenes Telefon) — genau der Fall, für den die sieben Tage ausdrücklich NICHT gegriffen wurden. Und niemand sieht diese Schlange: eine Frist wäre hier lautloser Verlust ohne Weg zurück (**P16**).",
};

/** Der Schlüssel der gehaltenen Zustellungen.
 *
 *  Exportiert für `storage-watch-keys.ts`: die Absage bei vollem Speicher fragt
 *  genau über ihn ab (`0 App Modul.md` 0.48). Hier hängt der teuerste Verlust —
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
 * / `child_contact_approved` / `child_calendar_sub_approved`).
 */
export interface GuardianDeliveryItem {
  childId: string;
  /**
   * Dedupe-Schlüssel pro Kind — ein neuer Stand derselben Sache ersetzt den älteren:
   *  - Einstellung:   `setting:<kategorie>`  (eine Sprache/FSK-Stufe je Kategorie)
   *  - Kontakt:       `contact:<contactId>`
   *  - Kalender-Abo:  `calendar:<spaceId>`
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
function save(list: GuardianDeliveryItem[]): boolean {
  const ok = writeLocalList(KEY, list);
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_DELIVERIES_CHANGED_EVENT)); } catch { /* noop */ }
  }
  return ok;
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
    if (!ids.has(item.childId) || !item.key.startsWith(keyPrefix)) continue;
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

export function hasGuardianDeliveries(): boolean {
  return loadGuardianDeliveries().length > 0;
}

/**
 * Reiht eine Zustellung ein bzw. ersetzt den vorigen Stand (Dedupe pro
 * child+key). `false` = nicht dauerhaft gehalten (voller/gesperrter Speicher).
 */
export function enqueueGuardianDelivery(
  childId: string,
  key: string,
  message: Record<string, unknown>,
): boolean {
  if (!childId || !key) return false;
  const list = loadGuardianDeliveries().filter(
    (i) => !(i.childId === childId && i.key === key),
  );
  list.push({ childId, key, message, createdAt: Date.now() });
  return save(list);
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
  const next = list.filter((i) => {
    if (i.childId !== childId || i.key !== key) return true;
    const held = Date.parse(typeof i.message.timestamp === "string" ? i.message.timestamp : "");
    return !(Number.isFinite(held) && held <= at);
  });
  if (next.length === list.length) return false;
  return save(next);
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
  relayToInbox(childId, message);
  return held;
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
 * Nur die SIGNIERTEN Freigaben (Kontakt/Kalender) tragen eine prüfbare
 * Unterschrift. Einstellungen/Profil reisen als PWCv1-Ciphertext ohne eigene
 * Signatur — für die gibt es nichts zu prüfen und sie kennen das
 * Signatur-Format-Zombie-Problem auch nicht → nie selbst-pruning.
 *
 * Fail-safe: Lässt sich das Paket NICHT positiv als veraltet erkennen
 * (unbekannter Typ, fehlender Schlüssel/fehlende Signatur, Prüf-Fehler), bleibt
 * es liegen — die eiserne Regel schützt das Warten, im Zweifel nicht wegwerfen.
 */
async function isDeliveryStale(item: GuardianDeliveryItem): Promise<boolean> {
  const msg = item.message;
  const str = (k: string): string => (typeof msg[k] === "string" ? (msg[k] as string) : "");
  const type = str("type");
  // Die Kind-ID im signierten String ist die Zustell-Ziel-ID (`item.childId`, beim
  // Einreihen gesetzt = die ID, über die der Verwalter signiert hat) — NICHT das
  // Wire-Feld `msg.child_id`. Sonst hinge der Check daran, dass das Paketformat die
  // Kind-ID mitschickt; fiele sie je weg, würde der String abweichen und gültige
  // Pakete false-prunen.
  let signedData: string | null = null;
  if (type === "child_contact_approved") {
    signedData = contactApprovalSignedData(
      item.childId,
      str("contact_device_id"),
      str("timestamp"),
      str("display_name_encrypted"),
    );
  } else if (type === "child_calendar_sub_approved") {
    signedData = calendarApprovalSignedData(
      item.childId,
      str("space_id"),
      str("timestamp"),
      str("space_name_encrypted"),
    );
  } else if (type === "child_group_create_approved") {
    signedData = groupCreateApprovalSignedData(item.childId, str("request_id"), str("content_digest"), str("timestamp"));
  } else if (type === "child_group_join_approved") {
    signedData = groupJoinApprovalSignedData(item.childId, str("group_id"), str("timestamp"));
  } else if (type === "child_space_join_approved") {
    signedData = spaceJoinApprovalSignedData(
      item.childId,
      str("space_id"),
      str("gruender_id"),
      str("timestamp"),
      str("sealed"),
      str("space_name_encrypted"),
    );
  }
  if (signedData === null) return false; // unsignierter Typ → nie selbst-pruning
  const signature = str("signature");
  if (!signature) return false; // nichts zu prüfen → liegen lassen
  // Gegen denselben Schlüssel prüfen, den das Kind nutzt: den im Paket
  // mitgeschickten (self-zertifizierenden) Verwalter-Public-Key, ersatzweise die
  // eigene Identität. So spiegelt der Check exakt die Kind-Signaturprüfung.
  // Der Schlüssel wird hier — anders als beim Kind (`isKeySelfCertifying`) — NICHT
  // erneut gegen die ID nachgerechnet: Die Outbox ist geräte-lokal (localStorage,
  // kein Sync-Topf, nie server-beschreibbar), das Paket also selbst gebaut — der
  // mitgeschickte Schlüssel ist der eigene. Gewönne die Outbox je einen Sync-Topf,
  // müsste diese Annahme neu geprüft werden.
  const embedded =
    msg.parent_public_key_jwk && typeof msg.parent_public_key_jwk === "object"
      ? (msg.parent_public_key_jwk as JsonWebKey)
      : null;
  const verifyKey = embedded ?? loadIdentity()?.publicKeyJwk ?? null;
  if (!verifyKey) return false; // kein Schlüssel → liegen lassen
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
export async function flushGuardianDeliveries(forChildId?: string): Promise<void> {
  const pending = loadGuardianDeliveries().filter(
    (i) => !forChildId || i.childId === forChildId,
  );
  for (const item of pending) {
    if (await isDeliveryStale(item)) {
      removeGuardianDeliveryIfUnchanged(item.childId, item.key, item.createdAt);
      continue;
    }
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

/** Schickt die Empfangs-Quittung des Kindes aus, sobald die Identität geladen ist. */
export function ackGuardianDelivery(guardianId: string, key: string): void {
  const identity = loadIdentity();
  if (!identity) return;
  void sendGuardianDeliveryAck(identity, guardianId, key);
}
