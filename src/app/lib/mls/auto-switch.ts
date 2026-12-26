// 1216: Automatischer Switch von Sender Keys auf MLS, sobald ein Raum die
// konfigurierte Schwelle erreicht (Aufgabe 1215 Foundation: Threshold,
// Mode-Decision, Lock-Feld). Hier die Auslöser-Logik plus der konkrete
// Bootstrap-Flow für einen Gründer.
//
// Wer löst den Switch aus?
//   * Genau der Gründer-Account des Raums (`founderId`). In Multi-Device-
//     Konstellationen läuft der Switch nur vom Hauptgerät des Gründers.
//     Andere Geräte beobachten via Welcome / Commit, sie initiieren nicht.
//
// Wann?
//   * Beim Beitritt-/Add-Pfad: wenn die neue Mitgliederzahl die Schwelle
//     erreicht UND `encryptionProtocol` noch nicht 'mls' ist.

import { slimForMlsRules, type SpaceLike } from './mode';
import {
  generateKeyPackageBatch,
  storePrivatePackages,
  fetchKeyPackageForUser,
  learnedKeyPackageHere,
  replenishHandshakeKeyPackages,
  keyPackageBatchSize,
  type GeneratedKeyPackage,
} from './key-package';
import {
  mlsBootstrapDone,
  mlsBootstrapOwnKey,
  mlsReconcileDone,
  mlsReconcileWork,
  mlsSwitchGate,
  mlsSwitchGroup,
  mlsHandoverNext,
  type MlsHandoverAt,
  type MlsHandoverWay,
} from './switch-steps';
import {
  bootstrapGroup,
  commitAddMembers,
  commitRemoveMembers,
  hasGroupForSpace,
  joinFromWelcome,
  listGroupMemberIdentities,
} from './group-manager';
import type { MlsWelcomeInner } from './welcome';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { getMlsThreshold } from './threshold';
import {
  publishMlsBroadcast,
  encodeBroadcastMessage,
} from './commit-broadcast';
import { waitForMlsStand } from './group-stand';
import { bytesToBase64, loadMlsGroupRecord, saveMlsGroupRecord, deleteMlsGroupRecord } from './group-store';
import type { SigningKey } from '@/app/auth/crypto';
import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey } from '@/app/auth/identity';
import { actsForFounder } from '@/app/lib/founder-acting';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import {
  isNodeLeafId,
  planMlsMembership,
  resolveSpaceMemberDevices,
  withHouseNodes,
  type ResolvableMember,
} from '@/app/lib/mls/member-device-resolution';

/** 3510cq: a KeyPackage for one device of the set — the house's node from its checked bundle. */
async function keyPackageFor(myDeviceId: string, spaceId: string, deviceId: string): Promise<string | null> {
  if (isNodeLeafId(deviceId)) {
    const { fetchNodeKeyPackage } = await import('@/app/lib/node-mls');
    return fetchNodeKeyPackage({ myDeviceId, spaceId, nodeId: deviceId });
  }
  return fetchKeyPackageForUser(deviceId);
}

/** 3510cq: the house's nodes with an active grant (they read the house — node-mls.ts). */
async function houseNodesOf(spaceId: string): Promise<string[]> {
  const { houseNodeReadersOf } = await import('@/app/lib/node-sender-keys');
  return houseNodeReadersOf(spaceId);
}

// Konto→Geräte-Auflösung (Aufgabe 340a): Ein Raum-Mitglied steht mit nur EINER
// deviceId in `space.members` — der MLS-Bootstrap muss aber jedes Gerät des
// Kontos als eigenes Leaf aufnehmen und je ein Welcome dorthin fanout-en, sonst
// bekommt ein Zweitgerät nie Welcome/Leaf.
//
// 1253: Das macht NICHT mehr der Server (`POST /mls/account-devices` ist
// entfallen — er beantwortete die Frage „welche Kennungen gehören derselben
// Person", S12). Die Geräte kommen aus dem Haus-Roster, wo jedes Mitglied seine
// Liste selbst unterschreibt. Warum, wie und mit welchen Fallstricken steht
// vollständig in `member-device-resolution.ts`; hier zählt nur die Folge:
// die Auflösung kann nicht mehr „fehlschlagen" wie ein Netz-Aufruf, sie kann
// nur UNVOLLSTÄNDIG sein (`pending` / `complete`).

/** Ergebnis eines Switch-Versuchs. */
export interface MlsSwitchResult {
  triggered: boolean;
  reason: string;
  addedDevices?: number;
  newEpoch?: number;
  /** 1253: Mitglieder, deren Geräte-Auskunft noch fehlt — ihre weiteren Geräte
   *  konnten darum kein Leaf bekommen. Diagnose; sichtbar wird der Wartezustand
   *  auf dem betroffenen Gerät selbst (`spaces.mlsLeafPendingWarning` im
   *  Kanal-Kopf, `SpacesScreen.tsx`). */
  pendingMembers?: number;
}

/** Liefert `true`, wenn der Aufrufer den MLS-Bootstrap jetzt fahren soll.
 *  3510ac: `acting` = dieses Gerät handelt gerade für den Gründer
 *  (`actsForFounder` — jedes Gründer-Gerät, eines zur Zeit; vorher nur das
 *  Hauptgerät des Gründer-Geräts). Single-Writer bleibt: es handelt genau eines. */
export function shouldRunSwitch(args: {
  space: SpaceLike & { founderId?: string };
  acting: boolean;
}): boolean {
  // 4018a: the core's (`mls_group.rs`), at the threshold in force.
  return houseRoles<boolean>('shouldRunSwitch', { space: T(slimForMlsRules(args.space)), acting: T(args.acting), threshold: T(getMlsThreshold()) });
}

/** Bootstrap-Pipeline: KeyPackages anlegen, eigene Group starten, alle
 *  bekannten Mitglieder-Geräte adden, Welcome an jedes neue Gerät verteilen,
 *  Commit über den Raum-WS-Relay broadcasten.
 *
 *  Der Server hält dabei nichts und wird nichts gefragt: die KeyPackages kommen
 *  aus dem P2P gelernten Pool (379e) und die Geräte eines Mitglieds aus seinem
 *  eigenen signierten Beweis im Roster (1253). Er relayt nur den Commit.
 *
 *  Caller-Pflicht: nur dann aufrufen, wenn `shouldRunSwitch` true ist. Die
 *  Funktion ist nicht idempotent bei parallelem Aufruf — `hasGroupForSpace`
 *  schützt vor Doppel-Bootstrap. */
export async function runMlsBootstrap(args: {
  myDeviceId: string;
  registrationId: number;
  signingKey: SigningKey;
  spaceId: string;
  /** Der Roster des Hauses — je Mitglied seine ID und (falls schon angekommen)
   *  sein signierter Geräte-Beweis. 1253: Früher stand hier eine reine ID-Liste
   *  und der Server löste die Geschwister auf. */
  members: readonly ResolvableMember[];
  /** 3510cq: the house's nodes with an active grant — one leaf each. */
  nodes?: readonly string[];
  /** Selbst-zertifizierender Public-Key für den KeyPackage-Upload (Aufgabe 325):
   *  ohne ihn könnten Kinder (kein Verzeichnis-Eintrag) keine KeyPackages
   *  publizieren und an keiner MLS-Gruppe teilnehmen. */
  publicKeyJwk?: JsonWebKey;
}): Promise<MlsSwitchResult> {
  const held = mlsSwitchGroup('bootstrap', await hasGroupForSpace(args.spaceId, args.registrationId));
  if (held) return held;

  // 1) Eigene KeyPackages erzeugen (lokaler Vorrat, private Hälften lokal). Der
  //    Switch nutzt eines lokal für die eigene Group; 379e: kein Server-Upload
  //    mehr — das eigene öffentliche KeyPackage geht im id-Handshake direkt P2P
  //    an die Gegenseiten (replenishHandshakeKeyPackages, Pool).
  const ownBatch = await generateKeyPackageBatch(args.myDeviceId, keyPackageBatchSize());
  storePrivatePackages(ownBatch);
  const ownPublic = ownBatch[0]?.encodedPublic ?? '';
  const noKey = mlsBootstrapOwnKey(ownPublic);
  if (noKey) return noKey;
  // 379e/381: eigenen Handshake-Pool füllen, damit Gegenseiten dieses Gerät
  // künftig direkt P2P (ohne Server-Vorrat) und für MEHRERE Gruppen nacheinander
  // adden können (je Add ein frisches KeyPackage).
  try { await replenishHandshakeKeyPackages(args.myDeviceId); } catch { /* best effort */ }

  // 2) Lokale Group starten (Founder = einziges Leaf).
  await bootstrapGroup({
    myDeviceId: args.myDeviceId,
    registrationId: args.registrationId,
    spaceId: args.spaceId,
    encodedKeyPackage: ownPublic,
  });

  // 3) Mitgliedschaft auf Konto-Ebene auflösen (Aufgabe 340a): jede
  //    Mitglieds-deviceId steht für genau ein Gerät; weitere Geräte derselben
  //    Person sind getrennte deviceIds unter demselben eudi_hash. Erst alle
  //    Geräte-deviceIds (inkl. eigener Zweitgeräte des Gründers) auflösen,
  //    dann je deviceId das eine veröffentlichte KeyPackage holen — wer nichts
  //    hat, wird beim nächsten Switch-Tick nachgezogen (nicht beim ersten Versuch).
  //    Aufgabe 340b: ein KeyPackage je deviceId, keine registration_id-Fanout-Schleife.
  //    1253: aus dem Roster, nicht vom Server.
  const resolution = withHouseNodes(resolveSpaceMemberDevices(args.members), args.nodes);
  const otherMembers = resolution.devices.filter(id => id !== args.myDeviceId);
  const adds: Array<{ deviceId: string; encodedPublic: string }> = [];
  for (const memberId of otherMembers) {
    try {
      const encodedPublic = await keyPackageFor(args.myDeviceId, args.spaceId, memberId);
      if (encodedPublic) adds.push({ deviceId: memberId, encodedPublic });
    } catch {
      /* Mitglied hat kein Bundle — überspringen, kommt im nächsten Tick */
    }
  }

  if (adds.length === 0) {
    return mlsBootstrapDone({ adds: 0, pending: resolution.pending.length });
  }

  // 4) Add-Commit über alle gesammelten Geräte erzeugen, Welcome + Commit
  //    schicken.
  const { newEpoch } = await commitAddsAndFanout({
    myDeviceId: args.myDeviceId,
    registrationId: args.registrationId,
    spaceId: args.spaceId,
    adds,
  });

  return mlsBootstrapDone({ adds: adds.length, newEpoch, pending: resolution.pending.length });
}

/** The Welcome of one added device: the group's Welcome and the device's own KeyPackage (380a). */
export function mlsWelcomeInnerFor(spaceId: string, welcome: string, ownKeyPackage: string, epoch: number): MlsWelcomeInner {
  return houseRoles<MlsWelcomeInner>('mlsWelcomeInner', { spaceId: T(spaceId), welcome: T(welcome), ownKeyPackage: T(ownKeyPackage), epoch: T(epoch) });
}

/** Gemeinsamer Add-Pfad für Bootstrap (340a) und Mitgliedschafts-Abgleich
 *  (340c): erzeugt EINEN Add-Commit über alle übergebenen Geräte-KeyPackages,
 *  fanout-et das Welcome direkt P2P an jedes neue Gerät (380a) und broadcastet
 *  den Commit an die bestehenden Mitglieder. `adds` darf nicht leer sein — sonst
 *  würde commitAddMembers einen reinen Update-Commit (Keyschedule-Rotation) ohne
 *  Welcome erzeugen. */
async function commitAddsAndFanout(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  adds: Array<{ deviceId: string; encodedPublic: string }>;
}): Promise<{ newEpoch: number }> {
  const { welcomeBytes, commitBytes, newEpoch } = await commitAddMembers({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    addKeyPackages: args.adds.map(a => a.encodedPublic),
  });

  if (welcomeBytes) {
    const welcomeBase64 = bytesToBase64(welcomeBytes);
    for (const add of args.adds) {
      const inner = mlsWelcomeInnerFor(args.spaceId, welcomeBase64, add.encodedPublic, newEpoch);
      // 380a: Welcome direkt P2P statt über den entfernten Server-Relay. Die
      // lib kennt den P2PManager nicht — der Outbox-Bridge-Listener (mit
      // Manager-Zugriff, use-p2p-handlers.ts) baut die 1:1-Pair-Room auf, sendet
      // E2E über den DataChannel und puffert bei offline-Gerät in der
      // Welcome-Outbox (Flush beim `connected`-Status, Weck-Ruf bringt online).
      // 3510cq: the house's node has no pair room — its Welcome goes over its Olm line.
      if (isNodeLeafId(add.deviceId)) {
        const { sendMlsWelcomeToNode } = await import('@/app/lib/node-mls');
        if (!(await sendMlsWelcomeToNode({ myDeviceId: args.myDeviceId, nodeId: add.deviceId, inner }).catch(() => false))) {
          console.warn('[mls/auto-switch] welcome to the house node not delivered', add.deviceId);
        }
        continue;
      }
      try {
        window.dispatchEvent(new CustomEvent('aregoland-send-mls-welcome', {
          detail: { targetDeviceId: add.deviceId, inner },
        }));
      } catch (err) {
        console.warn('[mls/auto-switch] welcome-dispatch an', add.deviceId, 'gescheitert', err);
      }
    }
  }

  await publishMlsBroadcast({
    spaceId: args.spaceId,
    message: encodeBroadcastMessage({
      kind: 'commit',
      mlsMessageBytes: commitBytes,
      epoch: newEpoch,
      senderRegistrationId: args.registrationId,
      senderDeviceId: args.myDeviceId,
    }),
  });

  return { newEpoch };
}

/** Entfernt ausgetretene Geräte aus der Gruppe (586be — Forward Secrecy beim
 *  Mitglied-Entfernen): EIN Remove-Commit über alle übergebenen Geräte und
 *  broadcastet ihn an die verbleibenden Mitglieder. Anders als beim Add gibt
 *  es kein Welcome. Liefert `null`, wenn keines der Geräte (mehr) ein Leaf ist
 *  (nichts zu tun). */
async function commitRemovesAndBroadcast(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  removeDeviceIds: string[];
  /** 3301 (U1b): only for test runs, see {@link addSuccessorToMlsGroup}. */
  publish?: typeof publishMlsBroadcast;
}): Promise<{ newEpoch: number; removedCount: number } | null> {
  const result = await commitRemoveMembers({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    removeDeviceIds: args.removeDeviceIds,
  });
  if (!result) return null;

  await (args.publish ?? publishMlsBroadcast)({
    spaceId: args.spaceId,
    message: encodeBroadcastMessage({
      kind: 'commit',
      mlsMessageBytes: result.commitBytes,
      epoch: result.newEpoch,
      senderRegistrationId: args.registrationId,
      senderDeviceId: args.myDeviceId,
    }),
  });

  return { newEpoch: result.newEpoch, removedCount: result.removedCount };
}

// ── 7095: a leaf without a state ───────────────────────────────────────────
//
// A device whose Welcome did not open has a leaf in the group and is therefore
// never „missing“: nobody sent it another Welcome, and it read no message of
// the house for good. It asks in the house's `space-mls:` room
// (`node-mls.ts` `askForGroupAgain`); here the ask waits for the next reconcile.
// The room does not prove who asks, so the ask carries nothing that is used:
// the new package is one this device learned from that very device over their
// pair room.

/** One device is taken in anew at most this often. */
const REJOIN_EVERY_MS = 5 * 60_000;
const rejoinAsks = new Map<string, Set<string>>();
const rejoinTakenAt = new Map<string, number>();

function takeRejoins(spaceId: string): string[] {
  const asked = [...(rejoinAsks.get(spaceId) ?? [])];
  rejoinAsks.delete(spaceId);
  return asked;
}

/** A `rejoin-request` from `deviceId` arrived in the house's room. */
export async function noteRejoinRequest(spaceId: string, deviceId: unknown, now = Date.now()): Promise<void> {
  if (typeof deviceId !== 'string' || !deviceId) return;
  const [{ loadSpaces }, { hausIdentity }, { loadIdentity }] = await Promise.all([
    import('@/app/lib/spaces-domain'), import('@/app/lib/identities/haus-identity'), import('@/app/auth/identity'),
  ]);
  const space = loadSpaces().find((s) => s.id === spaceId);
  const me = hausIdentity(spaceId) ?? loadIdentity();
  if (!space || !me || !actsForFounder(space, me)) return;
  if (!resolveSpaceMemberDevices(space.members).devices.includes(deviceId)) return;
  const key = `${spaceId}|${deviceId}`;
  if (now - (rejoinTakenAt.get(key) ?? -Infinity) < REJOIN_EVERY_MS) return;
  rejoinTakenAt.set(key, now);
  const asked = rejoinAsks.get(spaceId) ?? new Set<string>();
  asked.add(deviceId);
  rejoinAsks.set(spaceId, asked);
  await reconcileMlsMembershipForSpace({ space, identity: me });
}

/** Ergebnis eines Mitgliedschafts-Abgleichs (Aufgabe 340c). */
export interface MlsReconcileResult {
  triggered: boolean;
  reason: string;
  addedDevices?: number;
  removedDevices?: number;
  newEpoch?: number;
  /** 1253: Mitglieder ohne Geräte-Auskunft. Solange > 0 wird nichts entfernt. */
  pendingMembers?: number;
}

/** Aufgabe 340c — spät hinzukommendes Gerät nachträglich in eine bestehende
 *  MLS-Gruppe aufnehmen. Verbindet sich ein Mitglied mit einem weiteren Gerät
 *  (addThisDeviceToEudi), entsteht eine NEUE deviceId unter demselben
 *  eudi_hash; `space.members` ändert sich dabei nicht (ein Mitglieds-Eintrag
 *  pro Konto). Das neue Gerät kann sich nicht selbst in die Gruppe committen —
 *  das kann nur ein bestehendes Mitglied, das den Group-State hält. Darum
 *  gleicht der Gründer (Single-Writer wie beim Switch) periodisch ab:
 *
 *    Soll-Geräte = resolveSpaceMemberDevices(Roster)       (Konto→Geräte, 340a/1253)
 *    Ist-Geräte  = aktuelle Group-Leaves
 *    fehlend     = Soll − Ist − ich selbst    → Add
 *    ausgetreten = Ist − Soll − ich selbst    → Remove (586be)
 *
 *  Für jedes fehlende Gerät mit veröffentlichtem KeyPackage wird via Fanout
 *  (commitAddMembers + Welcome + Commit-Broadcast) nachgezogen. Wer noch kein
 *  KeyPackage hat, kommt im nächsten Tick. 586be: ausgetretene Geräte (Leaf
 *  nicht mehr im Soll) werden per Remove-Commit aus dem Tree geworfen
 *  (Epoch-Rotation → Forward Secrecy); Reihenfolge erst Remove, dann Add.
 *
 *  Das Entfernen läuft NUR bei VOLLSTÄNDIGER Auflösung (`resolution.complete` —
 *  jedes Mitglied hat seine Geräte-Liste ausgestellt, und sei es die leere).
 *  Fehlt auch nur eine, ist der Soll-Satz lückenhaft und ein Leaf außerhalb
 *  davon ununterscheidbar von einem legitimen Zweitgerät, dessen Beweis nur noch
 *  nicht angekommen ist — es rauszuwerfen schnitte einen echten Menschen vom
 *  Haus-Chat ab. Gleiche Vorsicht wie vor 1253 beim `resolved`-Rückfall, nur mit
 *  einer Bedingung, die lokal beantwortbar ist. Voraussetzung im Übrigen: dieses
 *  Gerät hält bereits den lokalen Group-State (`hasGroupForSpace`). */
export async function reconcileMlsMembership(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  members: readonly ResolvableMember[];
  /** 3510cq: the house's nodes with an active grant — one leaf each; a node not in it loses its leaf. */
  nodes?: readonly string[];
}): Promise<MlsReconcileResult> {
  const noGroup = mlsSwitchGroup('reconcile', await hasGroupForSpace(args.spaceId, args.registrationId));
  if (noGroup) return noGroup;

  const resolution = withHouseNodes(resolveSpaceMemberDevices(args.members), args.nodes);
  const currentLeaves = await listGroupMemberIdentities(args.spaceId, args.registrationId);
  // Die Entscheidung selbst ist eine reine Funktion (`planMlsMembership`) — dort
  // steht auch, warum bei unvollständiger Auflösung NICHTS entfernt wird, und
  // dort ist sie ohne MLS und ohne Speicher prüfbar.
  const plan = planMlsMembership({
    myDeviceId: args.myDeviceId,
    resolution,
    currentLeaves,
  });
  // 7095: a device that asked to come in anew has a leaf it cannot use: that
  // leaf goes and it gets a new one — only while a package of its is here, so
  // an ask in another's name never leaves that one outside.
  const again = takeRejoins(args.spaceId).filter((id) => id !== args.myDeviceId
    && resolution.devices.includes(id) && currentLeaves.includes(id) && !plan.stale.includes(id) && learnedKeyPackageHere(id));
  const missing = [...plan.missing, ...again];
  const stale = [...plan.stale, ...again];
  if (again.length) logDiag('connection', `mls:rejoin ${again.length}`, `house=${shortId(args.spaceId)}`);

  // 5986b: what to do and in which order — removes first (forward secrecy
  // has the lead), then the adds — is the core's (`switch-steps.ts`).
  const { stop, work } = mlsReconcileWork({ missing, stale, pending: resolution.pending.length });
  if (stop) return stop;

  let removedDevices = 0;
  let addedDevices = 0;
  let lastEpoch: number | undefined;
  for (const piece of work) {
    if (piece.do === 'remove') {
      const removed = await commitRemovesAndBroadcast({
        myDeviceId: args.myDeviceId,
        registrationId: args.registrationId,
        spaceId: args.spaceId,
        removeDeviceIds: piece.deviceIds,
      });
      if (removed) {
        removedDevices = removed.removedCount;
        lastEpoch = removed.newEpoch;
      }
      continue;
    }
    const adds: Array<{ deviceId: string; encodedPublic: string }> = [];
    for (const memberId of piece.deviceIds) {
      try {
        const encodedPublic = await keyPackageFor(args.myDeviceId, args.spaceId, memberId);
        if (encodedPublic) adds.push({ deviceId: memberId, encodedPublic });
      } catch {
        /* Gerät hat kein Bundle — überspringen, kommt im nächsten Tick */
      }
    }
    if (adds.length > 0) {
      const { newEpoch } = await commitAddsAndFanout({
        myDeviceId: args.myDeviceId,
        registrationId: args.registrationId,
        spaceId: args.spaceId,
        adds,
      });
      addedDevices = adds.length;
      lastEpoch = newEpoch;
    }
  }

  return mlsReconcileDone({ added: addedDevices, removed: removedDevices, newEpoch: lastEpoch, pending: resolution.pending.length });
}

export type { GeneratedKeyPackage };

// ── High-Level-Wrapper für UI-Code ───────────────────────────────────────────

/**
 * SpacesScreen-Helper: prüft die Switch-Bedingung und führt den MLS-Bootstrap
 * aus, ohne den Aufrufer mit registrationId/signingKey-Beschaffung zu
 * belasten. Liefert das `MlsSwitchResult` zurück (für Toast/Debug).
 */
export async function runMlsBootstrapForSpace(args: {
  space: SpaceLike & { id: string; founderId?: string; members: ResolvableMember[] };
  identity: UserIdentity;
  /**
   * 6525l (Aras Q1777): the standing Testhaus of the test devices goes to MLS
   * below the threshold, by the test mode's upkeep (`house.testhaus` step
   * `mls`) — only for that one house; the device's threshold stays as it is,
   * so no other house of the device switches.
   */
  belowThreshold?: boolean;
}): Promise<MlsSwitchResult> {
  // 3510ac: the founder device that acts right now, not only the main one.
  const acting = actsForFounder(args.space, args.identity);
  const due = args.belowThreshold ? args.space.encryptionProtocol !== 'mls' : shouldRunSwitch({ space: args.space, acting });
  const stop = mlsSwitchGate({ run: 'bootstrap', acting, eligible: acting && due });
  if (stop) return stop;
  const signal = await import('@/app/lib/signal');
  // 3301 (H2): the store of the identity this device is in that Haus.
  const { hausSignalScope } = await import('@/app/lib/identities/haus-identity');
  const { registrationId } = await signal.initializeSignal(hausSignalScope(args.space.id));
  return runMlsBootstrap({
    myDeviceId: args.identity.deviceId,
    registrationId: registrationId,
    signingKey: getSigningKey(args.identity),
    spaceId: args.space.id,
    members: args.space.members,
    nodes: await houseNodesOf(args.space.id),
    publicKeyJwk: args.identity.publicKeyJwk,
  });
}

/**
 * SpacesScreen-Helper (Aufgabe 340c): gleicht für einen bereits auf MLS
 * laufenden Raum die Group-Mitgliedschaft mit den tatsächlichen Geräte-Konten
 * ab und zieht spät hinzugekommene Geräte nach. Läuft nur auf dem
 * Gründer-Hauptgerät (Single-Writer wie der Switch selbst) und nur, wenn der
 * Raum schon auf MLS gewechselt ist. Anders als der Bootstrap braucht der
 * Abgleich keinen signingKey — er committet nur Adds auf dem schon
 * vorhandenen lokalen Group-State, er publiziert keine eigenen KeyPackages.
 */
const reconcileInFlight = new Set<string>();
/** 6832: the newest call per house — of several waiting for the group's stand only it goes on (its member list is the newest). */
const reconcileCalls = new Map<string, number>();

export async function reconcileMlsMembershipForSpace(args: {
  space: SpaceLike & { id: string; founderId?: string; members: ResolvableMember[] };
  identity: UserIdentity;
}): Promise<MlsReconcileResult> {
  // 6832: not on a group this device may be behind on (`group-stand.ts`).
  if (args.space.encryptionProtocol === 'mls' && actsForFounder(args.space, args.identity)) {
    const signal = await import('@/app/lib/signal');
    const { hausSignalScope } = await import('@/app/lib/identities/haus-identity');
    const { registrationId } = await signal.initializeSignal(hausSignalScope(args.space.id));
    if (await hasGroupForSpace(args.space.id, registrationId)) {
      const call = (reconcileCalls.get(args.space.id) ?? 0) + 1;
      reconcileCalls.set(args.space.id, call);
      const stand = await waitForMlsStand(args.space.id);
      if (stand !== 'go') return { triggered: false, reason: `group stand: ${stand}` };
      if (reconcileCalls.get(args.space.id) !== call) return { triggered: false, reason: 'newer call' };
    }
  }
  // 3510ac: the acting founder device (single writer — exactly one acts).
  // 586be: Coalescing. Der 3-Min-Tick, der Spaces-Änderungs-Effekt UND der
  // unmittelbare Trigger aus handleRemoveMember können denselben Raum quasi
  // gleichzeitig abgleichen. Ohne Sperre lüden zwei Läufe denselben Group-State,
  // committeten beide darauf und der zweite Commit bräche auf der nächsten
  // Epoch-Grenze (Out-of-Order). Ein Set in-flight-er spaceIds serialisiert das.
  const stop = mlsSwitchGate({
    run: 'reconcile',
    acting: actsForFounder(args.space, args.identity),
    encryptionProtocol: args.space.encryptionProtocol,
    inFlight: reconcileInFlight.has(args.space.id),
  });
  if (stop) return stop;
  reconcileInFlight.add(args.space.id);
  try {
    const signal = await import('@/app/lib/signal');
    const { hausSignalScope } = await import('@/app/lib/identities/haus-identity');
    const { registrationId } = await signal.initializeSignal(hausSignalScope(args.space.id));
    return await reconcileMlsMembership({
      myDeviceId: args.identity.deviceId,
      registrationId: registrationId,
      spaceId: args.space.id,
      members: args.space.members,
      nodes: await houseNodesOf(args.space.id),
    });
  } finally {
    reconcileInFlight.delete(args.space.id);
  }
}


// ── 3301 (U1b, CEO 3301cv): the founder's group goes to his successor ──────
//
// A founder who continues under another of his own identities (card 6.137)
// is the group's committer under the OLD identity's registration. The group
// itself does not name a founder (no extension, a group id of the house), so
// the hand-over is plain MLS: the old founder ADDS the new identity — both on
// this device —, the new identity JOINS from that Welcome locally (a Welcome
// to oneself cannot go over P2P), and once the house knows the new founder,
// the new identity REMOVES the old leaf. Members apply two ordinary commits
// and keep their group; nobody re-joins.

export interface MlsSide { deviceId: string; registrationId: number }

type HandoverAct = () => Promise<boolean | 'none'>;

/** 5986c: runs a hand-over's steps in the order the core names them (`mlsHandoverNext`). */
async function runHandover(way: MlsHandoverWay, spaceId: string, acts: Partial<Record<MlsHandoverAt, HandoverAct>>): Promise<boolean> {
  let locked = false;
  const all: Partial<Record<MlsHandoverAt, HandoverAct>> = {
    lock: async () => {
      if (reconcileInFlight.has(spaceId)) return false;
      reconcileInFlight.add(spaceId);
      locked = true;
      return true;
    },
    ...acts,
  };
  try {
    let at: MlsHandoverAt = 'lock';
    for (;;) {
      const act = all[at];
      if (!act) throw new Error(`mls/handover: no step ${at}`);
      const next = mlsHandoverNext({ way, at, outcome: await act() });
      if (next.then === null) return next.answer;
      at = next.then;
    }
  } finally {
    if (locked) reconcileInFlight.delete(spaceId);
  }
}

/** The record as it was loaded, written back (members never saw what followed). */
async function restoreRecord(record: Awaited<ReturnType<typeof loadMlsGroupRecord>>): Promise<boolean> {
  if (!record) return false;
  const { key: _k, updatedAt: _u, ...rest } = record;
  void _k; void _u;
  await saveMlsGroupRecord(rest);
  return true;
}

/**
 * Step 1, as the OLD founder (the house still bound to him, his line the
 * one the relay takes): add the successor and let it join here. On a failed
 * broadcast the old founder's group state is put back as it was — members
 * never saw the commit — and `false` says nothing changed. 3347e: when the
 * join fails after the add went out, the successor's leaf goes again; if
 * that remove does not go out either, the state the members hold (the add)
 * is put back, and the next membership reconcile removes the leaf. The order
 * and the rollbacks are the core's (`mlsHandoverNext`, 5986c).
 */
export async function addSuccessorToMlsGroup(args: {
  spaceId: string;
  from: MlsSide;
  to: MlsSide;
  /** Only for test runs: the broadcast (the relay line needs a proven session). */
  publish?: typeof publishMlsBroadcast;
  /** Only for test runs: the local join (to make it fail after the add went out). */
  join?: typeof joinFromWelcome;
}): Promise<boolean> {
  const publish = args.publish ?? publishMlsBroadcast;
  let before: Awaited<ReturnType<typeof loadMlsGroupRecord>>;
  let published: Awaited<ReturnType<typeof loadMlsGroupRecord>>;
  let kp: GeneratedKeyPackage | undefined;
  let added: Awaited<ReturnType<typeof commitAddMembers>> | undefined;
  return runHandover('add', args.spaceId, {
    load: async () => !!(before = await loadMlsGroupRecord(args.spaceId, args.from.registrationId)),
    key: async () => {
      [kp] = await generateKeyPackageBatch(args.to.deviceId, 1);
      if (!kp) return false;
      storePrivatePackages([kp]);
      return true;
    },
    commit: async () => {
      added = await commitAddMembers({
        spaceId: args.spaceId,
        registrationId: args.from.registrationId,
        addKeyPackages: [kp!.encodedPublic],
      });
      if (!added.welcomeBytes) console.warn('[mls/handover] add of the successor not published', new Error('mls/handover: no Welcome'));
      return !!added.welcomeBytes;
    },
    publish: async () => {
      try {
        await publish({
          spaceId: args.spaceId,
          message: encodeBroadcastMessage({
            kind: 'commit',
            mlsMessageBytes: added!.commitBytes,
            epoch: added!.newEpoch,
            senderRegistrationId: args.from.registrationId,
            senderDeviceId: args.from.deviceId,
          }),
        });
        return true;
      } catch (err) {
        console.warn('[mls/handover] add of the successor not published', err);
        return false;
      }
    },
    join: async () => {
      try {
        await (args.join ?? joinFromWelcome)({
          myDeviceId: args.to.deviceId,
          registrationId: args.to.registrationId,
          spaceId: args.spaceId,
          welcome: bytesToBase64(added!.welcomeBytes!),
          ownKeyPackage: kp!.encodedPublic,
        });
        return true;
      } catch (err) {
        console.warn('[mls/handover] successor could not join, its leaf goes again', err);
        return false;
      }
    },
    removeSuccessor: async () => {
      published = await loadMlsGroupRecord(args.spaceId, args.from.registrationId);
      try {
        await commitRemovesAndBroadcast({
          myDeviceId: args.from.deviceId,
          registrationId: args.from.registrationId,
          spaceId: args.spaceId,
          removeDeviceIds: [args.to.deviceId],
          publish: args.publish,
        });
        return true;
      } catch {
        return false;
      }
    },
    restoreBefore: () => restoreRecord(before),
    restorePublished: () => restoreRecord(published),
  });
}

/**
 * Step 2, as the NEW founder (the house rebound, the anchor moved): remove the
 * old founder's leaf and drop his local group state. `false` = the remove did
 * not go out (the old leaf stays until the next try; the group keeps working).
 */
export async function removePredecessorFromMlsGroup(args: {
  spaceId: string;
  to: MlsSide;
  fromDeviceId: string;
  fromRegistrationId: number;
  /** Only for test runs: the broadcast (see {@link addSuccessorToMlsGroup}). */
  publish?: typeof publishMlsBroadcast;
}): Promise<boolean> {
  let before: Awaited<ReturnType<typeof loadMlsGroupRecord>>;
  return runHandover('remove', args.spaceId, {
    load: async () => !!(before = await loadMlsGroupRecord(args.spaceId, args.to.registrationId)),
    removeOld: async () => {
      try {
        const removed = await commitRemovesAndBroadcast({
          myDeviceId: args.to.deviceId,
          registrationId: args.to.registrationId,
          spaceId: args.spaceId,
          removeDeviceIds: [args.fromDeviceId],
          publish: args.publish,
        });
        return removed ? true : 'none';
      } catch (err) {
        console.warn('[mls/handover] remove of the predecessor not published', err);
        return false;
      }
    },
    dropOld: async () => {
      await deleteMlsGroupRecord(args.spaceId, args.fromRegistrationId);
      return true;
    },
    restoreBefore: () => restoreRecord(before),
  });
}
