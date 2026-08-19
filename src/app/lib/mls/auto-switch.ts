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

import {
  getDesiredEncryptionMode,
  type SpaceLike,
} from './mode';
import {
  generateKeyPackageBatch,
  storePrivatePackages,
  fetchKeyPackageForUser,
  replenishHandshakeKeyPackages,
  KEY_PACKAGE_BATCH_SIZE,
  type GeneratedKeyPackage,
} from './key-package';
import {
  bootstrapGroup,
  commitAddMembers,
  commitRemoveMembers,
  hasGroupForSpace,
  listGroupMemberIdentities,
} from './group-manager';
import type { MlsWelcomeInner } from './welcome';
import {
  publishMlsBroadcast,
  encodeBroadcastMessage,
} from './commit-broadcast';
import { bytesToBase64 } from './group-store';
import type { SigningKey } from '@/app/auth/crypto';
import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey } from '@/app/auth/identity';
import { getSessionToken } from '@/app/auth/session-token';

const SIGNALING_BASE_URL =
  (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

/** Konto→Geräte-Auflösung (Aufgabe 340a). In Aregoland ist eine deviceId
 *  genau EIN Gerät; mehrere Geräte einer Person sind getrennte deviceIds
 *  unter demselben eudi_hash (eudi_identity_link). Ein Raum-Mitglied steht mit
 *  nur EINER deviceId in `space.members` — der MLS-Bootstrap muss aber jedes
 *  Geräte-Konto als eigenes Leaf aufnehmen und je ein Welcome dorthin fanout-en,
 *  sonst bekommt ein Zweitgerät nie Welcome/Leaf.
 *
 *  Diese Auflösung (deviceId → eudi_hash → Geschwister-deviceIds) macht heute
 *  der Server (`POST /mls/account-devices`), weil der eudi_hash ein
 *  Wallet-Geheimnis ist, das ein fremdes Mitglied nicht besitzt. Zurück kommen
 *  nur die Geräte-deviceIds, nie der eudi_hash. Abgespaltene Geräte sind
 *  eigene Konten und werden serverseitig herausgefiltert.
 *
 *  1171L — die Begründung trägt nicht ganz: Ein ABGESPALTENES Profil hat den
 *  Anker sehr wohl (es teilt ihn mit dem Haupt-Konto), und der Endpunkt fragt
 *  nicht, ob Fragender und Ziel etwas miteinander zu tun haben. Seit 1171L
 *  verlangt er wenigstens einen Ausweis, aber zu ist damit nichts: Die
 *  Gruppierung „diese Kennungen sind dieselbe Person" bekommt weiter jeder
 *  ausgewiesene Fragende. Sauber wäre, dass jedes Mitglied seine Geräte selbst
 *  signiert P2P mitteilt (Mechanik gibt es für Kontakte schon,
 *  `device-roster-share.ts`) — ein Umbau am MLS-Kern, entschieden wird er nicht
 *  hier.
 *
 *  Liefert die deduplizierte, flache Liste ALLER Geräte-deviceIds. Bei
 *  Server-Fehler Fallback auf die Eingabe-IDs (jede zählt als Single-Device). */
export async function resolveAccountDevices(deviceIds: string[]): Promise<string[]> {
  return (await resolveAccountDevicesResult(deviceIds)).devices;
}

/** Wie `resolveAccountDevices`, meldet aber zusätzlich, OB die Server-Auflösung
 *  sicher gelang (`resolved`). Wichtig für den Remove-Pfad: bei Server-Fehler
 *  fällt die Auflösung auf die reinen Eingabe-IDs zurück (jede zählt als
 *  Single-Device) — dann fehlen die Geschwister-Geräte echter Mitglieder im
 *  Soll-Satz, und ein naiver „Leaf nicht im Soll = entfernen"-Vergleich würde
 *  legitime Zweitgeräte rauswerfen. Der Aufrufer entfernt darum NUR, wenn
 *  `resolved === true`. */
async function resolveAccountDevicesResult(
  deviceIds: string[],
): Promise<{ devices: string[]; resolved: boolean }> {
  const unique = Array.from(new Set(deviceIds.filter(Boolean)));
  if (unique.length === 0) return { devices: [], resolved: true };
  try {
    // 1171L: Der Server beantwortet die Konto→Geräte-Auflösung nur noch einem
    // ausgewiesenen Aufrufer (`x-session-token` aus dem signierten WS-Handshake).
    // Fehlt der Token — kalter Start, bevor die Inbox-Verbindung stand —, kommt
    // 401 und wir landen im `resolved: false`-Zweig unten: die Eingabe-IDs
    // gelten dann als Single-Device. Das ist derselbe Rückfall wie bei jedem
    // anderen Server-Fehler und ausdrücklich abgesichert (der Remove-Pfad rührt
    // bei `resolved: false` nichts an); der nächste Switch-Tick zieht nach.
    const token = getSessionToken();
    const res = await fetch(`${SIGNALING_BASE_URL}/mls/account-devices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'x-session-token': token } : {}),
      },
      body: JSON.stringify({ device_ids: unique }),
    });
    if (!res.ok) return { devices: unique, resolved: false };
    const json = await res.json();
    const accounts = (json?.accounts ?? {}) as Record<string, unknown>;
    const out = new Set<string>();
    for (const id of unique) {
      const devices = Array.isArray(accounts[id]) ? (accounts[id] as unknown[]) : [id];
      for (const d of devices) if (typeof d === 'string' && d) out.add(d);
    }
    return { devices: out.size ? Array.from(out) : unique, resolved: true };
  } catch {
    return { devices: unique, resolved: false };
  }
}

/** Ergebnis eines Switch-Versuchs. */
export interface MlsSwitchResult {
  triggered: boolean;
  reason: string;
  addedDevices?: number;
  newEpoch?: number;
}

/** Liefert `true`, wenn der Aufrufer (Gründer-Hauptgerät) den MLS-Bootstrap
 *  jetzt fahren soll. */
export function shouldRunSwitch(args: {
  space: SpaceLike & { founderId?: string };
  myDeviceId: string;
  isMainDevice: boolean;
}): boolean {
  if (!args.isMainDevice) return false;
  if (!args.space.founderId || args.space.founderId !== args.myDeviceId) return false;
  if (args.space.encryptionProtocol === 'mls') return false;
  return getDesiredEncryptionMode(args.space) === 'mls';
}

/** Bootstrap-Pipeline: KeyPackages anlegen, eigene Group starten, alle
 *  bekannten Mitglieder-Geräte über Server-KeyPackages adden, Welcome an
 *  jedes neue Gerät verteilen, Commit über den Raum-WS-Relay broadcasten.
 *
 *  Caller-Pflicht: nur dann aufrufen, wenn `shouldRunSwitch` true ist und
 *  ein freier Server-RTT verfügbar ist. Die Funktion ist nicht idempotent
 *  bei parallelem Aufruf — `hasGroupForSpace` schützt vor Doppel-Bootstrap. */
export async function runMlsBootstrap(args: {
  myDeviceId: string;
  registrationId: number;
  identityKey: string;
  signingKey: SigningKey;
  spaceId: string;
  memberDeviceIds: string[];
  /** Selbst-zertifizierender Public-Key für den KeyPackage-Upload (Aufgabe 325):
   *  ohne ihn könnten Kinder (kein Verzeichnis-Eintrag) keine KeyPackages
   *  publizieren und an keiner MLS-Gruppe teilnehmen. */
  publicKeyJwk?: JsonWebKey;
}): Promise<MlsSwitchResult> {
  if (await hasGroupForSpace(args.spaceId, args.registrationId)) {
    return { triggered: false, reason: 'already_bootstrapped' };
  }

  // 1) Eigene KeyPackages erzeugen (lokaler Vorrat, private Hälften lokal). Der
  //    Switch nutzt eines lokal für die eigene Group; 379e: kein Server-Upload
  //    mehr — das eigene öffentliche KeyPackage geht im id-Handshake direkt P2P
  //    an die Gegenseiten (replenishHandshakeKeyPackages, Pool).
  const ownBatch = await generateKeyPackageBatch(args.myDeviceId, KEY_PACKAGE_BATCH_SIZE);
  storePrivatePackages(ownBatch);
  const ownPublic = ownBatch[0]?.encodedPublic;
  if (!ownPublic) return { triggered: false, reason: 'no_keypackage' };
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
  const allRegistrationIds = await resolveAccountDevices(args.memberDeviceIds);
  const otherMembers = allRegistrationIds.filter(id => id !== args.myDeviceId);
  const adds: Array<{ deviceId: string; encodedPublic: string }> = [];
  for (const memberId of otherMembers) {
    try {
      const encodedPublic = await fetchKeyPackageForUser(memberId);
      if (encodedPublic) adds.push({ deviceId: memberId, encodedPublic });
    } catch {
      /* Mitglied hat kein Bundle — überspringen, kommt im nächsten Tick */
    }
  }

  if (adds.length === 0) {
    return { triggered: true, reason: 'bootstrap_only', addedDevices: 0 };
  }

  // 4) Add-Commit über alle gesammelten Geräte erzeugen, Welcome + Commit
  //    schicken.
  const { newEpoch } = await commitAddsAndFanout({
    myDeviceId: args.myDeviceId,
    registrationId: args.registrationId,
    spaceId: args.spaceId,
    adds,
  });

  return {
    triggered: true,
    reason: 'bootstrap_with_members',
    addedDevices: adds.length,
    newEpoch,
  };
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
      const inner: MlsWelcomeInner = {
        v: 1,
        spaceId: args.spaceId,
        welcome: welcomeBase64,
        ownKeyPackage: add.encodedPublic,
        epoch: newEpoch,
      };
      // 380a: Welcome direkt P2P statt über den entfernten Server-Relay. Die
      // lib kennt den P2PManager nicht — der Outbox-Bridge-Listener (mit
      // Manager-Zugriff, use-p2p-handlers.ts) baut die 1:1-Pair-Room auf, sendet
      // E2E über den DataChannel und puffert bei offline-Gerät in der
      // Welcome-Outbox (Flush beim `connected`-Status, Weck-Ruf bringt online).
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
}): Promise<{ newEpoch: number; removedCount: number } | null> {
  const result = await commitRemoveMembers({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    removeDeviceIds: args.removeDeviceIds,
  });
  if (!result) return null;

  await publishMlsBroadcast({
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

/** Ergebnis eines Mitgliedschafts-Abgleichs (Aufgabe 340c). */
export interface MlsReconcileResult {
  triggered: boolean;
  reason: string;
  addedDevices?: number;
  removedDevices?: number;
  newEpoch?: number;
}

/** Aufgabe 340c — spät hinzukommendes Gerät nachträglich in eine bestehende
 *  MLS-Gruppe aufnehmen. Verbindet sich ein Mitglied mit einem weiteren Gerät
 *  (addThisDeviceToEudi), entsteht eine NEUE deviceId unter demselben
 *  eudi_hash; `space.members` ändert sich dabei nicht (ein Mitglieds-Eintrag
 *  pro Konto). Das neue Gerät kann sich nicht selbst in die Gruppe committen —
 *  das kann nur ein bestehendes Mitglied, das den Group-State hält. Darum
 *  gleicht der Gründer (Single-Writer wie beim Switch) periodisch ab:
 *
 *    Soll-Geräte = resolveAccountDevices(alle Mitglieder)   (Konto→Geräte, 340a)
 *    Ist-Geräte  = aktuelle Group-Leaves
 *    fehlend     = Soll − Ist − ich selbst    → Add
 *    ausgetreten = Ist − Soll − ich selbst    → Remove (586be)
 *
 *  Für jedes fehlende Gerät mit veröffentlichtem KeyPackage wird via Fanout
 *  (commitAddMembers + Welcome + Commit-Broadcast) nachgezogen. Wer noch kein
 *  KeyPackage hat, kommt im nächsten Tick. 586be: ausgetretene Geräte (Leaf
 *  nicht mehr im Soll) werden per Remove-Commit aus dem Tree geworfen
 *  (Epoch-Rotation → Forward Secrecy); Reihenfolge erst Remove, dann Add. Das
 *  Entfernen läuft NUR bei sicher gelungener Konto→Geräte-Auflösung
 *  (`resolution.resolved`), sonst würde ein Server-Fehler legitime Zweitgeräte
 *  fälschlich rauswerfen. Voraussetzung: dieses Gerät hält bereits den lokalen
 *  Group-State (`hasGroupForSpace`). */
export async function reconcileMlsMembership(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  memberDeviceIds: string[];
}): Promise<MlsReconcileResult> {
  if (!(await hasGroupForSpace(args.spaceId, args.registrationId))) {
    return { triggered: false, reason: 'no_local_group' };
  }

  const resolution = await resolveAccountDevicesResult(args.memberDeviceIds);
  const sollSet = new Set(resolution.devices);
  const currentLeaves = await listGroupMemberIdentities(args.spaceId, args.registrationId);
  const currentSet = new Set(currentLeaves);
  const missing = resolution.devices.filter(id => id !== args.myDeviceId && !currentSet.has(id));
  // 586be — ausgetretene Geräte: Leaves, die NICHT (mehr) im Soll-Satz stehen.
  // Nur wenn die Konto→Geräte-Auflösung sicher gelang (sonst würde ein
  // transienter Server-Fehler legitime Zweitgeräte fälschlich rauswerfen, da
  // der Fallback-Soll nur die Eingabe-IDs ohne Geschwister-Geräte enthält).
  const stale = resolution.resolved
    ? currentLeaves.filter(id => id !== args.myDeviceId && !sollSet.has(id))
    : [];

  if (missing.length === 0 && stale.length === 0) {
    return { triggered: false, reason: 'already_consistent' };
  }

  // Erst entfernen (Forward Secrecy hat Vorrang — der Ausgetretene soll so früh
  // wie möglich aus dem Schlüssel-Pfad fallen), dann die fehlenden adden.
  let removedDevices = 0;
  let lastEpoch: number | undefined;
  if (stale.length > 0) {
    const removed = await commitRemovesAndBroadcast({
      myDeviceId: args.myDeviceId,
      registrationId: args.registrationId,
      spaceId: args.spaceId,
      removeDeviceIds: stale,
    });
    if (removed) {
      removedDevices = removed.removedCount;
      lastEpoch = removed.newEpoch;
    }
  }

  const adds: Array<{ deviceId: string; encodedPublic: string }> = [];
  for (const memberId of missing) {
    try {
      const encodedPublic = await fetchKeyPackageForUser(memberId);
      if (encodedPublic) adds.push({ deviceId: memberId, encodedPublic });
    } catch {
      /* Gerät hat kein Bundle — überspringen, kommt im nächsten Tick */
    }
  }
  let addedDevices = 0;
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

  if (addedDevices === 0 && removedDevices === 0) {
    return { triggered: false, reason: 'no_keypackages' };
  }
  return {
    triggered: true,
    reason: removedDevices > 0 && addedDevices > 0
      ? 'devices_added_and_removed'
      : removedDevices > 0 ? 'devices_removed' : 'devices_added',
    addedDevices,
    removedDevices,
    newEpoch: lastEpoch,
  };
}

export type { GeneratedKeyPackage };

// ── High-Level-Wrapper für UI-Code ───────────────────────────────────────────

/**
 * SpacesScreen-Helper: prüft die Switch-Bedingung und führt den MLS-Bootstrap
 * aus, ohne den Aufrufer mit registrationId/identityKey/signingKey-Beschaffung zu
 * belasten. Liefert das `MlsSwitchResult` zurück (für Toast/Debug).
 */
export async function runMlsBootstrapForSpace(args: {
  space: SpaceLike & { id: string; founderId?: string; members: { deviceId: string }[] };
  identity: UserIdentity;
}): Promise<MlsSwitchResult> {
  if (!args.identity.isMainDevice) return { triggered: false, reason: 'not_main_device' };
  if (!shouldRunSwitch({ space: args.space, myDeviceId: args.identity.deviceId, isMainDevice: true })) {
    return { triggered: false, reason: 'not_eligible' };
  }
  const signal = await import('@/app/lib/signal');
  const { store, registrationId } = await signal.initializeSignal();
  const identityKeyPair = await store.getIdentityKeyPair();
  if (!identityKeyPair) return { triggered: false, reason: 'no_identity_key' };
  const identityKeyBytes = new Uint8Array(identityKeyPair.pubKey as ArrayBuffer);
  let bin = '';
  for (let i = 0; i < identityKeyBytes.length; i++) bin += String.fromCharCode(identityKeyBytes[i]);
  const identityKeyBase64 = btoa(bin);
  return runMlsBootstrap({
    myDeviceId: args.identity.deviceId,
    registrationId: registrationId,
    identityKey: identityKeyBase64,
    signingKey: getSigningKey(args.identity),
    spaceId: args.space.id,
    memberDeviceIds: args.space.members.map(m => m.deviceId),
    publicKeyJwk: args.identity.publicKeyJwk,
  });
}

/**
 * SpacesScreen-Helper (Aufgabe 340c): gleicht für einen bereits auf MLS
 * laufenden Raum die Group-Mitgliedschaft mit den tatsächlichen Geräte-Konten
 * ab und zieht spät hinzugekommene Geräte nach. Läuft nur auf dem
 * Gründer-Hauptgerät (Single-Writer wie der Switch selbst) und nur, wenn der
 * Raum schon auf MLS gewechselt ist. Anders als der Bootstrap braucht der
 * Abgleich keinen identityKey/signingKey — er committet nur Adds auf dem schon
 * vorhandenen lokalen Group-State, er publiziert keine eigenen KeyPackages.
 */
const reconcileInFlight = new Set<string>();

export async function reconcileMlsMembershipForSpace(args: {
  space: SpaceLike & { id: string; founderId?: string; members: { deviceId: string }[] };
  identity: UserIdentity;
}): Promise<MlsReconcileResult> {
  if (!args.identity.isMainDevice) return { triggered: false, reason: 'not_main_device' };
  if (args.space.founderId !== args.identity.deviceId) return { triggered: false, reason: 'not_founder' };
  if (args.space.encryptionProtocol !== 'mls') return { triggered: false, reason: 'not_mls' };
  // 586be: Coalescing. Der 3-Min-Tick, der Spaces-Änderungs-Effekt UND der
  // unmittelbare Trigger aus handleRemoveMember können denselben Raum quasi
  // gleichzeitig abgleichen. Ohne Sperre lüden zwei Läufe denselben Group-State,
  // committeten beide darauf und der zweite Commit bräche auf der nächsten
  // Epoch-Grenze (Out-of-Order). Ein Set in-flight-er spaceIds serialisiert das.
  if (reconcileInFlight.has(args.space.id)) {
    return { triggered: false, reason: 'in_flight' };
  }
  reconcileInFlight.add(args.space.id);
  try {
    const signal = await import('@/app/lib/signal');
    const { registrationId } = await signal.initializeSignal();
    return await reconcileMlsMembership({
      myDeviceId: args.identity.deviceId,
      registrationId: registrationId,
      spaceId: args.space.id,
      memberDeviceIds: args.space.members.map(m => m.deviceId),
    });
  } finally {
    reconcileInFlight.delete(args.space.id);
  }
}
