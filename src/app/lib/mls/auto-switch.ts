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
  publishKeyPackages,
  fetchKeyPackagesForUser,
  KEY_PACKAGE_BATCH_SIZE,
  type GeneratedKeyPackage,
} from './key-package';
import {
  bootstrapGroup,
  commitAddMembers,
  hasGroupForSpace,
} from './group-manager';
import {
  deliverWelcomeToDevice,
  type MlsWelcomeInner,
} from './welcome';
import {
  publishMlsBroadcast,
  encodeBroadcastMessage,
} from './commit-broadcast';
import { bytesToBase64 } from './group-store';
import type { SigningKey } from '@/app/auth/crypto';
import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey } from '@/app/auth/identity';

const SIGNALING_BASE_URL =
  (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

/** Konto→Geräte-Auflösung (Aufgabe 340a). In Aregoland ist eine aregolandId
 *  genau EIN Gerät; mehrere Geräte einer Person sind getrennte aregolandIds
 *  unter demselben eudi_hash (eudi_identity_link). Ein Raum-Mitglied steht mit
 *  nur EINER aregolandId in `space.members` — der MLS-Bootstrap muss aber jedes
 *  Geräte-Konto als eigenes Leaf aufnehmen und je ein Welcome dorthin fanout-en,
 *  sonst bekommt ein Zweitgerät nie Welcome/Leaf.
 *
 *  Diese Auflösung (aregolandId → eudi_hash → Geschwister-aregolandIds) kann
 *  nur der Server (`POST /mls/account-devices`), weil der eudi_hash ein
 *  Wallet-Geheimnis ist, das ein fremdes Mitglied nie besitzt. Zurück kommen
 *  nur die Geräte-aregolandIds, nie der eudi_hash. Abgespaltene Geräte sind
 *  eigene Konten und werden serverseitig herausgefiltert.
 *
 *  Liefert die deduplizierte, flache Liste ALLER Geräte-aregolandIds. Bei
 *  Server-Fehler Fallback auf die Eingabe-IDs (jede zählt als Single-Device). */
export async function resolveAccountDevices(aregolandIds: string[]): Promise<string[]> {
  const unique = Array.from(new Set(aregolandIds.filter(Boolean)));
  if (unique.length === 0) return [];
  try {
    const res = await fetch(`${SIGNALING_BASE_URL}/mls/account-devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aregoland_ids: unique }),
    });
    if (!res.ok) return unique;
    const json = await res.json();
    const accounts = (json?.accounts ?? {}) as Record<string, unknown>;
    const out = new Set<string>();
    for (const id of unique) {
      const devices = Array.isArray(accounts[id]) ? (accounts[id] as unknown[]) : [id];
      for (const d of devices) if (typeof d === 'string' && d) out.add(d);
    }
    return out.size ? Array.from(out) : unique;
  } catch {
    return unique;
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
  myAregolandId: string;
  isMainDevice: boolean;
}): boolean {
  if (!args.isMainDevice) return false;
  if (!args.space.founderId || args.space.founderId !== args.myAregolandId) return false;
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
  myAregolandId: string;
  deviceId: number;
  identityKey: string;
  signingKey: SigningKey;
  spaceId: string;
  memberAregolandIds: string[];
  /** Selbst-zertifizierender Public-Key für den KeyPackage-Upload (Aufgabe 325):
   *  ohne ihn könnten Kinder (kein Verzeichnis-Eintrag) keine KeyPackages
   *  publizieren und an keiner MLS-Gruppe teilnehmen. */
  publicKeyJwk?: JsonWebKey;
}): Promise<MlsSwitchResult> {
  if (await hasGroupForSpace(args.spaceId, args.deviceId)) {
    return { triggered: false, reason: 'already_bootstrapped' };
  }

  // 1) Eigene KeyPackages erzeugen und auf Server publizieren — der Switch
  //    selbst nutzt eines lokal, der Rest steht für künftige Joiner bereit.
  const ownBatch = await generateKeyPackageBatch(args.myAregolandId, KEY_PACKAGE_BATCH_SIZE);
  storePrivatePackages(ownBatch);
  const ownPublic = ownBatch[0]?.encodedPublic;
  if (!ownPublic) return { triggered: false, reason: 'no_keypackage' };
  try {
    await publishKeyPackages({
      aregolandId: args.myAregolandId,
      deviceId: args.deviceId,
      identityKey: args.identityKey,
      signingKey: args.signingKey,
      packages: ownBatch.slice(1), // KP[0] wird gleich lokal verbraucht
      publicKeyJwk: args.publicKeyJwk,
    });
  } catch (err) {
    console.warn('[mls/auto-switch] publishKeyPackages fehlgeschlagen', err);
  }

  // 2) Lokale Group starten (Founder = einziges Leaf).
  await bootstrapGroup({
    myAregolandId: args.myAregolandId,
    deviceId: args.deviceId,
    spaceId: args.spaceId,
    encodedKeyPackage: ownPublic,
  });

  // 3) Mitgliedschaft auf Konto-Ebene auflösen (Aufgabe 340a): jede
  //    Mitglieds-aregolandId steht für genau ein Gerät; weitere Geräte derselben
  //    Person sind getrennte aregolandIds unter demselben eudi_hash. Erst alle
  //    Geräte-aregolandIds (inkl. eigener Zweitgeräte des Gründers) auflösen,
  //    dann je Gerät die veröffentlichten KeyPackages holen — wer nichts hat,
  //    wird beim nächsten Switch-Tick nachgezogen (nicht beim ersten Versuch).
  const allDeviceIds = await resolveAccountDevices(args.memberAregolandIds);
  const otherMembers = allDeviceIds.filter(id => id !== args.myAregolandId);
  const adds: Array<{ aregolandId: string; deviceId: number; encodedPublic: string }> = [];
  for (const memberId of otherMembers) {
    try {
      const devs = await fetchKeyPackagesForUser(memberId);
      for (const d of devs) {
        adds.push({ aregolandId: memberId, deviceId: d.deviceId, encodedPublic: d.encodedPublic });
      }
    } catch {
      /* Mitglied hat kein Bundle — überspringen, kommt im nächsten Tick */
    }
  }

  if (adds.length === 0) {
    return { triggered: true, reason: 'bootstrap_only', addedDevices: 0 };
  }

  // 4) Add-Commit über alle gesammelten Geräte erzeugen, Welcome + Commit
  //    schicken.
  const { welcomeBytes, commitBytes, newEpoch } = await commitAddMembers({
    spaceId: args.spaceId,
    deviceId: args.deviceId,
    addKeyPackages: adds.map(a => a.encodedPublic),
  });

  if (welcomeBytes) {
    const welcomeBase64 = bytesToBase64(welcomeBytes);
    for (const add of adds) {
      const inner: MlsWelcomeInner = {
        v: 1,
        spaceId: args.spaceId,
        welcome: welcomeBase64,
        ownKeyPackage: add.encodedPublic,
        epoch: newEpoch,
      };
      try {
        await deliverWelcomeToDevice({
          myAregolandId: args.myAregolandId,
          targetAregolandId: add.aregolandId,
          targetDeviceId: add.deviceId,
          spaceId: args.spaceId,
          inner,
        });
      } catch (err) {
        console.warn('[mls/auto-switch] welcome an', add.aregolandId, 'gescheitert', err);
      }
    }
  }

  await publishMlsBroadcast({
    spaceId: args.spaceId,
    message: encodeBroadcastMessage({
      kind: 'commit',
      mlsMessageBytes: commitBytes,
      epoch: newEpoch,
      senderDeviceId: args.deviceId,
      senderAregolandId: args.myAregolandId,
    }),
  });

  return {
    triggered: true,
    reason: 'bootstrap_with_members',
    addedDevices: adds.length,
    newEpoch,
  };
}

export type { GeneratedKeyPackage };

// ── High-Level-Wrapper für UI-Code ───────────────────────────────────────────

/**
 * SpacesScreen-Helper: prüft die Switch-Bedingung und führt den MLS-Bootstrap
 * aus, ohne den Aufrufer mit deviceId/identityKey/signingKey-Beschaffung zu
 * belasten. Liefert das `MlsSwitchResult` zurück (für Toast/Debug).
 */
export async function runMlsBootstrapForSpace(args: {
  space: SpaceLike & { id: string; founderId?: string; members: { aregolandId: string }[] };
  identity: UserIdentity;
}): Promise<MlsSwitchResult> {
  if (!args.identity.isMainDevice) return { triggered: false, reason: 'not_main_device' };
  if (!shouldRunSwitch({ space: args.space, myAregolandId: args.identity.aregolandId, isMainDevice: true })) {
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
    myAregolandId: args.identity.aregolandId,
    deviceId: registrationId,
    identityKey: identityKeyBase64,
    signingKey: getSigningKey(args.identity),
    spaceId: args.space.id,
    memberAregolandIds: args.space.members.map(m => m.aregolandId),
    publicKeyJwk: args.identity.publicKeyJwk,
  });
}
