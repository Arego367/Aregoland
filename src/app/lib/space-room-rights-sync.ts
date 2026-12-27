/**
 * Raum-Wolke-Rechte-Sync (Aufgabe 524bx) — die raum-gebundenen Datei-Rechte eines
 * Hauses (pro Raum, pro Mitglied: sehen / hochladen / löschen) leben lokal auf den
 * Geräten der Mitglieder und gleichen sich P2P über die bestehende HAUS-Sync
 * (`sendSpaceSync` / der opake `space_sync_enc`-Envelope, Olm 1:1) zwischen
 * den Mitgliedern ab — derselbe Kanal wie der Wolke-Index (`space-cloud-index-sync`),
 * die Ordner-Schlüssel und die Delegations-Nachweise.
 *
 * Modell (Aras 524bo/524bs, CEO 524bt): Jeder Raum hat seine eigene Wolke/seinen
 * Ordner („dort ist dein Platz"). Der Gründer/Verwalter vergibt jedem Mitglied pro
 * Raum drei Häkchen — sehen (`canSee`), hochladen (`canUpload`), löschen
 * (`canDelete`). KEINE feineren Stufen (Aras 524bs „das wars eigentlich").
 *
 * EISERNE REGEL (521, Verstoß 2): Die Rechte-Konfiguration ist Haus-Wissen → sie
 * liegt P2P im Haus (wie Mitglieder/Räume/Termine, die schon P2P laufen), NICHT auf
 * dem Server. Der Server sieht nur `space_id` (Routing) + Ciphertext, nie wer welche
 * Rechte hat. Durchgesetzt werden die Rechte am Brücken-Gerät (Weg B): nur die
 * speicher-besitzenden Geräte (Gründer + CAP_MANAGE-Verwalter) halten das
 * Speicher-Geheimnis und prüfen die Rechte des Anfragenden, BEVOR sie eine Operation
 * für ihn ausführen — siehe `space-room-cloud.ts` (`evaluateRoomCloudAccess`).
 *
 * AUTORISIERUNG (898): Jede Rechte-ÄNDERUNG trägt die Unterschrift der berechtigten
 * Quelle — Gründer oder ein vom Gründer Bevollmächtigter (`RoomRightsGrant`,
 * `space-room-rights-signature.ts`). Der Empfänger verwirft alles Unsignierte;
 * ein Mitglied kann sich seine Rechte damit nicht mehr selbst zuschreiben. Drei
 * Feinheiten:
 *  - BESTAND bleibt: lokal schon vorhandene Datensätze OHNE Nachweis werden nicht
 *    angetastet (kein Haus verliert beim Update seine Raum-Rechte). Nur was NEU
 *    hereinkommt, braucht den Nachweis. Auf dem Gründer-Gerät werden Bestände
 *    zusätzlich still nachbeglaubigt ({@link backfillRoomRightsGrants}), damit sie
 *    weiter zu neuen/frischen Geräten propagieren.
 *  - ENTZUG ist selbst ein signierter Nachweis (`revoked: true`) und wird als
 *    solcher aufbewahrt und im Schnappschuss mitgeschickt.
 *  - FREMDE Lösch-Notizen aus einem Schnappschuss werden NICHT mehr übernommen:
 *    sie sind unsigniert, jeder könnte damit beliebige Rechte abräumen. Gesendet
 *    werden sie weiterhin (Bestands-Geräte verstehen nur diese Form).
 *
 * Töpfe (localStorage, alle Häuser gemischt, gefiltert über das `spaceId`-Feld):
 *  - `aregoland_space_room_rights` — RoomCloudRightRecord[]  (id = `${roomId}:${memberDeviceId}`)
 *  - `aregoland_space_room_rights_revoked` — RoomRightsGrant[] (signierte Entzüge)
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt` (der Wert steht MIT im
 * Signier-String, ist also nicht fälschbar); Lösch-Notizen (Tombstones, Aufgabe 370)
 * verhindern die Wiederbelebung eines entzogenen Rechts über einen Schnappschuss.
 * Record-Ids sind hausübergreifend eindeutig (`${roomId}:${deviceId}`, Raum-Ids sind
 * global eindeutig) — der Tombstone-Topf ist daher global.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces } from "@/app/lib/spaces-domain";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import { type RoomRightsGrant } from "@/app/lib/space-room-rights-signature";
import { roleRules } from "@/app/lib/space-role-signature";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  type TombstoneBundle,
} from "@/app/lib/device-sync-tombstones";
import { localKey } from "@/app/lib/local-store";
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

// ── Record-Typ ────────────────────────────────────────────────────────────────

/** Die drei Häkchen, die ein Mitglied in einem Raum haben kann. */
export interface RoomCloudRights {
  canSee: boolean;
  canUpload: boolean;
  canDelete: boolean;
}

/** Eine Operation, die an der Brücke gegen die Rechte geprüft wird. */
export type RoomCloudOp = 'see' | 'upload' | 'delete';

/**
 * Das Rechte-Set eines Mitglieds in einem Raum. `spaceId` trägt die
 * Haus-Zugehörigkeit (Snapshot-Filter), `id = ${roomId}:${memberDeviceId}` ist
 * hausübergreifend eindeutig, `updatedAt` (ISO) ist der echte Änderungs-Zeitpunkt
 * für LWW.
 */
export interface RoomCloudRightRecord extends RoomCloudRights {
  spaceId: string;
  id: string;
  updatedAt: string;
  roomId: string;
  memberDeviceId: string;
  /**
   * 898: Der signierte Nachweis der berechtigten Quelle. Fehlt er, ist der
   * Datensatz ein BESTAND aus der Zeit vor 898 — lokal gültig, aber nicht mehr
   * über den Sync annehmbar.
   */
  grant?: RoomRightsGrant;
}

const ROOM_RIGHTS_KEY = localKey("aregoland_space_room_rights", {
  travels: "space",
  how: "Raum-Datei-Rechte gleichen sich signiert im Haus-Abgleich ab.",
});
const ROOM_RIGHTS_REVOKED_KEY = localKey("aregoland_space_room_rights_revoked", {
  travels: "space",
  how: "Signierte Entzüge reisen im Schnappschuss des Haus-Abgleichs mit.",
});

// 4010d: read and written by the core (`core/src/cards/house/room_rights.rs`); declared here for the door.
void ROOM_RIGHTS_KEY;
void ROOM_RIGHTS_REVOKED_KEY;

/** Fired when the room rights of a house changed on this device. */
export const ROOM_RIGHTS_CHANGED_EVENT = 'aregoland-space-room-rights-changed';

const STORE = {
  pot: 'space_room_rights',     // Lösch-Notiz-Topf (Aufgabe 370)
  notify: ROOM_RIGHTS_CHANGED_EVENT,
};

/**
 * 4010d: what decides lives in the core (`core/src/cards/house/room_rights.rs`,
 * card 6 6.141 part 3d) — the records and the archive of signed withdrawals
 * (no time limit, at most 500 per house), the last writer by the signed stamp,
 * the snapshot cut by size and the receive gate of every incoming change.
 * What card 2 keeps — the deletion notes of the pot — is asked here, one step
 * at a time; the network stays here: a writing op answers what to send.
 */
const TOMB_RULES: HouseSyncRules = {
  resurrection: (pot: string, id: string, at: number) => isResurrection(pot, id, at),
  markTombstone: (pot: string, id: string, at: number) => { markTombstone(pot, id, at); return null; },
  clearTombstone: (pot: string, id: string) => { clearTombstone(pot, id); return null; },
  exportTombstones: (pots: string[]) => exportTombstones(pots),
};
// Built at call time: the role file sits in the big import cycle (no load-time reads across it, 3421).
const rules = (): HouseSyncRules => ({ ...roleRules, ...TOMB_RULES });

/** Stabile Record-Id aus Raum + Mitglieds-Gerät. */
export function roomRightId(roomId: string, memberDeviceId: string): string {
  return houseRoles('roomRightId', { roomId: T(roomId), memberDeviceId: T(memberDeviceId) });
}

// ── Transport-Nutzlast (reist über den Haus-Sync-Envelope) ───────────────────
//
// `kind: 'space-room-rights'` diskriminiert sie vom Voll-Sync und den anderen
// Domänen (`cloud-folder-key`, `cloud-delegation`, `space-cloud-index`,
// `space-folder-provider-secret`). `space_id` ist die Klartext-Routing-Hilfe.

interface RoomRightsOpMessage {
  kind: 'space-room-rights';
  op: 'add' | 'update' | 'remove';
  space_id: string;
  /** Bei add/update gesetzt; bei remove leer. Trägt den Nachweis in `grant`. */
  record?: RoomCloudRightRecord;
  /** Bei remove gesetzt (Bestands-Form; für sich allein nicht mehr annehmbar). */
  record_id?: string;
  /** 898: Bei remove der signierte Entzugs-Nachweis — ohne ihn passiert nichts. */
  revocation?: RoomRightsGrant;
  ts: string;
}

interface RoomRightsRequestMessage {
  kind: 'space-room-rights';
  op: 'request';
  space_id: string;
  /**
   * 1529: NUR NOCH BESTANDS-FELD. Geantwortet wird an den authentifizierten
   * Absender aus dem Umschlag, nie an diese Adresse — sie ist frei behauptbar
   * (**S17**). Gesendet wird sie weiter, damit Bestands-Geräte, die noch nach
   * ihr antworten, die Anfrage verstehen.
   */
  requester_id: string;
  ts: string;
}

interface RoomRightsSnapshotMessage {
  kind: 'space-room-rights';
  op: 'snapshot';
  space_id: string;
  records: RoomCloudRightRecord[];
  /**
   * Unsignierte Lösch-Notizen — werden nur noch GESENDET (Bestands-Geräte kennen
   * nur diese Form) und beim Empfang IGNORIERT. Sie sind von jedem Mitglied frei
   * erfindbar; sie zu übernehmen hieße, dass ein Angreifer Rechte per Fantasie-
   * Notiz abräumen kann — genau die Lücke, die 898 schließt.
   */
  tombstones: TombstoneBundle;
  /** 898: Die signierten Entzüge — DAS ist die annehmbare Lösch-Form. */
  revocations?: RoomRightsGrant[];
  ts: string;
}

export type RoomRightsMessage =
  | RoomRightsOpMessage
  | RoomRightsRequestMessage
  | RoomRightsSnapshotMessage;

/** True, wenn ein entschlüsselter Sync-Payload eine Raum-Rechte-Nachricht ist. */
export function isRoomRightsMessage(payload: unknown): payload is RoomRightsMessage {
  return houseRoles('isRoomRightsMessage', { payload: T(payload) });
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

function dispatch(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STORE.notify));
  }
}

// ── Lese-Helfer ───────────────────────────────────────────────────────────────

/** Alle Rechte-Records eines Hauses aus der lokalen Ablage. */
export function readRoomRights(spaceId: string): RoomCloudRightRecord[] {
  return houseRoles('readRoomRights', { spaceId: T(spaceId) });
}

/**
 * Das Rechte-Set eines Mitglieds in einem Raum, oder `null`, wenn der Gründer dem
 * Mitglied für diesen Raum (noch) nichts vergeben hat. „Kein Record" heißt „keine
 * Rechte" — die Durchsetzung (`evaluateRoomCloudAccess`) wertet das als Verweigerung
 * (außer für Brücken-Geräte, die ohnehin verwalten).
 */
export function getMemberRoomRights(
  spaceId: string,
  roomId: string,
  memberDeviceId: string,
): RoomCloudRightRecord | null {
  // A record stays in the pot when its member is removed; rights count for
  // CURRENT members only (the core asks the member gate).
  return houseRoles('getMemberRoomRights', { spaceId: T(spaceId), roomId: T(roomId), memberDeviceId: T(memberDeviceId) });
}

// ── Empfänger-Auflösung + Broadcast über die Haus-Sync ────────────────────────

/** Die Mitglieder-DeviceIds eines Hauses (ohne self), Gründer inklusive. */
function spaceRecipients(spaceId: string): string[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  // 5202f: every member's device and the founder, never me or `aregoland` — the core's.
  return houseRoles<string[]>('roomRightsRecipients', { space: T(space), me: T(me) });
}

function broadcastToSpace(spaceId: string, message: RoomRightsMessage): void {
  for (const recipient of spaceRecipients(spaceId)) {
    sendSpaceSync(recipient, message).catch(() => {});
  }
}

/** Retry delays for a rights change a member did not receive (offline). */

/**
 * A rights CHANGE (set or revoke) is not fire-and-forget: a recipient the send
 * did not reach (offline, no session) is tried again a few times in this
 * session. Before, an offline bridge learned a revocation only when some device
 * asked for a snapshot — and kept serving the revoked member until then. The
 * message is signed and idempotent, so a repeat is harmless. A refused send
 * (dead house, rejected) is not repeated. Longer gaps are closed by the
 * snapshot request each device makes when it opens the house cloud.
 */
function broadcastChangeToSpace(spaceId: string, message: RoomRightsMessage): void {
  const attempt = (recipient: string, round: number): void => {
    void sendSpaceSync(recipient, message)
      .catch(() => ({ ok: false as const, reason: 'network' as const }))
      .then((res) => {
        // 5202f: whether and when it goes again is the core's.
        const wait = houseRoles<number | null>('roomRightsRetry', { result: T(res), round: T(round) });
        if (wait === null) return;
        setTimeout(() => {
          // Still a recipient of this house? (removed meanwhile → stop)
          if (!spaceRecipients(spaceId).includes(recipient)) return;
          attempt(recipient, round + 1);
        }, wait);
      });
  };
  for (const recipient of spaceRecipients(spaceId)) attempt(recipient, 0);
}

/** A writing op of the core: its answer, the change event, the messages it sends. */
async function written<T>(op: string, args: Record<string, string | undefined>, spaceId: string): Promise<T> {
  const out = await houseRolesAsync<{ ret?: T; changed: boolean; send: { to: string; change: boolean; message: RoomRightsMessage }[] }>(op, args, rules(), true);
  if (out.changed) dispatch();
  for (const s of out.send) {
    if (s.to === 'space') {
      if (s.change) broadcastChangeToSpace(spaceId, s.message); else broadcastToSpace(spaceId, s.message);
    } else {
      await sendSpaceSync(s.to, s.message).catch(() => {});
    }
  }
  return out.ret as T;
}

/**
 * Darf ICH in diesem Haus Raum-Rechte vergeben? Die Oberfläche fragt das, um die
 * Häkchen auszuschalten, statt eine Änderung zu schreiben, die jeder Empfänger
 * verwirft (898: nur Gründer + Bevollmächtigte).
 */
export async function mayAssignRoomRights(spaceId: string): Promise<boolean> {
  return houseRolesAsync('mayAssignRoomRights', { spaceId: T(spaceId) }, rules());
}

// ── Schreib-Helfer (für die UI in 524by) ──────────────────────────────────────

/**
 * Gründer/Verwalter-Action: einem Mitglied in einem Raum ein Rechte-Set vergeben
 * (oder ändern) — signieren, lokal speichern UND an die Haus-Mitglieder pushen.
 * Stempelt `updatedAt` frisch (jeder Speichervorgang gewinnt LWW gegen den
 * Vorstand); der Stempel steht MIT im Signier-String.
 *
 * Liefert `null`, wenn ich nicht unterschreiben darf oder kann (kein Gründer und
 * keine wirksame Vollmacht, oder kein Konto-Zertifikat). Dann wird BEWUSST auch
 * lokal nichts geschrieben: ein Recht, das kein anderes Gerät annimmt, würde nur
 * eine Rechte-Lage vortäuschen, die es nicht gibt.
 */
export async function setMemberRoomRights(
  spaceId: string,
  roomId: string,
  memberDeviceId: string,
  rights: RoomCloudRights,
): Promise<RoomCloudRightRecord | null> {
  return written('setMemberRoomRights', { spaceId: T(spaceId), roomId: T(roomId), memberDeviceId: T(memberDeviceId), rights: T(rights) }, spaceId);
}

/**
 * Gründer/Verwalter-Action: einem Mitglied den Zugriff auf einen Raum ganz
 * entziehen. Der Entzug ist selbst ein signierter Nachweis (`revoked: true`) —
 * nur so hält er gegen einen replayten alten Datensatz und einen alten
 * Schnappschuss. Lokal: Lösch-Notiz + Datensatz weg + Nachweis ins Archiv (er
 * reist mit jedem künftigen Schnappschuss mit).
 *
 * Liefert `false`, wenn ich nicht unterschreiben darf/kann — dann bleibt der
 * Datensatz stehen (ein lokaler Entzug ohne Nachweis käme beim nächsten
 * Schnappschuss ohnehin zurück).
 */
export async function removeMemberRoomRights(
  spaceId: string,
  roomId: string,
  memberDeviceId: string,
): Promise<boolean> {
  return written('removeMemberRoomRights', { spaceId: T(spaceId), roomId: T(roomId), memberDeviceId: T(memberDeviceId) }, spaceId);
}

/**
 * BESTANDS-NACHBEGLAUBIGUNG (nur Gründer-Gerät): Datensätze aus der Zeit vor 898
 * tragen keinen Nachweis — sie bleiben lokal gültig, würden aber von keinem
 * frisch aktualisierten Gerät mehr angenommen. Der Gründer signiert sie darum
 * still nach, MIT ihrem ursprünglichen `updatedAt`: die LWW-Reihenfolge bleibt
 * damit unverändert, es kommt nur der fehlende Nachweis dazu.
 *
 * Bewusst nur der Gründer-Pfad: ein Bevollmächtigter dürfte den alten Zeitpunkt
 * gar nicht decken (seine Vollmacht war damals evtl. noch nicht ausgestellt).
 * Touch-frei — ohne Konto-Zertifikat passiert nichts und der nächste Anlauf
 * versucht es erneut. Liefert die Zahl der nachbeglaubigten Datensätze.
 */
export async function backfillRoomRightsGrants(spaceId: string): Promise<number> {
  return written('backfillRoomRightsGrants', { spaceId: T(spaceId) }, spaceId);
}

// ── Schnappschuss (Catch-up beim Haus-Öffnen / Beitritt) ──────────────────────

/**
 * Der Schnappschuss als Folge von Nachrichten: erst die signierten Entzüge, dann
 * die Datensätze. Die unsignierten Lösch-Notizen hängen an der ERSTEN Nachricht —
 * sie werden nur noch mitgeschickt, damit Bestands-Geräte Löschungen mitbekommen;
 * beim Empfang nimmt sie niemand mehr an (siehe Typ-Doku).
 */
export function buildSnapshots(spaceId: string): RoomRightsSnapshotMessage[] {
  // Each message stays below the sync's body bound (300 KB raw, the core cuts it).
  return houseRoles('buildSnapshots', { spaceId: T(spaceId) }, TOMB_RULES);
}

/**
 * Beim Öffnen eines Hauses die Raum-Rechte P2P nachfragen — jedes online
 * erreichbare Mitglied antwortet mit seinem Schnappschuss (LWW-Merge beim
 * Empfänger). Fire-and-forget.
 */
export function requestRoomRights(spaceId: string): void {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  broadcastToSpace(spaceId, {
    kind: 'space-room-rights',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: nowIso(),
  });
}

// ── Empfangs-Verarbeitung (aufgerufen aus use-inbox-listener) ─────────────────

/**
 * Der Umschlag, in dem eine Raum-Rechte-Nachricht ankommt (`space_sync_enc`).
 *
 * Beide Felder stammen VOM UMSCHLAG, nicht aus dem Rumpf: `spaceId` ist die
 * Klartext-Routing-Hilfe, `senderDeviceId` die Olm-authentifizierte
 * Absender-Id (sie entschlüsselt nur mit der passenden 1:1-Session, ist also
 * das Einzige, was der Absender nicht behaupten kann — **S17**).
 */
export interface RoomRightsEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

export async function applyIncomingRoomRights(
  message: RoomRightsMessage,
  envelope: RoomRightsEnvelope,
): Promise<void> {
  // The house boundary (1529: only a member of this house, by the envelope's
  // authenticated sender, gets anything), the signed records and withdrawals
  // and the snapshot to the asking member are the core's.
  await written<void>('applyIncomingRoomRights', { message: T(message), envelope: T(envelope) }, envelope?.spaceId ?? '');
}
