/**
 * Device-Sync — P2P-Synchronisation zwischen verknüpften Geräten desselben EUDI-Hash
 * (Aufgabe 1070, Sub b).
 *
 * Architektur:
 *  - Channel-ID wird via HKDF aus dem EUDI-Hash abgeleitet, der EUDI-Hash selbst
 *    erscheint nicht auf der Wire. Alle eigenen Geräte landen über dieselbe HKDF
 *    auf demselben Channel — kein Server-Schlüsselaustausch nötig. Die Channel-ID
 *    ist NUR Treffpunkt (der Server sieht sie beim Signaling ohnehin), sie trägt
 *    keine Vertraulichkeit.
 *  - Symmetrischer Sync-Key (AES-GCM-256) via HKDF aus dem KONTO-GEHEIMNIS
 *    (account-secret.ts) — einem client-only Zufallswert, der NIE zum Server geht
 *    und nur über die saubere Geräte-Kopplung (device-pairing.ts) verteilt wird.
 *    Früher kam der Key aus dem eudi_hash; den kennt der Server aber im Klartext
 *    (/eudi/register) und hätte den Key nachrechnen können (660-Audit, Fix 662).
 *  - Transport (Aufgabe 577l): DIREKT Gerät-zu-Gerät über WebRTC-DataChannels
 *    (`device-sync-mesh.ts`), pro eigenem Peer-Gerät eine Leitung. Der Server
 *    hilft NUR beim Sich-Finden (Offer/Answer/ICE über einen Pro-Paar-Raum) und
 *    berührt die Daten NIE. Einzige Ausnahme: der Live-Notweg — scheitert direktes
 *    P2P am Netz (NAT/CGNAT) und ist der Peer online, reicht der Server den schon
 *    verschlüsselten Umschlag GEZIELT live durch (nichts gespeichert). Ist kein
 *    Gerät online, wartet das Event lokal in der Outbox (device-sync-outbox.ts)
 *    und der Abgleich holt es beim nächsten Treffen über den Schnappschuss nach.
 *    Eiserne Regel „Server nie Speicher / nie Durchreichen" (Aregoland.md).
 *  - Abgleich beim Treffen: der Transport fragt pro Peer „was kam seit X?"
 *    (`sync_state_request`, X liefert die Sync-Engine); die Engine antwortet mit
 *    Delta oder Voll-Stand PLUS Lösch-Notizen (`device-sync-tombstones.ts`),
 *    der Empfänger merged per Last-Write-Wins. Die Lösch-Notizen verhindern,
 *    dass ein gelöschter Eintrag vom Gegen-Gerät wiederbelebt wird (257b).
 *
 * Arbeitsteilung: DIESES Modul ist nur der TRANSPORT (Mesh, Umschläge, Outbox,
 * Weckruf, Treffen-Auslöser). WAS gespiegelt wird — Töpfe, Merge, Historie,
 * Registrierung der Datenarten — lebt im gemeinsamen Daten-Verteiler
 * (`sync-engine.ts`).
 *
 * Trust-Modell: alle verknüpften Geräte sind „derselbe Mensch". Forward-Secrecy
 * wäre Theater — wer das Konto-Geheimnis hat, IST eines der eigenen Geräte
 * (es reist nur über die E2E-Geräte-Kopplung).
 */

import { loadIdentity, getEudiHash, getSigningKey, readOwnClusterDevices, type UserIdentity } from "@/app/auth/identity";
import { ensureAccountSecret, getPrevAccountSecret } from "@/app/auth/account-secret";
import { handleRotationFrame, nudgeRotationDelivery } from "@/app/auth/account-secret-rotation";
import { showAppToast } from "@/app/lib/app-toast";
import { noteOwnRegistryEntry } from "@/app/lib/device-unlisted";
import i18n from "@/i18n/i18n";
import { sendSyncWakeup } from "@/app/lib/signal/push-wakeup";
import { recordContact } from "@/app/auth/security-lock";
import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";
import {
  enqueueDeviceSyncOutbox,
  removeDeviceSyncOutbox,
  loadDeviceSyncOutbox,
} from "@/app/lib/device-sync-outbox";
import { DeviceSyncMesh } from "@/app/lib/device-sync-mesh";
import { markDeviceSeen } from "@/app/lib/device-last-seen";
import { SESSION_TOKEN_CHANGED_EVENT } from "@/app/auth/session-token";

const HKDF_INFO_VERSION = "v1";
const HKDF_SALT_CHANNEL = "aregoland-device-sync-channel";
const HKDF_SALT_KEY = "aregoland-device-sync-key";

// 2943 (J LOW 4): an outbox entry sent to a peer this recently is not sent to
// it again by the drain on a fresh meeting.
const RECENT_SEND_WINDOW_MS = 5_000;
const RECENT_SNAPSHOT_WINDOW_MS = 60_000;
// 2943cj: a pending way-back fetch is asked again at most this often.
const FETCH_RETRY_MS = 90_000;
// 869: Mindestabstand zwischen zwei Angebots-Anfragen an denselben Peer. Die
// Antwort kostet den Geschwister-Gerät einen Durchlauf über alle Töpfe — der
// Heiltakt (30 s) darf das nicht im Sekundentakt auslösen, während die Abfrage
// offen auf dem Bildschirm steht. Kürzer als die Snapshot-Drossel, damit ein
// gerade erst erreichbares Gerät zügig in der Liste auftaucht.
const RESTORE_OFFER_WINDOW_MS = 20_000;
// 607g (Befund 2+3): zeitgesteuerter Selbst-Heil-Takt — hält das Mesh wach, lernt
// neu verknüpfte Geräte und holt den Erst-Schnappschuss nach, AUCH ohne ein
// Lifecycle-Ereignis (Vordergrund/Online/Weckruf). Bewusst gemächlich (Akku/Netz).
const PERIODIC_HEAL_MS = 30_000;
// The heal tick learns the account's devices at most this often (`maybeReseed`)
// — and, 3435b, at most every five minutes while the app is in the background.
const RESEED_MS = 60_000;
const RESEED_HIDDEN_MS = 5 * 60_000;
// 607g (Befund 2): Marker „dieses Gerät hat seit dem Koppeln noch KEINEN
// Schnappschuss bekommen". Gesetzt vom Pairing-Flow (Tür C) VOR dem Reload,
// gelöscht beim ersten empfangenen Schnappschuss. Treibt das Erst-Abgleich-
// Nachfordern (nicht nur EIN Versuch direkt nach dem Reload).
const NEEDS_INITIAL_SNAPSHOT_KEY = localKey("aregoland_device_sync_needs_initial", {
  stays: "marker",
  why: "Einmal-Merker: dieses frisch gekoppelte Gerät hat noch keinen Voll-Stand bekommen.",
});
// 607g (Befund 1, eudi_hash-Race): kurzes Sicherheitsnetz, falls die Boot-Kette
// minimal vor dem Pairing-Reload-Write des Ankers läuft — nur im Kopplungsfall.
const START_RETRY_MS = 2_000;
const START_RETRY_MAX = 12;
// 607g (Befund 2): Obergrenze fürs drossel-freie Erst-Schnappschuss-Nachfordern in
// EINER Treffen-Phase. Da die Sync-Engine auf `sync_state_request` IMMER mit
// einem `sync_state` antwortet (auch leer), klärt sich der Marker normal schon in
// Runde 1-2. Greift die Grenze, ist der Peer zwar „erreichbar", schluckt die
// Antwort aber dauerhaft (kaputter Kanal) — dann lohnt weiteres Hämmern im 30-s-
// Takt nicht. Der Zähler wird bei JEDEM frischen Treffen (`onPeerReachable`)
// zurückgesetzt, sodass ein späteres Geschwister-Gerät wieder volle Versuche hat.
const INITIAL_SNAPSHOT_MAX_ASKS = 40;
// 662p: Abgleich-Ausfall sichtbar machen. Kann dieses Gerät die Umschläge eines
// Geschwister-Geräts wiederholt NICHT entschlüsseln (AES-GCM schlägt fehl), hat
// die Gegenseite ein anderes Konto-Geheimnis — der Abgleich steht dauerhaft
// still. Ab dieser Zahl Fehlversuche in Folge (pro Absender, ohne einen einzigen
// Erfolg dazwischen) gilt der Ausfall als erwiesen und wird persistiert. Mit dem
// richtigen Schlüssel schlägt GCM praktisch nie fehl; die Schwelle fängt einzelne
// kaputte Frames ab.
const DECRYPT_FAIL_THRESHOLD = 3;
const SYNC_BROKEN_KEY = localKey("aregoland_device_sync_broken", {
  stays: "device",
  why: "Hält fest, dass DIESES Gerät die Umschläge eines Geschwister-Geräts wiederholt nicht öffnen kann.",
});
// Mindestabstand fürs Fortschreiben von `lastAt` eines schon persistierten
// Ausfalls (jeder weitere unlesbare Frame wäre sonst ein Storage-Write).
const SYNC_BROKEN_TOUCH_MS = 60_000;

// 634a: Mindestabstand zwischen zwei Weckruf-Schüben an die eigenen Geräte.
// `wakeOwnDevices` wird aus vielen Auslösern gerufen (App-Vordergrund/Fokus/Online/
// Plattform-Weckruf via `nudge`, der 30-s-Heiltakt, jeder `broadcast` mit Outbox-
// Eintrag). Auf einem Handy flackert die Sichtbarkeit (hidden/visible) im Minuten-
// takt — jedes Flackern feuerte bisher einen Weckruf, was das Server-Rate-Limit
// (5/min pro Gerät auf `/push/sync-wakeup`) sofort sprengte (Dauer-429). Eine
// gedrosselte Rate hält die Weckrufe darunter; der Heiltakt (30 s) holt versäumte
// Treffen ohnehin nach, der Outbox-Eintrag wartet bis zum nächsten Treffen.
const WAKE_THROTTLE_MS = 30_000;
// 2943: client-side budget under the server pots on `/push/sync-wakeup`
// (5 per sender AND sibling, 60 per sender per minute — server.js
// SYNC_WAKEUPS_PER_SENDER). Each sibling is woken at most every
// WAKE_THROTTLE_MS (2/min, under its pair pot); the total stays well under the
// sender pot. The window carries a little slack for the clock gap between
// sending and the server's count.
const WAKE_BUDGET_PER_WINDOW = 30;
const WAKE_WINDOW_MS = 61_000;
// 3491: the heal tick's wake-ups end with the sibling's absence. A pending
// outbox woke a sibling every WAKE_THROTTLE_MS without end: the Windows app of
// #89 knocked its Android sibling (#87) every 30 s for 35 min, each wake-up a
// 45-s thaw that never brought the line up — the entry was only taken when the
// phone was opened by hand. Now each heal wake-up at a sibling not reached
// since doubles the pause (30 s, 1 min, 2 min … up to HEAL_WAKE_MAX_GAP_MS),
// and after HEAL_WAKES_PER_ABSENCE it stops. A meeting (`onPeerReachable`)
// starts the count over; the app's own causes (foreground, online, a new
// change) still wake as before.
const HEAL_WAKES_PER_ABSENCE = 10;
const HEAL_WAKE_MAX_GAP_MS = 30 * 60_000;

// ── Event-Typen ──────────────────────────────────────────────────────────────

import type { TombstoneBundle } from "@/app/lib/device-sync-tombstones";
import { clampFutureTimestamps } from "@/app/lib/device-sync-clock";
import { beginRestoreChoice, isRestoreFetchPending, isRestoreQuestionOpen, type RestoreFilter } from "@/app/lib/restore-choice";
import { writeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";

/**
 * „Was kam seit X?"-Antwort der Sync-Engine (sync-engine.ts): Voll-Stand oder
 * Delta. `pots` trägt pro Topf die zu übernehmenden Einträge, `removes` (nur
 * Delta) entfernte IDs samt Lösch-Zeitpunkt, `tombstones` die Lösch-Notizen.
 * `maxSeq` ist der Historien-Stand des Antwortenden — der Frager merkt ihn sich
 * als „bis hierhin habe ich von diesem Gerät alles". `origin` = GERÄTE-NAME des
 * Antwortenden (menschen-lesbare Herkunft in der Änderungs-Historie).
 */
export interface SyncStateEvent {
  type: 'sync_state';
  full: boolean;
  maxSeq: number;
  pots: Record<string, unknown[]>;
  /**
   * 1708z: je Topf und Eintrag, wann er zuletzt geändert wurde (Epoch ms) — aus
   * der Änderungs-Historie des Absenders, nie aus einem Feld des Topfs. Daran
   * fragt die Wahl beim Neuverbinden „ist das neu?". Fehlt bei Absendern auf
   * altem Stand; dann hält die Wahl nichts zurück.
   */
  changedAt?: Record<string, Record<string, number>>;
  removes?: Record<string, { id: string; at: number }[]>;
  tombstones?: TombstoneBundle;
  origin?: string;
  /**
   * 2780: the stamp of the fetch this answers (`restore.ask` of the request);
   * `null` = the request carried none. Missing from senders on an older state.
   */
  answers?: string | null;
  ts: string;
}

/**
 * 869: Was ein Gerät im Erst-Abgleich anzubieten hat — je Topf nur die MENGE
 * (Anzahl, ungefähre Bytes, Zeitspanne), keine Inhalte. Grundlage der
 * Neuverbinden-Abfrage: „welche Geräte, welche Daten, wie viel".
 */
export interface RestoreOfferEvent {
  type: 'restore_offer';
  /** Menschen-lesbarer Geräte-Name des Anbieters. */
  device: string;
  pots: Record<string, { n: number; bytes: number; oldest?: string; newest?: string }>;
  ts: string;
}

export type DeviceSyncEvent =
  // ── Daten-Verteiler (sync-engine.ts): DIE drei generischen Ereignisse ──────
  // Eine einzelne Änderung eines Topfs. `origin` = GERÄTE-NAME des Schreibers
  // (Änderungs-Historie), `vol` = nur live senden (nicht in die Outbox).
  // `at` (1708z): wann die Änderung ursprünglich gemacht wurde, aus der Historie
  // des Absenders — nie ein Feld des Topfs. Fehlt bei Absendern auf altem Stand.
  | { type: 'sync_change'; pot: string; op: 'upsert' | 'remove'; id: string; item?: unknown; updatedAt: string; at?: number; origin?: string; vol?: boolean; ts: string }
  // „Was kam seit Sequenz X?" — null = noch nie abgeglichen → Voll-Stand.
  // `restore` (869): die Wahl des Nutzers beim Neuverbinden — der Antwortende
  // lässt abgewählte Gruppen und zu alte Einträge gleich weg.
  | { type: 'sync_state_request'; since: number | null; restore?: RestoreFilter; ts: string }
  | SyncStateEvent
  // 869: „was hast du anzubieten?" (Mengen, keine Inhalte) + die Antwort darauf.
  | { type: 'restore_offer_request'; ts: string }
  | RestoreOfferEvent
  // ── Reine Live-Signale (keine Daten-Spiegelung — bleiben eigene Ereignisse) ─
  // Wolke: Speicher-Modus-Geräte ziehen eine frisch hochgeladene Datei nach und
  // cachen sie lokal; Mirror-Geräte ignorieren das Signal.
  | {
      type: 'cloud_file_added';
      fileId: string;
      folderId: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      ts: string;
    }
  // Wolke: Datei gelöscht → andere Geräte räumen ihren lokalen Cache mit weg.
  | { type: 'cloud_file_removed'; fileId: string; ts: string }
  // Cloud-Backup-Manifest (486t) — „was ist neu?" läuft P2P statt über einen
  // Server-Index. Reine Live-Koordination (Pfade + Zeitstempel, keine Bytes).
  | { type: 'backup_manifest_request'; since: string | null; ts: string }
  | { type: 'backup_manifest'; entries: BackupManifestEntry[]; ts: string }
  // Anruf-Klingel-Koordination (506) — nimmt/lehnt EIN Gerät ab, beenden die
  // Schwester-Geräte den Ring sofort. Best-effort, flüchtig.
  | { type: 'call_handled'; callerDeviceId: string; ts: string }
  // Wolke auf dem eigenen PC: Handy/Browser lässt den PC, der den Wolke-Ordner
  // hält, eine Datei schreiben/lesen/löschen. Die Stücke reisen als flüchtige
  // Live-Ereignisse über diesen Kanal — Drahtformat + Ablauf in
  // `desktop-cloud-relay.ts`, hier bewusst nur als undurchsichtige Nutzlast (der
  // Transport soll die Frames nicht kennen müssen).
  | { type: 'desktop_cloud_relay'; payload: unknown; ts: string }
  // 3301 (F3): an own identity comes onto another own device — request from
  // the device that lacks it, grant (sealed) from one that carries it. Wire
  // format and flow in `identities/identity-join.ts`.
  | { type: 'identity_join'; payload: unknown; ts: string }
  // 3301 (H2b): the devices of an own identity agree on its account key —
  // public hello with the cert, the key itself only sealed to a device that
  // carries the identity. Wire format in `identities/identity-account-key.ts`.
  | { type: 'identity_account'; payload: unknown; ts: string };

/**
 * Ein Eintrag der P2P-„was ist neu?"-Antwort (Aufgabe 486t): ein Backup-Paket, das
 * das antwortende Gerät in die eigene Cloud gelegt hat. Trägt NUR den Pfad und die
 * Metadaten zum Auffinden — KEINE Bytes (die holt der Frager client-direkt). Spiegelt
 * `BackupObjectMeta` aus `cloud-backup-engine.ts`, hier ohne Engine-Import.
 */
export interface BackupManifestEntry {
  storageKey: string;
  category: string;
  deviceId: string;
  updatedAt: string;
  sizeBytes: number;
}

interface WireEnvelope {
  id: string;
  sender: string;
  iv: string;          // base64
  ciphertext: string;  // base64
  /**
   * 483g: Ack-ID einer persistenten Outbox-Änderung. Ist sie gesetzt, quittiert
   * der Empfänger den Empfang mit `{ _dsack: ob }`, woraufhin der Sender den
   * Eintrag aus seiner Outbox löscht. Snapshots/Anfragen tragen sie NICHT.
   */
  ob?: string;
}

/**
 * 483g: Inhaltslose Empfangs-Bestätigung. Trägt NUR die opake Outbox-Ack-ID
 * (eine UUID, kein Inhalt) — der Sender ordnet sie seinem Outbox-Eintrag zu und
 * löscht ihn. `sender` dient nur dazu, das eigene Echo zu ignorieren.
 *
 * 2943: This clear form is still SENT for envelopes of older senders (they
 * carry no `_bind` and only understand this form), but never honoured on
 * receipt any more — anyone on the line could forge it and delete outbox
 * entries that were never delivered. Receipts that count are {@link WireAckSealed}.
 */
interface WireAck {
  _dsack: string;
  sender: string;
}

/**
 * 2943: Sealed receipt — `{ ob, from, to }` under the sync key (AES-GCM). Only
 * a holder of the key can make it, and it names the receiving device, so it
 * cannot be replayed towards another sibling.
 */
interface WireAckSealed {
  _dsack2: 1;
  sender: string;
  iv: string;
  ciphertext: string;
}

export const KNOWN_DEVICES_KEY = localKey("aregoland_device_sync_known_devices", {
  stays: "cache",
  why: "Eigene Geräte aus der Konto-Registry; füllt sich beim nächsten Registry-Abgleich neu.",
});

/**
 * Synchroner Blick auf die aus der Registry geseedeten EIGENEN Geräte (ohne dieses).
 * Für Stellen, die ohne laufende Sync-Instanz wissen müssen, welche deviceIds
 * zum eigenen Konto gehören — z.B. die Rollen-Entscheidung beim Löschen einer
 * geteilten Aufgabe (`dispatchInviteRemovalMessages` in tasks.ts). Best-effort:
 * frisch gekoppelte Geräte tauchen erst nach dem nächsten Registry-Seed auf.
 */
/** 3510z: fires when one of my own devices comes or goes (device-sync mesh). */
export const OWN_DEVICES_PRESENT_EVENT = "aregoland-own-devices-present";

export function loadOwnLinkedDeviceIds(): string[] {
  try {
    const arr = JSON.parse(readLocal(KNOWN_DEVICES_KEY) ?? "[]");
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// ── Replay memory (2943 J MED 3) ─────────────────────────────────────────────
//
// Which envelope ids were already opened, kept across a restart. In memory only,
// a resend (or a replay by someone on the line) of an envelope that arrived
// before the restart was handed to the handlers a second time. Bounded by count
// (the outbox has no age limit, so neither has this); the oldest entries go
// first. Written with a short delay, so a burst of envelopes costs one write —
// and the handlers' own writes land before the id counts as handled.

/** One opened envelope: the `ob` it was bound to, the receipt form, when. */
interface SeenEntry { ob: string | null; sealed: boolean; at: number }

const SEEN_PERSIST_LIMIT = 2000;
const SEEN_PERSIST_DELAY_MS = 1_500;
const SEEN_KEY = localKey("aregoland_device_sync_seen", {
  stays: "device",
  why: "Ids of sync envelopes this device already opened (replay guard); a sibling never needs them.",
});

/** Stored form: `[id, ob, sealed, at]`; `ob` "=" means "same as id", "" means none. */
type SeenRow = [string, string, 0 | 1, number];

function loadSeenMemory(): Map<string, SeenEntry> {
  const out = new Map<string, SeenEntry>();
  try {
    const rows = JSON.parse(readLocal(SEEN_KEY) ?? "[]") as unknown;
    if (!Array.isArray(rows)) return out;
    for (const r of rows) {
      if (!Array.isArray(r) || typeof r[0] !== "string" || typeof r[1] !== "string") continue;
      const ob = r[1] === "=" ? r[0] : r[1] === "" ? null : r[1];
      out.set(r[0], { ob, sealed: r[2] === 1, at: typeof r[3] === "number" ? r[3] : 0 });
    }
  } catch { /* unreadable → start empty (the old, memory-only behaviour) */ }
  while (out.size > SEEN_PERSIST_LIMIT) {
    const oldest = out.keys().next().value;
    if (oldest === undefined) break;
    out.delete(oldest);
  }
  return out;
}

function saveSeenMemory(seen: Map<string, SeenEntry>): void {
  const rows: SeenRow[] = [];
  for (const [id, e] of seen) {
    rows.push([id, e.ob === null ? "" : e.ob === id ? "=" : e.ob, e.sealed ? 1 : 0, e.at]);
  }
  writeLocal(SEEN_KEY, JSON.stringify(rows));
}

// ── Peers that send sealed receipts (2943 J MED 3, mixed versions) ───────────
//
// A device from before 2943 answers with the clear `{ _dsack }` only. Ignoring
// it outright left that device's receipts unanswered for good: the outbox never
// emptied and resent everything at every meeting. So a clear receipt is still
// honoured — but only from a peer that has NEVER shown it speaks the new form
// (a sealed receipt or a bound envelope). Once it has, it is remembered here
// for good, and from then on only a sealed receipt from it counts: a forged
// clear receipt cannot downgrade an updated peer.

const SEALED_PEERS_KEY = localKey("aregoland_device_sync_sealed_peers", {
  stays: "device",
  why: "Own sibling devices known to send sealed sync receipts (downgrade guard).",
});
const SEALED_PEERS_LIMIT = 64;

function loadSealedPeers(): Set<string> {
  try {
    const arr = JSON.parse(readLocal(SEALED_PEERS_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

// ── Abgleich-Ausfall (662p): Erkennung + persistenter Marker ─────────────────

/** Ein erwiesener Abgleich-Ausfall zu einem Geschwister-Gerät. */
export interface SyncDecryptFailure {
  /** Wann der Ausfall zuerst erwiesen war (ISO). */
  since: string;
  /** Letzter beobachteter unlesbarer Umschlag (ISO). */
  lastAt: string;
}

/**
 * App-weites Signal: der Abgleich-Ausfall-Zustand hat sich geändert (Ausfall
 * erkannt oder geheilt). UI-Stellen hören darauf und lesen den Stand neu über
 * `loadSyncDecryptFailure()`.
 */
export const DEVICE_SYNC_BROKEN_EVENT = "aregoland-device-sync-broken-changed";

type SyncBrokenMap = Record<string, SyncDecryptFailure>;

function loadSyncBrokenMap(): SyncBrokenMap {
  try {
    const parsed = JSON.parse(readLocal(SYNC_BROKEN_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SyncBrokenMap = {};
    for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
      const e = v as Partial<SyncDecryptFailure> | null;
      if (e && typeof e.since === "string" && typeof e.lastAt === "string") {
        out[id] = { since: e.since, lastAt: e.lastAt };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveSyncBrokenMap(map: SyncBrokenMap): void {
  try {
    if (Object.keys(map).length === 0) dropLocal(SYNC_BROKEN_KEY);
    else writeLocal(SYNC_BROKEN_KEY, JSON.stringify(map));
  } catch { /* Quota — Erkennung läuft in der nächsten Sitzung erneut auf */ }
  try { window.dispatchEvent(new CustomEvent(DEVICE_SYNC_BROKEN_EVENT)); } catch { /* SSR/Test */ }
}

/**
 * Aggregierter Blick für die UI: liegt (mindestens) ein erwiesener
 * Abgleich-Ausfall vor? Liefert den ältesten Beginn und den jüngsten
 * beobachteten Fehl-Umschlag über alle betroffenen Geschwister-Geräte.
 */
export function loadSyncDecryptFailure(): SyncDecryptFailure | null {
  const entries = Object.values(loadSyncBrokenMap());
  if (!entries.length) return null;
  let since = entries[0].since;
  let lastAt = entries[0].lastAt;
  for (const e of entries) {
    if (e.since < since) since = e.since;
    if (e.lastAt > lastAt) lastAt = e.lastAt;
  }
  return { since, lastAt };
}

/**
 * Ausfall-Marker vollständig löschen — nach der Neukopplung
 * (RelinkThisDeviceCard übernimmt ein frisches Konto-Geheimnis): die alte
 * Beweislage ist mit dem neuen Schlüssel wertlos. Läuft der Ausfall danach
 * weiter (immer noch falsches Geheimnis), läuft die Erkennung neu auf.
 */
export function clearSyncDecryptFailure(): void {
  // Auch die In-Memory-Fehl-Zähler verwerfen — sonst würde im Alt-Key-Fenster
  // zwischen Geheimnis-Übernahme und Reload schon EIN weiterer unlesbarer Frame
  // den Marker sofort re-persistieren (Zähler stand ja bereits über der Schwelle).
  singleton?.resetDecryptFailureCounters();
  saveSyncBrokenMap({});
}

/** Toast höchstens einmal pro Sitzung — die Dauer-Warnung trägt die Geräte-Seite. */
let brokenToastShown = false;

function maybeShowSyncBrokenToast(): void {
  if (brokenToastShown) return;
  brokenToastShown = true;
  showAppToast({
    text: i18n.t("settings.deviceSyncBrokenToast"),
    type: "warning",
    durationMs: 12_000,
    onClick: () => {
      try { window.dispatchEvent(new CustomEvent("aregoland-open-device-settings")); } catch { /* noop */ }
    },
  });
}

// ── HKDF-Material ────────────────────────────────────────────────────────────

/**
 * 662: Zwei getrennte Eingänge. Die Channel-ID (reiner Treffpunkt, server-sichtbar
 * beim Signaling) kommt weiter aus dem eudi_hash — so finden sich die Geräte eines
 * Kontos unverändert. Der VERSCHLÜSSELUNGS-Schlüssel kommt ausschließlich aus dem
 * Konto-Geheimnis (account-secret.ts), das der Server nie sieht. Ein Gerät ohne
 * das richtige Geheimnis (z.B. per Hash-Recovery statt Kopplung beigetreten) trifft
 * die anderen zwar auf dem Kanal, kann aber nichts entschlüsseln — gewollt.
 *
 * 2943 (J, "mesh key not rotated") — by design, no separate epoch: the key has
 * no state of its own, it is HKDF(account secret) and is derived anew on every
 * start. The account secret rotates on every device removal
 * (`account-secret-rotation.ts`, 685), and the rotation restarts device sync
 * (`restartDeviceSync` there), so the key follows the secret's version. The old
 * key stays readable only for the bounded grace period (`prevKey`,
 * `getPrevAccountSecret`), never for sending. What does NOT rotate is the
 * `channelId` (pair-room names) — a meeting point, not a secret (card 4.49).
 */
async function deriveSyncMaterial(eudiHash: string, accountSecret: string): Promise<{ channelId: string; key: CryptoKey }> {
  const enc = new TextEncoder();
  const channelBase = await crypto.subtle.importKey(
    'raw', enc.encode(eudiHash), 'HKDF', false, ['deriveBits']
  );
  const channelBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_CHANNEL), info: enc.encode(HKDF_INFO_VERSION) },
    channelBase, 256
  );
  const keyBase = await crypto.subtle.importKey(
    'raw', enc.encode(accountSecret), 'HKDF', false, ['deriveBits']
  );
  const keyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_KEY), info: enc.encode(HKDF_INFO_VERSION) },
    keyBase, 256
  );
  const channelId = base64UrlNoPad(new Uint8Array(channelBits)).slice(0, 32);
  const key = await crypto.subtle.importKey('raw', keyBits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { channelId, key };
}

function base64UrlNoPad(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ── Verschlüsselung pro Event ────────────────────────────────────────────────

async function encryptEvent(key: CryptoKey, event: DeviceSyncEvent): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(event));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(cipher)) };
}

async function decryptEvent(key: CryptoKey, ivB64: string, ctB64: string): Promise<DeviceSyncEvent | null> {
  try {
    const iv = base64ToBytes(ivB64);
    const ct = base64ToBytes(ctB64);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ct as BufferSource);
    return JSON.parse(new TextDecoder().decode(plain)) as DeviceSyncEvent;
  } catch {
    return null;
  }
}

/**
 * 2943: Binding of the clear envelope fields into the ciphertext. Sent inside
 * the sealed event as `_bind`; the receiver checks it against the clear `id`,
 * `sender` and `ob` before it acks or hands the event on. Without it a relay
 * could move a valid ciphertext under another `ob` and so get a foreign outbox
 * entry acked. Envelopes of older senders carry no `_bind` and stay readable.
 */
interface EnvelopeBinding { id: string; sender: string; ob: string | null }

/** 2943: content of a sealed receipt — which entry, from whom, to whom. */
interface AckBody { ob: string; from: string; to: string }

async function sealAck(key: CryptoKey, body: AckBody): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify({ _ack: body }));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(cipher)) };
}

async function openAck(key: CryptoKey, ivB64: string, ctB64: string): Promise<AckBody | null> {
  const opened = (await decryptEvent(key, ivB64, ctB64)) as unknown as { _ack?: Partial<AckBody> } | null;
  const b = opened?._ack;
  if (!b || typeof b.ob !== 'string' || typeof b.from !== 'string' || typeof b.to !== 'string') return null;
  return { ob: b.ob, from: b.from, to: b.to };
}

// ── Manager ──────────────────────────────────────────────────────────────────

export type EventHandler = (event: DeviceSyncEvent, fromDeviceId: string) => void;

/** Ist das Event ein VOLLER Zustands-Stand (Antwort der Engine auf „seit nie")? */
export function isSnapshotEvent(event: DeviceSyncEvent): boolean { // test seam (2943l)
  return event.type === "sync_state" && event.full === true;
}

/**
 * Baut die „was kam seit X?"-Anfrage für einen konkreten Peer. Wird von der
 * Sync-Engine injiziert (sie kennt den Pro-Peer-Merker); ohne Engine fällt der
 * Transport auf „seit nie" (Voll-Stand) zurück. Injektion statt Import, um den
 * Zyklus device-sync ↔ sync-engine zu vermeiden (Muster nestEmitGate).
 *
 * 869: Gibt der Bauer `null` zurück, wird GAR NICHT gefragt — so hält die
 * Neuverbinden-Abfrage den Bestand zurück, bis der Nutzer gewählt hat.
 * `forceFull` erzwingt „seit nie" (Erst-Abgleich eines frisch gekoppelten
 * Geräts), lässt aber Filter und Sperre der Engine unangetastet.
 */
type StateRequestBuilder = (peerId: string, forceFull: boolean) => DeviceSyncEvent | null;
let stateRequestBuilder: StateRequestBuilder | null = null;

export function setStateRequestBuilder(builder: StateRequestBuilder): void {
  stateRequestBuilder = builder;
}

function buildStateRequest(peerId: string, forceFull = false): DeviceSyncEvent | null {
  if (stateRequestBuilder) {
    try { return stateRequestBuilder(peerId, forceFull); } catch { /* Fallback unten */ }
  }
  // Ohne Engine gilt die Sperre trotzdem — sonst zöge ein frisch gekoppeltes
  // Gerät den Bestand an der Abfrage vorbei.
  if (isRestoreQuestionOpen()) return null;
  return { type: "sync_state_request", since: null, ts: new Date().toISOString() };
}

class DeviceSyncManager {
  /** 577l: direkter Gerät-zu-Gerät-Transport (WebRTC-Mesh). Ersetzt den früheren
   *  Server-WS-Relay als Standard-Pfad. */
  private mesh: DeviceSyncMesh | null = null;
  private channelId: string | null = null;
  private key: CryptoKey | null = null;
  /** 685: Lese-Gnadenfrist nach einer Konto-Geheimnis-Rotation — Umschläge von
   *  Geschwistern, die noch mit dem Vorgänger-Geheimnis senden, bleiben lesbar.
   *  Wird NIE zum Senden benutzt. */
  private prevKey: CryptoKey | null = null;
  private eudiHash: string | null = null;
  private ownDeviceId: string | null = null;
  private handlers: Set<EventHandler> = new Set();
  /**
   * 2943: opened envelope ids → the `ob` each was bound to and its receipt
   * form. Persisted (bounded, {@link SEEN_KEY}), so a replay after a restart is
   * dropped too. Loaded on first use.
   */
  private seenMemory: Map<string, SeenEntry> | null = null;
  private seenSaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** 2943: peers known to send sealed receipts (persisted, {@link SEALED_PEERS_KEY}). */
  private sealedPeers: Set<string> | null = null;
  /**
   * 2943 (J LOW 4): per peer, outbox ids sent to it just now (id → time). The
   * outbox drain on a fresh meeting skips them — the live broadcast a moment
   * ago already carried them.
   */
  private recentlySent: Map<string, Map<string, number>> = new Map();
  private stopped = true;
  /** 577l: Snapshot-Anfrage pro Peer drosseln (war früher global beim WS-Join). */
  private snapshotReqAt: Map<string, number> = new Map();
  /** 869: Angebots-Anfrage (Neuverbinden-Abfrage) pro Peer drosseln. */
  private restoreOfferReqAt: Map<string, number> = new Map();
  private identity: UserIdentity | null = null;
  private knownDevices: Set<string> = new Set();
  private lifecycleWired = false;
  /** 577l: letzter Abruf der Geräte-Liste aus der EUDI-Registry (gedrosselt). */
  private lastSeedAt = 0;
  /** 2943: last wake-up per sibling (each at most once per WAKE_THROTTLE_MS). */
  private wakeAtByTarget: Map<string, number> = new Map();
  /** 3491: heal-tick wake-ups per sibling since it was last reached. */
  private healWakes: Map<string, number> = new Map();
  /** 2943: send times of the wake-ups inside the current server window. */
  private wakeSentAt: number[] = [];
  /** 2943: one pending timer for siblings that did not fit into the window. */
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  /** 607g (Befund 2+3): zeitgesteuerter Selbst-Heil-Takt (Mesh wach + Erst-Abgleich). */
  private healTimer: ReturnType<typeof setInterval> | null = null;
  /** 607g (Befund 2): true, bis dieses frisch gekoppelte Gerät den Erst-Schnappschuss hat. */
  private needsInitialSnapshot = false;
  /** 607g (Befund 1): Sicherheitsnetz-Retry für start(), falls der Anker noch nicht da war. */
  private startRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private startRetryCount = 0;
  /** 1840: laufender Start — ein zweiter Aufruf wartet auf denselben. */
  private starting: Promise<void> | null = null;
  /** 2943cj: last heal-tick retry of a pending way-back fetch. */
  private fetchRetryAt = 0;
  /** 2943: bumped by stop(); a start that sees a different value after an await gives up. */
  private runGen = 0;
  /** 2943: envelope ids whose decryption is running (a resend must not be decrypted twice). */
  private inflight: Set<string> = new Set();
  /** 607g (Befund 2): drossel-freie Erst-Schnappschuss-Anfragen seit dem letzten frischen Treffen. */
  private initialSnapshotAsks = 0;
  /** 662p: Entschlüssel-Fehlversuche in Folge pro Absender (Erfolg setzt zurück). */
  private decryptFailCounts: Map<string, number> = new Map();
  /** 662p: letztes `lastAt`-Fortschreiben pro schon persistiertem Ausfall (gedrosselt). */
  private brokenTouchAt: Map<string, number> = new Map();
  /**
   * 486a: Beobachter, die bei JEDEM `broadcast()` synchron (vor dem ersten
   * await) benachrichtigt werden — ein „etwas hat sich geändert"-Signal für
   * Schichten über dem Transport (z.B. den Nest-Abgleich-Speicher).
   */
  private broadcastObservers: Set<(event: DeviceSyncEvent) => void> = new Set();
  /**
   * 577a (Nest): zentraler Sende-Filter. Gibt er für ein Ereignis `true`
   * zurück, bleibt das Event LOKAL — es wird nicht auf den Kanal gegeben und
   * nicht in die Outbox gelegt (die Beobachter laufen aber, also wirkt es lokal).
   * Die Nest-Schicht setzt ihn (`only-this` hält Menschen/Alltag lokal). Per
   * Injektion gesetzt, um einen Import-Zyklus device-sync ↔ nest zu vermeiden.
   * Bekommt das GANZE Ereignis (entscheidet bei `sync_change` nach dem Topf).
   */
  private nestEmitGate: ((event: DeviceSyncEvent) => boolean) | null = null;
  private readonly onResume = () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    this.nudge();
  };
  private readonly onOnline = () => this.nudge();
  private readonly onSwMessage = (ev: MessageEvent) => {
    if (ev?.data && typeof ev.data === "object" && (ev.data as any).type === "push-device-sync") {
      this.nudge({ wakeBack: false });
    }
  };
  /**
   * 1840: Neuer Sitzungs-Token → die Geräte-Liste SOFORT neu holen, ungedrosselt.
   *
   * Der Server gibt `/identity/list` nur einem ausgewiesenen Aufrufer heraus, und
   * ausgewiesen ist die App erst nach dem WS-Handshake. Der Start fragt aber schon
   * davor — auf einem frisch gekoppelten Gerät sogar mit dem Token der Kennung von
   * VOR der Kopplung, die gar nicht unter dem Anker steht (403). Die Antwort taugt
   * dann nicht (`unanswered`), und das Gerät kennt kein einziges Geschwister: es
   * wählt niemanden an, und die anderen erreichen es nicht, weil ein Paar-Raum
   * beide Seiten braucht. Bis hierhin holte erst die 60-s-Drossel des Heiltakts
   * die Liste nach. Der Token kommt einmal je Anmeldung, das Nachfragen kostet
   * also nichts.
   */
  private readonly onSessionToken = () => this.refreshOwnDevices();
  private readonly onNativeWakeup = (ev: Event) => {
    const detail = (ev as CustomEvent<{ kind?: string }>).detail;
    if (detail?.kind === "sync" || detail?.kind === "seen") this.nudge({ wakeBack: false });
  };

  /** Startet Sync wenn EUDI-Hash + Identität verfügbar sind. Idempotent. */
  start(): Promise<void> {
    // 1840: Seit der Anker auch in der laufenden App den Start auslöst, können
    // zwei Aufrufe sich überholen. Zwischen der Prüfung auf `stopped` und dem
    // Umlegen liegt ein `await` — ohne diese Klammer bauten beide ein Mesh auf.
    if (!this.starting) {
      // 2943cj: stop() drops the handle, so a start right after a stop runs anew
      // instead of joining the old run that gives up on the bumped generation.
      const run: Promise<void> = this.startOnce().finally(() => {
        if (this.starting === run) this.starting = null;
      });
      this.starting = run;
    }
    return this.starting;
  }

  private async startOnce(): Promise<void> {
    if (!this.stopped) return;
    const eudi = getEudiHash();
    const identity = loadIdentity();
    if (!eudi || !identity) {
      // 607g (Befund 1, eudi_hash-Race): Der Konto-Anker ist evtl. noch nicht
      // persistiert (Boot-Kette minimal vor dem Pairing-Reload-Write). NICHT
      // dauerhaft aufgeben — im Kopplungsfall (Marker gesetzt) kurz nachfassen,
      // sobald Anker + Identität da sind. Normale unverifizierte Einzelkonten
      // (kein Marker) haben berechtigt keinen Anker → kein Polling.
      this.armStartRetry();
      return;
    }
    this.clearStartRetry();
    const gen = this.runGen;

    this.eudiHash = eudi;
    this.identity = identity;
    this.ownDeviceId = identity.deviceId;
    // 607g (Befund 2): Erst-Abgleich-Marker aus dem Pairing-Flow übernehmen.
    try { this.needsInitialSnapshot = readLocal(NEEDS_INITIAL_SNAPSHOT_KEY) === "1"; }
    catch { this.needsInitialSnapshot = false; }
    this.loadKnownDevices();
    // 662: Der Verschlüsselungs-Schlüssel kommt aus dem Konto-Geheimnis, nicht mehr
    // aus dem server-bekannten eudi_hash. Existiert noch keines (erstes Gerät bzw.
    // Bestandsgerät nach dem Update), wird es hier erzeugt; ein gekoppeltes Gerät
    // hat es vor dem Reload aus dem Kopplungs-Umschlag übernommen (device-pairing.ts).
    const secret = ensureAccountSecret();
    const { channelId, key } = await deriveSyncMaterial(eudi, secret);
    this.channelId = channelId;
    this.key = key;
    // 685: Nach einer Rotation bleibt der Vorgänger-Schlüssel als reine
    // LESE-Gnadenfrist — noch nicht rotierte Geschwister senden übergangsweise
    // weiter mit ihm.
    this.prevKey = null;
    const prevSecret = getPrevAccountSecret();
    if (prevSecret && prevSecret !== secret) {
      try { this.prevKey = (await deriveSyncMaterial(eudi, prevSecret)).key; } catch { this.prevKey = null; }
    }
    // 2943: stop() came while the keys were derived — stay stopped.
    if (gen !== this.runGen) return;
    this.stopped = false;
    // 577l: WebRTC-Mesh aufsetzen — direkter Transport zu den eigenen Geräten.
    this.mesh = new DeviceSyncMesh({
      onFrame: (raw, fromPeer) => { void this.handleIncomingFrame(raw, fromPeer); },
      onPeerReachable: (peerId) => this.onPeerReachable(peerId),
      // 3510z: which own devices are there decides which one acts for a house.
      onPresenceChange: () => {
        try { window.dispatchEvent(new CustomEvent(OWN_DEVICES_PRESENT_EVENT)); } catch { /* SSR/tests */ }
      },
    });
    this.mesh.start(channelId, this.ownDeviceId);
    this.wireLifecycle();
    // 607g (Befund 2+3): zeitgesteuerter Selbst-Heil-Takt — hält das Mesh wach und
    // holt den Erst-Schnappschuss nach, auch ohne Vordergrund/Online-Ereignis.
    if (this.healTimer) clearInterval(this.healTimer);
    this.healTimer = setInterval(() => this.periodicHeal(), PERIODIC_HEAL_MS);
    // Schon bekannte Geräte sofort anwählen; dann die Liste aus der EUDI-Registry
    // nachziehen (483g) und alle eigenen Geräte wecken, damit sie sich treffen.
    this.syncMeshPeers();
    void this.seedKnownDevices().then(() => this.wakeOwnDevices());
    this.wakeOwnDevices();
    // 662p: Besteht ein persistierter Abgleich-Ausfall aus früheren Sitzungen,
    // einmal pro Sitzung daran erinnern — kein stiller Dauer-Ausfall.
    if (loadSyncDecryptFailure()) maybeShowSyncBrokenToast();
  }

  /** 3510z: my own devices that are there right now (mesh presence), without this one. */
  presentOwnDeviceIds(): string[] {
    return this.mesh?.presentPeerIds() ?? [];
  }

  /** 577l: das Mesh auf den aktuellen Stand der bekannten eigenen Geräte bringen. */
  private syncMeshPeers(): void {
    if (!this.mesh) return;
    void this.mesh.setPeers([...this.knownDevices]);
  }

  /**
   * 577l: Ein Peer ist frisch erreichbar (direkter Kanal offen ODER Notweg) → ihm
   * das in der Outbox Wartende nachreichen und einen Snapshot von ihm anfordern
   * (Backfill nach Offline-Phase / Erstgerät-Init), wie früher beim WS-Join.
   */
  private onPeerReachable(peerId: string): void {
    recordContact(); // 574f Schalter 2: gültiger Server-Kontakt steht (Signaling lief)
    // 941: eigenes Zweitgerät live gesehen — rein lokal vermerken für „zuletzt
    // gesehen" in den Geräte-Listen (kein Online-Verlauf auf dem Server).
    markDeviceSeen(peerId);
    this.healWakes.delete(peerId); // 3491: a meeting starts the heal count over
    // 685: Steht für dieses Gerät noch eine Konto-Geheimnis-Rotation aus, den
    // Handschlag VOR Outbox/Snapshot anstoßen — so wechselt der Peer auf den
    // neuen Schlüssel, bevor ihn unlesbare (neu verschlüsselte) Frames treffen.
    nudgeRotationDelivery(peerId, (pid, raw) => this.mesh?.sendTo(pid, raw));
    this.drainOutboxTo(peerId);
    this.requestSnapshotFrom(peerId);
    // 869: Steht die Neuverbinden-Abfrage noch offen, wird KEIN Bestand geholt
    // (requestSnapshotFrom liefert dann nichts) — stattdessen fragen wir dieses
    // Geschwister nach seinem Angebot (nur Mengen), damit die Abfrage zeigen
    // kann, wer was und wie viel hat.
    if (isRestoreQuestionOpen()) this.requestRestoreOfferFrom(peerId);
    // 607g (Befund 2): Ein frisches Treffen ist eine neue Chance auf den Erst-
    // Schnappschuss — Versuchs-Budget zurücksetzen und sofort (drossel-frei) fragen.
    if (this.needsInitialSnapshot) {
      this.initialSnapshotAsks = 0;
      this.requestInitialSnapshot();
    }
  }

  /**
   * 869: Angebot eines Geschwister-Geräts anfordern (pro Peer gedrosselt wie die
   * Zustands-Anfrage). Reine Mengen-Auskunft, keine Inhalte — die Antwort baut
   * die Sync-Engine.
   */
  private requestRestoreOfferFrom(peerId: string): void {
    const now = Date.now();
    const last = this.restoreOfferReqAt.get(peerId) ?? 0;
    if (now - last < RESTORE_OFFER_WINDOW_MS) return;
    this.restoreOfferReqAt.set(peerId, now);
    this.sendEventTo(peerId, { type: "restore_offer_request", ts: new Date().toISOString() });
  }

  /**
   * 869: Nach der Wahl des Nutzers sofort weitermachen, statt auf den 30-s-
   * Heiltakt zu warten — Drosseln zurücksetzen und bei jedem erreichbaren
   * Geschwister neu anfragen (jetzt MIT Filter).
   */
  resumeAfterRestoreChoice(): void {
    this.snapshotReqAt.clear();
    this.restoreOfferReqAt.clear();
    this.initialSnapshotAsks = 0;
    this.fetchRetryAt = Date.now();
    if (this.stopped || !this.mesh) return;
    // Der Erst-Abgleich fragt ohnehin ALLE erreichbaren Geräte auf einmal (und
    // bewusst „seit nie") — sonst bekäme jeder Peer zwei Anfragen.
    if (this.needsInitialSnapshot) this.requestInitialSnapshot();
    else for (const peerId of this.mesh.reachablePeerIds()) this.requestSnapshotFrom(peerId);
  }

  /** 577l: Alle offenen Outbox-Einträge gezielt an einen frisch verbundenen Peer. */
  private drainOutboxTo(peerId: string): void {
    if (!this.mesh) return;
    const items = loadDeviceSyncOutbox();
    if (!items.length) return;
    // 2943 (J LOW 4): what the live broadcast carried to this peer seconds ago
    // is not sent again (the receiver would drop it as seen — after decrypting).
    const due = items.filter((item) => !this.sentRecently(peerId, item.id));
    if (!due.length) return;
    logDiag('sync', 'outbox drain', `${due.length} offen → ${diagShortId(peerId)}`); // 564b
    for (const item of due) {
      void this.encodeEnvelope(item.event, item.id).then((raw) => {
        if (raw && this.mesh?.sendTo(peerId, raw)) this.noteSentTo(peerId, item.id);
      });
    }
  }

  /**
   * 577l: Abgleich-Stand von einem Peer anfordern (pro Peer gedrosselt).
   * Fragt „was kam seit X?" — X liefert die Sync-Engine pro Peer; nur ein
   * frisches Gerät (oder eines hinter dem Historien-Horizont) bekommt den
   * Voll-Stand statt des Deltas.
   */
  private requestSnapshotFrom(peerId: string): void {
    const now = Date.now();
    const last = this.snapshotReqAt.get(peerId) ?? 0;
    if (now - last < RECENT_SNAPSHOT_WINDOW_MS) return;
    // 869: Die Drossel erst setzen, wenn wirklich gefragt wird. Sonst brennt die
    // zurückgehaltene Anfrage (offene Neuverbinden-Abfrage) das Zeitfenster ab
    // und der Bestand käme nach der Wahl bis zu einer Minute später.
    const req = buildStateRequest(peerId);
    if (!req) return;
    this.snapshotReqAt.set(peerId, now);
    void this.encodeEnvelope(req, null).then((raw) => { if (raw) this.mesh?.sendTo(peerId, raw); });
  }

  /**
   * 607g (Befund 2+3): Zeitgesteuerter Selbst-Heil-Takt (PERIODIC_HEAL_MS). Hält
   * das Mesh ohne Lifecycle-Ereignis am Leben (tote Paar-Raum-Sockets neu
   * aufbauen, neu verknüpfte Geräte aus der Registry lernen) und holt den Erst-
   * Schnappschuss nach, solange dieses frisch gekoppelte Gerät noch keinen hat.
   * Frugal: ein Weckruf geht nur raus, wenn es etwas zu holen/zu liefern gibt.
   */
  private periodicHeal(): void {
    if (this.stopped) return;
    this.maybeReseed();        // neu verknüpfte Geräte lernen (intern 60 s gedrosselt)
    this.mesh?.nudgeAll();     // tote/eingefrorene Paar-Raum-Sockets neu aufbauen
    const havePending = loadDeviceSyncOutbox().length > 0;
    // 2943cj: the way back („Holen") asked its siblings once. An answer lost on
    // the line was never asked for again — the rows said „wird geholt" and
    // nothing came. Until an answer ends the fetch, it is asked again — at most
    // every FETCH_RETRY_MS, since each answer is a full state.
    const fetching = isRestoreFetchPending();
    if (this.needsInitialSnapshot || havePending || fetching) this.wakeOwnDevices({ heal: true });
    if (this.needsInitialSnapshot) this.requestInitialSnapshot();
    else if (fetching && this.mesh && Date.now() - this.fetchRetryAt >= FETCH_RETRY_MS) {
      this.fetchRetryAt = Date.now();
      for (const peerId of this.mesh.reachablePeerIds()) this.requestSnapshotFrom(peerId);
    }
  }

  /**
   * 607g (Befund 2): Bei JEDEM gerade erreichbaren Peer (direkt ODER Notweg) einen
   * Schnappschuss anfordern — drossel-frei, weil dieses Gerät noch GAR keine Daten
   * hat. Wird so lange wiederholt (heal-Takt), bis ein Schnappschuss ankommt und
   * den Marker löscht. Ist niemand erreichbar, passiert nichts — der nächste Takt
   * versucht es erneut (Eiserne Regel: liegt lokal, gleicht ab, sobald beide online).
   */
  private requestInitialSnapshot(): void {
    if (this.stopped || !this.mesh || !this.needsInitialSnapshot) return;
    if (this.initialSnapshotAsks >= INITIAL_SNAPSHOT_MAX_ASKS) return; // Peer „erreichbar", antwortet aber nie
    const reachable = this.mesh.reachablePeerIds();
    if (!reachable.length) return; // niemand da → Budget unangetastet, nächster Takt erneut
    // 869: Erst-Abgleich bewusst „seit nie" → Voll-Stand. Der Bau läuft aber
    // über die Engine, damit die Neuverbinden-Abfrage greift: solange die Frage
    // offen ist, kommt `null` zurück (nichts holen), danach trägt die Anfrage
    // den Filter des Nutzers.
    const req = buildStateRequest(reachable[0], true);
    if (!req) {
      // Frage noch offen → stattdessen die Angebote einsammeln.
      for (const peerId of reachable) this.requestRestoreOfferFrom(peerId);
      return;
    }
    this.initialSnapshotAsks++;
    void this.encodeEnvelope(req, null).then((raw) => {
      if (!raw) return;
      for (const peerId of reachable) this.mesh?.sendTo(peerId, raw);
    });
  }

  /**
   * 607g (Befund 2): Ein Schnappschuss ist eingetroffen → der Erst-Abgleich ist
   * erledigt, den Nachhol-Marker löschen (kein weiteres Nachfordern nötig).
   */
  private markInitialSnapshotReceived(): void {
    if (!this.needsInitialSnapshot) return;
    this.needsInitialSnapshot = false;
    dropLocal(NEEDS_INITIAL_SNAPSHOT_KEY);
    logDiag('sync', 'initial snapshot received (Erstabgleich erledigt)'); // 564b
  }

  /**
   * 607g (Befund 1, eudi_hash-Race): start() erneut versuchen, falls der Konto-
   * Anker beim Boot-Versuch noch nicht persistiert war. NUR im Kopplungsfall
   * (Erst-Abgleich-Marker gesetzt) und bounded — danach übernehmen die Lifecycle-
   * Ereignisse (nudge) das Nachstarten.
   */
  private armStartRetry(): void {
    let isPairing = false;
    try { isPairing = readLocal(NEEDS_INITIAL_SNAPSHOT_KEY) === "1"; } catch { isPairing = false; }
    if (!isPairing) return;
    if (this.startRetryTimer || this.startRetryCount >= START_RETRY_MAX) return;
    this.startRetryCount++;
    this.startRetryTimer = setTimeout(() => {
      this.startRetryTimer = null;
      if (this.stopped) void this.start();
    }, START_RETRY_MS);
  }

  private clearStartRetry(): void {
    if (this.startRetryTimer) { clearTimeout(this.startRetryTimer); this.startRetryTimer = null; }
    this.startRetryCount = 0;
  }

  /**
   * 483g: Bekannte-Geräte-Liste aus der EUDI-Geräte-Registry (`/identity/list`)
   * vorbefüllen. Bricht das Henne-Ei-Problem des P2P-Lernens: Ein Gerät kann ein
   * anderes wecken, BEVOR sie sich je auf dem Kanal getroffen haben (genau Aras'
   * Fall — die Geräte trafen sich nie gleichzeitig). GETRENNTE Geräte
   * (`isSeparated`, eigener Profil-Cluster) werden übersprungen — sie syncen
   * bewusst nicht mit. Best-effort; ohne Netz greift weiter das P2P-Lernen.
   *
   * Cluster-relativ (683a): Peers = Geräte des EIGENEN Profil-Clusters
   * (readOwnClusterDevices) — ein abgespaltenes Profil wählt so nie die
   * Haupt-Cluster-Geräte an (kein nutzloser Weckruf-/Signaling-Verkehr) und
   * dampft dabei alte Haupt-Cluster-Einträge aus der Zeit vor der Abspaltung
   * aus knownDevices ein.
   *
   * 1131a: Als MASSSTAB zählt die Antwort nur, wenn das eigene Gerät darin steht
   * (`self === "listed"`). Fehlt es, handelt die Antwort nicht (mehr) von diesem
   * Gerät — dann bleibt die Peer-Liste stehen, wie sie ist.
   */
  private async seedKnownDevices(opts?: { tick?: boolean }): Promise<void> {
    this.lastSeedAt = Date.now();
    try {
      // 3536i: the heal tick may share a recent answer with the Nest transport's tick.
      const { devices: linked, self: ownEntry } = await readOwnClusterDevices(undefined, opts);
      // 1131b (S6): Dieselbe Antwort ist die einzige Stelle, an der dieses Gerät
      // erfahren KANN, dass es nicht mehr in der Geräte-Liste des Kontos steht —
      // der Seed holt sie ohnehin regelmäßig. Hier nur verbuchen; ob daraus ein
      // Hinweis wird, entscheidet die Entprellung in `device-unlisted.ts`. Es
      // folgt daraus nie eine Sperre (S9/S10) — die hängt allein am signierten
      // Widerruf-Flag (`device-revocation.ts`).
      noteOwnRegistryEntry(ownEntry);
      // 634a: knownDevices auf die AKTUELL verknüpften Cluster-Geräte
      // eindampfen — sonst sammeln sich über Monate Test-/Alt-Geräte an (rememberDevice
      // entfernt nie, die localStorage-Liste wuchs unbegrenzt). Jeder wakeOwnDevices-
      // Schub fächerte dann auf ein Dutzend TOTE Ziele auf und sprengte das Server-
      // Rate-Limit (5/min pro Sender auf /push/sync-wakeup) im ersten Schub → Dauer-429,
      // sodass auch das echte Schwester-Gerät nicht mehr zuverlässig geweckt wurde (genau
      // Aras' „ich musste die Verbindung manuell wiederherstellen").
      //
      // 1131a: Eindampfen NUR gegen eine Antwort, in der das eigene Gerät steht.
      // `unanswered` = Registry nicht erreichbar/leer (bisher schon: nichts wegwerfen).
      // `missing` = es kam eine Liste, das eigene Gerät fehlt darin — dieses Gerät ist
      // aus der Registry gefallen (`/identity/unlink`) oder die Antwort handelt von
      // einem anderen Cluster. Sie als Maßstab zu nehmen hieße: das ausgesperrte Gerät
      // wirft ausgerechnet seine ECHTEN Geschwister als Ziele weg und sperrt sie über
      // (damals `clusterAllow`) auch fürs Neu-Lernen aus — der Abgleich zwischen den eigenen
      // Geräten endete still. Hier wird nichts behauptet und nichts angezeigt (das ist
      // die Aufgabe des Hinweises), hier wird nur eine untaugliche Quelle nicht benutzt.
      if (ownEntry === "listed") {
        const allowed = new Set(linked.map((d) => d.deviceId));
        const self = this.ownDeviceId;
        let changed = false;
        for (const id of [...this.knownDevices]) {
          if (id === self) continue;
          if (!allowed.has(id)) { this.knownDevices.delete(id); changed = true; }
        }
        for (const id of allowed) {
          if (id !== self && !this.knownDevices.has(id)) { this.knownDevices.add(id); changed = true; }
        }
        if (changed) {
          try { writeLocal(KNOWN_DEVICES_KEY, JSON.stringify([...this.knownDevices])); }
          catch { /* Quota */ }
        }
        // 662p: Auch die Abgleich-Ausfall-Marker gegen die Registry eindampfen.
        // Ein ENTFERNTES Gerät sendet nie wieder einen Frame — `noteDecryptSuccess`
        // könnte seinen Eintrag nie heilen, die Warnung klebte sonst für immer,
        // obwohl der Nutzer den Ausfall per Geräte-Löschen behoben hat.
        const broken = loadSyncBrokenMap();
        let brokenChanged = false;
        for (const id of Object.keys(broken)) {
          if (!allowed.has(id)) { delete broken[id]; brokenChanged = true; }
        }
        if (brokenChanged) saveSyncBrokenMap(broken);
      }
      this.syncMeshPeers();
    } catch { /* best-effort */ }
  }

  /**
   * 577l: Die Geräte-Liste aus der EUDI-Registry erneut abrufen (gedrosselt) —
   * so lernt ein laufendes Gerät ein NEU verknüpftes eigenes Gerät und wählt
   * dessen Paar-Raum an. Früher übernahm das der gemeinsame device-sync-Raum
   * (live), den 577l zugunsten der direkten Paar-Räume aufgegeben hat; der
   * autoritative Stand kommt jetzt aus der Registry. Beim App-Vordergrund/Online/
   * Weckruf aufgerufen.
   */
  private maybeReseed(): void {
    if (this.stopped) return;
    // 3435b: in the background the device list is learnt every five minutes,
    // not every minute (#50, #66: an idle phone asked around the clock). A new
    // token and a confirmed pairing still ask at once (`refreshOwnDevices`).
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (Date.now() - this.lastSeedAt < (hidden ? RESEED_HIDDEN_MS : RESEED_MS)) return;
    void this.seedKnownDevices({ tick: true });
  }

  /**
   * 1840: Die Geräte-Liste JETZT neu holen, an der 60-s-Drossel vorbei — für die
   * Momente, in denen feststeht, dass sich an ihr gerade etwas geändert hat: ein
   * neuer Sitzungs-Token (die Antwort davor galt einem anderen oder gar keinem
   * Aufrufer) oder eine bestätigte Kopplung (das neue Gerät steht schon unter dem
   * Anker). Ein Paar-Raum braucht BEIDE Seiten; lernte das bestehende Gerät das
   * neue erst im Heiltakt, wartete das neue bis zu einer Minute auf nichts.
   */
  refreshOwnDevices(): void {
    if (this.stopped) return;
    void this.seedKnownDevices();
  }

  stop(): void {
    this.stopped = true;
    // 2943: a start still in its awaits must not switch the manager back on.
    this.runGen++;
    this.starting = null;
    this.clearStartRetry();
    if (this.healTimer) { clearInterval(this.healTimer); this.healTimer = null; }
    if (this.wakeTimer) { clearTimeout(this.wakeTimer); this.wakeTimer = null; }
    if (this.mesh) { this.mesh.stop(); this.mesh = null; }
    this.unwireLifecycle();
    this.flushSeen(); // 2943: the replay memory survives the stop
    this.recentlySent.clear();
  }

  // ── Lifecycle: Reconnect + Weckruf beim Vordergrund/Online (483g) ────────────

  private wireLifecycle(): void {
    if (this.lifecycleWired || typeof window === "undefined") return;
    this.lifecycleWired = true;
    document.addEventListener("visibilitychange", this.onResume);
    window.addEventListener("focus", this.onResume);
    window.addEventListener("online", this.onOnline);
    navigator.serviceWorker?.addEventListener("message", this.onSwMessage);
    window.addEventListener("aregolandnative:push-wakeup", this.onNativeWakeup);
    window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, this.onSessionToken);
  }

  /**
   * 710f: Gegenstück zu `wireLifecycle` — beim `stop()` die Listener wieder
   * abmelden. Die Handler sind stabile Klassen-Felder (Pfeilfunktionen), also
   * greift `removeEventListener` sauber. Sonst bliebe ein gestoppter Manager an
   * `focus`/`online`/Weckruf hängen und würde sich über `nudge()` selbst neu
   * starten (u.a. beim Geheimnis-Rotations-Ablauf `stopDeviceSync()` vor der
   * Neukopplung).
   */
  private unwireLifecycle(): void {
    if (!this.lifecycleWired || typeof window === "undefined") return;
    this.lifecycleWired = false;
    document.removeEventListener("visibilitychange", this.onResume);
    window.removeEventListener("focus", this.onResume);
    window.removeEventListener("online", this.onOnline);
    navigator.serviceWorker?.removeEventListener("message", this.onSwMessage);
    window.removeEventListener("aregolandnative:push-wakeup", this.onNativeWakeup);
    window.removeEventListener(SESSION_TOKEN_CHANGED_EVENT, this.onSessionToken);
  }

  /**
   * 483g: „Komm sofort zusammen" — beim App-Vordergrund/Online oder auf einen
   * stillen Sync-Weckruf hin: die device-sync-WS unverzüglich (ohne Backoff-
   * Wartezeit) wieder aufbauen UND die anderen Geräte ihrerseits wecken, damit
   * sich beide im Raum treffen. Outbox/Snapshot ziehen dann das Wartende nach.
   *
   * 3358: A received sync wake-up (`wakeBack: false`) never wakes back. Its
   * sender is awake — it just sent — and the pair room meets without a second
   * push. Waking back made two siblings ping-pong (each wake-up thawed the other,
   * whose nudge woke the first again, bounded only by WAKE_THROTTLE_MS): 25-90
   * wake-ups per start in the diagnose reports. The same rule as the silent
   * message wake-ups (`shouldWakeBack` in use-p2p-handlers.ts). What is still
   * owed to a sibling goes out on the heal tick (pending outbox / first snapshot).
   */
  private nudge(opts: { wakeBack?: boolean } = {}): void {
    if (this.stopped) {
      // 607g (Befund 1): Der Anker kam evtl. erst nach dem Boot-Versuch (Selbst-
      // Verifikation ohne Reload / verspätet persistierter Anker) — beim nächsten
      // Lifecycle-Ereignis nachstarten, sobald Anker + Identität da sind.
      if (getEudiHash() && loadIdentity()) void this.start();
      return;
    }
    // 577l: tote/eingefrorene Paar-Raum-Sockets sofort neu aufbauen + Geräte wecken
    // + (gedrosselt) die Geräte-Liste auffrischen, um neu verknüpfte Geräte zu finden.
    this.mesh?.nudgeAll();
    this.maybeReseed();
    if (opts.wakeBack !== false) this.wakeOwnDevices();
  }

  // ── Bekannte eigene Geräte (für den Weckruf) ─────────────────────────────────

  private loadKnownDevices(): void {
    try {
      const arr = JSON.parse(readLocal(KNOWN_DEVICES_KEY) ?? "[]");
      if (Array.isArray(arr)) this.knownDevices = new Set(arr.filter((x) => typeof x === "string"));
    } catch { /* leer starten */ }
  }

  // 2943: `rememberDevice` (P2P discovery of siblings from incoming frames) was
  // removed — a frame only ever arrives over a pair room that `setPeers` built
  // from `knownDevices`, so the sender was always known already and the branch
  // never ran. The Registry seed (`seedKnownDevices`) is the only source.

  /**
   * Stillen Sync-Weckruf an alle bekannten eigenen Geräte (best-effort).
   * 634a: gedrosselt auf {@link WAKE_THROTTLE_MS} — die vielen Auslöser
   * (Sichtbarkeits-Flackern via `nudge`, Heiltakt, jeder Broadcast) hätten sonst
   * das Server-Rate-Limit (5/min) gesprengt und die Weckrufe in Dauer-429 versenkt,
   * sodass das Schwester-Gerät gar nicht mehr zuverlässig geweckt wurde.
   */
  //
  // 2943: The throttle used to be one burst to ALL siblings every 30 s — 2N
  // wake-ups a minute against a server pot of 5/min per sender. From four
  // devices on, the same last sibling in the list always drew the 429 and was
  // never woken. Now each sibling is woken at most once per WAKE_THROTTLE_MS,
  // the whole schedule stays inside WAKE_BUDGET_PER_WINDOW per minute, and the
  // sibling waiting longest goes first; what does not fit is sent once the
  // window frees up (a single timer), so the wake-ups spread over time.
  /**
   * 3495j: „read here, nothing unread any more" — a silent wake of kind `seen`
   * to every own sibling. Its shell withdraws the message notices itself: a
   * swiped-away Android app has no WebView the read marker could reach. Not
   * counted against the sync budget above; push-wakeup throttles it per sibling
   * on a slot of its own.
   */
  wakeSeen(): void {
    if (this.stopped || !this.identity || this.knownDevices.size === 0) return;
    const myId = this.identity.deviceId;
    let signingKey;
    try { signingKey = getSigningKey(this.identity); } catch { return; }
    for (const target of this.knownDevices) {
      if (target === myId) continue;
      sendSyncWakeup(myId, signingKey, target, this.identity.publicKeyJwk, { seen: true }).catch(() => {});
    }
  }

  private wakeOwnDevices(opts: { heal?: boolean } = {}): void {
    if (this.stopped || !this.identity || this.knownDevices.size === 0) return;
    const now = Date.now();
    this.wakeSentAt = this.wakeSentAt.filter((t) => now - t < WAKE_WINDOW_MS);
    const myId = this.identity.deviceId;
    // 3491: on the heal tick a sibling not reached since waits a doubling pause, and only so often.
    const gapFor = (t: string): number => {
      if (!opts.heal) return WAKE_THROTTLE_MS;
      const n = this.healWakes.get(t) ?? 0;
      return n >= HEAL_WAKES_PER_ABSENCE ? Infinity : Math.min(WAKE_THROTTLE_MS * 2 ** n, HEAL_WAKE_MAX_GAP_MS);
    };
    const due = [...this.knownDevices]
      .filter((t) => t !== myId && now - (this.wakeAtByTarget.get(t) ?? 0) >= gapFor(t))
      .sort((a, b) => (this.wakeAtByTarget.get(a) ?? 0) - (this.wakeAtByTarget.get(b) ?? 0));
    if (!due.length) return;
    const budget = Math.max(0, WAKE_BUDGET_PER_WINDOW - this.wakeSentAt.length);
    const sendNow = due.slice(0, budget);
    if (sendNow.length) {
      let signingKey;
      try { signingKey = getSigningKey(this.identity); } catch { return; }
      const myJwk = this.identity.publicKeyJwk;
      for (const target of sendNow) {
        this.wakeAtByTarget.set(target, now);
        this.wakeSentAt.push(now);
        if (opts.heal) this.healWakes.set(target, (this.healWakes.get(target) ?? 0) + 1);
        sendSyncWakeup(myId, signingKey, target, myJwk).catch(() => {});
      }
    }
    if (due.length > sendNow.length && !this.wakeTimer) {
      // Next free slot: when the oldest send in the window drops out.
      const oldest = this.wakeSentAt.length ? Math.min(...this.wakeSentAt) : now;
      const wait = Math.max(1_000, oldest + WAKE_WINDOW_MS - now + 250);
      this.wakeTimer = setTimeout(() => {
        this.wakeTimer = null;
        this.wakeOwnDevices(opts);
      }, wait);
    }
  }

  onEvent(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** 486a: Beobachter für ausgehende Broadcasts registrieren (siehe Feld-Doku). */
  onBroadcast(observer: (event: DeviceSyncEvent) => void): () => void {
    this.broadcastObservers.add(observer);
    return () => this.broadcastObservers.delete(observer);
  }

  /** 577a (Nest): den zentralen Sende-Filter setzen (siehe `nestEmitGate`). */
  setNestEmitGate(gate: (event: DeviceSyncEvent) => boolean): void {
    this.nestEmitGate = gate;
  }

  /**
   * Ein Event so verarbeiten, als wäre es von einem anderen Gerät eingetroffen —
   * speist es in dieselbe Merge-Pipeline wie der P2P-Empfang (die Sync-Engine
   * ist einer der Handler). Einstieg für Zustände aus anderen Quellen, z.B. das
   * vom Nest gezogene Delta.
   */
  injectEvent(event: DeviceSyncEvent, fromDeviceId = "cloud"): void {
    // 607g (Befund 2): Holt der Cloud-Abgleich den Zustand zurück, ist der Erst-
    // Abgleich ebenfalls erledigt — Marker löschen, kein P2P-Nachfordern mehr nötig.
    if (isSnapshotEvent(event)) this.markInitialSnapshotReceived();
    for (const h of this.handlers) {
      try { h(event, fromDeviceId); } catch { /* ein Handler darf die anderen nicht kippen */ }
    }
  }

  /**
   * Gezielte Live-Antwort an EINEN Peer (z.B. das „was kam seit X?"-Delta der
   * Sync-Engine — das ist nur für den Frager gültig). Kein Outbox-Eintrag,
   * keine Beobachter: reine Live-Zustellung; kommt sie nicht an, fragt der
   * Peer beim nächsten Treffen ohnehin erneut.
   */
  sendEventTo(peerId: string, event: DeviceSyncEvent): void {
    if (this.stopped || !this.mesh) return;
    void this.encodeEnvelope(event, null).then((raw) => {
      if (raw) this.mesh?.sendTo(peerId, raw);
    });
  }

  /**
   * 2949am: Like {@link sendEventTo}, but waits for the line (DataChannel send
   * buffer drained) and says whether the frame left. For streams of many
   * frames (the desktop-cloud relay): `false` ends the transfer instead of
   * silently dropping a piece.
   */
  async sendEventToPaced(peerId: string, event: DeviceSyncEvent): Promise<boolean> {
    if (this.stopped || !this.mesh) return false;
    const raw = await this.encodeEnvelope(event, null);
    if (!raw || !this.mesh) return false;
    return this.mesh.sendToPaced(peerId, raw);
  }

  /**
   * Broadcast eines Events an alle anderen verknüpften Geräte.
   *
   * 483g: Echte Änderungen (alles außer Snapshots/Anfragen) gehen ZUERST in die
   * persistente Outbox — sie überleben das App-Schließen und bleiben liegen, bis
   * ein anderes Gerät den Empfang quittiert. Zusätzlich ein stiller Weckruf, der
   * die anderen Geräte online holt. 577l: Der Live-Versand läuft DIREKT über die
   * WebRTC-Mesh (Gerät-zu-Gerät); ist gerade kein Gerät direkt erreichbar, hält
   * die Outbox die Änderung und reicht sie beim nächsten Treffen (drainOutboxTo) nach.
   */
  async broadcast(event: DeviceSyncEvent): Promise<void> {
    // 486a: Beobachter ZUERST und synchron benachrichtigen (vor jedem await) —
    // Schichten über dem Transport (z.B. Nest-Anbindung) sehen so JEDE lokale
    // Änderung, auch wenn der P2P-Kanal gerade gestoppt ist.
    for (const obs of this.broadcastObservers) {
      try { obs(event); } catch { /* Beobachter dürfen den Broadcast nie kippen */ }
    }
    // 577a (Nest): `only-this` hält Menschen/Alltag lokal — das Event lief eben
    // durch die Beobachter (wirkt lokal), geht aber nicht auf den Kanal/Outbox.
    if (this.nestEmitGate) {
      let suppress = false;
      try { suppress = this.nestEmitGate(event); } catch { suppress = false; }
      if (suppress) return;
    }
    if (this.stopped) return;
    const id = crypto.randomUUID();
    const ob = enqueueDeviceSyncOutbox(event, id, Date.now());
    // 564b: nur Ereignis-Art, kein Inhalt. 3390: bei `sync_change` auch der Topf
    // (ein Name wie `account_device`, kein Inhalt) — „zwei sync_change bei jedem
    // Start" (#38–#45) ließ sich ohne ihn keinem Absender zuordnen.
    const pot = event.type === 'sync_change' ? ` pot=${event.pot}` : '';
    logDiag('sync', 'send', `kind=${event.type}${pot}${ob ? ' (Outbox)' : ' (flüchtig)'}`);
    if (ob) this.wakeOwnDevices();
    const raw = await this.encodeEnvelope(event, ob);
    if (raw && this.mesh) {
      const reached = this.mesh.broadcast(raw);
      if (ob) for (const peerId of reached) this.noteSentTo(peerId, ob);
    }
  }

  /**
   * 577l: Verschlüsselt ein Event und gibt den fertigen Wire-Umschlag als String
   * zurück (Transport-unabhängig — derselbe String geht über jeden DataChannel und
   * ggf. den Notweg-Relay). `ob` = Ack-ID (persistente Outbox-Änderung) oder null
   * für flüchtige Events. Stabile Wire-ID = Ack-ID, damit Resends beim Empfänger
   * dedupliziert werden; flüchtige Events bekommen eine frische Zufalls-ID.
   */
  private async encodeEnvelope(event: DeviceSyncEvent, ob: string | null): Promise<string | null> {
    if (!this.key || !this.channelId || !this.ownDeviceId) return null;
    const id = ob ?? crypto.randomUUID();
    // 2943: bind the clear fields into the ciphertext (see EnvelopeBinding).
    const _bind: EnvelopeBinding = { id, sender: this.ownDeviceId, ob };
    const { iv, ciphertext } = await encryptEvent(this.key, { ...event, _bind } as unknown as DeviceSyncEvent);
    const envelope: WireEnvelope = { id, sender: this.ownDeviceId, iv, ciphertext };
    if (ob) envelope.ob = ob;
    return JSON.stringify(envelope);
  }

  /**
   * 662p: Ein Umschlag eines Geschwister-Geräts war nicht entschlüsselbar.
   * Ab {@link DECRYPT_FAIL_THRESHOLD} Fehlversuchen in Folge (kein Erfolg
   * dazwischen) wird der Ausfall persistiert (überlebt den Reload), die UI
   * benachrichtigt und einmal pro Sitzung ein Toast gezeigt. Ein schon
   * persistierter Ausfall schreibt nur gedrosselt sein `lastAt` fort.
   */
  private noteDecryptFailure(sender: string): void {
    const count = (this.decryptFailCounts.get(sender) ?? 0) + 1;
    this.decryptFailCounts.set(sender, count);
    logDiag('sync', 'decrypt failed (Konto-Geheimnis passt nicht?)', `from=${diagShortId(sender)} #${count}`); // 564b
    if (count < DECRYPT_FAIL_THRESHOLD) return;
    const map = loadSyncBrokenMap();
    const now = new Date().toISOString();
    const existing = map[sender];
    if (existing) {
      const touched = this.brokenTouchAt.get(sender) ?? 0;
      if (Date.now() - touched < SYNC_BROKEN_TOUCH_MS) return;
      this.brokenTouchAt.set(sender, Date.now());
      map[sender] = { since: existing.since, lastAt: now };
      saveSyncBrokenMap(map);
      return;
    }
    map[sender] = { since: now, lastAt: now };
    this.brokenTouchAt.set(sender, Date.now());
    saveSyncBrokenMap(map);
    maybeShowSyncBrokenToast();
  }

  /**
   * 1531: Den Vorgänger-Schlüssel aus dem LAUFENDEN Abgleich ziehen, sobald die
   * Rotation fertig ist (`account-secret-rotation.ts` → `finishRotation`).
   *
   * `this.prevKey` wird beim Aufsetzen aus `getPrevAccountSecret()` abgeleitet und
   * lebt danach im Arbeitsspeicher weiter. Nur den Speicher zu leeren, hieße den
   * Schlüssel bis zum nächsten App-Start scharf zu lassen — genau in dem Fenster,
   * das die Rotation gerade zumachen sollte.
   */
  dropPrevKey(): void {
    this.prevKey = null;
  }

  /** 662p: In-Memory-Fehl-Zähler verwerfen (siehe `clearSyncDecryptFailure`). */
  resetDecryptFailureCounters(): void {
    this.decryptFailCounts.clear();
    this.brokenTouchAt.clear();
  }

  /**
   * 662p: Ein Umschlag dieses Absenders war entschlüsselbar → der Zähler fällt
   * zurück und ein persistierter Ausfall zu ihm gilt als geheilt (z.B. nach der
   * Neukopplung der Gegenseite).
   */
  private noteDecryptSuccess(sender: string): void {
    this.decryptFailCounts.delete(sender);
    const map = loadSyncBrokenMap();
    if (!(sender in map)) return;
    delete map[sender];
    this.brokenTouchAt.delete(sender);
    saveSyncBrokenMap(map);
    logDiag('sync', 'decrypt healed (Abgleich-Ausfall vorbei)', `from=${diagShortId(sender)}`); // 564b
  }

  // ── 2943: replay memory, sealed-receipt peers, recent sends ──────────────

  private seenMap(): Map<string, SeenEntry> {
    return (this.seenMemory ??= loadSeenMemory());
  }

  private rememberSeen(id: string, ob: string | null, sealed: boolean): void {
    const m = this.seenMap();
    m.delete(id); // re-insert = newest
    m.set(id, { ob, sealed, at: Date.now() });
    while (m.size > SEEN_PERSIST_LIMIT) {
      const oldest = m.keys().next().value;
      if (oldest === undefined) break;
      m.delete(oldest);
    }
    if (this.seenSaveTimer) return;
    this.seenSaveTimer = setTimeout(() => this.flushSeen(), SEEN_PERSIST_DELAY_MS);
  }

  private flushSeen(): void {
    if (this.seenSaveTimer) { clearTimeout(this.seenSaveTimer); this.seenSaveTimer = null; }
    if (this.seenMemory) saveSeenMemory(this.seenMemory);
  }

  private isSealedPeer(peerId: string): boolean {
    return (this.sealedPeers ??= loadSealedPeers()).has(peerId);
  }

  private noteSealedPeer(peerId: string): void {
    const set = (this.sealedPeers ??= loadSealedPeers());
    if (set.has(peerId)) return;
    set.add(peerId);
    // Bounded: the oldest marks go first (a set keeps insertion order).
    while (set.size > SEALED_PEERS_LIMIT) {
      const oldest = set.values().next().value;
      if (oldest === undefined) break;
      set.delete(oldest);
    }
    writeLocal(SEALED_PEERS_KEY, JSON.stringify([...set]));
  }

  private noteSentTo(peerId: string, ob: string): void {
    const now = Date.now();
    let m = this.recentlySent.get(peerId);
    if (!m) { m = new Map(); this.recentlySent.set(peerId, m); }
    for (const [id, at] of m) if (now - at > RECENT_SEND_WINDOW_MS) m.delete(id);
    m.set(ob, now);
  }

  private sentRecently(peerId: string, ob: string): boolean {
    const at = this.recentlySent.get(peerId)?.get(ob);
    return at !== undefined && Date.now() - at <= RECENT_SEND_WINDOW_MS;
  }

  /** Sendet eine inhaltslose Empfangs-Bestätigung gezielt an den Absender (483g). */
  //
  // 2943: `sealed` = the envelope carried a binding, so its sender understands
  // the sealed receipt; older senders get the clear form they can read.
  private sendAck(ob: string, toPeer: string, sealed = true): void {
    if (!this.ownDeviceId || !this.mesh) return;
    // 3642l: a receipt that cannot leave is said, not dropped in silence — the
    // sender resends at the next meeting, and the line says why it had to.
    const unsent = (why: string) => logDiag("sync", "receipt not sent", `${why} → ${diagShortId(toPeer)}`);
    if (!sealed) {
      const ack: WireAck = { _dsack: ob, sender: this.ownDeviceId };
      if (!this.mesh.sendTo(toPeer, JSON.stringify(ack))) unsent("no line");
      return;
    }
    const key = this.key;
    const own = this.ownDeviceId;
    if (!key) { unsent("no sync key"); return; }
    void sealAck(key, { ob, from: own, to: toPeer }).then(({ iv, ciphertext }) => {
      const ack: WireAckSealed = { _dsack2: 1, sender: own, iv, ciphertext };
      if (!this.mesh?.sendTo(toPeer, JSON.stringify(ack))) unsent("no line");
    }).catch(() => unsent("seal failed"));
  }

  /**
   * 577l: Einen über die Mesh (direkter DataChannel ODER Live-Notweg) eingetroffenen
   * Frame verarbeiten. Identische Umschlag-/Ack-/Dedupe-Logik wie früher der
   * WS-Relay — nur die Leitung darunter ist jetzt direkt Gerät-zu-Gerät.
   */
  private async handleIncomingFrame(raw: string, fromPeer: string): Promise<void> {
    let parsed: any;
    try { parsed = JSON.parse(raw); } catch { return; }
    if (!parsed || typeof parsed !== 'object') return;
    // 685: Konto-Geheimnis-Rotations-Handschlag (offer/request/deliver/ack) —
    // reist bewusst NICHT sync-verschlüsselt (das Geheimnis selbst steckt in
    // einem ECDH-Einmal-Umschlag, alles andere ist signiert). Eigenes Modul.
    if (typeof parsed._dsrot === 'string') {
      void handleRotationFrame(parsed, fromPeer, (pid, msg) => this.mesh?.sendTo(pid, msg));
      return;
    }
    // 483g: Empfangs-Bestätigung eines anderen Geräts → Outbox-Eintrag löschen.
    // 2943: only the sealed receipt counts. The clear `_dsack` could be made by
    // anyone on the line (relay/MITM) and deleted entries never delivered.
    if (parsed._dsack2 === 1) {
      const ack = parsed as WireAckSealed;
      if (ack.sender === this.ownDeviceId) return;
      // 1530 (S17): Wer quittiert, steht auf der Leitung — nicht im Paket. Ein Ack,
      // dessen `sender` vom Paar-Raum-Peer abweicht, wird verworfen.
      if (ack.sender !== fromPeer) return;
      if (typeof ack.iv !== 'string' || typeof ack.ciphertext !== 'string' || !this.key) return;
      let body = await openAck(this.key, ack.iv, ack.ciphertext);
      if (!body && this.prevKey && getPrevAccountSecret()) body = await openAck(this.prevKey, ack.iv, ack.ciphertext);
      // Sealed by a key holder, and it names this pair: from the line's peer, to me.
      if (!body || body.from !== fromPeer || body.to !== this.ownDeviceId) return;
      this.noteSealedPeer(fromPeer);
      logDiag('sync', 'ack received (Outbox-Eintrag quittiert)', `from=${diagShortId(ack.sender)}`); // 564b
      removeDeviceSyncOutbox(body.ob);
      return;
    }
    if (typeof parsed._dsack === 'string') {
      // 2943: the clear receipt of a device from before 2943 — honoured only
      // while that peer has never shown the sealed form (see SEALED_PEERS_KEY).
      const ack = parsed as WireAck;
      if (ack.sender === this.ownDeviceId || ack.sender !== fromPeer) return;
      if (this.isSealedPeer(fromPeer)) return;
      logDiag('sync', 'clear ack received (old sibling)', `from=${diagShortId(ack.sender)}`);
      removeDeviceSyncOutbox(ack._dsack);
      return;
    }
    const env = parsed as WireEnvelope;
    if (!env.id || !env.iv || !env.ciphertext || !env.sender) return;
    if (env.sender === this.ownDeviceId) return;
    // 1530 (S17): Der Absender ist der Peer, für den DIESES Gerät den Paar-Raum
    // eingerichtet hat (`fromPeer`, aus der eigenen `knownDevices`-Liste) — nicht,
    // was das Paket über sich behauptet. Ehrlich fallen beide nie auseinander (jedes
    // Gerät setzt `sender` = eigene Kennung, keine Weiterleitung über Dritte, auch
    // der Notweg bleibt im selben Paar-Raum). Weicht `env.sender` ab, wird der
    // Umschlag verworfen, bevor irgendetwas davon in die Registry oder an die
    // Handler geht.
    if (env.sender !== fromPeer) return;
    const first = this.seenMap().get(env.id);
    if (first) {
      // Schon verarbeitet — den Empfang trotzdem quittieren, damit Resends des
      // Senders aufhören (Resend trägt dieselbe stabile Ack-ID).
      // 2943: but only for the `ob` the first, opened copy was bound to — a
      // replay of the same id under another `ob` gets no receipt.
      if (env.ob && first.ob === env.ob) this.sendAck(env.ob, fromPeer, first.sealed);
      return;
    }
    if (!this.key) return;
    // 2943: the same envelope (live broadcast + outbox drain) can arrive twice
    // while the first copy is still being decrypted — open it only once.
    if (this.inflight.has(env.id)) return;
    this.inflight.add(env.id);
    try {
      await this.openEnvelope(env, fromPeer);
    } finally {
      this.inflight.delete(env.id);
    }
  }

  /** 2943: split from handleIncomingFrame — decrypt, check the binding, ack, hand on. */
  private async openEnvelope(env: WireEnvelope, fromPeer: string): Promise<void> {
    if (!this.key) return;
    let event = await decryptEvent(this.key, env.iv, env.ciphertext);
    // 685: Übergangsfenster nach einer Rotation — der Absender sendet evtl. noch
    // mit dem Vorgänger-Geheimnis. Lesen ja (Gnadenfrist), senden nie damit.
    //
    // 1531 (Befund des Testers, 1531ae/1531z): Die Frist wird HIER entschieden, an
    // der Stelle, an der der Schlüssel BENUTZT wird — nicht beim Aufsetzen. Sonst
    // greift sie in einer laufenden Sitzung überhaupt nicht: `getPrevAccountSecret`
    // hat im ganzen Baum nur diesen einen Weg, und stünde die Prüfung allein in
    // `start()`, liefe ein offener Tab bis zum nächsten App-Start unverändert mit
    // dem alten Schlüssel weiter. Das ist die Sorte Riegel, die im Prüflauf grün
    // aussieht (wer mit Neustart misst, sieht ihn greifen) und im Betrieb nicht
    // hält.
    //
    // `getPrevAccountSecret()` ist dabei die EINE Wahrheit: es prüft den Ablauf und
    // räumt den Speicher im selben Zug ab. Ist die Frist vorbei, fällt zusätzlich
    // das Feld — sonst wäre das Löschen im Speicher eine Buchhaltung ohne Wirkung.
    // Der Speicher-Zugriff kostet nur bei einem FEHLGESCHLAGENEN Umschlag, also
    // genau dann, wenn ohnehin ein Geschwister mit dem alten Geheimnis sendet.
    if (!event && this.prevKey) {
      if (getPrevAccountSecret()) {
        event = await decryptEvent(this.prevKey, env.iv, env.ciphertext);
      } else {
        this.dropPrevKey();
      }
    }
    if (!event) {
      // Nicht entschlüsselbar → NICHT quittieren. 662p: mitzählen — wiederholte
      // Fehlschläge vom selben Geschwister-Gerät heißen „anderes Konto-Geheimnis",
      // der Ausfall wird sichtbar gemacht statt still verschluckt.
      this.noteDecryptFailure(env.sender);
      return;
    }
    this.noteDecryptSuccess(env.sender);
    // 2943: the clear fields must match what the sender sealed in. A mismatch is
    // a moved ciphertext (relay/MITM) — no handler, no receipt.
    const bind = (event as { _bind?: Partial<EnvelopeBinding> })._bind;
    const sealed = !!bind;
    if (bind) {
      if (bind.id !== env.id || bind.sender !== env.sender || (bind.ob ?? null) !== (env.ob ?? null)) {
        logDiag('sync', 'envelope binding mismatch (dropped)', `from=${diagShortId(env.sender)}`);
        return;
      }
      delete (event as { _bind?: unknown })._bind;
      // A bound envelope comes from a 2943+ sender: it reads sealed receipts
      // and sends them — its clear receipts no longer count.
      this.noteSealedPeer(env.sender);
    }
    // 710e: Zukunfts-Zeitstempel eines Geschwister-Geräts mit falsch gestellter
    // Uhr auf die Empfangszeit klemmen, BEVOR die Domänen-Handler (LWW-Merge)
    // sie sehen — sonst gewänne ein weit-in-der-Zukunft-Gerät dauerhaft.
    clampFutureTimestamps(event);
    logDiag('sync', 'received', `kind=${event.type} from=${diagShortId(env.sender)}`); // 564b: nur Ereignis-Art
    // 607g (Befund 2): Erst-Abgleich erledigt, sobald irgendein Schnappschuss kam.
    if (isSnapshotEvent(event)) this.markInitialSnapshotReceived();
    this.rememberSeen(env.id, env.ob ?? null, sealed);
    // Erst nach erfolgreichem Entschlüsseln quittieren (483g).
    if (env.ob) this.sendAck(env.ob, fromPeer, sealed);
    for (const h of this.handlers) {
      try { h(event, env.sender); } catch {}
    }
  }
}

// ── Singleton ─────────────────────────────────────────────────────────────────

let singleton: DeviceSyncManager | null = null;

export function getDeviceSync(): DeviceSyncManager {
  if (!singleton) singleton = new DeviceSyncManager();
  return singleton;
}

/** Wird beim App-Start aufgerufen, sobald eine Identität + EUDI-Hash existieren. */
export async function startDeviceSync(): Promise<void> {
  await getDeviceSync().start();
}

/**
 * 607g (Befund 2): Vom Pairing-Flow (Tür C) VOR dem Reload aufgerufen — markiert,
 * dass dieses frisch gekoppelte Gerät beim nächsten Treffen mit einem Geschwister-
 * Gerät einen Erst-Schnappschuss anfordern und so lange erneut anfordern soll, bis
 * er ankommt (nicht nur EIN Versuch). Der Marker überlebt den Reload (localStorage).
 */
export function markDeviceNeedsInitialSnapshot(): void {
  writeLocal(NEEDS_INITIAL_SNAPSHOT_KEY, "1");
  // 869: Genau dieser Moment ist „das Gerät verbindet sich neu mit dem Profil".
  // Ab hier hält der Abgleich den Bestand zurück, bis der Nutzer in der
  // Neuverbinden-Abfrage gewählt hat, was er zurückholen will.
  beginRestoreChoice();
}

/** 1840: siehe {@link DeviceSyncManager.refreshOwnDevices}. */
export function refreshOwnDeviceList(): void {
  singleton?.refreshOwnDevices();
}

export function stopDeviceSync(): void {
  if (singleton) singleton.stop();
}
