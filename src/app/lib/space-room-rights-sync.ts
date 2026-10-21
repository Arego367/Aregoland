/**
 * Raum-Wolke-Rechte-Sync (Aufgabe 524bx) — die raum-gebundenen Datei-Rechte eines
 * Hauses (pro Raum, pro Mitglied: sehen / hochladen / löschen) leben lokal auf den
 * Geräten der Mitglieder und gleichen sich P2P über die bestehende HAUS-Sync
 * (`sendSpaceSync` / der opake `space_sync_enc`-Envelope, libsignal 1:1) zwischen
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

import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";
import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces } from "@/app/lib/spaces-domain";
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import {
  createRoomRightsGrant,
  resolveRoomRightsSigner,
  verifyRoomRightsGrant,
  type RoomRightsGrant,
} from "@/app/lib/space-room-rights-signature";
import { type RoleDelegation } from "@/app/lib/space-role-signature";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  type TombstoneBundle,
} from "@/app/lib/device-sync-tombstones";
import { writeLocal, readLocalList, localKey } from "@/app/lib/local-store";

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

const STORE = {
  key: ROOM_RIGHTS_KEY,
  revokedKey: ROOM_RIGHTS_REVOKED_KEY,
  pot: 'space_room_rights',     // Lösch-Notiz-Topf (Aufgabe 370)
  notify: 'aregoland-space-room-rights-changed',
};

/**
 * Obergrenze des Entzugs-Archivs, JE HAUS (neueste zuerst). A revocation is kept
 * WITHOUT a time limit: a room-rights grant itself never expires, so the archived
 * revocation is the only thing that keeps a revoked member's old, genuinely
 * signed grant out — once it aged out (formerly after 180 days, together with the
 * local removal note) that grant was accepted again. A revocation is small; the
 * cap only bounds the archive of a house with very many changes.
 */
const MAX_REVOCATIONS_PER_SPACE = 500;
/** At most this many records and revocations are taken from ONE snapshot
 *  message (each costs a signature chain check on the main thread). A real
 *  snapshot is cut at ~300 KB, far below this. */
const MAX_SNAPSHOT_ITEMS = 400;

/** Stabile Record-Id aus Raum + Mitglieds-Gerät. */
export function roomRightId(roomId: string, memberDeviceId: string): string {
  return `${roomId}:${memberDeviceId}`;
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
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-room-rights';
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function isStoredRecord(r: unknown): r is RoomCloudRightRecord {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  return typeof o.spaceId === 'string' && typeof o.id === 'string' && typeof o.roomId === 'string'
    && typeof o.memberDeviceId === 'string' && typeof o.updatedAt === 'string';
}

/** The stored records — only well-formed rows (a damaged entry is skipped, not
 *  allowed to break every reader); read through the shelf like the writes. */
function safeRead(): RoomCloudRightRecord[] {
  return readLocalList<unknown>(STORE.key).filter(isStoredRecord);
}

function safeWrite(list: RoomCloudRightRecord[]): void {
  writeLocal(STORE.key, JSON.stringify(list));
}

/**
 * Nur die bekannten Felder übernehmen — ein eingehender Datensatz darf keine
 * Fremd-Felder in unsere Ablage schmuggeln (die Signatur deckt sie nicht).
 */
function sanitizeRecord(rec: RoomCloudRightRecord): RoomCloudRightRecord {
  return {
    spaceId: rec.spaceId,
    id: rec.id,
    updatedAt: rec.updatedAt,
    roomId: rec.roomId,
    memberDeviceId: rec.memberDeviceId,
    canSee: !!rec.canSee,
    canUpload: !!rec.canUpload,
    canDelete: !!rec.canDelete,
    ...(rec.grant ? { grant: rec.grant } : {}),
  };
}

// ── Entzugs-Archiv (signierte Lösch-Nachweise) ────────────────────────────────

function isStoredRevocation(g: unknown): g is RoomRightsGrant {
  if (!g || typeof g !== 'object') return false;
  const o = g as Record<string, unknown>;
  return typeof o.space_id === 'string' && typeof o.room_id === 'string'
    && typeof o.target_device_id === 'string' && typeof o.updated_at === 'string';
}

function readRevocations(): RoomRightsGrant[] {
  return readLocalList<unknown>(STORE.revokedKey).filter(isStoredRevocation);
}

function writeRevocations(list: RoomRightsGrant[]): void {
  const sorted = list
    .slice()
    .sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0));
  const perSpace = new Map<string, number>();
  const kept = sorted.filter((g) => {
    const n = perSpace.get(g.space_id) ?? 0;
    if (n >= MAX_REVOCATIONS_PER_SPACE) return false;
    perSpace.set(g.space_id, n + 1);
    return true;
  });
  writeLocal(STORE.revokedKey, JSON.stringify(kept));
}

/** Time (ms) of the newest archived revocation of this record, or 0. */
function revokedAtMs(id: string): number {
  let at = 0;
  for (const g of readRevocations()) {
    if (roomRightId(g.room_id, g.target_device_id) !== id) continue;
    at = Math.max(at, Date.parse(g.updated_at) || 0);
  }
  return at;
}

/** Einen geprüften Entzugs-Nachweis ablegen (pro Datensatz nur den neuesten). */
function storeRevocation(grant: RoomRightsGrant): void {
  const id = roomRightId(grant.room_id, grant.target_device_id);
  const at = Date.parse(grant.updated_at) || 0;
  const rest = readRevocations().filter((g) => {
    if (roomRightId(g.room_id, g.target_device_id) !== id) return true;
    return (Date.parse(g.updated_at) || 0) > at;
  });
  if (rest.some((g) => roomRightId(g.room_id, g.target_device_id) === id)) {
    writeRevocations(rest);                 // ein neuerer Entzug liegt schon vor
    return;
  }
  writeRevocations([...rest, grant]);
}

/** Entzüge eines Datensatzes wegräumen, die ein neuerer Nachweis überholt hat. */
function dropStaleRevocations(id: string, upToMs: number): void {
  const all = readRevocations();
  const kept = all.filter((g) =>
    roomRightId(g.room_id, g.target_device_id) !== id || (Date.parse(g.updated_at) || 0) > upToMs);
  if (kept.length !== all.length) writeRevocations(kept);
}

/** Die Entzugs-Nachweise eines Hauses (für den Schnappschuss). */
function revocationsForSpace(spaceId: string): RoomRightsGrant[] {
  return readRevocations().filter((g) => g.space_id === spaceId);
}

function dispatch(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STORE.notify));
  }
}

// ── Lese-Helfer ───────────────────────────────────────────────────────────────

/** Alle Rechte-Records eines Hauses aus der lokalen Ablage. */
export function readRoomRights(spaceId: string): RoomCloudRightRecord[] {
  return safeRead().filter((r) => r.spaceId === spaceId);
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
  // A record stays in the pot when its member is removed (only purging the
  // house clears it). Rights count for CURRENT members only — otherwise a
  // removed member kept see/upload/delete at the bridge, and got them back the
  // moment he was re-admitted with the same device.
  if (!isSpaceMemberDevice(spaceId, memberDeviceId)) return null;
  const id = roomRightId(roomId, memberDeviceId);
  return safeRead().find((r) => r.id === id && r.spaceId === spaceId) ?? null;
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

function internalSaveRecord(record: RoomCloudRightRecord): boolean {
  if (isResurrection(STORE.pot, record.id, ts(record.updatedAt))) return false;
  // The local removal note ages out; the signed revocation does not. A grant
  // not newer than an archived revocation of the same record stays out.
  if (revokedAtMs(record.id) >= ts(record.updatedAt)) return false;
  const all = safeRead();
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(STORE.pot, record.id);
  // Ein nachweislich neuerer Nachweis überholt den archivierten Entzug — sonst
  // schleppten wir ihn ewig durch jeden Schnappschuss mit.
  dropStaleRevocations(record.id, ts(record.updatedAt));
  safeWrite(all);
  dispatch();
  return true;
}

function internalRemoveRecord(id: string, deletedAtMs = Date.now()): boolean {
  markTombstone(STORE.pot, id, deletedAtMs);
  const all = safeRead();
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(filtered);
  dispatch();
  return true;
}

// ── Empfänger-Auflösung + Broadcast über die Haus-Sync ────────────────────────

/** Die Mitglieder-DeviceIds eines Hauses (ohne self), Gründer inklusive. */
function spaceRecipients(spaceId: string): string[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const ids = new Set<string>();
  for (const m of space.members) if (m.deviceId) ids.add(m.deviceId);
  if (space.founderId) ids.add(space.founderId);
  ids.delete(me);
  ids.delete('aregoland');
  return Array.from(ids);
}

function broadcastToSpace(spaceId: string, message: RoomRightsMessage): void {
  for (const recipient of spaceRecipients(spaceId)) {
    sendSpaceSync(recipient, message).catch(() => {});
  }
}

/** Retry delays for a rights change a member did not receive (offline). */
const CHANGE_RETRY_DELAYS_MS = [30_000, 120_000, 600_000];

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
        if (res.ok || res.reason === 'rejected' || round >= CHANGE_RETRY_DELAYS_MS.length) return;
        setTimeout(() => {
          // Still a recipient of this house? (removed meanwhile → stop)
          if (!spaceRecipients(spaceId).includes(recipient)) return;
          attempt(recipient, round + 1);
        }, CHANGE_RETRY_DELAYS_MS[round]);
      });
  };
  for (const recipient of spaceRecipients(spaceId)) attempt(recipient, 0);
}

// ── Autoritäts-Kontext (Gründer + geprüfte Vollmachten des Hauses) ────────────

interface SpaceAuthority {
  founderId: string;
  /** Die am Haus gespeicherten Vollmachten (beim Empfang bereits verifiziert). */
  delegations: RoleDelegation[];
  roleDelegationsRaw: unknown;
}

function spaceAuthority(spaceId: string): SpaceAuthority | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space?.founderId) return null;
  const raw = (space as { roleDelegations?: RoleDelegation[] }).roleDelegations;
  return {
    founderId: space.founderId,
    delegations: Array.isArray(raw) ? raw : [],
    roleDelegationsRaw: raw,
  };
}

/**
 * Darf ICH in diesem Haus Raum-Rechte vergeben? Die Oberfläche fragt das, um die
 * Häkchen auszuschalten, statt eine Änderung zu schreiben, die jeder Empfänger
 * verwirft (898: nur Gründer + Bevollmächtigte).
 */
export async function mayAssignRoomRights(spaceId: string): Promise<boolean> {
  const auth = spaceAuthority(spaceId);
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!auth || !me) return false;
  const signer = await resolveRoomRightsSigner({
    spaceId, founderId: auth.founderId, roleDelegations: auth.roleDelegationsRaw, myDeviceId: me,
  });
  return signer.allowed;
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
  const auth = spaceAuthority(spaceId);
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!auth || !me) return null;
  const signer = await resolveRoomRightsSigner({
    spaceId, founderId: auth.founderId, roleDelegations: auth.roleDelegationsRaw, myDeviceId: me,
  });
  if (!signer.allowed) return null;
  const updatedAt = nowIso();
  const grant = await createRoomRightsGrant({
    spaceId, roomId, targetDeviceId: memberDeviceId,
    rights, updatedAt, founderId: auth.founderId,
    delegation: signer.delegation,
    allowTouch: true,   // bewusste Bedien-Aktion → einmaliger Beglaubigungs-Touch ok
  });
  if (!grant) return null;
  const record: RoomCloudRightRecord = {
    spaceId,
    id: roomRightId(roomId, memberDeviceId),
    updatedAt,
    roomId,
    memberDeviceId,
    canSee: !!rights.canSee,
    canUpload: !!rights.canUpload,
    canDelete: !!rights.canDelete,
    grant,
  };
  const isNew = !getMemberRoomRights(spaceId, roomId, memberDeviceId);
  internalSaveRecord(record);
  broadcastChangeToSpace(spaceId, {
    kind: 'space-room-rights',
    op: isNew ? 'add' : 'update',
    space_id: spaceId,
    record,
    ts: nowIso(),
  });
  return record;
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
  const auth = spaceAuthority(spaceId);
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!auth || !me) return false;
  const signer = await resolveRoomRightsSigner({
    spaceId, founderId: auth.founderId, roleDelegations: auth.roleDelegationsRaw, myDeviceId: me,
  });
  if (!signer.allowed) return false;
  const updatedAt = nowIso();
  const grant = await createRoomRightsGrant({
    spaceId, roomId, targetDeviceId: memberDeviceId,
    rights: { canSee: false, canUpload: false, canDelete: false },
    revoked: true, updatedAt, founderId: auth.founderId,
    delegation: signer.delegation,
    allowTouch: true,
  });
  if (!grant) return false;
  const id = roomRightId(roomId, memberDeviceId);
  const at = Date.parse(updatedAt) || Date.now();
  storeRevocation(grant);
  internalRemoveRecord(id, at);   // setzt die Lösch-Notiz auf den signierten Zeitpunkt
  broadcastChangeToSpace(spaceId, {
    kind: 'space-room-rights',
    op: 'remove',
    space_id: spaceId,
    record_id: id,
    revocation: grant,
    ts: nowIso(),
  });
  return true;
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
  const auth = spaceAuthority(spaceId);
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!auth || !me || me !== auth.founderId) return 0;
  // 3510cd: also a grant by a former founder, or signed with an account key
  // that has since been retired — the same rights, signed anew.
  const all0 = safeRead().filter((r) => r.spaceId === spaceId);
  const pending: typeof all0 = [];
  for (const r of all0) {
    if (!r.grant || r.grant.founder_id !== auth.founderId || await signedWithRetiredKey(r.grant)) pending.push(r);
  }
  if (pending.length === 0) return 0;
  let done = 0;
  for (const rec of pending) {
    const grant = await createRoomRightsGrant({
      spaceId,
      roomId: rec.roomId,
      targetDeviceId: rec.memberDeviceId,
      rights: { canSee: !!rec.canSee, canUpload: !!rec.canUpload, canDelete: !!rec.canDelete },
      updatedAt: rec.updatedAt,
      founderId: auth.founderId,
      allowTouch: false,
    });
    if (!grant) break;   // kein Zertifikat → auch die übrigen scheitern
    // Frisch re-lesen: zwischen zwei Signaturen kann ein Sync eingetroffen sein.
    const all = safeRead();
    const idx = all.findIndex((r) => r.id === rec.id && r.spaceId === spaceId);
    if (idx < 0 || all[idx].grant !== rec.grant || all[idx].updatedAt !== rec.updatedAt) continue;
    all[idx] = { ...all[idx], grant };
    safeWrite(all);
    done++;
  }
  if (done > 0) dispatch();
  return done;
}

// ── Schnappschuss (Catch-up beim Haus-Öffnen / Beitritt) ──────────────────────

/**
 * Byte-Budget je Schnappschuss-Nachricht. Der Schnappschuss reist im
 * libsignal-Envelope über `POST /space-sync`, dessen Body bei 1 MiB hart
 * abgewiesen wird (`SPACE_SYNC_MAX_BODY_BYTES`) — und ein abgewiesener
 * Schnappschuss ist ein STILLER Verlust. Seit 898 trägt jeder Datensatz seinen
 * Nachweis (zwei Schlüssel + Zertifikat + Signatur, ~1,5 KB statt ~200 B), ein
 * großes Haus reißt die Grenze also leicht. Darum wird der Schnappschuss in
 * mehrere Nachrichten geteilt; 300 KB roh lassen genug Luft für Base64 +
 * Envelope-Aufschlag. Jede Nachricht ist für sich gültig und mergebar — die
 * Reihenfolge ist unerheblich (beide Seiten vergleichen den Zeit-Anker).
 */
const SNAPSHOT_BUDGET_BYTES = 300_000;

function chunkBySize<T>(items: readonly T[], budget: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const item of items) {
    const s = JSON.stringify(item)?.length ?? 0;
    if (cur.length > 0 && size + s > budget) { out.push(cur); cur = []; size = 0; }
    cur.push(item);
    size += s;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Der Schnappschuss als Folge von Nachrichten: erst die signierten Entzüge, dann
 * die Datensätze. Die unsignierten Lösch-Notizen hängen an der ERSTEN Nachricht —
 * sie werden nur noch mitgeschickt, damit Bestands-Geräte Löschungen mitbekommen;
 * beim Empfang nimmt sie niemand mehr an (siehe Typ-Doku).
 */
export function buildSnapshots(spaceId: string): RoomRightsSnapshotMessage[] {
  const head = { kind: 'space-room-rights' as const, op: 'snapshot' as const, space_id: spaceId };
  const out: RoomRightsSnapshotMessage[] = [];
  for (const revocations of chunkBySize(revocationsForSpace(spaceId), SNAPSHOT_BUDGET_BYTES)) {
    out.push({ ...head, records: [], tombstones: {}, revocations, ts: nowIso() });
  }
  for (const records of chunkBySize(readRoomRights(spaceId), SNAPSHOT_BUDGET_BYTES)) {
    out.push({ ...head, records, tombstones: {}, revocations: [], ts: nowIso() });
  }
  if (out.length === 0) out.push({ ...head, records: [], tombstones: {}, revocations: [], ts: nowIso() });
  out[0].tombstones = exportTombstones([STORE.pot]);
  return out;
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken. */
function pruneTombstoned(): void {
  const all = safeRead();
  const keep = all.filter((r) => !isResurrection(STORE.pot, r.id, ts(r.updatedAt)));
  if (keep.length !== all.length) {
    safeWrite(keep);
    dispatch();
  }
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
 * 898 — das Empfangs-Gate für EINEN Datensatz: er zählt nur, wenn sein Nachweis
 * die berechtigte Quelle belegt UND lückenlos an genau diesen Datensatz bindet
 * (Haus, Raum, Ziel-Gerät, Zeit-Anker UND die drei Häkchen). Sonst könnte ein
 * echter Nachweis abgeschrieben und der Datensatz drumherum verändert werden.
 */
async function verifyIncomingRecord(
  rec: RoomCloudRightRecord | undefined,
  spaceId: string,
  auth: SpaceAuthority,
  now: number,
): Promise<RoomCloudRightRecord | null> {
  if (!rec || typeof rec !== 'object') return null;
  if (rec.spaceId !== spaceId) return null;
  if (typeof rec.roomId !== 'string' || !rec.roomId) return null;
  if (typeof rec.memberDeviceId !== 'string' || !rec.memberDeviceId) return null;
  if (rec.id !== roomRightId(rec.roomId, rec.memberDeviceId)) return null;
  if (typeof rec.updatedAt !== 'string' || !ts(rec.updatedAt)) return null;
  const grant = rec.grant;
  if (!grant) return null;   // Bestand bleibt lokal, wandert aber nicht mehr ein
  // Der Nachweis deckt die Häkchen — der Datensatz muss ihnen entsprechen.
  if (!!grant.can_see !== !!rec.canSee) return null;
  if (!!grant.can_upload !== !!rec.canUpload) return null;
  if (!!grant.can_delete !== !!rec.canDelete) return null;
  // 3510ce: never a record whose grant was signed with a retired account key.
  // A withdrawal (applyVerifiedRevocation) still counts: a retired key can
  // only take a right back that way, never hand one out.
  if (await signedWithRetiredKey(grant)) return null;
  const ok = await verifyRoomRightsGrant(grant, {
    spaceId,
    founderId: auth.founderId,
    roomId: rec.roomId,
    targetDeviceId: rec.memberDeviceId,
    updatedAt: rec.updatedAt,
    revoked: false,
    knownDelegations: auth.delegations,
    now,
  });
  return ok ? sanitizeRecord(rec) : null;
}

/** 898 — Gate für einen Entzugs-Nachweis; angewandt heißt: Lösch-Notiz + Datensatz weg. */
async function applyVerifiedRevocation(
  grant: RoomRightsGrant | undefined,
  spaceId: string,
  auth: SpaceAuthority,
  now: number,
): Promise<boolean> {
  if (!grant || typeof grant !== 'object') return false;
  const ok = await verifyRoomRightsGrant(grant, {
    spaceId, founderId: auth.founderId, revoked: true,
    knownDelegations: auth.delegations, now,
  });
  if (!ok) return false;
  const id = roomRightId(grant.room_id, grant.target_device_id);
  const at = Date.parse(grant.updated_at) || now;
  // Gegenrichtung zum Replay-Schutz: ein Entzug ist ein Nachweis MIT Zeitpunkt.
  // Liegt bei uns ein NEUERER Nachweis (der Gründer hat das Recht nach dem Entzug
  // wieder vergeben), darf ein — echt signierter, aber alter — Entzug ihn nicht
  // abräumen. Sonst könnte ein Angreifer jede Wieder-Vergabe per Replay des alten
  // Entzugs dauerhaft aushebeln.
  const local = safeRead().find((r) => r.id === id);
  if (local && ts(local.updatedAt) > at) return true;
  storeRevocation(grant);
  internalRemoveRecord(id, at);   // setzt die Lösch-Notiz auf den signierten Zeitpunkt
  return true;
}

/**
 * Der Umschlag, in dem eine Raum-Rechte-Nachricht ankommt (`space_sync_enc`).
 *
 * Beide Felder stammen VOM UMSCHLAG, nicht aus dem Rumpf: `spaceId` ist die
 * Klartext-Routing-Hilfe, `senderDeviceId` die libsignal-authentifizierte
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
  if (!message || !message.space_id) return;
  const spaceId = envelope?.spaceId ?? '';
  const sender = (envelope?.senderDeviceId ?? '').trim();
  // Das Haus steht im Umschlag. Die Nachricht darf es nur wiederholen — weicht
  // sie ab, hat ein Dritter (Server) umgeleitet oder der Absender geschummelt.
  if (!spaceId || message.space_id !== spaceId) return;
  // 1529: DIE HAUS-GRENZE, für JEDE Nachrichten-Art dieses Verfahrens — genau
  // dort, wo der Wolke-Index sie auch zieht.
  //
  // Vorher stand hier nur die Frage, WAS herausgeht („der Schnappschuss gibt nur
  // her, was wir ohnehin schon haben"). Die Frage ist aber, WEM: wer eine
  // libsignal-Leitung zum Antwortenden hatte und die Haus-Kennung kannte, bekam
  // auf blosse Anfrage die internen Raum-Kennungen, die Geräte-Kennungen der
  // Mitglieder samt ihren drei Häkchen und den vollen Gründer-Nachweis — aus
  // einem privaten Haus (gemessen, Tester 1529). Das ist derselbe Riss wie beim
  // Hausstand an Fremde (1274) und dieselbe Klasse wie 1051a.
  //
  // Der Maßstab ist `isSpaceMemberDevice`: Gründer, Mitglied ODER dessen
  // Geschwister-Gerät (1221) — ein Mensch am PC statt am Handy ist derselbe.
  // Ein unbekanntes Haus ist ein Nein (**S10**).
  if (!isSpaceMemberDevice(spaceId, sender)) return;
  // Ohne lokal-vertrauten Gründer gibt es keinen Autoritäts-Anker — dann wird
  // nichts übernommen (fail-closed).
  const auth = spaceAuthority(spaceId);
  const now = Date.now();
  switch (message.op) {
    case 'add':
    case 'update': {
      if (!auth) return;
      const rec = await verifyIncomingRecord(message.record, spaceId, auth, now);
      if (rec) internalSaveRecord(rec);
      break;
    }
    case 'remove': {
      if (!auth) return;
      await applyVerifiedRevocation(message.revocation, spaceId, auth, now);
      break;
    }
    case 'request': {
      // 1529: Der Schnappschuss geht an den AUTHENTIFIZIERTEN Absender, nicht an
      // die im Paket genannte Adresse (`requester_id`, nur noch Bestands-Feld) —
      // sonst liesse ein Anfragender die ganzen Raum-Rechte an ein beliebiges,
      // haus-fremdes Gerät schicken, das er nicht einmal selbst lesen können
      // muss. Wortgleich zum Wolke-Index (`space-cloud-index-sync.ts`).
      if (sender !== (hausIdentity(spaceId)?.deviceId ?? '')) {
        // Vor dem Antworten Bestände nachbeglaubigen (nur auf dem Gründer-Gerät
        // wirksam) — sonst propagierten vor-898-Rechte nie wieder.
        await backfillRoomRightsGrants(spaceId).catch(() => 0);
        for (const snap of buildSnapshots(spaceId)) {
          await sendSpaceSync(sender, snap).catch(() => {});
        }
      }
      break;
    }
    case 'snapshot': {
      if (!auth) return;
      // Erst die Entzüge (setzen die Lösch-Notizen), dann die Datensätze — so
      // kann ein im selben Schnappschuss mitgeschickter alter Datensatz ein
      // entzogenes Recht nicht wiederbeleben. Das Ergebnis hängt NICHT an dieser
      // Reihenfolge (beide Seiten vergleichen den Zeit-Anker: die Lösch-Notiz
      // gegen den Datensatz, der Entzug gegen einen neueren lokalen Nachweis) —
      // sie ist die zweite Sicherung, nicht die einzige.
      const revocations = Array.isArray(message.revocations) ? message.revocations.slice(0, MAX_SNAPSHOT_ITEMS) : [];
      const records = Array.isArray(message.records) ? message.records.slice(0, MAX_SNAPSHOT_ITEMS) : [];
      for (const g of revocations) {
        await applyVerifiedRevocation(g, spaceId, auth, now);
      }
      for (const raw of records) {
        const rec = await verifyIncomingRecord(raw, spaceId, auth, now);
        if (rec) internalSaveRecord(rec);
      }
      pruneTombstoned();
      break;
    }
  }
}
