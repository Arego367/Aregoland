// 1216: MLS-Group-Manager — orchestriert Bootstrap / Join / Add / Remove /
// Application-Messages auf Basis der Aregoland-Wire-/Storage-Schichten
// (group-store, key-package, welcome, commit-broadcast).
//
// 3901a: the group operations run on the core's MLS module (openmls,
// `src/app/lib/core/mls-core.ts` → `core/src/wasm_mls.rs`, card 6.141); this
// file is their adapter. It hands the stored bytes in and stores what comes
// back — the core keeps nothing itself. A record still in ts-mls' form opens
// once on the core (card 0.132: the same group, epoch and keys) and is stored
// again in the core's form.
//
// 5986h: which wire form each operation takes, which ids a remove names and
// what a processed commit, resync or application message leads to are the
// core's rules too (`small-rules.ts` → `core/src/cards/house/mls_small.rs`).
//
// Konventionen
// ────────────
// * Eine MLS-Group pro Raum (Aufgabe 1215 Freigabe: „Raum-Granularität").
// * Eine Group-Leaf pro Mitglieder-Gerät — also pro `(deviceId, registrationId)`.
//   `registrationId` ist die `registrationId` der Identität (`signal/signal-store.ts`) (Number, eindeutig pro
//   Gerät, dasselbe ID-Schema wie in der 1:1-Session-Adressierung).
// * Group-ID = UTF-8-Bytes von `aregoland-space:<spaceId>` (in the core).
// * Default-Ciphersuite (Foundation 1215): X25519+AES-128-GCM+SHA-256+Ed25519.

import {
  loadMlsGroupRecord,
  saveMlsGroupRecord,
  bytesToBase64,
  base64ToBytes,
} from './group-store';
import { takePrivatePackage, peekPrivatePackage, replenishHandshakeKeyPackages } from './key-package';
import { DEFAULT_MLS_CIPHERSUITE_NAME } from './ciphersuite';
import { cacheEpochSecret } from './cloud-exporter-cache';
import { mlsApplicationNext, mlsCommitNext, mlsRemoveIds, mlsResyncNext, mlsWireWanted } from './small-rules';

/** The core's MLS module, fetched on first use (never in the start load). */
export async function mlsCore() {
  const { loadMlsModule } = await import('@/app/lib/core/mls-core');
  return loadMlsModule();
}

/** What a group looks like after an operation (`core/src/wasm_mls.rs`). */
interface GroupAfter {
  /** The new state, base64 — what the record keeps. */
  state: string;
  epoch: number;
  members: string[];
  exporterSecret: string;
  ownLeaf: number;
}

/** 596: Signalisiert, dass ein NEUER lokaler MLS-Group-State entstanden ist
 *  (Bootstrap oder Join). Der Commit-Empfänger-Hook (use-mls-commit-receiver)
 *  hört darauf und schaltet sofort den `space-mls:`-Subscriber für den frischen
 *  Raum auf — sonst klaffte zwischen Join und dem nächsten Reeval-Tick ein
 *  Fenster, in dem ein Folge-Commit verpasst würde. Best-effort: ohne window
 *  (Worker/SSR) fällt der Hook auf seinen periodischen Tick zurück. */
export const MLS_GROUPS_CHANGED_EVENT = 'aregoland-mls-groups-changed';
function notifyGroupsChanged(): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(MLS_GROUPS_CHANGED_EVENT));
    }
  } catch {
    /* kein window — Hook nutzt den 30s-Tick */
  }
}

async function persistState(args: {
  spaceId: string;
  registrationId: number;
  after: GroupAfter;
  encodedKeyPackage: string;
}): Promise<void> {
  await saveMlsGroupRecord({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    encodedState: args.after.state,
    encodedKeyPackage: args.encodedKeyPackage,
    epoch: args.after.epoch,
    memberCount: args.after.members.length,
  });
  // 1224a: aktuelles Exporter-Secret in den Haus-Wolke-Schlüssel-Cache. So
  // bleibt jedes Epoch-Geheimnis im IDB, das dieses Gerät selbst miterlebt
  // hat — alte Dateien aus Epoch K bleiben für Members lesbar, die zu K
  // Mitglied waren (Forward Secrecy vom MLS-Pattern).
  try {
    const exporterSecret = base64ToBytes(args.after.exporterSecret);
    if (exporterSecret.length > 0) {
      await cacheEpochSecret({
        spaceId: args.spaceId,
        epoch: args.after.epoch,
        exporterSecret,
        ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME,
      });
    }
  } catch {
    // Cache ist best-effort; ein Fehlschlag darf den Group-State-Persist
    // nicht abbrechen. Folge: später nicht entschlüsselbar, wird beim
    // Decrypt-Versuch sichtbar.
  }
}

/** The stored state of this device's group in the house, in the core's form.
 *  A ts-mls record (card 0.132) opens here once and is stored again. */
async function loadState(args: {
  spaceId: string;
  registrationId: number;
}): Promise<{ state: Uint8Array; encodedKeyPackage: string } | null> {
  const rec = await loadMlsGroupRecord(args.spaceId, args.registrationId);
  if (!rec) return null;
  const m = await mlsCore();
  const opened = JSON.parse(m.mls_group_open(base64ToBytes(rec.encodedState), args.spaceId)) as { state: string; legacy: boolean };
  if (opened.legacy) {
    const info = JSON.parse(m.mls_info(base64ToBytes(opened.state), args.spaceId)) as Omit<GroupAfter, 'state'>;
    await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after: { ...info, state: opened.state }, encodedKeyPackage: rec.encodedKeyPackage });
  }
  return { state: base64ToBytes(opened.state), encodedKeyPackage: rec.encodedKeyPackage };
}

/** The private half of an own key package, from the bag, as the core opens it. */
async function privateFor(m: Awaited<ReturnType<typeof mlsCore>>, encodedKeyPackage: string, what: string): Promise<Uint8Array> {
  const bagValue = takePrivatePackage(encodedKeyPackage);
  if (!bagValue) throw new Error(`mls/group-manager: ${what}`);
  return m.mls_private_open(base64ToBytes(encodedKeyPackage), bagValue);
}

function wireKind(m: Awaited<ReturnType<typeof mlsCore>>, encoded: string): string | undefined {
  return m.mls_wire_kind(base64ToBytes(encoded));
}

export interface BootstrapResult {
  epoch: number;
  encodedKeyPackage: string;
}

/** Erstellt eine frische MLS-Gruppe für den Raum mit genau einem Leaf (dem
 *  bootstrappenden Gerät). Konsumiert ein KeyPackage aus dem lokalen Bag (das
 *  Bootstrap-Gerät kennt sein eigenes PrivateKeyPackage lokal). 379e: es gibt
 *  keinen Server-KeyPackage-Vorrat mehr — fremde KeyPackages kommen direkt P2P. */
export async function bootstrapGroup(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  encodedKeyPackage: string;
}): Promise<BootstrapResult> {
  const m = await mlsCore();
  if (!mlsWireWanted('found', wireKind(m, args.encodedKeyPackage))) {
    throw new Error('mls/group-manager: encodedKeyPackage hat falsches Wire-Format');
  }
  const priv = await privateFor(m, args.encodedKeyPackage, 'PrivateKeyPackage zum Bootstrap-Public nicht im Bag');
  const after = JSON.parse(m.mls_found(priv, args.spaceId)) as GroupAfter;
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after, encodedKeyPackage: args.encodedKeyPackage });
  // 381: Falls das Bootstrap-KP aus dem Handshake-Pool stammte, ist seine private
  // Hälfte nun verbraucht — Pool nachfüllen (idempotent, no-op wenn schon voll).
  void replenishHandshakeKeyPackages(args.myDeviceId).catch(() => { /* best effort */ });
  notifyGroupsChanged();
  return { epoch: after.epoch, encodedKeyPackage: args.encodedKeyPackage };
}

/** Joint einer Group anhand einer Welcome-Inner-Struktur. PrivateKeyPackage
 *  wird aus dem lokalen Bag konsumiert; das passende Public wurde vorher
 *  beim Bootstrap-Sender als `ownKeyPackage` mitgeschickt. */
export async function joinFromWelcome(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  /** Wire-Form `mls_welcome` (Base64). */
  welcome: string;
  /** Eigene KeyPackage-Wire-Form (Base64) — vom Welcome-Inner mitgeschickt. */
  ownKeyPackage: string;
}): Promise<BootstrapResult> {
  const m = await mlsCore();
  if (!mlsWireWanted('joinOwn', wireKind(m, args.ownKeyPackage))) {
    throw new Error('mls/group-manager: ownKeyPackage hat falsches Wire-Format');
  }
  if (!mlsWireWanted('joinWelcome', wireKind(m, args.welcome))) {
    throw new Error('mls/group-manager: welcome-Bytes haben falsches Wire-Format');
  }
  const priv = await privateFor(m, args.ownKeyPackage, 'kein PrivateKeyPackage für angebotenen Welcome');
  // Der RatchetTree steckt als `ratchet_tree`-Extension im GroupInfo des
  // Welcome; so wandert nur der öffentliche Tree über die Leitung, nie der
  // private Gründer-State. The core refuses a Welcome of another house.
  const after = JSON.parse(m.mls_join(priv, base64ToBytes(args.welcome), args.spaceId)) as GroupAfter;
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after, encodedKeyPackage: args.ownKeyPackage });
  // 381: Der Beitritt hat eine private Hälfte verbraucht — Handshake-Pool
  // nachfüllen, damit dieses Gerät noch weiteren MLS-Gruppen beitreten kann.
  void replenishHandshakeKeyPackages(args.myDeviceId).catch(() => { /* best effort */ });
  notifyGroupsChanged();
  return { epoch: after.epoch, encodedKeyPackage: args.ownKeyPackage };
}

/** Fügt eine Liste neuer Mitglieder-Geräte (KeyPackages) in einem Commit
 *  hinzu. Liefert Welcome-Bytes (für die neuen Geräte) und Commit-Bytes
 *  (für die bestehenden Mitglieder). Wenn keine Adds übergeben werden,
 *  wird ein Update-Commit gebildet (Keyschedule-Rotation). */
export async function commitAddMembers(args: {
  spaceId: string;
  registrationId: number;
  addKeyPackages: string[];
}): Promise<{ welcomeBytes: Uint8Array | null; commitBytes: Uint8Array; newEpoch: number }> {
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) throw new Error('mls/group-manager: kein lokaler State für commitAddMembers');
  // Was keine Key-Package-Wire-Form trägt, wird übergangen (wie zuvor).
  const kps = args.addKeyPackages.filter((k) => mlsWireWanted('add', wireKind(m, k)));
  // Der ÖFFENTLICHE RatchetTree reist im Welcome (RFC 9420 §12.4.3.1); der
  // private Gründer-State wird NIE übertragen.
  const res = JSON.parse(m.mls_add(loaded.state, args.spaceId, JSON.stringify(kps))) as GroupAfter & { commit: string; welcome: string | null };
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after: res, encodedKeyPackage: loaded.encodedKeyPackage });
  return {
    welcomeBytes: res.welcome ? base64ToBytes(res.welcome) : null,
    commitBytes: base64ToBytes(res.commit),
    newEpoch: res.epoch,
  };
}

/** Entfernt eine Liste von Mitglieder-Geräten (deviceIds) aus der Gruppe in
 *  EINEM Commit (RFC 9420 Remove-Proposal). Liefert die Commit-Bytes (für die
 *  verbleibenden Mitglieder) und die neue Epoch. Der Remove-Commit trägt
 *  einen frischen UpdatePath: das Schlüssel-Material des betroffenen
 *  Tree-Pfads wird neu gewürfelt, sodass das entfernte Gerät die Secrets der
 *  neuen Epoch NICHT ableiten kann (Forward Secrecy — ab dieser Epoch kann es
 *  keine neuen Raum-Nachrichten mehr entschlüsseln, auch wenn es weiter
 *  Ciphertext über den Relay empfängt). Anders als beim Add entsteht kein
 *  Welcome.
 *
 *  Geräte, die (mehr) kein Leaf im aktuellen Tree sind, werden still
 *  übersprungen. Liefert `null`, wenn am Ende keine Remove-Proposal übrig
 *  bleibt (nichts zu entfernen) oder dieses Gerät keinen lokalen State hat. */
export async function commitRemoveMembers(args: {
  spaceId: string;
  registrationId: number;
  removeDeviceIds: string[];
}): Promise<{ commitBytes: Uint8Array; newEpoch: number; removedCount: number } | null> {
  const removeIds = mlsRemoveIds(args.removeDeviceIds);
  if (removeIds.length === 0) return null;
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  const out = m.mls_remove(loaded.state, args.spaceId, JSON.stringify(removeIds));
  if (out === undefined) return null;
  const res = JSON.parse(out) as GroupAfter & { commit: string; removed: number };
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after: res, encodedKeyPackage: loaded.encodedKeyPackage });
  return { commitBytes: base64ToBytes(res.commit), newEpoch: res.epoch, removedCount: res.removed };
}

type Processed =
  | { kind: 'application'; sender: string; plaintext: string; after: GroupAfter | null }
  | { kind: 'commit'; epoch: number; stillMember: boolean; after: GroupAfter | null }
  | { kind: 'proposal'; after: GroupAfter | null };

/** Processes a received commit (own echoes are filtered out before the call —
 *  tracked via `senderRegistrationId !== own`).
 *
 *  596c — self-removal: if THIS device is thrown out by a Remove commit (the
 *  586be forward-secrecy path), it cannot derive the new epoch. That must not
 *  reach the receiver hook as an error: the hook would read a throw as an
 *  epoch gap and run into an endless 596b resync loop. The core reads the
 *  commit and answers `stillMember: false` with no state to keep; the dead
 *  state is NOT persisted and `{ selfRemoved: true }` goes to the hook, which
 *  tears down record and subscriber. Removes of OTHER members pass normally.
 *  An application message is left for decryptApplicationMessage (null). */
export async function applyIncomingCommit(args: {
  spaceId: string;
  registrationId: number;
  /** Wire-Form (Base64) der MLSMessage. */
  encodedMessage: string;
}): Promise<{ epoch: number } | { selfRemoved: true } | null> {
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  if (!mlsWireWanted('commit', wireKind(m, args.encodedMessage))) return null;
  const res = JSON.parse(m.mls_process(loaded.state, args.spaceId, base64ToBytes(args.encodedMessage))) as Processed;
  const next = mlsCommitNext({ kind: res.kind, stillMember: (res as { stillMember?: boolean }).stillMember, after: !!res.after });
  if (next === 'selfRemoved') return { selfRemoved: true };
  if (next === 'none') return null;
  const after = res.after!;
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after, encodedKeyPackage: loaded.encodedKeyPackage });
  return { epoch: after.epoch };
}

/** 596b — Antwort-Seite des Epoch-Resyncs: erzeugt aus dem EIGENEN aktuellen
 *  Group-State ein GroupInfo-Paket, das ein hinterherhängendes Mitglied zum
 *  Aufschließen braucht. Enthält den ÖFFENTLICHEN RatchetTree (ratchet_tree-
 *  Extension) und den `external_pub`-Schlüssel für den External-Commit — NICHT
 *  den privaten State. Nur ein Mitglied dieser Epoch kann es bilden. Liefert
 *  `null`, wenn dieses Gerät keinen lokalen State hält. */
export async function createResyncGroupInfo(args: {
  spaceId: string;
  registrationId: number;
}): Promise<{ groupInfo: string; epoch: number } | null> {
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  const gi = JSON.parse(m.mls_group_info(loaded.state, args.spaceId)) as { groupInfo: string; epoch: number };
  return { groupInfo: gi.groupInfo, epoch: gi.epoch };
}

/** 596b — requesting side of the epoch resync: catches up with a foreign
 *  GroupInfo (public RatchetTree + external_pub) after a commit was missed, by
 *  external commit (RFC 9420 §12.4.3.2): the core removes the OWN old leaf (by
 *  its signature key, the device's MLS identity in this group) and adds a fresh
 *  one. The returned commit must be broadcast to the room members so that all
 *  of them take over the new epoch.
 *
 *  596d — self-removal in the resync path: if THIS device was removed during an
 *  epoch gap, its leaf is missing from the offered tree. A rejoin then would
 *  break the forward secrecy of 586be (the remove is meant to be final), so the
 *  core checks BEFORE the external commit and answers `{ selfRemoved: true }`
 *  (the hook tears down record + subscriber, as in the 596c live path).
 *
 *  Returns `null` if there is no local state, the GroupInfo is not ahead of the
 *  own state (nothing to catch up), or it is no GroupInfo. */
export async function resyncFromGroupInfo(args: {
  spaceId: string;
  registrationId: number;
  /** Wire-Form `mls_group_info` (Base64) aus createResyncGroupInfo. */
  groupInfo: string;
}): Promise<{ commitBytes: Uint8Array; newEpoch: number } | { selfRemoved: true } | null> {
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  if (!mlsWireWanted('groupInfo', wireKind(m, args.groupInfo))) return null;
  const res = JSON.parse(m.mls_resync(loaded.state, args.spaceId, base64ToBytes(args.groupInfo))) as
    | (GroupAfter & { kind: 'joined'; commit: string })
    | { kind: 'selfRemoved' }
    | { kind: 'notAhead' };
  const next = mlsResyncNext(res.kind);
  if (next === 'selfRemoved') return { selfRemoved: true };
  if (next === 'none') return null;
  const joined = res as GroupAfter & { kind: 'joined'; commit: string };
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after: joined, encodedKeyPackage: loaded.encodedKeyPackage });
  return { commitBytes: base64ToBytes(joined.commit), newEpoch: joined.epoch };
}

/** Verschlüsselt einen Klartext als MLS-Application-Message. */
export async function encryptApplicationMessage(args: {
  spaceId: string;
  registrationId: number;
  plaintext: string;
}): Promise<{ messageBytes: Uint8Array; epoch: number }> {
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) throw new Error('mls/group-manager: kein lokaler State für encryptApplicationMessage');
  const res = JSON.parse(m.mls_encrypt(loaded.state, args.spaceId, new TextEncoder().encode(args.plaintext))) as GroupAfter & { message: string };
  await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after: res, encodedKeyPackage: loaded.encodedKeyPackage });
  return { messageBytes: base64ToBytes(res.message), epoch: res.epoch };
}

/** Entschlüsselt eine empfangene MLS-Application-Message. */
export async function decryptApplicationMessage(args: {
  spaceId: string;
  registrationId: number;
  /** Wire-Form (Base64) der MLSMessage. */
  encodedMessage: string;
}): Promise<{ plaintext: string; epoch: number } | null> {
  const m = await mlsCore();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  if (!mlsWireWanted('application', wireKind(m, args.encodedMessage))) return null;
  const res = JSON.parse(m.mls_process(loaded.state, args.spaceId, base64ToBytes(args.encodedMessage))) as Processed;
  // A commit as private message moves the group (no plaintext); one that
  // removed this device leaves nothing to keep (the commit receiver tears down).
  const next = mlsApplicationNext({ kind: res.kind, after: !!res.after });
  if (next !== 'none') {
    await persistState({ spaceId: args.spaceId, registrationId: args.registrationId, after: res.after!, encodedKeyPackage: loaded.encodedKeyPackage });
  }
  if (next !== 'give') return null;
  const message = res as Extract<Processed, { kind: 'application' }>;
  return { plaintext: new TextDecoder().decode(base64ToBytes(message.plaintext)), epoch: message.after!.epoch };
}

export async function hasGroupForSpace(spaceId: string, registrationId: number): Promise<boolean> {
  const loaded = await loadMlsGroupRecord(spaceId, registrationId);
  return !!loaded;
}

export async function getLocalEpoch(spaceId: string, registrationId: number): Promise<number | null> {
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  return rec ? rec.epoch : null;
}

export async function getLocalKeyPackage(spaceId: string, registrationId: number): Promise<string | null> {
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  if (!rec) return null;
  if (!peekPrivatePackage(rec.encodedKeyPackage)) return null;
  return rec.encodedKeyPackage;
}

/** Listet die deviceIds aller aktuellen Group-Leaves (Aufgabe 340c).
 *  Jedes Leaf trägt ein `basic`-Credential, dessen Identity-Bytes die
 *  Geräte-deviceId sind (siehe key-package.ts: generateKeyPackageBatch).
 *  Damit kann der Mitgliedschafts-Abgleich feststellen, welche Geräte-Konten
 *  schon in der Gruppe sind und welche (z.B. ein spät verbundenes Zweitgerät)
 *  noch fehlen. Liefert `[]`, wenn dieses Gerät keinen lokalen State hat. */
export async function listGroupMemberIdentities(spaceId: string, registrationId: number): Promise<string[]> {
  const loaded = await loadState({ spaceId, registrationId });
  if (!loaded) return [];
  const m = await mlsCore();
  return (JSON.parse(m.mls_info(loaded.state, spaceId)) as { members: string[] }).members;
}

/** The exporter secret of the group's current epoch (the house cloud's key
 *  cache heals from it, `space-cloud-crypto.ts`), or null without a group. */
export async function currentExporterSecret(spaceId: string, registrationId: number): Promise<{ epoch: number; exporterSecret: Uint8Array } | null> {
  const loaded = await loadState({ spaceId, registrationId });
  if (!loaded) return null;
  const m = await mlsCore();
  const info = JSON.parse(m.mls_info(loaded.state, spaceId)) as { epoch: number; exporterSecret: string };
  return { epoch: info.epoch, exporterSecret: base64ToBytes(info.exporterSecret) };
}

/** Test seam: the bytes form of a stored state (base64). */
export { bytesToBase64 };
