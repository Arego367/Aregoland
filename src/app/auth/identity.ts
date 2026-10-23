import {
  generateIdentityKeyPair,
  deriveDeviceId,
  deriveDeviceIdFromJwk,
  isDeviceId,
  exportKeyPairAsJWK,
  isAndroidKeystoreAvailable,
  createAndroidKeystoreCredential,
  signData,
  type SigningKey,
} from "./crypto";
import { initFsk, loadFsk, saveFsk, type FskStatus } from "./fsk";
import { getShellInfo, nativeDeleteHardwareKey } from "@/app/lib/native/bridge";
import { dropRefusedSessionToken, getSessionToken } from "./session-token";
import { stampAregoCode, parseAregoCode } from "@/app/lib/arego-code";
import { writeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";
import { setChildStatusUnsaved } from "@/app/lib/child-lock";
// 2943: the one definition lives in child-lock.ts; re-exported for old callers.
export { isChildAccount } from "@/app/lib/child-lock";
import { deviceKindLabel, detectDeviceKind } from "@/app/lib/device-profile";
// Nur die LESE-Seite des Anker-Satzes, und darum aus dem importlosen Modul:
// `guardian-anchors.ts` haengt am Daten-Verteiler, und der holt sich
// `getOwnDeviceName` von hier — der Zyklus identity ↔ guardian-anchors waere
// sonst geschlossen (1628, gleiche Lage wie beim Vertrauens-Zwischenspeicher
// weiter unten). Gelesen wird trotzdem an genau EINER Stelle.
import { isGuardianAnchored } from "@/app/lib/guardian-anchors-read";
import { noteClaimedGuardians, clearDroppedGuardians } from "@/app/lib/guardian-drop-note";

export const IDENTITY_STORAGE_KEY = localKey("aregoland_identity", {
  stays: "secret",
  why: "Enthält das Schlüsselpaar dieses Geräts; der Anzeigename darin reist gesondert über den Topf own_profile.",
});
const STORAGE_KEY = IDENTITY_STORAGE_KEY;

export const DEVICE_TRUSTED_KEY = localKey("aregoland_device_trusted", {
  travels: "server",
  how: "Spiegel des Server-Status eudi_verified; jedes Gerät holt ihn selbst über /whoami.",
});

/**
 * Sicherheitslevel des Hardware-Schlüssels (Aufgabe 1074b). Lowercased Variante
 * des Native-Reports — wird nur bei keyType='android-keystore' gesetzt.
 */
export type HardwareSecurityLevelLower = 'strongbox' | 'tee' | 'software' | 'unknown';

/**
 * Schlüsselmaterial-Backend einer Identität.
 *  - 'software':          lokal in localStorage (Default)
 *  - 'hardware-android':  Android-Keystore-Backed (Sub b)
 *  - 'hardware-webauthn': WebAuthn-Authenticator (Sub a / 1074a)
 */
export type KeyMaterial = 'software' | 'hardware-android' | 'hardware-webauthn';

/**
 * Diskriminant für das Signatur-Backend einer Identität (Sub e Phase 2 / 1074a).
 *  - 'jwk':              privater Schlüssel als JWK in localStorage (extrahierbar)
 *  - 'webauthn':         WebAuthn-Hardware-Credential, signData ruft authenticator.get()
 *  - 'android-keystore': AndroidKeyStore (StrongBox/TEE) — Aufgabe 1074b
 */
export type IdentityKeyType = 'jwk' | 'webauthn' | 'android-keystore';

export interface UserIdentity {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  /** Vorhanden im Software-Pfad (keyType 'jwk'); fehlt bei Hardware-Pfaden. */
  privateKeyJwk?: JsonWebKey;
  /** Vorhanden bei keyType 'webauthn' (Base64URL der WebAuthn-credential.rawId). */
  credentialId?: string;
  /** Vorhanden bei keyType 'android-keystore' (Alias des AndroidKeyStore-Eintrags). */
  keystoreAlias?: string;
  /** Vorhanden bei keyType 'android-keystore' — vom Native-Layer gemeldetes Level. */
  hardwareSecurityLevel?: HardwareSecurityLevelLower;
  /**
   * keyType 'android-keystore' only: was the key generated bound to an unlocked
   * phone (`setUnlockedDeviceRequired`, Android 9+)? Missing on keys or shells
   * older than the field — then nothing is claimed either way.
   */
  hardwareUnlockRequired?: boolean;
  createdAt: string;
  keyMaterial?: KeyMaterial;
  /** Default 'jwk' wenn nicht gesetzt — alle Bestands-Identitäten sind Software. */
  keyType?: IdentityKeyType;
  /**
   * 717 (Welle B): Ist DIESES Gerät das automatisch gewählte Hauptgerät?
   * (Ältestes nicht-abgespaltenes Personen-Gerät — Träger der Sender-Keys.)
   * BERECHNET in `loadIdentity()` aus der Wahl (`getElectedMainDeviceId`),
   * nicht mehr gespeichert/gewählt — es gibt keinen Schalter und keinen
   * Server-Marker mehr. Ein evtl. persistierter Alt-Wert wird überschrieben.
   */
  isMainDevice?: boolean;
}

/**
 * Extrahiert das Signatur-Backend einer Identität für signData(). Trifft die
 * Verzweigung Software/WebAuthn an einer einzigen Stelle, damit Caller die
 * Wahl nicht selbst treffen müssen.
 */
export function getSigningKey(identity: UserIdentity): SigningKey {
  if (identity.keyType === 'webauthn') {
    if (!identity.credentialId) throw new Error('webauthn_identity_missing_credential_id');
    return { keyType: 'webauthn', credentialId: identity.credentialId };
  }
  if (identity.keyType === 'android-keystore') {
    if (!identity.keystoreAlias) throw new Error('android_keystore_identity_missing_alias');
    return { keyType: 'android-keystore', keystoreAlias: identity.keystoreAlias };
  }
  if (!identity.privateKeyJwk) throw new Error('software_identity_missing_private_key');
  return { keyType: 'jwk', privateKeyJwk: identity.privateKeyJwk };
}

/**
 * Aufgabe 371c: True, wenn JEDE Signatur dieses Kontos einen Touch
 * (Fingerabdruck/Gesicht) verlangt — nur Passkey/WebAuthn (`signData` ruft
 * `authenticator.get()`). Software-Schlüssel (`jwk`) signieren still im
 * Hintergrund (touch-frei).
 *
 * 3712: the Android Keystore is NOT a touch account. Its key is made with
 * `setUserAuthenticationRequired(false)` (HardwareKeyStore.kt) and signs
 * without any prompt, like a software key. It is bound to an unlocked phone
 * (`setUnlockedDeviceRequired(true)`): on a locked phone (a push wake) the
 * signature fails with `device_locked` (`sign-unlock.ts`). Every
 * background signer keeps its own fallback for a failed signature, and the
 * unlock reconnects the lines, which retries what waited.
 *
 * Genutzt von der Kontakt-Sender-Outbox: bei Touch-Konten KEINE heimliche
 * Auto-Wiederholung einer offline gebliebenen Zustellung, sondern eine
 * Hinweis-Karte zum bewussten Antippen (Weg A, 371b).
 */
export function requiresTouchToSign(identity: { keyType?: string } | null): boolean {
  return identity?.keyType === 'webauthn';
}

/**
 * Aufgabe 280: Baut die `/whoami`-Anfrage mit Eigentümer-Nachweis (seit 2955
 * ein `POST` mit dem Nachweis im Körper; ohne Nachweis die blanke GET-Adresse). Der Server
 * gibt die sensiblen Felder (guardian_1/2, is_child, linked_children inkl.
 * Kind-Klarnamen) NUR gegen eine gültige Signatur über `<id>whoami<ts>` heraus.
 * Der Public-Key wird mitgeschickt, weil Kind-IDs nicht im Server-Verzeichnis
 * stehen (1186d) — der Server prüft die Signatur dann gegen die selbst-
 * zertifizierende Aregoland-ID. Schlägt das Signieren fehl (z.B. Nutzer bricht
 * den WebAuthn-Touch ab), liefert der Server nur, was er jedem sagt — seit 1276
 * nur noch die Kennung selbst (keine Stufe, keine Kind-Schalter, kein
 * Gerätevertrauen).
 */
export async function buildWhoamiUrl(identity: UserIdentity): Promise<RequestInfo> {
  const base = `/whoami/${encodeURIComponent(identity.deviceId)}`;
  try {
    const ts = Date.now().toString();
    const sig = await signData(getSigningKey(identity), identity.deviceId + 'whoami' + ts);
    // 2955 (E): the proof goes in a POST body, not in the address — there it
    // stood in every access log and proxy on the way. The callers hand the
    // result to `fetch` as before; the old GET form with the proof in the
    // query is refused since 2955br. Absolute against the page: a relative `Request` has no
    // base outside a document and would throw — the catch below would then
    // quietly fall back to the address without proof. The fetch wrapper
    // (bundle-integrity.ts) still treats it as same-origin and reroutes it in
    // the embedded shell.
    return new Request(new URL(base, globalThis.location?.href).href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sig, ts, pubkey: identity.publicKeyJwk }),
    });
  } catch {
    return base;
  }
}

/**
 * Aufgabe 289: Signiert eine POST /eudi/register-Anfrage als Inhaber der ID.
 * Der Server bindet einen EUDI-Hash an eine Aregoland-ID nur noch gegen diesen
 * Nachweis (Signatur über `<id>eudi_register<hash><ts>`), sonst könnte jeder für
 * eine fremde ID einen EUDI-Hash setzen. Der Hash steckt mit in den signierten
 * Daten, damit die Signatur nicht auf einen anderen Hash umgehängt werden kann.
 * Wirft, wenn das Signieren fehlschlägt (z.B. WebAuthn-Touch abgebrochen).
 */
export async function signEudiRegistration(
  identity: UserIdentity,
  eudiHash: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(getSigningKey(identity), identity.deviceId + 'eudi_register' + eudiHash + timestamp);
  return { signature, timestamp };
}

/**
 * Aufgabe 289: Signiert eine POST /identity/link-Anfrage als Inhaber des Geräts,
 * das verknüpft wird. Der Server hängt ein neues Gerät an einen EUDI-Hash nur noch
 * gegen diesen Nachweis (Signatur über `<id>identity_link<hash><ts>`), sonst könnte
 * jeder, der einen EUDI-Hash kennt, ein fremdes Gerät anhängen = Konto-Zugriff.
 * Der Hash steckt mit in den signierten Daten. Wirft, wenn das Signieren fehlschlägt.
 */
export async function signIdentityLink(
  identity: UserIdentity,
  eudiHash: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(getSigningKey(identity), identity.deviceId + 'identity_link' + eudiHash + timestamp);
  return { signature, timestamp };
}

/**
 * Aufgabe 583h: Signiert eine POST /identity/unlink-Anfrage als Inhaber des
 * Caller-Geräts. Entlinken ist destruktiv — der Server verlangt denselben
 * Eigentümer-Nachweis wie beim Anhängen, sonst könnte jeder, der einen EUDI-Hash
 * kennt (via /eudi/recover ohne Auth), ein beliebiges fremdes Gerät aus dem Konto
 * werfen. Ziel + Hash stecken mit in den signierten Daten, damit die Signatur nicht
 * auf ein anderes Ziel/Konto umgebogen werden kann. Wirft, wenn das Signieren
 * fehlschlägt (z.B. WebAuthn-Touch abgebrochen).
 */
export async function signIdentityUnlink(
  identity: UserIdentity,
  eudiHash: string,
  targetDeviceId: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity),
    identity.deviceId + 'identity_unlink' + eudiHash + targetDeviceId + timestamp,
  );
  return { signature, timestamp };
}

/**
 * Aufgabe 593a (+ 2.7-Befund): Signiert eine POST /identity/separate-Anfrage als
 * Inhaber des Caller-Geräts. Abspalten/Markieren ist eine kontrollierende Konto-
 * Aktion — der Server verlangt jetzt denselben Eigentümer-Nachweis wie beim
 * Anhängen/Entlinken. `target` ist die neue (action='create') bzw. zu markierende
 * (action='mark') Geräte-ID; sie steckt mitsigniert in den Daten, damit die
 * Signatur nicht auf ein anderes Ziel umgebogen werden kann.
 */
export async function signIdentitySeparate(
  identity: UserIdentity,
  eudiHash: string,
  target: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity),
    identity.deviceId + 'identity_separate' + eudiHash + target + timestamp,
  );
  return { signature, timestamp };
}

/**
 * 1171k: Signiert eine POST /identity/cloud-device-mode-Anfrage. Ziel-Gerät UND
 * Modus reisen mit in der Signatur, damit sie sich nicht auf ein anderes Gerät
 * oder einen anderen Wert umbiegen lässt. Gleiche Bauart wie das Abspalten.
 */
export async function signIdentityCloudMode(
  identity: UserIdentity,
  eudiHash: string,
  target: string,
  mode: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity),
    identity.deviceId + 'identity_cloud_mode' + eudiHash + target + mode + timestamp,
  );
  return { signature, timestamp };
}

/**
 * Aufgabe 593a: Signiert eine POST /identity/confirm-device-Anfrage. Der Server
 * gibt die kritischen Aktionen eines neu hinzugefügten Geräts erst frei, wenn es
 * sich per EUDI ausweist. In der Testphase ist der Nachweis das Einkoppeln des
 * eigenen EUDI-Hash (Server prüft Zugehörigkeit) plus diese Signatur über
 * `<id>device_confirm<hash><ts>` als Besitz-Nachweis des Geräte-Schlüssels.
 */
export async function signDeviceConfirm(
  identity: UserIdentity,
  eudiHash: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity),
    identity.deviceId + 'device_confirm' + eudiHash + timestamp,
  );
  return { signature, timestamp };
}

/**
 * Auto-Detect: Soll auf diesem Gerät der Android-Keystore-Pfad genutzt werden?
 * Auf der Android-Hülle ist Hardware-Pfad immer Default (kein opt-in nötig);
 * im Browser/PWA bleibt es Software, WebAuthn ist dort opt-in (Sub a).
 */
export function shouldUseAndroidKeystore(): boolean {
  const info = getShellInfo();
  if (!info || info.platform !== 'android') return false;
  return isAndroidKeystoreAvailable();
}

/** Server-seitige Kind-Daten (von GET /whoami) */
export interface LinkedChild {
  child_id: string;
  fsk_stufe: number;
  nickname_self_edit?: boolean;
  calls_enabled?: boolean;
  max_call_participants?: number;
  /**
   * Öffentliche AL-ID des Kindes (Format „AL-…", Aufgabe 359/417). Liegt als
   * Anzeige-Schicht über der internen Geräte-ID (`child_id`). Wird in der
   * Verwalter-Liste statt der Geräte-ID gezeigt, solange (noch) kein Kind-Name
   * gesetzt ist. Kann null sein, falls das Kind-Konto noch keine AL-ID trägt.
   */
  al_id?: string | null;
  /**
   * 1586: Wer AUSSER mir auf dem Konto dieses Kindes sitzt — der Server rechnet
   * meine eigenen Geräte heraus. Höchstens ein Eintrag (zwei Plätze insgesamt).
   *
   * `undefined` heißt NICHT „niemand", sondern „noch nicht vom Server gehört"
   * (der Sofort-Stand kommt aus dem Cache und kennt das Feld nicht). Die
   * Oberfläche muss beides unterscheiden — sonst behauptet sie „außer dir sitzt
   * niemand", bevor sie es weiß (**P16**).
   */
  co_guardians?: string[];
  /**
   * 1586t: Wer aus `co_guardians` LÄNGER Verwalter ist als ich — den räume ich
   * nicht, er geht nur selbst (Server-Riegel `target_linked_earlier`). Die
   * Oberfläche lässt dort den Knopf weg und nennt den Grund (**P14**).
   */
  co_guardians_senior?: string[];
  firstName?: string;
  lastName?: string;
  nickname?: string;
  displayName?: string;
  /**
   * Gruppen-Schlüssel mehrerer Geräte DESSELBEN Kind-Menschen (Aufgabe 503c). Alle
   * Geräte eines Kindes (gleicher Account-Anker) tragen denselben `group_id` — die
   * `child_id` des primären Geräts. Der Verwalter zeigt sie als EINE Kind-Karte mit
   * Geräte-Liste. Geräte ohne Anker (Einzelgerät) tragen ihre eigene `child_id` als
   * `group_id`. Der Account-Anker selbst verlässt den Server nie.
   */
  group_id?: string;
}

/**
 * Puffer für die Attestation-Kette einer noch nicht beim Server registrierten
 * Android-Keystore-Identität (589e). Wird beim ersten /eudi/register als
 * `attestation_chain` mitgeschickt.
 *
 * Removed only after the server answered 2xx — a network failure or a rejected
 * request keeps the chain for the next attempt (2942d).
 */
const PENDING_ATTESTATION_KEY = localKey("aregoland_pending_attestation", {
  stays: "transport",
  why: "Die Attestation wartet hier auf den einmaligen Versand an den Server.",
});

/**
 * The fresh identity of `addThisDeviceToEudi`, staged while `/identity/link` is
 * in flight (2942c). The stored identity is only replaced after the server
 * accepted the link; if the process dies or the network drops mid-request, the
 * next attempt for the same account anchor reuses this identity instead of
 * minting yet another one (the server treats a repeated link of the same device
 * under the same anchor as idempotent).
 */
const STAGED_LINK_IDENTITY_KEY = localKey("aregoland_identity_link_staged", {
  stays: "secret",
  why: "Enthält das Schlüsselpaar eines Geräts, dessen Verknüpfung mit dem Konto noch nicht bestätigt ist.",
});

/**
 * Aufgabe 316e: Maximale Anzahl frischer Schlüsselpaare, die bei einer
 * Geräte-ID-Kollision (Geburtstagsparadoxon, Audit 98/3.1) erzeugt werden.
 * Eine echte Kollision ist extrem selten — mehr als ein paar Treffer in Folge
 * deutet auf einen Server-Fehler hin, nicht auf echte Kollisionen. Dann wird
 * ohne Block fortgefahren (der server-seitige Anker-Schutz aus 283 greift).
 */
const ID_COLLISION_MAX_ATTEMPTS = 5;

/**
 * Aufgabe 316e: Fragt den Server, ob eine Aregoland-ID bereits vergeben ist
 * (verankerter Schlüssel, Konto, Verzeichnis-Eintrag oder gelöscht). Server-
 * Fehler/Unerreichbarkeit → false: offline lieber anlegen als blockieren — eine
 * echte Kollision fängt der Anker-Schutz (283) später server-seitig ab.
 */
async function isDeviceIdTaken(deviceId: string): Promise<boolean> {
  try {
    // 2942: bounded — a hanging request would hold the silent first start
    // forever; after 10 s it counts as unreachable (→ false, see above).
    const resp = await fetch(`/identity/id-taken?device_id=${encodeURIComponent(deviceId)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    return data?.taken === true;
  } catch {
    return false;
  }
}

/**
 * Aufgabe 316e: Erzeugt ein Software-Schlüsselpaar samt Aregoland-ID und prüft
 * die ID gegen bereits vergebene IDs. Bei Kollision wird ein frisches Paar
 * erzeugt (bis ID_COLLISION_MAX_ATTEMPTS). Die ID ist nur ein 48-Bit-Finger-
 * abdruck des Public-Keys; ohne diese Prüfung könnten zwei Nutzer dieselbe ID
 * tragen. Greift nur für den Software-Pfad — Hardware-Schlüssel (WebAuthn/
 * Android-Keystore) lassen sich nicht ohne Nutzer-Interaktion neu würfeln; dort
 * ist eine Kollision pro Einzel-Anlage zudem vernachlässigbar.
 */
async function generateCollisionFreeSoftwareIdentity(): Promise<{
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}> {
  for (let attempt = 1; attempt <= ID_COLLISION_MAX_ATTEMPTS; attempt++) {
    const keyPair = await generateIdentityKeyPair();
    const deviceId = await deriveDeviceId(keyPair.publicKey);
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(keyPair);
    if (attempt === ID_COLLISION_MAX_ATTEMPTS || !(await isDeviceIdTaken(deviceId))) {
      if (attempt > 1) {
        console.warn(`generateCollisionFreeSoftwareIdentity: Kollision aufgelöst nach ${attempt} Versuch(en)`);
      }
      return { deviceId, publicKeyJwk, privateKeyJwk };
    }
    console.warn(`generateCollisionFreeSoftwareIdentity: Geräte-ID-Kollision (${deviceId}), Versuch ${attempt} — neu erzeugen`);
  }
  // Unerreichbar (Schleife liefert beim letzten Versuch), nur für den Type-Checker.
  throw new Error('id_collision_unreachable');
}

/**
 * 961: Der Anzeigename eines Kontos ohne eingegebenen Namen ist LEER — nie die
 * Geräte-ID. Früher fiel er auf `deviceId` zurück; die Kennung wanderte damit in
 * den gespeicherten Blob, reiste als `senderName`/`authorName` über die Leitung
 * mit und landete beim Empfänger in der Oberfläche (Forgejo #23/#59/#70/#98).
 * Ein `senderName || senderDeviceId`-Fallback greift bei so einem Wert gar nicht
 * erst — er sieht ja einen „Namen". Die Kennung gehört nie in die Oberfläche
 * (439k/711).
 *
 * Leer ist die ehrliche Form: „kein Name gesetzt". Alle Anzeige-Kaskaden kennen
 * diesen Zustand längst (`ownKnownDisplayName`, `resolveGroupSenderName`,
 * `share.ts`) und fallen von dort auf die lesbare AL-ID bzw. „Unbekannt" zurück.
 * Ein Platzhalter-Text als gespeicherter Name wäre falsch: er ließe sich nicht
 * mehr von einem echten Namen unterscheiden und würde genauso mitreisen.
 */
const NO_DISPLAY_NAME = '';

/** Erstellt eine neue Identität, speichert sie lokal und gibt sie zurück. */
/**
 * Die Identität ablegen — und laut werden, wenn das nicht geht (1445).
 *
 * Sonst hat der Mensch ein Konto, das den nächsten Start nicht überlebt: die
 * Schlüssel liegen nirgends, die App führt ihn aber weiter, als wäre alles
 * angelegt. Nach **P16** gilt, was nicht wirklich abgelegt wurde, als nicht
 * geschehen — hier heißt das: abbrechen statt weiterlaufen.
 *
 * Vor 1445 warf `localStorage.setItem` an diesen Stellen von selbst; der
 * ehrliche Schreibweg wirft nicht mehr, also wird hier ausdrücklich geworfen.
 * Am Verhalten der Aufrufer ändert sich damit nichts.
 */
function storeIdentityOrThrow(value: string): void {
  if (!writeLocal(STORAGE_KEY, value)) {
    throw new Error("identity_storage_full");
  }
}

export async function createIdentity(
  displayName: string,
): Promise<UserIdentity> {
  // Auf der Android-Hülle ist der Hardware-Pfad automatisch — kein opt-in nötig.
  // Aufgabe 1074b.
  if (shouldUseAndroidKeystore()) {
    return createIdentityAndroidKeystore(displayName);
  }

  // Aufgabe 316e: Kollisionsfreie ID erzeugen (Geburtstagsparadoxon, Audit 98/3.1).
  const { deviceId, publicKeyJwk, privateKeyJwk } = await generateCollisionFreeSoftwareIdentity();

  const identity: UserIdentity = {
    deviceId,
    displayName: displayName.trim() || NO_DISPLAY_NAME,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: 'software',
    keyType: 'jwk',
  };

  storeIdentityOrThrow(JSON.stringify(identity));
  initFsk();
  return identity;
}

async function createIdentityAndroidKeystore(displayName: string): Promise<UserIdentity> {
  const trimmed = displayName.trim();
  const cred = await createAndroidKeystoreCredential();
  const deviceId = await deriveDeviceIdFromJwk(cred.publicKeyJwk);
  const identity: UserIdentity = {
    deviceId,
    displayName: trimmed || NO_DISPLAY_NAME,
    publicKeyJwk: cred.publicKeyJwk,
    keystoreAlias: cred.keystoreAlias,
    hardwareSecurityLevel: cred.securityLevel.toLowerCase() as HardwareSecurityLevelLower,
    ...(cred.unlockedDeviceRequired !== undefined
      ? { hardwareUnlockRequired: cred.unlockedDeviceRequired }
      : {}),
    createdAt: new Date().toISOString(),
    keyMaterial: 'hardware-android',
    keyType: 'android-keystore',
  };
  storeIdentityOrThrow(JSON.stringify(identity));
  // 589e: die volle Cert-Kette als JSON puffern — wird beim ersten /eudi/register
  // als `attestation_chain` nachgereicht und dort voll verifiziert.
  if (cred.attestationChain && cred.attestationChain.length) {
    writeLocal(PENDING_ATTESTATION_KEY, JSON.stringify(cred.attestationChain));
  }
  initFsk();
  return identity;
}

// 2942k: Creating WebAuthn identities is gone (no caller since the opt-in UI
// was removed). Existing `keyType: 'webauthn'` identities from the 1074a era
// keep working: `getSigningKey` and `signData` still sign with them, and
// `verifyAnyIdentitySignature` still accepts their `WA1:` signatures.

/**
 * The buffered Android attestation chain, or null. Does NOT remove it — the
 * caller drops it via {@link dropPendingAttestation} once the server answered
 * 2xx, so a failed request does not lose the chain (2942d).
 */
function readPendingAttestationChain(): string[] | null {
  const raw = readLocal(PENDING_ATTESTATION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length && parsed.every((c) => typeof c === 'string')) {
      return parsed as string[];
    }
  } catch { /* not a chain (e.g. an old WebAuthn attestationObject) */ }
  // Unusable content (broken JSON or a leftover WebAuthn attestationObject the
  // server never verified) — nothing worth sending, so clear it.
  dropLocal(PENDING_ATTESTATION_KEY);
  return null;
}

function dropPendingAttestation(): void {
  dropLocal(PENDING_ATTESTATION_KEY);
}

/** Lädt die lokal gespeicherte Identität, oder null wenn keine vorhanden. */
export function loadIdentity(): UserIdentity | null {
  const raw = readLocal(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as UserIdentity & { aregolandId?: string };
    // Aufgabe 376: Bestands-Blobs trugen das Feld `aregolandId` — einmalig auf
    // `deviceId` heben, damit verknüpfte Geräte ihre ID nicht verlieren.
    if (parsed && !parsed.deviceId && typeof parsed.aregolandId === 'string') {
      parsed.deviceId = parsed.aregolandId;
      delete parsed.aregolandId;
      writeLocal(STORAGE_KEY, JSON.stringify(parsed));
    }
    // 2942: A blob without a device ID is no identity — it is a stub (an older
    // blind writer put `is_child`/`guardians` into an empty key) or something
    // else entirely (`"null"`, a number). Treated as unreadable, so the boot
    // holds it ({@link quarantineUnreadableIdentity}) instead of running on it.
    if (!parsed || typeof parsed !== 'object' || typeof parsed.deviceId !== 'string' || !parsed.deviceId) {
      return null;
    }
    // 961: Bestands-Konten, die vor dieser Änderung ohne Namen angelegt wurden,
    // tragen die Geräte-ID als Anzeigenamen im Blob — und senden sie von dort
    // aus weiter (jeder `authorName`/`senderName` liest genau dieses Feld). Die
    // Kennung hier einmalig herausnehmen, sonst würde nur ein NEUES Konto vom
    // Fix profitieren. Danach ist der Wert leer und die Bedingung greift nie
    // wieder — es bleibt bei einem einzigen Schreibvorgang.
    if (parsed && typeof parsed.displayName === 'string' && isDeviceId(parsed.displayName)) {
      parsed.displayName = NO_DISPLAY_NAME;
      writeLocal(STORAGE_KEY, JSON.stringify(parsed));
    }
    // 717 (Welle B): Hauptgerät ist eine automatische Wahl, kein gespeichertes
    // Flag — hier berechnen, damit alle Verbraucher (Sender-Keys, MLS, Spaces)
    // ohne Änderung weiterlaufen. Überschreibt bewusst jeden Alt-Wert im Blob.
    if (parsed) {
      const elected = getElectedMainDeviceId();
      parsed.isMainDevice = elected === null ? true : elected === parsed.deviceId;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 2942: Where an unreadable identity blob is kept. Until 2942 the boot read
 * "unparsable" as "no identity" and silently created a new one OVER it — the
 * old account was gone without anybody having pressed anything. Now the raw
 * value is copied here first and the boot stops with a reason (P16).
 */
export const IDENTITY_QUARANTINE_KEY = localKey("aregoland_identity_quarantine", {
  stays: "secret",
  why: "Unverändert aufgehobene, unlesbare Identität dieses Geräts (Rohwert, kann das Schlüsselpaar enthalten); bleibt für eine spätere Rettung liegen.",
});

/**
 * 2942: Is there an identity blob that {@link loadIdentity} cannot read? Then
 * keep a copy of the raw value under {@link IDENTITY_QUARANTINE_KEY} (the first
 * one found stays — a later, different value does not replace it) and answer
 * `true`: the caller must NOT create a new identity. The original key is left
 * untouched. `false` = nothing there, or it reads fine.
 */
export function quarantineUnreadableIdentity(): boolean {
  let raw: string | null;
  try { raw = readLocal(STORAGE_KEY); } catch { return false; } // 2943: the shelf counts too
  if (!raw) return false;
  if (loadIdentity()) return false;
  try {
    if (readLocal(IDENTITY_QUARANTINE_KEY) === null) writeLocal(IDENTITY_QUARANTINE_KEY, raw);
  } catch { /* the original stays in place either way */ }
  return true;
}

// ── Öffentliche AL-ID (Aufgabe 359) ──────────────────────────────────────────
//
// Die AL-ID ist die öffentliche, server-vergebene Anzeige-Kennung (Format
// „AL-…" für Menschen, „AL-H-…" für Häuser). Sie liegt als Schicht ÜBER der
// Geräte-ID (Krypto-Fingerabdruck, reines Hex): überall, wo dem Nutzer früher
// die Geräte-ID gezeigt wurde, steht jetzt die AL-ID; die Geräte-ID bleibt
// intern (macht weiter die Sicherheit und das Routing). Der Server vergibt die
// AL-ID fortlaufend (first-wins) und liefert sie über /whoami; der Client hält nur eine Kopie lokal vor. Kann (noch) null sein,
// solange das Konto seit dem Deploy keinen Server-Kontakt hatte — Anzeige fällt
// dann auf die Geräte-ID zurück. Tauschbar gegen eine frische vom Zähler (997,
// `changeAlIdOnServer`, ab FSK 12), ab FSK 18 auch selbst aussuchbar (1001,
// `wishAlIdOnServer`) und per Gutschein einlösbar (1042, `redeemAlIdVoucherOnServer`)
// — entschieden wird jedes Mal am Server.

export const AL_ID_KEY = localKey("aregoland_al_id", {
  travels: "server",
  how: "Der Server vergibt die AL-ID; jedes Gerät spiegelt sie aus /whoami.",
});

/**
 * Form einer AL-ID (die Server-Prüfung, die sie spiegelte, ging mit dem
 * Support-Weg): bis zu 37 Zeichen,
 * Stücke aus Ziffern und lateinischen Buchstaben, dazwischen einzelne
 * Bindestriche.
 *
 * Der Deckel ist der eigentliche Zweck: eine AL-ID, die von außen kommt (P2P im
 * Haus-Sync, im geteilten Profil eines Kontakts), darf nicht als megabyte-lange
 * Zeichenkette in den Speicher oder in einen Signier-String rutschen. 37 ist die
 * längste Form, die es schon vor 1431g gab (`AL-H-` und 32 Zeichen Kern).
 *
 * 1431g: Ein `AL-` davor wird NICHT mehr verlangt. Was wir von Hand vergeben,
 * darf jede Vorsilbe tragen oder keine (`ST-Lisa`, `AL-2027-7`, `Arego`) — der
 * Zähler und der Wunsch-Weg bleiben bei `AL-…`, aber das entscheidet der Server
 * beim Vergeben, nicht diese Prüfung. Das Präfix war hier nie der Schutz; fiele
 * so eine Kennung hier durch, wäre ihr Träger halb unsichtbar: sein geteiltes
 * Profil käme beim Kontakt ohne Kennung an, und sein Haus-Nachweis ließe sich
 * nicht mehr beglaubigen — still, ohne Fehler.
 *
 * Bindestriche (1342dx) nur einzeln und nur zwischen zwei Zeichen. Europäische
 * Buchstaben (1342em) über die SCHRIFT (`\p{Script=Latin}`) statt über eine
 * abgetippte Zeichenliste: die stünde sonst hier und im Server und liefe
 * irgendwann auseinander. Dadurch ist die Prüfung eine Spur weiter als das, was
 * ein Gutschein annimmt, und das ist die richtige Richtung — sie entscheidet
 * nicht, welche AL-ID es geben darf, sondern nur, ob ein Wert wie eine aussieht.
 * Kyrillisch und Griechisch fallen weiter durch; genau dafür ist die Schrift das
 * Kriterium.
 */
const AL_ID_SHAPE =
  /^(?=[0-9\p{Script=Latin}-]{1,37}$)[0-9\p{Script=Latin}]+(-[0-9\p{Script=Latin}]+)*$/u;

/**
 * Taugt der Wert als AL-ID? Getrimmt geprüft, getrimmt zurückgegeben, sonst
 * `null`. Die EINE Prüfung für alle Wege, auf denen eine fremde AL-ID
 * hereinkommt — der Haus-Nachweis (`normalizeSpaceAlId`) und das geteilte
 * Kontakt-Profil hängen beide hier dran, damit sie nicht auseinanderlaufen.
 */
export function normalizeAlId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Zusammengesetzt geschrieben, sonst fiele ein zerlegtes `Ü` durch (1342em).
  const trimmed = raw.normalize("NFC").trim();
  return AL_ID_SHAPE.test(trimmed) ? trimmed : null;
}

/** Lädt die lokal gespiegelte eigene AL-ID, oder null wenn noch keine bekannt. */
export function loadAlId(): string | null {
  const v = readLocal(AL_ID_KEY);
  return v && v.trim() ? v : null;
}

/**
 * Spiegelt die vom Server gelieferte eigene AL-ID lokal. No-op bei leer/null
 * (Konto ohne Server-Kontakt) oder unverändertem Wert. Feuert bei Änderung
 * `aregoland-al-id-updated`, damit Profil/QR-Anzeige live nachziehen.
 */
export function saveAlId(alId: unknown): void {
  if (typeof alId !== 'string' || !alId.trim()) return;
  if (readLocal(AL_ID_KEY) === alId) return;
  writeLocal(AL_ID_KEY, alId);
  window.dispatchEvent(new CustomEvent('aregoland-al-id-updated', { detail: { alId } }));
}

/**
 * 997: Signiert eine POST /identity/change-al-id-Anfrage als Inhaber des Kontos.
 * Der Wechsel ist unumkehrbar (die alte Nummer ist danach weg und kommt nicht
 * zurück — zurückholen kann man sie nicht), darum
 * derselbe Eigentümer-Nachweis wie beim Anhängen/Entlinken: Signatur über
 * `<device_id>al_id_change<ts>`. Der Zeitstempel ist mitsigniert, damit ein
 * abgefangener Aufruf nicht beliebig oft wiederholt werden kann.
 */
export async function signAlIdChange(
  identity: UserIdentity,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(getSigningKey(identity), identity.deviceId + 'al_id_change' + timestamp);
  return { signature, timestamp };
}

/** Ergebnis eines AL-ID-Wechsels — genau ein Fall trifft zu. */
export type AlIdChangeResult =
  /** Geschafft: `alId` ist die neue, ab sofort gültige ID (schon lokal gespiegelt). */
  | { ok: true; alId: string }
  /** Sperrfrist läuft noch. `nextAt` ist der Zeitpunkt, ab dem es wieder geht (kann fehlen). */
  | { ok: false; reason: 'too_soon'; nextAt: Date | null }
  /** Konto/Gerät hat gar keine AL-ID (Speicher-Gerät, oder noch keine vergeben). */
  | { ok: false; reason: 'no_al_id' }
  /** Signieren abgebrochen, Server nicht erreichbar, oder sonst etwas schiefgelaufen. */
  | { ok: false; reason: 'failed' };

/**
 * 997: Tauscht die eigene AL-ID gegen eine frische. Der Server zieht die nächste
 * Nummer aus seinem Zähler — aussuchen kann man sie nicht, und die alte ist für
 * den Wechselnden weg (zurückholen geht nicht). Für andere wird sie wieder frei —
 * so gewollt (Aras, 1694h; `AL_ID_CHANGE_COOLDOWN_MS`-Absatz in
 * `signaling-server/server.js`). Bei Erfolg wird die neue ID gleich lokal
 * gespiegelt, damit Profil und QR-Anzeige über `aregoland-al-id-updated` sofort
 * nachziehen. Wirft nie — jeder Fehlschlag kommt als `ok: false` zurück, damit
 * die Oberfläche einen passenden Satz zeigen kann.
 */
export async function changeAlIdOnServer(identity: UserIdentity): Promise<AlIdChangeResult> {
  try {
    const { signature, timestamp } = await signAlIdChange(identity);
    const res = await fetch('/identity/change-al-id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.deviceId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && typeof data?.al_id === 'string' && data.al_id) {
      saveAlId(data.al_id);
      return { ok: true, alId: data.al_id };
    }
    if (res.status === 429) {
      const raw = typeof data?.next_change_at === 'string' ? new Date(data.next_change_at) : null;
      return { ok: false, reason: 'too_soon', nextAt: raw && !Number.isNaN(raw.getTime()) ? raw : null };
    }
    // 2941h: Nur „keine AL-ID" heißt „keine AL-ID" — 404 (`no_al_id`) und das
    // Speicher-Gerät. Ein anderes 403 (`fsk_zu_niedrig` bei veraltetem Stufen-
    // Spiegel, `invalid_signature`, Schlüssel-Anker) ist kein Satz über die
    // AL-ID; dafür steht der allgemeine.
    if (res.status === 404 || data?.error === 'storage_device_has_no_al_id') return { ok: false, reason: 'no_al_id' };
    return { ok: false, reason: 'failed' };
  } catch {
    // Signieren abgebrochen (WebAuthn-Touch weggeklickt) oder kein Netz.
    return { ok: false, reason: 'failed' };
  }
}

/**
 * 1001: Kürzeste Wunsch-AL-ID. Alles darunter ist Vorrat, den nur wir vergeben.
 * Hier nur, um beim Tippen nicht schon nach dem ersten Buchstaben beim Server
 * nachzufragen — entscheiden tut die Zahl der Server (`AL_ID_WISH_MIN_LEN`).
 */
export const AL_ID_WISH_MIN_LEN = 5;

/** Warum eine Wunsch-AL-ID nicht geht. Wortgleich mit den Gründen des Servers. */
export type AlIdWishReason =
  /** Schon vergeben — auch in einer anderen Schreibweise (AL-LOL ist AL-101). */
  | 'taken'
  /** Steht auf einer der beiden Sperrlisten. */
  | 'blocked'
  /** Unter AL_ID_WISH_MIN_LEN Zeichen. */
  | 'too_short'
  /** Länger als der Server erlaubt. */
  | 'too_long'
  /** Zeichen, die keine AL-ID haben kann (Bindestrich, Leerzeichen, Umlaut). */
  | 'invalid'
  /** Erst ab FSK 18 — sollte nie ankommen, der Bereich ist darunter unsichtbar. */
  | 'not_adult'
  /** Konto/Gerät hat gar keine AL-ID (Speicher-Gerät, oder noch keine vergeben). */
  | 'no_al_id'
  /** Signieren abgebrochen, Server nicht erreichbar, oder sonst etwas schiefgelaufen. */
  | 'failed';

/** Ergebnis einer Wunsch-AL-ID — genau ein Fall trifft zu. */
export type AlIdWishResult =
  /** Geschafft: `alId` ist die neue, ab sofort gültige ID (schon lokal gespiegelt). */
  | { ok: true; alId: string }
  /** Sperrfrist läuft noch (geteilt mit dem Wechsel). `nextAt` kann fehlen. */
  | { ok: false; reason: 'too_soon'; nextAt: Date | null }
  | { ok: false; reason: AlIdWishReason };

/**
 * 1001: Signiert eine POST /identity/wish-al-id-Anfrage. Die gewünschte ID ist
 * MITSIGNIERT (`<device_id>al_id_wish<al_id><ts>`) — sonst ließe sich ein
 * abgefangener Aufruf auf eine andere ID umbiegen. Signiert wird der Text so,
 * wie er gesendet wird; vereinheitlicht wird erst der Server.
 */
export async function signAlIdWish(
  identity: UserIdentity,
  alId: string,
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity), identity.deviceId + 'al_id_wish' + alId + timestamp,
  );
  return { signature, timestamp };
}

/**
 * 1001: Gibt dem Konto eine selbst ausgesuchte AL-ID. Erst ab FSK 18, ab fünf
 * Zeichen, und nicht, was auf einer der Sperrlisten steht — entschieden wird das
 * alles am Server. Bei Erfolg wird die neue ID gleich lokal gespiegelt, damit
 * Profil und QR-Anzeige über `aregoland-al-id-updated` sofort nachziehen.
 * Wirft nie — jeder Fehlschlag kommt als `ok: false` mit einem Grund zurück.
 */
export async function wishAlIdOnServer(identity: UserIdentity, alId: string): Promise<AlIdWishResult> {
  try {
    const { signature, timestamp } = await signAlIdWish(identity, alId);
    const res = await fetch('/identity/wish-al-id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.deviceId,
        al_id: alId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && typeof data?.al_id === 'string' && data.al_id) {
      saveAlId(data.al_id);
      return { ok: true, alId: data.al_id };
    }
    if (res.status === 429) {
      const raw = typeof data?.next_change_at === 'string' ? new Date(data.next_change_at) : null;
      return { ok: false, reason: 'too_soon', nextAt: raw && !Number.isNaN(raw.getTime()) ? raw : null };
    }
    // Der Server nennt den Grund beim Namen — nur was wir nicht kennen, wird
    // zu 'failed'. Sonst stünde am Ende „hat nicht geklappt" statt „schon vergeben".
    const known: AlIdWishReason[] = ['taken', 'blocked', 'too_short', 'too_long', 'invalid', 'not_adult', 'no_al_id'];
    const reason = known.find((r) => r === data?.error);
    return { ok: false, reason: reason ?? 'failed' };
  } catch {
    // Signieren abgebrochen (WebAuthn-Touch weggeklickt) oder kein Netz.
    return { ok: false, reason: 'failed' };
  }
}

/** Auskunft, ob eine Wunsch-AL-ID zu haben ist. */
export type AlIdAvailability =
  | { available: true; alId: string }
  | { available: false; reason: AlIdWishReason };

/**
 * 1001: Fragt beim Tippen, ob eine Wunsch-AL-ID zu haben ist. Ausgewiesen wird
 * sich mit dem Session-Token aus dem signierten WS-Login — KEINE Signatur, die
 * wäre bei einer WebAuthn-/Keystore-Identität ein Nutzer-Touch je Tastendruck.
 *
 * Das ist eine Auskunft, keine Reservierung: zwischen „frei" und dem Abschicken
 * kann jemand schneller sein. Liefert `null`, wenn nicht gefragt werden konnte
 * (kein Token, kein Netz) — dann sagt die Oberfläche nichts, statt etwas
 * Falsches zu behaupten, und der Server entscheidet beim Abschicken.
 */
export async function checkAlIdAvailable(alId: string): Promise<AlIdAvailability | null> {
  try {
    const token = getSessionToken();
    if (!token) return null;
    const res = await fetch('/identity/al-id-available', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ al_id: alId }),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data?.available === true && typeof data.al_id === 'string') return { available: true, alId: data.al_id };
    const known: AlIdWishReason[] = ['taken', 'blocked', 'too_short', 'too_long', 'invalid'];
    const reason = known.find((r) => r === data?.reason);
    return reason ? { available: false, reason } : null;
  } catch {
    return null;
  }
}

/** Warum ein AL-ID-Gutschein nicht eingelöst werden konnte. */
export type AlIdVoucherReason =
  /** Diesen Code gibt es nicht — auch ein unlesbarer Code landet hier. */
  | 'unknown_voucher'
  /** Schon eingelöst. Ein Gutschein gilt genau einmal. */
  | 'voucher_used'
  /** Die AL-ID vom Gutschein hat inzwischen jemand anderes. */
  | 'taken'
  /** Sollte nie ankommen: der Gutschein trägt ein Wort von der Sperrliste. */
  | 'blocked'
  /** Dieses Gerät hat gar keine AL-ID (Speicher-Gerät, oder noch keine vergeben). */
  | 'no_al_id'
  /** Zu viele Fehlversuche in kurzer Zeit. */
  | 'rate_limit'
  /**
   * 1342es: Auf diesem Gutschein steht keine AL-ID, sondern ein Muster — der
   * Mensch muss sich seine Nummer selbst aussuchen. Keine Ablehnung, eine
   * Rückfrage: das Muster kommt in `muster` mit zurück.
   */
  | 'wish_required'
  /** 1342es: Die gewählte Nummer hat nicht die Länge, die der Gutschein trägt. */
  | 'wrong_length'
  /** 1342es: Die gewählte Nummer ist keine mögliche AL-ID (Zeichen, Bindestriche). */
  | 'invalid'
  /** 1342es: Zu lang — mit Präfix passt die Nummer nicht mehr in eine AL-ID. */
  | 'too_long'
  /** Signieren abgebrochen, Server nicht erreichbar, oder sonst etwas schiefgelaufen. */
  | 'failed';

/**
 * Das Muster eines offenen Gutscheins (1342es) — was der Mensch eintippen darf.
 *
 * `max === null` heißt „so viele Zeichen und mehr" (die Stufe „ab fünf"); nach
 * oben deckelt dann nur noch die Länge einer ganzen AL-ID. `praefix` ist alles,
 * was vor der Wahl steht, samt Bindestrich (`ST-`, `AL-ST26-`, 1431g).
 */
export type AlIdVoucherMuster = { praefix: string; min: number; max: number | null };

/** Ergebnis einer Gutschein-Einlösung — genau ein Fall trifft zu. */
export type AlIdVoucherResult =
  /** Geschafft: `alId` ist die neue, ab sofort gültige ID (schon lokal gespiegelt). */
  | { ok: true; alId: string }
  /**
   * Nicht geklappt. Bei einem offenen Gutschein steht in `muster`, was der
   * Mensch eintippen darf — die App kann ihm sonst nicht zeigen, worum es geht.
   */
  | { ok: false; reason: AlIdVoucherReason; muster?: AlIdVoucherMuster };

/**
 * 1042: Signiert eine POST /identity/redeem-al-id-voucher-Anfrage. Der Code ist
 * MITSIGNIERT (`<device_id>al_id_voucher<code><wish><ts>`) — sonst ließe sich ein
 * abgefangener Aufruf auf einen fremden Gutschein umbiegen. Signiert wird der
 * Code so, wie er gesendet wird; vereinheitlicht wird erst der Server.
 *
 * 1342es: Bei einem offenen Gutschein steht die gewählte Nummer mit drin, aus
 * demselben Grund — sonst bekäme der Käufer eine Nummer, die er nie eingetippt
 * hat. Ohne Wahl geht ein leerer String hinein: der signierte Text ist dann
 * Zeichen für Zeichen derselbe wie vorher, ein fester Gutschein löst also
 * unverändert ein.
 */
export async function signAlIdVoucher(
  identity: UserIdentity,
  code: string,
  wish = '',
): Promise<{ signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity), identity.deviceId + 'al_id_voucher' + code + wish + timestamp,
  );
  return { signature, timestamp };
}

/**
 * 1042: Löst einen AL-ID-Gutschein ein. Danach trägt das Konto genau die AL-ID,
 * die auf dem Gutschein steht — auch eine, die sich niemand aussuchen könnte.
 * Der Gutschein ist damit verbraucht.
 *
 * Der Code darf getippt werden, wie er dem Menschen einfällt: groß, klein, mit
 * oder ohne die Striche der Druckform. Aufgeräumt wird er erst am Server (er
 * muss ja genau das prüfen, was signiert wurde).
 *
 * Bei Erfolg wird die neue ID gleich lokal gespiegelt, damit Profil und
 * QR-Anzeige über `aregoland-al-id-updated` sofort nachziehen. Wirft nie — jeder
 * Fehlschlag kommt als `ok: false` mit einem Grund zurück, damit die Oberfläche
 * einen passenden Satz zeigen kann statt einer technischen Meldung.
 */
export async function redeemAlIdVoucherOnServer(
  identity: UserIdentity,
  code: string,
  wish = '',
): Promise<AlIdVoucherResult> {
  try {
    const { signature, timestamp } = await signAlIdVoucher(identity, code, wish);
    const res = await fetch('/identity/redeem-al-id-voucher', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.deviceId,
        code,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
        wish,
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && typeof data?.al_id === 'string' && data.al_id) {
      saveAlId(data.al_id);
      return { ok: true, alId: data.al_id };
    }
    if (res.status === 429) return { ok: false, reason: 'rate_limit' };
    // Der Server nennt den Grund beim Namen — nur was wir nicht kennen, wird zu
    // 'failed'. Sonst stünde am Ende „hat nicht geklappt" statt „schon eingelöst".
    // `storage_device` fällt bewusst mit auf 'no_al_id': für den Menschen davor
    // ist beides dasselbe („dieses Gerät hat keine AL-ID").
    if (data?.error === 'storage_device') return { ok: false, reason: 'no_al_id' };
    const known: AlIdVoucherReason[] = [
      'unknown_voucher', 'voucher_used', 'taken', 'blocked', 'no_al_id',
      'wish_required', 'wrong_length', 'invalid', 'too_long',
    ];
    const reason = known.find((r) => r === data?.error);
    // 1342es: Bei einem offenen Gutschein schickt der Server das Muster mit —
    // ohne es könnte die App nicht zeigen, was einzutippen ist. `max` ist bewusst
    // `null` und nicht `undefined`, wenn es keine Obergrenze gibt: „ab fünf" ist
    // eine Aussage, „nicht gesetzt" wäre keine.
    //
    // 1431g: `praefix` ist hier alles, was vor der Wahl steht, samt Bindestrich
    // (`ST-`, `AL-ST26-`) — der Server schickt es als `lead`. Ein Server von vor
    // 1431g kennt nur das Stück hinter seinem immer gesetzten `AL-`.
    const lead =
      typeof data?.lead === 'string' && data.lead
        ? data.lead
        : typeof data?.praefix === 'string' && data.praefix
          ? `AL-${data.praefix}-`
          : null;
    const muster: AlIdVoucherMuster | undefined =
      lead && Number.isFinite(data?.kern_min)
        ? { praefix: lead, min: data.kern_min, max: Number.isFinite(data?.kern_max) ? data.kern_max : null }
        : undefined;
    return { ok: false, reason: reason ?? 'failed', muster };
  } catch {
    // Signieren abgebrochen (WebAuthn-Touch weggeklickt) oder kein Netz.
    return { ok: false, reason: 'failed' };
  }
}

// ── Kind-Konten ──────────────────────────────────────────────────────────────

// 2943: `isChildAccount` has ONE home, `lib/child-lock.ts` (it was defined here,
// there and twice inline in settings tabs). 2942's fail-closed flag for a
// refused child status (`isChildStatusUnsaved`) lives there as well.

/**
 * 2942: The stored identity as a plain object for the child fields below, or
 * `null` when there is none. Read through {@link readLocal}, so a write the
 * full store refused but the shelf caught still counts — the child lock must
 * not fall open because the store is full.
 */
function readIdentityRecord(): Record<string, any> | null {
  const raw = readLocal(STORAGE_KEY);
  if (!raw) return null;
  const id = JSON.parse(raw);
  return id && typeof id === 'object' ? id : null;
}

/** Gibt die Verwalter-IDs des Kind-Kontos zurück */
export function getVerwalter(): string[] {
  try {
    const id = readIdentityRecord();
    return Array.isArray(id?.guardians) ? id.guardians : [];
  } catch { return []; }
}

/**
 * 1346 — Trägt die Verwalterschaft dieses Kontos? Nur ein BESTÄTIGTER Verwalter
 * (FSK 18) kann für ein Kind entscheiden; ein unbestätigter bleibt eingetragen,
 * kann aber nichts öffnen (Server: `denyIfGuardianUnconfirmed`).
 *
 * Der Wert ist server-verbürgt und kommt im `auth_ok` an den nachgewiesenen
 * Eigentümer — die App rechnet ihn NIE selbst aus: die Stufe eines fremden
 * Kontos ist nichts, was auf diesem Gerät läge (**S17**, **R4**).
 *
 * **Fehlt das Feld, gilt „ja".** Nicht aus Nachlässigkeit: Der Wert steuert nur
 * die ANZEIGE (Haus-Kachel, Haus-Suche) — den Riegel hält der Server. Ein noch
 * nie verbundenes Gerät (frisch aktualisiert, offline gestartet) hätte sonst dem
 * ordentlich betreuten Kind bis zur ersten Anmeldung seine Häuser versteckt.
 * Nur ein ausdrückliches `false` aus einem nachgewiesenen `auth_ok` sperrt —
 * dasselbe Muster wie bei den Verwalter-Vorgaben (`guardian-locks.ts`).
 */
export function hasConfirmedVerwalter(): boolean {
  try {
    const id = JSON.parse(readLocal(STORAGE_KEY) ?? '{}');
    return id.guardian_confirmed !== false;
  } catch { return true; }
}

/**
 * 1730u — Dieselbe Frage, streng gelesen: nur ein ausdrückliches `true` aus einem
 * nachgewiesenen `auth_ok` zählt als bestätigt. Fehlt das Feld, ist das eine
 * Antwort, die niemand gegeben hat — und die ist ein Nein (**S10**).
 *
 * Für wen: für jede Stelle, an der dieser Wert nicht Anzeige ist, sondern der
 * Riegel selbst — weil kein Server dahinter steht (**S2**). Das sind die Gruppen
 * (`groupAdmission`, das Ja des Verwalters zu einer Einladung und zu einem
 * Anlege-Wunsch). Der Grund, aus dem {@link hasConfirmedVerwalter} ein fehlendes
 * Feld als „ja" liest, gilt dort nicht: bei der Haus-Kachel hält der Server den
 * Riegel, hier niemand.
 *
 * Was es kostet, gemessen: der Server legt das Feld in JEDES nachgewiesene
 * `auth_ok` und in `/whoami` des Eigentümers (`hasConfirmedGuardian` für ein Kind,
 * sonst `false`). Es fehlt also nur auf einem Gerät, das noch nie eine
 * nachgewiesene Anmeldung hatte — und das hat auch keine Inbox-Leitung, über die
 * ein Ja ankäme. Kommt das Feld, meldet `setVerwalterConfirmed` es über
 * `aregoland-profile-updated`, und die gehaltenen Einladungen werden neu gefragt.
 */
export function isVerwalterConfirmedByServer(): boolean {
  try {
    const id = JSON.parse(readLocal(STORAGE_KEY) ?? '{}');
    return id.guardian_confirmed === true;
  } catch { return false; }
}

/**
 * 1346 — Spiegelt die Server-Auskunft aus dem `auth_ok`. Schreibt nur bei echter
 * Abweichung und meldet die Änderung über `aregoland-profile-updated` — an dem
 * Ereignis hängt die Startseite, die daraufhin die Haus-Kachel neu bewertet.
 */
export function setVerwalterConfirmed(confirmed: boolean): void {
  try {
    // 2942: no identity, no write — `?? '{}'` built a stub identity without
    // keys here (between a wipe and its reload, or before the first creation).
    const id = readIdentityRecord();
    if (!id) return;
    if (id.guardian_confirmed === confirmed) return;
    id.guardian_confirmed = confirmed;
    writeLocal(STORAGE_KEY, JSON.stringify(id));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('aregoland-profile-updated'));
    }
  } catch { /* Speicher nicht lesbar — der Riegel liegt ohnehin am Server. */ }
}

/**
 * 1375h — Hatte diese Kennung je Verwalterschaft über dieses Konto?
 *
 * `getVerwalter()` sagt nur, wer es GERADE ist, und genau das reicht an einer
 * Stelle nicht: Die Verlaufs-Notiz „dein Verwalter hat die Verknüpfung gelöst"
 * kommt in dem Augenblick an, in dem er keiner mehr ist. Der `child_unlinked`-
 * Push und die Notiz laufen unabhängig voneinander; wer zuerst da ist, steht
 * nicht fest. Ohne dieses Gedächtnis wäre die Notiz je nach Reihenfolge mal
 * angenommen und mal verworfen — ein Verlauf, der ausgerechnet das Ende
 * verschweigt, und zwar zufällig.
 *
 * Wachstums-only, wie der bezeugte Anker (834): Ein Eintrag verschwindet nie,
 * auch nicht beim Lösen. Er ist keine Berechtigung — er sagt allein, WESSEN
 * Unterschrift dieses Konto je etwas angeht. Eine Liste von höchstens ein paar
 * Kennungen, kein Verlauf.
 */
export function wasEverVerwalter(deviceId: string): boolean {
  if (!deviceId) return false;
  try {
    const id = JSON.parse(readLocal(STORAGE_KEY) ?? '{}');
    const seen: string[] = Array.isArray(id.guardians_seen) ? id.guardians_seen : [];
    return seen.includes(deviceId) || (Array.isArray(id.guardians) && id.guardians.includes(deviceId));
  } catch { return false; }
}

/**
 * 2942: Set when {@link setKindStatus} could not store the child status. For
 * the rest of the session {@link isChildAccount} then answers `true` — the
 * child lock fails closed instead of staying open on a full store (P16).
 */
// The flag itself lives in child-lock.ts, so its own isChildAccount sees it too.

/**
 * Setzt das Konto als Kind-Konto mit Verwalter (max 2).
 *
 * 2942: `true` = stored. Without an identity nothing is written (no stub). If
 * the store refuses the write, the child status still holds for this session
 * (see `isChildStatusUnsaved` in child-lock.ts) and `false` comes back.
 */
export function setKindStatus(parentId: string): boolean {
  try {
    const id = readIdentityRecord();
    if (!id) return false;
    id.is_child = true;
    const guardians: string[] = Array.isArray(id.guardians) ? id.guardians : [];
    if (!guardians.includes(parentId) && guardians.length < 2) {
      guardians.push(parentId);
      // The stored `guardian_confirmed` answered for the account BEFORE this
      // guardian: an account that was no child got `false` in every `auth_ok`.
      // Kept, it hid the house tile of a child freshly linked to a confirmed
      // guardian until the next login. Unknown until the server says it again.
      delete id.guardian_confirmed;
    }
    id.guardians = guardians;
    // 1375h: Gedächtnis mitschreiben — siehe {@link wasEverVerwalter}. Hier, weil
    // das die EINE Stelle ist, an der eine Verwalterschaft entsteht; ein zweiter
    // Weg daneben liefe irgendwann auseinander.
    const seen: string[] = Array.isArray(id.guardians_seen) ? id.guardians_seen : [];
    if (parentId && !seen.includes(parentId)) seen.push(parentId);
    id.guardians_seen = seen;
    if (writeLocal(STORAGE_KEY, JSON.stringify(id))) return true;
    setChildStatusUnsaved(true);
    console.error('setKindStatus: child status not stored — the child lock holds for this session anyway.');
    return false;
  } catch {
    // Unreadable identity: nothing to write into. Fail closed for the session.
    setChildStatusUnsaved(true);
    return false;
  }
}

/**
 * Aufgabe 417k: Entfernt einen Verwalter vom Kind-Konto (Gegenstück zu
 * {@link setKindStatus}). Wird ausgelöst, wenn der Verwalter die Verknüpfung
 * löst (`child_unlinked`). Bleibt danach kein Verwalter übrig, ist das Konto
 * kein Kind-Konto mehr (`is_child = false`).
 */
export function removeVerwalter(parentId: string): void {
  try {
    // 2942: no identity, no write (no stub identity without keys).
    const id = readIdentityRecord();
    if (!id) return;
    const guardians: string[] = Array.isArray(id.guardians) ? id.guardians : [];
    id.guardians = guardians.filter((g) => g !== parentId);
    id.is_child = id.guardians.length > 0;
    // The session-only child flag ends only with a STORED "no guardian left".
    if (writeLocal(STORAGE_KEY, JSON.stringify(id)) && !id.is_child) setChildStatusUnsaved(false);
  } catch {}
}

/**
 * Trennzeichen zwischen Verwalter-Kennung und Einmal-Teil im Kind-Code (1357).
 * Ein Punkt kommt in keiner der beiden Hälften vor (beide sind Hex bzw. das
 * Bestands-Format `AC-…`), der Code bleibt also eindeutig zerlegbar.
 */
const CHILD_LINK_SEP = ".";

/**
 * Form des Einmal-Teils: 12 Kleinbuchstaben-Hex = 48 Bit (1357).
 *
 * Dieselbe Zeichen-Familie wie die Geräte-Kennung davor, damit der Code
 * durchgehend abtippbar bleibt (Support #84, Kind ohne Kamera): keine
 * Groß-/Kleinschreibung zu treffen und keine neue Verwechslungs-Gefahr — Hex
 * kennt weder `l`/`1` noch `O`/`0`. Ausgestellt und eingelöst wird er auf dem
 * Verwalter-Gerät (`child-link-tickets.ts`), hier steht nur seine Gestalt.
 */
export const CHILD_LINK_TICKET_RE = /^[0-9a-f]{12}$/;

/** Hat dieser Wert die Form eines Einmal-Teils? */
export function isChildLinkTicket(value: unknown): value is string {
  return typeof value === "string" && CHILD_LINK_TICKET_RE.test(value);
}

/**
 * 1357j — Einen abgetippten Kind-Code auf die Schreibweise bringen, in der die
 * Kennung wirklich entsteht.
 *
 * Warum das nötig ist: Beide Hälften sind Hex, und Hex kennt keine zwei
 * Schreibweisen desselben Werts — für einen Menschen ist `AB` dasselbe wie `ab`.
 * Für die App war es das nicht. `isDeviceId` **erkennt** beide Schreibweisen,
 * aber die Kennung wird danach unverändert weiterbenutzt: sie geht in den
 * unterschriebenen String, in den Verwalter-Anker (834) und vor allem in den
 * Raum, an den die Bitte geht (`inbox:<parentId>`). Eine groß getippte Kennung
 * landete damit in einem Raum, in dem niemand zuhört — angenommen, abgeschickt,
 * nie angekommen, und niemand erfuhr warum. Mit 1357 fiel dazu der letzte
 * schreibweise-tolerante Ausweg weg (die bar getippte Kennung), also trifft es
 * jeden mit Feststelltaste.
 *
 * **Zwei Formen, zwei Kanons** — darum nicht pauschal kleinschreiben:
 *  - Heutige Kennung: reines Hex ohne Präfix, KLEIN (`formatDeviceId`, `crypto.ts`).
 *  - Bestands-Kennung `AC-…`: GROSS, samt Präfix (der frühere `deriveAregoId`
 *    schrieb ausdrücklich `.toUpperCase()`, am ältesten Stand nachgesehen).
 *
 * Am Schutz ändert das nichts: Groß wie klein bezeichnen denselben Wert, der
 * Einmal-Teil behält seine 48 Bit.
 */
function canonicalDeviceId(typed: string): string {
  const v = typed.trim();
  return /^ac-/i.test(v) ? v.toUpperCase() : v.toLowerCase();
}

/**
 * 1357j — Auch der Stempel wird abgetippt.
 *
 * `parseAregoCode` verlangt das Typ-Zeichen exakt klein (`AG1k:`). Wer den Code
 * mit Feststelltaste abtippt, schreibt aber `AG1K:` — und wer ganz klein tippt,
 * `ag1k:`. Beides ergäbe „kein Aregoland-Code", obwohl genau der richtige Code
 * dasteht. Die Kennung schreibweise-blind zu lesen nützt nichts, wenn der Code
 * schon fünf Zeichen davor abprallt.
 *
 * Umgeschrieben wird **nur der Kopf**, nie der Rumpf: Andere Code-Typen tragen
 * dort base64 (`AG1c`), und für base64 IST die Schreibweise bedeutungstragend.
 * Der Kopf ist genau fünf Zeichen lang und trägt nur Schema und Typ.
 */
function withCanonicalStamp(typed: string): string {
  return /^ag1k:/i.test(typed) ? "AG1k:" + typed.slice(5) : typed;
}

/** Was in einem Kind-Code steht: an wen er bindet, und der Einmal-Teil dazu. */
export interface ChildLinkCode {
  /** Geräte-Kennung des Verwalters — out-of-band bezeugt, Grundlage des Ankers (834). */
  parentId: string;
  /** Der Einmal-Teil, den nur sieht, wer den Code vor sich hatte (1357). */
  ticket: string;
}

/**
 * Erstellt QR-Payload fuer Kind-Verknuepfung — `AG1k:<deviceId>.<einmal-teil>`,
 * getragen vom einheitlichen Typ-Kennzeichen (599i). So erkennt der eine
 * universelle Scanner den Code am Stempel.
 *
 * 1357: Der Rumpf ist nicht mehr die nackte Kennung. Sie bleibt drin — der
 * Verwalter-Anker (834) lebt davon, dass das Kind sie unmittelbar aus dem Code
 * bekommt und nie über den Server —, aber daneben steht jetzt ein Wert, den nur
 * kennt, wer den Code wirklich gesehen hat. Die Kennung allein öffnet nichts
 * mehr: sie ist kein Geheimnis (jeder Kontakt hat sie liegen), und ohne den
 * Einmal-Teil wirft das Empfangs-Gate des Verwalters die Bitte stumm weg
 * (**S12**). Den Teil stellt `issueChildLinkTicket()` aus.
 */
export function createChildLinkPayload(parentIdentity: UserIdentity, ticket: string): string {
  return stampAregoCode("child", parentIdentity.deviceId + CHILD_LINK_SEP + ticket);
}

/**
 * Dekodiert QR-Payload — gibt Verwalter-Kennung + Einmal-Teil zurück oder null.
 *
 * **Alte Codes sterben hier** (1357). Ein `AG1k:<kennung>` ohne Einmal-Teil und
 * eine bar getippte Geräte-Kennung ergeben `null`; beide wurden bis 1357 noch
 * angenommen. Kein Rückfall auf den alten Weg (**S10**) — sonst wäre der
 * Einmal-Teil eine Bitte statt einer Bedingung, und wer die öffentliche Kennung
 * kennt, käme weiter durch.
 *
 * **Die Schreibweise ist egal** (1357j) — am Stempel ({@link withCanonicalStamp})
 * wie an beiden Hälften ({@link canonicalDeviceId}, Einmal-Teil klein). Alles
 * davon ist Hex bzw. ein festes Kennzeichen, derselbe Wert in Groß wie in Klein.
 * Sonst kommt ein Kind mit Feststelltaste nicht durch, und das ist der Weg für
 * Kinder ohne Kamera (Support #84).
 */
export function decodeChildLinkPayload(scanned: string): ChildLinkCode | null {
  // 599i: gestempelten Kind-Code (`AG1k:…`) abtragen. Ohne Stempel ist es kein
  // Kind-Code mehr — die bare Kennung trägt seit 1357 keinen Einmal-Teil und
  // kann darum keiner sein.
  const stamped = parseAregoCode(withCanonicalStamp(scanned.trim()));
  if (stamped?.type !== "child") return null;
  const parts = stamped.body.trim().split(CHILD_LINK_SEP);
  if (parts.length !== 2) return null;
  const parentId = canonicalDeviceId(parts[0]);
  const ticket = parts[1].trim().toLowerCase();
  // Geräte-ID-Format: reines Hex oder Bestands-`AC-…` (`isDeviceId`, 376).
  // 2942d: and only the full 96-bit width — the server certifies nothing
  // shorter (374), so a 12-hex guardian ID was taken here and only failed at
  // `/child-link`, after the child had sent its request.
  if (!isDeviceId(parentId) || !isChildLinkTicket(ticket)) return null;
  if (parentId.replace(/^AC-/i, "").replace(/-/g, "").length !== 24) return null;
  return { parentId, ticket };
}

// ── EUDI Hash ──────────────────────────────────────────────────────────────
//
// 662: Der eudi_hash ist der ÖFFENTLICHE Konto-Anker — er geht bewusst im
// Klartext an den Server (/eudi/register) und liegt dort dauerhaft (Konto-
// Treffpunkt: Geräte-Registry, Recovery-Suche, Bann-Liste). Genau deshalb darf
// er NIE als Schlüssel-Seed dienen: alles E2E-Schlüsselmaterial (Geräte-Sync,
// Cloud-Sicherung) kommt aus dem Konto-Geheimnis (account-secret.ts), das der
// Server nie sieht. Ziel-Architektur: mit echtem EUDI (~2027) liefert die
// EUDI-Wallet die Quelle dieses Ankers (verbürgt statt gewürfelt) — an der
// Schlüssel-Trennung ändert das NICHTS.

export const EUDI_HASH_KEY = localKey("aregoland_eudi_hash", {
  travels: "server",
  how: "Der Konto-Anker liegt am Server; jedes Gerät erhält ihn beim Verknüpfen oder Wiederherstellen.",
});

/**
 * 1840: Feuert, sobald {@link registerEudiHash} den Konto-Anker lokal abgelegt
 * hat. Alles, was beim App-Start am Anker hängt (Geräte-Abgleich, Nest-Wege),
 * startet dort nur, wenn der Anker SCHON da ist — ein Konto, das erst in der
 * laufenden App entsteht („Neues Konto anlegen", Anker in den Einstellungen,
 * Kind-Anker), bliebe sonst bis zum nächsten Neustart ohne Abgleich, und ein
 * gleich danach gekoppeltes Gerät bekäme nichts. `App.tsx` hört darauf und
 * startet dieselben Wege wie beim Start; jeder Start ist idempotent.
 */
export const ACCOUNT_ANCHOR_SET_EVENT = "aregoland-account-anchor-set";

/**
 * Erzeugt einen Kandidaten-EUDI-Hash in Form eines SHA-256-Hex-Strings
 * (32 Random-Bytes → 64 Zeichen 0-9a-f). Solange das echte EUDI-Wallet
 * noch nicht angebunden ist, würfelt die App den Hash selbst.
 */
export function generateEudiHashCandidate(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Registriert einen EUDI-Hash fuer das aktuelle Konto und synchronisiert mit Server. */
export async function registerEudiHash(hash: string): Promise<void> {
  const normalized = hash.trim();
  if (!normalized) return;
  const stored = writeLocal(EUDI_HASH_KEY, normalized);
  // Hash auch im FSK-Status speichern
  const fsk = loadFsk();
  if (fsk) {
    fsk.eudiHash = normalized;
    saveFsk(fsk);
  }
  // Hash auf Server speichern (ARE-305)
  const identity = loadIdentity();
  if (identity) {
    try {
      // 589e: Android-Keystore-Identität → die gepufferte volle Cert-Kette
      // einmalig als `attestation_chain` nachreichen. 2942d: the buffer is only
      // dropped after a 2xx below, so a failed request keeps it for the retry.
      const pendingAttestationChain =
        identity.keyType === 'android-keystore' ? readPendingAttestationChain() : null;
      // Aufgabe 289: Eigentümer-Nachweis mitschicken. public_key_jwk deckt den
      // Erst-Eintrag ab, wo die ID noch nicht im Verzeichnis steht.
      const { signature, timestamp } = await signEudiRegistration(identity, normalized);
      const send = (chain: string[] | null) => fetch('/eudi/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: identity.deviceId,
          eudi_hash: normalized,
          key_material: identity.keyMaterial ?? 'software',
          public_key_jwk: identity.publicKeyJwk,
          signature,
          timestamp,
          ...(identity.hardwareSecurityLevel
            ? { hardware_security_level: identity.hardwareSecurityLevel }
            : {}),
          ...(chain ? { attestation_chain: chain } : {}),
        }),
      });
      let resp: Response;
      if (pendingAttestationChain) {
        // 2942d: Should the request WITH the chain fail (the server's body cap
        // may cut off a long chain, which the client only sees as a dropped
        // connection), try once without it — otherwise a chain that never
        // fits would block the registration forever. The chain is dropped only
        // once one of the two requests answered 2xx; if both fail (offline,
        // server down), it stays for the next attempt.
        let withChain: Response | null = null;
        try { withChain = await send(pendingAttestationChain); } catch { /* retried without chain */ }
        resp = withChain && withChain.ok ? withChain : await send(null);
        if (resp.ok) dropPendingAttestation();
      } else {
        resp = await send(null);
      }
      // Aufgabe 316d: Server-Antwort prüfen, statt jede Antwort als Erfolg zu
      // werten. Eine Ablehnung (z.B. Hash bereits vergeben / Tombstone) wird so
      // nicht stillschweigend als erfolgreiche Registrierung behandelt — wichtig,
      // sobald ein echtes EUDI-Wallet serverseitig gebunden wird. Heute bleibt der
      // Hash lokal gespeichert und wird beim nächsten Heartbeat erneut angeboten.
      if (!resp.ok) {
        // Bewusst kein Rollback: der lokale Stand bleibt erhalten (Offline-
        // Toleranz) und wird beim nächsten Heartbeat erneut angeboten — nur
        // ohne Erfolgs-Annahme. Sichtbar machen für späteren echten Wallet-Bind.
        console.warn(`registerEudiHash: server rejected /eudi/register (HTTP ${resp.status})`);
      }
    } catch {
      // Server nicht erreichbar — Hash ist lokal gespeichert, wird beim nächsten Heartbeat synchronisiert
    }
  }
  // 1840: Erst NACH dem Server-Versuch ansagen — der Abgleich fragt beim Start
  // die Geräte-Liste unter genau diesem Anker ab. Auch bei Ablehnung/Offline:
  // lokal liegt der Anker, und damit startet auch der nächste App-Start.
  if (stored) {
    try { window.dispatchEvent(new Event(ACCOUNT_ANCHOR_SET_EVENT)); } catch { /* ohne window (Smoke) */ }
  }
}

/** Gibt den gespeicherten EUDI-Hash zurueck, oder null. */
export function getEudiHash(): string | null {
  return readLocal(EUDI_HASH_KEY);
}

/**
 * Stellt sicher, dass der lokale Konto-Anker dem SERVER bekannt ist.
 *
 * `registerEudiHash` setzt den Hash sofort lokal und meldet ihn dann nur
 * best-effort — schlug der Server-Teil fehl (Netz-Blip, App zu), blieb der
 * Anker rein lokales Wissen und wurde nirgends nachgemeldet (den im alten
 * Kommentar erwähnten Heartbeat-Nachmelde-Pfad gibt es nicht). Folge: die
 * Gegenseite einer Geräte-Kopplung findet das Konto via /eudi/recover nicht
 * und die Kopplung bricht ab.
 *
 * 1989s — NACHGEMELDET WIRD, SOLANGE DER SERVER ES NICHT SELBST BESTÄTIGT HAT.
 * Hier stand „bei Unbekanntheit nachregistriert, offline ein No-op, weil der
 * Erreichbarkeits-Rückfall den eigenen Hash als gefunden meldet". Genau dieser
 * Rückfall war das Loch: er antwortet auch dann `found`, wenn die Anfrage zwar
 * hinausging, aber keine JSON-Antwort zurückkam — eine Fehlerseite, ein Portal,
 * ein Proxy, der die API verschluckt. Ein Gerät in genau dem Zustand, den diese
 * Funktion beheben soll, übersprang die Reparatur still (gemessen 1989s, zwei
 * Boots der echten App: bei `{"found": false}` gehen beide Aufrufe hinaus, bei
 * einer 200 mit `text/html` nur der erste). Jetzt zählt nur eine Antwort, die
 * vom SERVER kommt ({@link RecoverSource}); alles andere versucht die
 * Nachmeldung. Offline kostet das einen Aufruf, der ohnehin scheitert — billiger
 * als ein Konto, das der Server nie erfährt.
 */
export async function ensureEudiHashRegistered(): Promise<void> {
  const local = getEudiHash();
  if (!local) return;
  // Two cases that look alike and are not (2942aj, 1989s, settled in 2942ar):
  // * the server ANSWERED with a non-2xx (429 brake, 5xx — recoverByEudiHash
  //   throws): it is there and says "not now" — registering would only add
  //   load to a brake and is skipped;
  // * no answer the server could have given (unreachable, or a 200 error page
  //   without JSON — the device fallback, source 'device'): nothing is known,
  //   so the repair runs. Registering one's own anchor again is an update on
  //   the server (same device, same hash), never a second account; skipping it
  //   left a device behind an error page unregistered for good (1989s).
  const known = await recoverByEudiHash(local).catch(() => null);
  if (known === null) return;
  if (!(known.found && known.source === 'server')) await registerEudiHash(local);
}

// ── Multi-Device-Mapping (Aufgabe 1070, Sub b) ──────────────────────────────

/**
 * Aufgabe 1226a: Wolke-Speicher-Modus pro Gerät (Card 10.12).
 *  - 'storage': Gerät hält Wolke-Datei-Bytes lokal im IndexedDB-Cache
 *  - 'mirror' : Gerät zeigt nur Vorschau + Metadaten
 * Default-Resolver: Hauptgerät='storage', andere='mirror' (auch wenn der Server
 * NULL liefert — passiert vor dem ersten Toggle). Server liefert immer einen
 * konkreten Wert raus.
 */
export type CloudDeviceMode = 'storage' | 'mirror';

export interface LinkedDevice {
  deviceId: string;
  isSeparated: boolean;
  createdAt: string;
  lastSeenAt: string;
  online: boolean;
  hasAttestation: boolean;
  /** Sub e Phase 2: vom Client gemeldetes Schlüssel-Backend (Default 'software'). */
  keyMaterial?: KeyMaterial;
  /** Sub e Phase 2: Server-Format-Validierung der Attestation erfolgreich. */
  attestationVerified?: boolean;
  /** Aufgabe 1074b: bei Android-Keystore — StrongBox / TEE / Software. */
  hardwareSecurityLevel?: HardwareSecurityLevelLower;
  /** 611d/717: reines Speicher-Gerät (Nest)? Nie Hauptgerät-Kandidat. */
  isStorageDevice?: boolean;
  /** Aufgabe 1226a: Wolke-Speicher-Modus pro Gerät (Card 10.12). */
  cloudDeviceMode?: CloudDeviceMode;
  /** Aufgabe 593a: Geräte-Vertrauensmodell — EUDI-bestätigt? Steuert kritische Aktionen. */
  eudiVerified?: boolean;
  /** 3301 (F2): the profile cluster of a separated row; null on main rows. */
  profileRoot?: string | null;
}

interface ServerLinkedRow {
  device_id: string;
  is_separated: boolean;
  created_at: string;
  last_seen_at: string;
  online?: boolean;
  has_attestation?: boolean;
  key_material?: string | null;
  attestation_verified?: boolean;
  hardware_security_level?: string | null;
  is_storage_device?: boolean;
  cloud_device_mode?: string | null;
  eudi_verified?: boolean;
  profile_root?: string | null;
}

function mapLinked(rows: ServerLinkedRow[] | undefined): LinkedDevice[] {
  if (!Array.isArray(rows)) return [];
  return rows.map(r => ({
    deviceId: r.device_id,
    isSeparated: !!r.is_separated,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    online: !!r.online,
    hasAttestation: !!r.has_attestation,
    keyMaterial: (r.key_material as KeyMaterial | null | undefined) ?? undefined,
    attestationVerified: !!r.attestation_verified,
    hardwareSecurityLevel: normalizeServerSecurityLevel(r.hardware_security_level),
    isStorageDevice: !!r.is_storage_device,
    cloudDeviceMode: r.cloud_device_mode === 'storage' || r.cloud_device_mode === 'mirror'
      ? r.cloud_device_mode
      : undefined,
    eudiVerified: r.eudi_verified === undefined ? undefined : !!r.eudi_verified,
    profileRoot: typeof r.profile_root === 'string' && r.profile_root ? r.profile_root : null,
  }));
}

function normalizeServerSecurityLevel(v: string | null | undefined): HardwareSecurityLevelLower | undefined {
  if (typeof v !== 'string' || !v.length) return undefined;
  const lower = v.toLowerCase();
  return lower === 'strongbox' || lower === 'tee' || lower === 'software' || lower === 'unknown'
    ? lower : undefined;
}

export interface RecoverFoundResult {
  deviceId: string;
  /**
   * 1245: Öffentliche AL-ID des Recovery-Ziels, `null` wenn es noch keine hat.
   * Kommt aus `/eudi/recover`, weil `/whoami` sie nur noch dem nachgewiesenen
   * Eigentümer nennt — für ein FREMDES Zielgerät kann dieses Gerät keinen
   * Nachweis führen. Rein zur Anzeige in der Übernahme-Bestätigung.
   */
  alId: string | null;
  fskLevel: number;
  profile: { displayName?: string; firstName?: string; lastName?: string; nickname?: string; publicKeyJwk?: JsonWebKey } | null;
  isChild: boolean;
  guardianIds: string[];
  callsEnabled: boolean;
  maxCallParticipants: number;
}

/**
 * 1989s — WER GEANTWORTET HAT. Ohne dieses Feld hieß `found: true` zwei
 * verschiedene Dinge, und ein Aufrufer, der das falsche meinte, lief still ins
 * Leere: „der Server kennt dieses Konto" UND „wir konnten nicht fragen, und
 * lokal sieht es nach unserem aus" (der Offline-Rückfall unten — absichtlich
 * und richtig für den Wiederherstellungs-Weg).
 *
 * Gemessen (1989s, echte App im Browser): ein Gerät ONLINE hinter einer
 * Fehlerseite — Antwort 200, aber `text/html`, also kein JSON — fällt in genau
 * denselben `catch` wie ein Gerät ohne Netz. {@link ensureEudiHashRegistered}
 * las das als „der Server kennt den Anker" und meldete ihn nicht nach; das
 * Gerät blieb in dem Zustand, den die Nachmeldung beheben soll.
 *
 * `device` heißt: diese Antwort stammt von uns selbst. Wer eine Aussage ÜBER
 * DEN SERVER braucht, muss auf `server` bestehen — und der Typ zwingt jetzt
 * jeden Aufrufer, sich das zu überlegen, statt es aus `found` zu schließen.
 */
export type RecoverSource = 'server' | 'device';

export type RecoverResult =
  /**
   * 2941at: `previouslyExisted` — the server knows this anchor from an account
   * that was deleted (`deleted_eudi_traces`, card 2.6.9). Only the server can
   * say so; the device fallback never sets it.
   */
  | { found: false; source: RecoverSource; previouslyExisted?: boolean }
  | { found: true; source: RecoverSource; existing: RecoverFoundResult };

/**
 * Fragt den Server, ob ein EUDI-Hash bereits existiert.
 *
 * Throws (`eudi_recover_failed_<status>`) when the server answers non-2xx —
 * that is neither "found" nor "not found" (2942c).
 * Anders als früher wird hier **keine** Identität mehr lokal gespeichert —
 * der Caller muss explizit `addThisDeviceToEudi` aufrufen, sobald der Nutzer
 * sich entschieden hat.
 *
 * 1171h: Die Antwort trägt KEINE Geräte-Liste. Sie begründete allein die Wahl
 * „bestehendes Gerät ablösen", die es in der Oberfläche nie gab; gelesen hat
 * das Feld niemand. Damit kommt auch ein abgespaltenes Profil, das den geteilten
 * Anker lokal hat, über diesen Weg nicht mehr an die Geräte des Haupt-Kontos
 * (S12 — der Schutz sitzt am Server, nicht in einem Filter der Oberfläche).
 *
 * 662 (Code-Notiz, Aras-Entscheidung 662d):
 *  (a) ZIEL: Diese Wiederherstellung verlangt künftig eine EUDI-Identifikation
 *      über die EUDI-Wallet — der Hash-Besitz allein ist nur der Testphasen-
 *      Interim (Server-Seite: /eudi/recover bekommt die Wallet-Prüfung).
 *  (b) INTERIM-GRENZE (bewusst): Wer hierüber NUR mit dem Hash in ein Konto
 *      kommt, findet zwar das Konto und kann ein Gerät anhängen — die E2E-Daten
 *      (Geräte-Abgleich, Cloud-Sicherung) bleiben aber unlesbar, weil das
 *      Konto-Geheimnis (account-secret.ts) fehlt. Es kommt AUSSCHLIESSLICH über
 *      die Geräte-Kopplung von einem Bestandsgerät. Ohne ein Bestandsgerät zum
 *      Koppeln ist die E2E-Sicherung noch nicht wiederherstellbar — genau das
 *      ist echtes E2E (auch wir können sie nicht öffnen).
 */
export async function recoverByEudiHash(hash: string): Promise<RecoverResult> {
  const normalized = hash.trim();
  if (!normalized) return { found: false, source: 'device' };
  let resp: Response | null = null;
  try {
    resp = await fetch('/eudi/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eudi_hash: normalized }),
    });
  } catch { /* not reachable — local fallback below */ }
  // 2942c: A non-2xx answer (rate limit, server error) is NOT "account not
  // found" — it says nothing about the account. Throw instead of folding it
  // into `found: false`; callers show their generic error and the user retries.
  if (resp && !resp.ok) throw new Error(`eudi_recover_failed_${resp.status}`);
  try {
    if (!resp) throw new Error('eudi_recover_unreachable');
    const data = await resp.json();
    if (!data.found || !data.device_id) {
      return { found: false, source: 'server', previouslyExisted: data.previously_existed === true };
    }
    return {
      found: true,
      source: 'server',
      existing: {
        deviceId: data.device_id,
        alId: typeof data.al_id === 'string' && data.al_id ? data.al_id : null,
        fskLevel: data.fsk_level ?? 0,
        profile: data.profile ?? null,
        isChild: !!data.is_child,
        guardianIds: [data.guardian_1, data.guardian_2].filter(Boolean),
        callsEnabled: !!data.calls_enabled,
        maxCallParticipants: data.max_call_participants ?? 2,
      },
    };
  } catch {
    // Server nicht erreichbar → lokale Suche (Demo-Modus, Single-Device-Annahme)
    const localHash = readLocal(EUDI_HASH_KEY);
    const identity = loadIdentity();
    if (localHash === normalized && identity) {
      const fsk = loadFsk();
      return {
        found: true,
        source: 'device',
        existing: {
          deviceId: identity.deviceId,
          // Offline-Fallback: die eigene AL-ID liegt lokal, kein Server nötig.
          alId: loadAlId(),
          fskLevel: fsk?.level ?? 0,
          profile: { displayName: identity.displayName },
          isChild: false,
          guardianIds: [],
          callsEnabled: true,
          maxCallParticipants: 2,
        },
      };
    }
    return { found: false, source: 'device' };
  }
}

/** Default-Gerätename aus User-Agent / Plattform — vom Nutzer in der Geräte-Liste (CloudDeviceBackupTab) überschreibbar. */
export function defaultDeviceName(): string {
  // 2942: the words come from the device lists' own labels (`deviceProfile.kind.*`,
  // device-profile.ts) — one detection, one set of words, in the user's language
  // instead of German everywhere. The name is stored as written at that moment.
  return deviceKindLabel(detectDeviceKind());
}

// ── Eigener Geräte-Name (lokaler Spiegel der Registry) ──────────────────────
//
// Die Sync-Engine hält in ihrer Änderungs-Historie den GERÄTE-NAMEN des
// Schreibers fest (menschen-lesbar; die technische Geräte-ID bleibt Sache der
// Transport-Ebene). Der Name wird beim Verknüpfen gesetzt und beim Umbenennen
// in der Geräte-Liste mitgeführt; Fallback ist der Plattform-Default.

export const OWN_DEVICE_NAME_KEY = localKey("aregoland_own_device_name", {
  stays: "device",
  why: "Der Name DIESES Geräts; er reist nur als Teil des eigenen Eintrags in der Geräte-Liste.",
});

/** Menschen-lesbarer Name DIESES Geräts (für die Sync-Änderungs-Historie u.a.). */
export function getOwnDeviceName(): string {
  try {
    const stored = readLocal(OWN_DEVICE_NAME_KEY);
    if (stored && stored.trim()) return stored.trim();
  } catch { /* Fallback unten */ }
  return defaultDeviceName();
}

/** Eigenen Geräte-Namen lokal spiegeln (beim Verknüpfen/Umbenennen). */
export function setOwnDeviceName(name: string): void {
  const clean = (name ?? '').trim();
  if (!clean) return;
  writeLocal(OWN_DEVICE_NAME_KEY, clean);
}

/**
 * 896 — Wie DIESER Mensch bei anderen heißt.
 *
 * `createIdentity('')` (der stille Erst-Start ohne UI-Schritt) legt das Konto
 * ohne Anzeigenamen an. Wer danach nirgends einen Namen setzt, erscheint bei
 * jedem Kontakt namenlos (Anzeige fällt auf die lesbare AL-ID zurück, 961) —
 * früher stand dort die Hex-Kennung, der Nutzer-Befund aus Support-Ticket #89
 * („Eingeladene Mitglieder werden nach Geräte ID angezeigt"). Das Onboarding
 * fragt den Namen darum gleich beim ersten Start ab.
 *
 * Nur der Anzeigename in der Identität wird geschrieben: das Profil leitet
 * Vor-/Nachname daraus ab, solange es selbst noch leer ist (ProfileScreen →
 * `defaultProfile`). Ein leerer Name ändert nichts (No-Op), damit ein echter
 * Name nie versehentlich zurück auf die Geräte-ID fällt.
 */
export function setOwnDisplayName(name: string): void {
  const clean = (name ?? '').trim();
  if (!clean) return;
  try {
    const raw = readLocal(STORAGE_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as Record<string, unknown>;
    stored.displayName = clean;
    writeLocal(STORAGE_KEY, JSON.stringify(stored));
  } catch { /* defekter Speicher / Quota — der Name bleibt änderbar in Mein Konto */ }
}

/**
 * 2943 — „Profildaten löschen" (Card 4.24) nimmt auch den Anzeigenamen aus der
 * Identität. Er reiste sonst weiter: als `senderName` der Gruppen-Fan-outs, im
 * QR-Teilen-Text und im eigenen Profil-Teilen. Frisch gelesen, nur dieses Feld.
 */
export function clearOwnDisplayName(): void {
  try {
    const raw = readLocal(STORAGE_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as Record<string, unknown>;
    if (stored.displayName === NO_DISPLAY_NAME) return;
    stored.displayName = NO_DISPLAY_NAME;
    writeLocal(STORAGE_KEY, JSON.stringify(stored));
  } catch { /* defekter Speicher — nichts zu tun */ }
}

/**
 * Persistiert FSK + Kind-Status aus dem Recover-Result lokal.
 *
 * 1628 — ANKER-RIEGEL, und die beiden Hälften laufen bewusst AUSEINANDER.
 *
 * In diesem einen Block stehen zwei Dinge mit entgegengesetzter Richtung, und
 * genau darum darf er nicht als Ganzes hinter eine Bedingung:
 *  • `is_child = true` SPERRT. Fiele es weg, wäre ein Kind entsperrt — das wäre
 *    schlimmer als die Lücke, die hier geschlossen wird (**R1**). Es bleibt
 *    darum bedingungslos: der Server darf zum Kind MACHEN, nicht davon befreien.
 *  • `guardians` SCHALTET FREI. Wer dort steht, ist Roster-Peer
 *    (`isRosterPeer`), Empfänger der Kinderschutz-Meldung (`guardianRecipients`)
 *    und wird in der Anwesenheit beobachtet (`watchIds`). Dafür genügt eine
 *    Server-Behauptung nicht (**S17**).
 *
 * Bis 1628 stand hier `stored.guardians = existing.guardianIds` roh aus der
 * `/recover`-Antwort. Das war der EINE Weg zur Verwalter-Liste, der den Anker
 * nicht fragte — `setKindStatus` wird aus `use-child-actions` (`child_linked`)
 * und `use-inbox-listener` (`auth_ok`) nur hinter `isGuardianAnchored` gerufen,
 * und `setKindStatus` selbst prüft nichts. Ein bösartiger Server konnte über
 * `addThisDeviceToEudi` eine FREMDE, nie bezeugte Kennung als Verwalter
 * eintragen und damit die Kinderschutz-Meldung des Kindes mitlesen (gefahren,
 * Tester 1583d/1628). Die Zusage in `guardian-anchors.ts` („nie aber einen
 * fremden, nie bezeugten") war damit falsch, nicht bloß unvollständig (**S7**).
 *
 * Eine leere Schnittmenge LEERT die Liste nicht — genommen wird nur, was der
 * Server ohnehin nicht geben durfte. Auf DIESEM Weg kann sie das gar nicht:
 * `addThisDeviceToEudi` hat den Identitäts-Blob kurz vorher durch die frische
 * Identität ERSETZT (`storeIdentityOrThrow`), eine alte Liste steht also nie
 * mehr da (gemessen: der Halt „bestehende Liste bleibt stehen" ließ sich auf
 * diesem Weg nicht herstellen). Der Zweig bleibt trotzdem stehen und ist
 * bewusst kein Versprechen, sondern die sichere Richtung für den Fall, dass
 * jemand diese Funktion später von einer Stelle mit gefülltem Blob ruft: ein
 * `guardians = []` aus einer Server-Antwort wäre ein neuer Hebel dort, wo ihm
 * gerade einer genommen wird.
 *
 * Woher der Anker beim Wiederherstellen kommt: Die ehrlichen Wege bringen ihn
 * OUT-OF-BAND mit — der Verwalter-Umschlag beim Ersatzgerät (876,
 * `OnboardingScreen` „device") und die Verwalter-IDs aus dem Nest-Tresor
 * (`OnboardingScreen` „recover"). Beide verankern jetzt VOR dieser Stelle;
 * vorher tat es nur der erste. Restfläche (**P14**): ein Kind, dessen Tresor
 * oder Umschlag aus einer App-Fassung vor 876 stammt und die Verwalter-IDs
 * darum gar nicht trägt, kommt hier gesperrt, aber ohne Verwalter an. Es ist
 * nicht verloren — ein zweites eigenes Gerät reicht den Anker per Abgleich
 * nach (`initGuardianAnchorSync`), sonst löst der erneute Scan des
 * Verwalter-Codes es auf (`addGuardianAnchor` aus `fsk-actions`). Das ist
 * dieselbe Rechnung, die 834 an jeder anderen Stelle schon getroffen hat.
 */
function applyRecoverState(hash: string, existing: RecoverFoundResult, identity: UserIdentity): void {
  writeLocal(EUDI_HASH_KEY, hash);
  if (existing.isChild && existing.guardianIds.length) {
    const stored = JSON.parse(readLocal(STORAGE_KEY) ?? '{}');
    stored.is_child = true;
    const bezeugt = existing.guardianIds.filter((g) => isGuardianAnchored(g));
    if (bezeugt.length) stored.guardians = bezeugt;
    else if (!Array.isArray(stored.guardians)) stored.guardians = [];
    writeLocal(STORAGE_KEY, JSON.stringify(stored));
  }
  // 1725 (Karte 0.1.91): der zweite Eingang in denselben Zustand — was hier
  // mangels Anker nicht übernommen wurde, erfährt das Kind auf der Karte
  // „Deine Familie" (`guardian-drop-note.ts`).
  if (existing.isChild) noteClaimedGuardians(existing.guardianIds);
  else clearDroppedGuardians();
  const recoveredVerified = existing.fskLevel > 0;
  const fskStatus: FskStatus = {
    level: existing.fskLevel as FskStatus['level'],
    verified: recoveredVerified,
    verifiedAt: recoveredVerified ? new Date().toISOString() : null,
    // 2942c: the server keeps no origin for the level (`user_auth` has no
    // method column) — a self-chosen 18 must not read as an EUDI check on the
    // added device. Same word as the whoami branch in App.tsx (1714hh).
    method: recoveredVerified ? 'account' : null,
    eudiHash: hash,
  };
  saveFsk(fskStatus);
  // Display name vom Server-Profil übernehmen, wenn lokal noch keiner steht.
  //
  // 961 — beide Seiten der Übernahme prüfen auf eine Geräte-Kennung, nicht nur
  // auf Leere:
  //  • `identity` ist eine durchgereichte Kopie, die aus einem noch ungeheilten
  //    Bestands-Blob stammen kann; ein Vergleich nur gegen die EIGENE Geräte-ID
  //    ließe eine fremde Alt-Kennung als „Name" stehen.
  //  • Der Server-Wert selbst kann eine Alt-Kennung sein (Verzeichnis-Eintrag
  //    von vor 961) — die darf nicht in den frisch geheilten Blob zurück.
  if (
    existing.profile?.displayName &&
    !isDeviceId(existing.profile.displayName) &&
    (!identity.displayName || isDeviceId(identity.displayName))
  ) {
    const stored = JSON.parse(readLocal(STORAGE_KEY) ?? '{}');
    stored.displayName = existing.profile.displayName;
    writeLocal(STORAGE_KEY, JSON.stringify(stored));
  }
}

/**
 * „Dieses Gerät hinzufügen" — generiert eigenes Schlüsselpaar mit eigener Aregoland-ID,
 * verknüpft sie unter dem EUDI-Hash via POST /identity/link, speichert lokal.
 * Server wählt automatisch: Erstgerät = primary, alle weiteren = sekundär.
 *
 * Hardware-Pfade:
 *  - Android-Hülle (Aufgabe 1074b): automatisch AndroidKeyStore — kein opt-in nötig.
 *  - Sonst: Software-JWK.
 * Die Attestation-Kette wird dem `/identity/link` als optionales
 * `attestation_chain`-Feld mitgegeben.
 *
 * 2942c: The stored identity is replaced only AFTER the server accepted the
 * link. Until then the fresh identity waits under {@link STAGED_LINK_IDENTITY_KEY};
 * nothing else in the app sees an identity the server does not know yet, and a
 * dying process leaves the previous identity intact. A retry for the same
 * anchor reuses the staged identity instead of linking yet another one.
 */
export async function addThisDeviceToEudi(
  hash: string,
  existing: RecoverFoundResult,
  deviceName?: string,
  opts: {
    /**
     * 1951b: Die Identität, unter der dieses Gerät seinen Code gezeigt hat, wenn
     * sie beim Aufruf nicht mehr gespeichert ist (Konto-Wechsel wischt vorher).
     */
    holdIdentity?: UserIdentity | null;
  } = {},
): Promise<UserIdentity> {
  const normalized = hash.trim();
  // 2942aj: a staged link for ANOTHER account is not simply thrown away — the
  // server may have accepted it before the answer got lost. Ask first: linked →
  // it is finished (the device belongs to that account now, and this link moves
  // it on from there); never linked → it goes; no answer → stop here, nothing is
  // decided without the server.
  const pending = readStagedLink();
  if (pending && pending.hash !== normalized) {
    const outcome = await resumeStagedLink();
    if (outcome === 'not_linked') discardStagedLink();
    else if (outcome === 'unknown') throw new Error('identity_link_pending');
  }
  // 1951b: Die Identität VOR dem Koppeln. Unter ihrer Kennung hat ein Kind-Gerät
  // unter 12 dieses Gerät beim Verwalter angemeldet; das Koppeln weist sie mit
  // ihrer Unterschrift nach (`hold_claim`). Scheitert das Koppeln, bleibt genau
  // sie gespeichert — sie wird erst nach dem Ja des Servers ersetzt (2942c).
  const previous = loadIdentity();
  // 961: Ein Verzeichnis-Eintrag von vor dieser Änderung kann die Geräte-ID als
  // „Namen" führen — das neue Gerät darf sie nicht übernehmen.
  const rawProfileName = existing.profile?.displayName?.trim();
  const displayName = rawProfileName && !isDeviceId(rawProfileName) ? rawProfileName : '';

  let identity: UserIdentity;
  let attestationChain: string[] | null = null;

  const staged = readStagedLinkIdentity(normalized);
  if (staged) {
    // 2942c: an earlier attempt for this anchor did not finish (network drop,
    // app closed). The server may already hold this device — linking it again
    // under the same anchor is idempotent there.
    identity = staged.identity;
    attestationChain = staged.attestationChain;
  } else if (shouldUseAndroidKeystore()) {
    const cred = await createAndroidKeystoreCredential();
    const deviceId = await deriveDeviceIdFromJwk(cred.publicKeyJwk);
    identity = {
      deviceId,
      displayName: displayName || NO_DISPLAY_NAME,
      publicKeyJwk: cred.publicKeyJwk,
      keystoreAlias: cred.keystoreAlias,
      hardwareSecurityLevel: cred.securityLevel.toLowerCase() as HardwareSecurityLevelLower,
      ...(cred.unlockedDeviceRequired !== undefined
        ? { hardwareUnlockRequired: cred.unlockedDeviceRequired }
        : {}),
      createdAt: new Date().toISOString(),
      keyMaterial: 'hardware-android',
      keyType: 'android-keystore',
    };
    attestationChain = cred.attestationChain;
  } else {
    // Aufgabe 316e: Kollisionsfreie ID erzeugen (Geburtstagsparadoxon, Audit 98/3.1).
    const { deviceId, publicKeyJwk, privateKeyJwk } = await generateCollisionFreeSoftwareIdentity();
    identity = {
      deviceId,
      displayName: displayName || NO_DISPLAY_NAME,
      publicKeyJwk,
      privateKeyJwk,
      createdAt: new Date().toISOString(),
      keyMaterial: 'software',
      keyType: 'jwk',
    };
  }

  // 2942c: stage, do not store yet. Without a staged copy a link the server
  // accepted right before the app died would leave this device without the
  // key it was linked with.
  if (!staged && !writeLocal(STAGED_LINK_IDENTITY_KEY, JSON.stringify({ hash: normalized, identity, attestationChain }))) {
    if (identity.keyType === 'android-keystore' && identity.keystoreAlias) {
      nativeDeleteHardwareKey(identity.keystoreAlias);
    }
    throw new Error('identity_storage_full');
  }

  // Aufgabe 289: das neue Gerät signiert seine eigene Verknüpfung. public_key_jwk
  // mitschicken — eine frisch erzeugte Geräte-ID steht nie im Verzeichnis.
  // 2943: den bisherigen Namen merken — scheitert die Verknüpfung, kommt er zurück.
  const previousDeviceName = readLocal(OWN_DEVICE_NAME_KEY);
  setOwnDeviceName(deviceName ?? defaultDeviceName());
  // Der gespeicherte Identitäts-Blob bleibt bis zum Ja des Servers unberührt
  // (2942c). Vorher stand die frische Identität schon vor dem /identity/link im
  // Speicher und wurde bei jedem Scheitern zurückgerollt — nur im Speicher, und
  // nur, solange der Prozess lebte. Nach dem lokalen Wipe im Konto-Wechsel
  // (Support #88, siehe RelinkThisDeviceCard) liegt hier weiter nichts, bis die
  // Verknüpfung steht. Stirbt die App, nachdem der Server schon Ja gesagt hat,
  // findet der nächste Start die gestaffelte Identität und fragt den Server,
  // bevor er irgendetwas anlegt (`resumeStagedLink`, App.tsx) — das Gerät
  // startet also nicht als leeres Eigen-Konto (2942aj).
  //
  // `answered` unterscheidet: hat der Server NEIN gesagt (dann ist die gestaffelte
  // Identität wertlos und geht weg), oder kam gar keine Antwort (dann bleibt sie
  // für den nächsten Versuch — der Server hat sie vielleicht schon).
  let answered = false;
  try {
    const { signature, timestamp } = await signIdentityLink(identity, normalized);
    const { signDeviceHoldClaim } = await import('@/app/lib/device-hold');
    const claimant = opts.holdIdentity ?? previous;
    const holdClaim = claimant ? await signDeviceHoldClaim(claimant, identity.deviceId, normalized, timestamp) : null;
    const resp = await fetch('/identity/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eudi_hash: normalized,
        device_id: identity.deviceId,
        // 3409: the device name stays on the devices (2.7.17) — never to the server.
        key_material: identity.keyMaterial ?? 'software',
        public_key_jwk: identity.publicKeyJwk,
        signature,
        timestamp,
        ...(identity.hardwareSecurityLevel
          ? { hardware_security_level: identity.hardwareSecurityLevel }
          : {}),
        ...(attestationChain ? { attestation_chain: attestationChain } : {}),
        ...(holdClaim ? { hold_claim: holdClaim } : {}),
      }),
    });
    if (!resp.ok) {
      answered = true;
      // 1951b: Ein Kind-Konto unter 12 nimmt dieses Gerät erst mit dem Ja des
      // Verwalters auf. Das ist kein Fehler, sondern ein Warten — der Grund
      // bleibt auf dem Gerät stehen (P14).
      let held = false;
      try { held = (await resp.clone().json())?.error === 'device_held_for_guardian'; } catch { /* kein JSON */ }
      if (held) throw new Error('device_held_for_guardian');
      throw new Error('identity_link_failed');
    }
    // Erst jetzt ersetzen. Scheitert das Schreiben (voller Speicher), bleibt die
    // gestaffelte Identität liegen und der nächste Versuch nimmt sie wieder.
    storeIdentityOrThrow(JSON.stringify(identity));
    dropLocal(STAGED_LINK_IDENTITY_KEY);
    applyRecoverState(normalized, existing, identity);
    // 2958iv: the identity this device stood under before is gone now. Its own
    // entries in the device list and the nest choices would otherwise travel to
    // the account's devices as a device that does not exist.
    if (previous?.deviceId && previous.deviceId !== identity.deviceId) {
      await forgetReplacedDevice(previous.deviceId, identity.deviceId);
    }
    // 1951b: Dieses Gerät gehört jetzt zum Konto — es wartet auf nichts mehr.
    void import('@/app/lib/device-hold').then((m) => m.clearDeviceHoldWaiting());
    // Aufgabe 593a: Vertrauensstatus aus der Server-Wahrheit spiegeln. Das erste
    // (primäre) Gerät unter einem Hash gilt als bestätigt, jedes weitere neu
    // angehängte Gerät startet unbestätigt → kritische Aktionen sofort gesperrt,
    // bis der Nutzer es per EUDI bestätigt. Fällt der eigene Eintrag mal weg, bleibt
    // der lokale Default (bestätigt) und der nächste /whoami korrigiert.
    try {
      const data = await resp.clone().json();
      const own = mapLinked(data.linked_identities).find(d => d.deviceId === identity.deviceId);
      if (own && own.eudiVerified !== undefined) {
        // Direkt in den Trust-Cache schreiben (Schlüssel/Event aus device-trust.ts);
        // kein Import von dort, um einen Modul-Zyklus identity↔device-trust zu vermeiden.
        const next = own.eudiVerified ? 'true' : 'false';
        if (readLocal(DEVICE_TRUSTED_KEY) !== next) {
          writeLocal(DEVICE_TRUSTED_KEY, next);
          window.dispatchEvent(new Event('aregoland-device-trust-changed'));
        }
      }
    } catch { /* Antwort nicht lesbar — Default bleibt, /whoami korrigiert */ }
    return identity;
  } catch (err) {
    // Der gespeicherte Blob ist unverändert (die vorherige Identität — oder nach
    // dem Konto-Wechsel-Wipe gar keine, 1951b); hier gibt es nichts zurückzulegen.
    // 2943: nur der Gerätename, der oben schon gesetzt wurde, kommt zurück.
    if (previousDeviceName) writeLocal(OWN_DEVICE_NAME_KEY, previousDeviceName);
    else dropLocal(OWN_DEVICE_NAME_KEY);
    if ((err as Error)?.message === 'device_held_for_guardian') {
      const { markOwnDeviceHeld } = await import('@/app/lib/device-hold');
      markOwnDeviceHeld();
    }
    if (answered) {
      // Der Server hat abgelehnt — die gestaffelte Identität ist wertlos.
      dropLocal(STAGED_LINK_IDENTITY_KEY);
      // Aufgabe 316d: den frisch erzeugten Hardware-Schlüssel nicht verwaisen
      // lassen. Der Android-Keystore-Schlüssel lässt sich gezielt über seinen
      // Alias löschen. Ohne Antwort (Netz weg, Unterschrift abgebrochen) bleibt
      // er: die gestaffelte Identität braucht ihn für den nächsten Versuch.
      if (identity.keyType === 'android-keystore' && identity.keystoreAlias) {
        nativeDeleteHardwareKey(identity.keystoreAlias);
      }
    }
    throw err;
  }
}

/**
 * 2958iv: drops a replaced own identity from the account's device list and the
 * nest choices. Never fails the link — the server already holds the device.
 */
async function forgetReplacedDevice(deviceId: string, nextDeviceId: string): Promise<void> {
  try {
    const [devices, nest, profiles] = await Promise.all([
      import('@/app/lib/account-devices'),
      import('@/app/lib/nest/nest-placement-sync'),
      import('@/app/lib/profiles'),
    ]);
    devices.forgetAccountDevice(deviceId);
    nest.forgetNestPlacement(deviceId);
    // 2958iw: the active profile entry names the device it stands for.
    profiles.followActiveProfileDevice(deviceId, nextDeviceId);
  } catch { /* next start prunes against the registry */ }
}

/** The staged link as it lies, whatever its anchor; a broken record is dropped. */
function readStagedLink(): { hash: string; identity: UserIdentity; attestationChain: string[] | null } | null {
  const raw = readLocal(STAGED_LINK_IDENTITY_KEY);
  if (!raw) return null;
  let parsed: { hash?: unknown; identity?: UserIdentity; attestationChain?: unknown } | null = null;
  try { parsed = JSON.parse(raw); } catch { /* broken — dropped below */ }
  const identity = parsed?.identity;
  if (!identity || typeof identity.deviceId !== 'string' || !identity.publicKeyJwk || typeof parsed?.hash !== 'string') {
    dropLocal(STAGED_LINK_IDENTITY_KEY);
    return null;
  }
  const chain = Array.isArray(parsed.attestationChain) ? parsed.attestationChain as string[] : null;
  return { hash: parsed.hash, identity, attestationChain: chain };
}

/**
 * The identity staged by an unfinished `addThisDeviceToEudi` for this anchor,
 * or null. One staged for another anchor is left alone here — whether the
 * server holds it is not known (2942aj); `addThisDeviceToEudi` asks first.
 */
function readStagedLinkIdentity(hash: string): { identity: UserIdentity; attestationChain: string[] | null } | null {
  const staged = readStagedLink();
  if (!staged || staged.hash !== hash) return null;
  return { identity: staged.identity, attestationChain: staged.attestationChain };
}

/**
 * 2942aj — what became of a link that was staged but never finished here.
 *
 * * `none` — nothing staged.
 * * `adopted` — the server holds the device (its signed `/whoami` answers 200):
 *   the staged identity is now the stored one, exactly as the successful
 *   `addThisDeviceToEudi` would have left it.
 * * `not_linked` — the server answered and does not know the device (404, or
 *   the account is gone — 410). The staged copy is still there: only the
 *   person discards it ({@link discardStagedLink}), the start does not.
 * * `unknown` — no answer, or the account details for finishing could not be
 *   fetched. Nothing changes; the next start asks again.
 *
 * A freshly generated device ID gets its server row only through
 * `/identity/link` (only this device holds its key), so `/whoami` answering for
 * it IS the server's yes to the link. Throws `identity_storage_full` when the
 * store will not take the adopted identity.
 */
export type StagedLinkOutcome = 'none' | 'adopted' | 'not_linked' | 'unknown';

export async function resumeStagedLink(): Promise<StagedLinkOutcome> {
  const staged = readStagedLink();
  if (!staged) return 'none';
  let status = 0;
  try {
    const resp = await fetch(await buildWhoamiUrl(staged.identity));
    status = resp.status;
  } catch { /* no answer */ }
  if (status === 404 || status === 410) return 'not_linked';
  if (status !== 200) return 'unknown';
  let existing: RecoverFoundResult | null = null;
  try {
    const rec = await recoverByEudiHash(staged.hash);
    if (rec.found && rec.source === 'server') existing = rec.existing;
  } catch { /* braked or down — finish at the next start */ }
  if (!existing) return 'unknown';
  storeIdentityOrThrow(JSON.stringify(staged.identity));
  dropLocal(STAGED_LINK_IDENTITY_KEY);
  applyRecoverState(staged.hash, existing, staged.identity);
  void import('@/app/lib/device-hold').then((m) => m.clearDeviceHoldWaiting());
  return 'adopted';
}

/** The person's own choice to give up a staged link the server never took: the copy and its Android key go. */
export function discardStagedLink(): void {
  const staged = readStagedLink();
  dropLocal(STAGED_LINK_IDENTITY_KEY);
  if (staged?.identity.keyType === 'android-keystore' && staged.identity.keystoreAlias) {
    nativeDeleteHardwareKey(staged.identity.keystoreAlias);
  }
}

// 1171h: `replaceDeviceOnEudi` („Bestehendes Gerät ablösen") ist ersatzlos
// entfallen. Sie hatte nie einen Aufrufer — die Oberfläche bot diese Wahl nicht
// an —, und sie war der einzige Grund, warum `/eudi/recover` eine Geräte-Liste
// mitschickte. Die Liste ist damit weg (die Trennung abgespaltener Profile hing
// als letzte Stelle daran, 1171f). Wer ein altes Gerät entfernen will, tut das
// in der Geräte-Liste (`CloudDeviceBackupTab` → `unlinkDevice`), wo er ausgewiesen
// ist und seinen eigenen Cluster sieht.

/**
 * Die Geräte des EIGENEN Profil-Clusters, so wie der Server sie zuschneidet.
 *
 * 1171: Der Schnitt sitzt am Server, nicht mehr hier. Er kennt den Aufrufer über
 * den `x-session-token` (beim signierten WS-Handshake ausgestellt) und gibt einem
 * normalen Gerät alle nicht-abgespaltenen Zeilen, einem abgespaltenen Profil nur
 * seine eigene. Vorher lieferte er ALLE Zeilen unter dem Anker — die Trennung
 * zwischen abgespaltenem Profil und Haupt-Konto hing damit an einem Filter der
 * Oberfläche, und ein Filter ist kein Schutz (S12).
 *
 * Ohne Token antwortet der Server mit 401, hier also `[]` — dasselbe wie
 * „Registry nicht erreichbar". Das ist gewollt: eine unbeantwortete Frage wirft
 * nichts weg (2.7.14, S10). Der Token liegt nach dem ersten WS-Handshake im
 * localStorage; bis dahin (kalter Start) bleibt die Liste eben leer.
 */
export async function listLinkedDevices(): Promise<LinkedDevice[]> {
  return (await fetchOwnCluster()).linked;
}

/**
 * Der eine Abruf hinter {@link listLinkedDevices} und {@link readOwnClusterDevices}.
 *
 * 2941e: `notLinked` trennt die eine Antwort heraus, die etwas ÜBER DIESES
 * GERÄT sagt: der Server kennt den Aufrufer (Token gültig), aber er steht nicht
 * (mehr) unter dem Anker — `403 caller_not_linked_under_eudi`. Bis 2941e fiel
 * sie mit 401 und Netzfehler in dasselbe `[]`, also in `unanswered`, und der
 * Hinweis „dieses Gerät steht nicht in der Geräte-Liste" (1131b) konnte nie
 * kommen: genau einem entfernten Gerät antwortet der Server seit 1171 so.
 * 401 (kein/abgelaufener Token) bleibt „unbeantwortet" — da wurde nicht
 * gefragt, wer wir sind.
 *
 * 3359: Without a token nothing goes out — the answer would be that 401, and
 * the list is asked again on `SESSION_TOKEN_CHANGED_EVENT`. A 401 on the token
 * drops it: the server no longer knows it.
 */
async function fetchOwnCluster(as?: OwnClusterReader, maxAgeMs = 0): Promise<{ linked: LinkedDevice[]; notLinked: boolean }> {
  const eudi = getEudiHash();
  if (!eudi) return { linked: [], notLinked: false };
  const token = as ? as.sessionToken : getSessionToken();
  if (!token) return { linked: [], notLinked: false };
  // 3390: the start asks for the list from four or five places in the same
  // moment (#39–#45: five identical `/identity/list` within 30 ms). Callers
  // that ask while the same question is out share its answer — each with its
  // own copy of the list. Only while it is out: a later ask goes to the server.
  const key = `${as ? `as:${as.deviceId}` : 'own'}|${token}|${eudi}`;
  // 3536i: a periodic tick may take a recent answer (see OWN_CLUSTER_TICK_REUSE_MS).
  const recent = maxAgeMs > 0 ? ownClusterRecent.get(key) : undefined;
  if (recent && Date.now() - recent.at < maxAgeMs) {
    return { linked: recent.linked.map((d) => ({ ...d })), notLinked: false };
  }
  let pending = ownClusterInFlight.get(key);
  if (!pending) {
    pending = askOwnCluster(eudi, token, as)
      .then((answer) => {
        // Only a real list is kept; „not linked" and „no answer" are asked again.
        if (answer.linked.length > 0 && !answer.notLinked) ownClusterRecent.set(key, { at: Date.now(), linked: answer.linked });
        else ownClusterRecent.delete(key);
        return answer;
      })
      .finally(() => ownClusterInFlight.delete(key));
    ownClusterInFlight.set(key, pending);
  }
  const { linked, notLinked } = await pending;
  return { linked: linked.map((d) => ({ ...d })), notLinked };
}

const ownClusterInFlight = new Map<string, Promise<{ linked: LinkedDevice[]; notLinked: boolean }>>();
/**
 * 3536i: the last real list per reader, for the periodic ticks only. With the
 * app in front, the device sync and the Nest transport each learnt the list on
 * their own 60-s tick — two `/identity/list` a minute per device, half a minute
 * apart, so the in-flight sharing above never met them (#112). A tick passes
 * {@link OWN_CLUSTER_TICK_REUSE_MS} and takes the other's answer; every
 * explicit ask (a new token, a confirmed pairing, the device screens) still
 * goes to the server.
 */
const ownClusterRecent = new Map<string, { at: number; linked: LinkedDevice[] }>();
export const OWN_CLUSTER_TICK_REUSE_MS = 55_000;

async function askOwnCluster(eudi: string, token: string, as?: OwnClusterReader): Promise<{ linked: LinkedDevice[]; notLinked: boolean }> {
  try {
    const resp = await fetch('/identity/list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ eudi_hash: eudi }),
    });
    if (resp.status === 401) {
      if (!as) dropRefusedSessionToken(token);
      else void import('@/app/lib/identities/inbox-identities').then((m) => m.dropRefusedIdentitySessionToken(token)).catch(() => undefined);
    }
    if (resp.status === 403) {
      const err = await resp.json().catch(() => null) as { error?: unknown } | null;
      return { linked: [], notLinked: err?.error === 'caller_not_linked_under_eudi' };
    }
    if (!resp.ok) return { linked: [], notLinked: false };
    const data = await resp.json();
    const linked = mapLinked(data.linked_identities);
    // 717 (Welle B): Automatische Hauptgerät-Wahl bei jedem Registry-Abruf
    // fortschreiben — alle Geräte rechnen dieselbe reine Funktion über dieselbe
    // Liste und kommen so ohne Server-Marker zum selben Ergebnis.
    // 3301 (H2b): only from the page's own list — a further identity's cluster
    // says nothing about the page's main device.
    if (!as) recordElectedMainDevice(linked);
    return { linked, notLinked: false };
  } catch {
    return { linked: [], notLinked: false };
  }
}

/**
 * Stand des EIGENEN Eintrags in einer Registry-Antwort (1131a):
 *  - `listed`     — eigenes Gerät steht in der Antwort; sie handelt von diesem
 *                   Konto-Cluster und taugt als Maßstab.
 *  - `missing`    — es kam eine Antwort, das eigene Gerät fehlt darin.
 *  - `unanswered` — keine brauchbare Antwort (Registry nicht erreichbar, leere
 *                   Liste, kein EUDI-Hash, keine lokale Identität).
 */
export type OwnRegistryEntryState = 'listed' | 'missing' | 'unanswered';

export interface OwnClusterSnapshot {
  /**
   * Geräte des EIGENEN Profil-Clusters — cluster-relativ, nicht roh gefiltert.
   * Für ein normales Gerät alle nicht-abgespaltenen; für ein abgespaltenes
   * Profil nur es selbst (der Server gruppiert abgespaltene Geräte nicht, jede
   * `is_separated`-Zeile ist ein eigenständiges Profil).
   */
  devices: LinkedDevice[];
  self: OwnRegistryEntryState;
}

/**
 * 3301 (F4): set the PUBLIC half of an own identity's recovery key on the
 * server, signed by this device's key under the identity over
 * `<id>profile_recovery_key<root><x>.<y><ts>`. First wins: `"set"` when this
 * key is now the profile's, `"taken"` when another one was set before (its
 * private half then comes from a sibling), `"failed"` otherwise.
 */
export async function registerProfileRecoveryKey(p: {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  profileRoot: string;
  recoveryPublicJwk: JsonWebKey;
}): Promise<'set' | 'taken' | 'failed'> {
  const timestamp = new Date().toISOString();
  const { x, y } = p.recoveryPublicJwk;
  if (!x || !y) return 'failed';
  try {
    const signature = await signData({ keyType: 'jwk', privateKeyJwk: p.privateKeyJwk },
      p.deviceId + 'profile_recovery_key' + p.profileRoot + x + '.' + y + timestamp);
    const resp = await fetch('/identity/profile-recovery-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: p.deviceId,
        public_key_jwk: p.publicKeyJwk,
        signature,
        timestamp,
        recovery_jwk: { kty: 'EC', crv: 'P-256', x, y },
      }),
    });
    if (resp.ok) return 'set';
    const err = await resp.json().catch(() => null) as { error?: unknown } | null;
    return err?.error === 'recovery_key_set' ? 'taken' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * 3301 (F3): link THIS device into an own identity's cluster (a separated
 * profile) with the key this device made for it. `proof` is the signature of
 * a device that already carries the identity over
 * `<its id>identity_link_profile<this id><hash><root><timestamp>`
 * (`identities/identity-join.ts`); this device signs its own link over the same
 * timestamp, which the server allows for five minutes. Returns the identity's
 * AL-ID (or null), throws `profile_link_failed` when the server refused.
 */
export async function linkDeviceIntoProfile(p: {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  eudiHash: string;
  profileRoot: string;
  timestamp: string;
  /** A device of the profile vouches (F3) … */
  proof?: { device_id: string; public_key_jwk: JsonWebKey; signature: string };
  /**
   * … or, when none is left, the profile's recovery key from the Nest vault
   * (F4): its signature over `identity_link_profile_recover<this id><hash><root><ts>`.
   */
  recoveryProof?: { signature: string };
}): Promise<string | null> {
  // 3301 (F7): the main identity of THIS install signs that it carries the new
  // profile row — the row then leaves the account with this device. Left out
  // on a WebAuthn key (it would ask for a touch in the background).
  let carrierProof: { device_id: string; public_key_jwk: JsonWebKey; signature: string } | undefined;
  const main = loadIdentity();
  if (main && main.deviceId !== p.deviceId && main.keyType !== 'webauthn') {
    try {
      carrierProof = {
        device_id: main.deviceId,
        public_key_jwk: main.publicKeyJwk,
        signature: await signData(getSigningKey(main),
          main.deviceId + 'identity_profile_carrier' + p.deviceId + p.eudiHash + p.profileRoot + p.timestamp),
      };
    } catch { carrierProof = undefined; }
  }
  const signature = await signData({ keyType: 'jwk', privateKeyJwk: p.privateKeyJwk }, p.deviceId + 'identity_link' + p.eudiHash + p.timestamp);
  const resp = await fetch('/identity/link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: p.eudiHash,
      device_id: p.deviceId,
      public_key_jwk: p.publicKeyJwk,
      signature,
      timestamp: p.timestamp,
      key_material: 'software',
      profile_root: p.profileRoot,
      ...(p.proof ? { profile_proof: p.proof } : {}),
      ...(p.recoveryProof ? { profile_recovery_proof: p.recoveryProof } : {}),
      ...(carrierProof ? { carrier_proof: carrierProof } : {}),
    }),
  });
  if (!resp.ok) throw new Error('profile_link_failed');
  const data = await resp.json().catch(() => null) as { al_id?: unknown } | null;
  return typeof data?.al_id === 'string' && data.al_id ? data.al_id : null;
}

/**
 * Die Geräte des eigenen Profil-Clusters — plus die Auskunft, ob das EIGENE
 * Gerät in der Antwort stand.
 *
 * **Eine Antwort, in der das eigene Gerät fehlt, ist keine Wahrheit über die
 * eigenen Geschwister** (1131a). Entweder ist sie kaputt (Replikations-Verzug),
 * oder sie handelt gar nicht mehr von diesem Gerät (aus der Registry entfernt,
 * Hash anderweitig belegt) — in beiden Fällen taugt sie nicht als Maßstab, um
 * eine lokal aufgebaute Liste zu verkleinern, Vertrauen zu gewähren oder auch
 * nur eine Geräte-Liste anzuzeigen. Genauso eine ausgebliebene Antwort: keine
 * Antwort ist ein Nein (S10), kein Freibrief zum Wegwerfen.
 *
 * Fehlt der eigene Eintrag, liefert `devices` den Haupt-Cluster-Rückfall —
 * für ein abgespaltenes Profil sind das FREMDE Geräte. Darum jede Verwendung
 * an `self === 'listed'` hängen; wer das versäumt, reißt die Profil-Trennung
 * (2.7.4). Genau daran scheiterte die Geräte-Liste bis 1131l, und zwar mit
 * einem rohen `!isSeparated`-Filter, der aus Sicht eines abgespaltenen Profils
 * invertiert ist: er warf dessen eigene Zeile weg und behielt die fremden.
 *
 * Eine Kurzform, die nur die Liste liefert, gibt es bewusst NICHT MEHR (1131n):
 * sie war die Stelle, an der die Prüfung vergessen wurde. `listLinkedDevices`
 * liefert seit 1171 keinen rohen Stand über ALLE Cluster mehr — der Server
 * schneidet schon dort am Aufrufer zu; diese Funktion setzt nur noch die Frage
 * „steht mein eigenes Gerät drin?" davor.
 *
 * Gleiche Vorsicht wie `reconcileOwnPlacements`/`setOwnPrivacyOnly`
 * (device-keep-mode) und `isConfirmedMirrorDevice` (940, media-mirror-reduce):
 * fehlt der eigene Eintrag, passiert nichts.
 */
/**
 * 3301 (H2b): read the cluster AS a further identity of this device — its own
 * device id and the session token the server gave it (`inbox-identities.ts`);
 * the server answers with that identity's cluster (`listClusterForCaller`).
 */
export interface OwnClusterReader {
  deviceId: string;
  sessionToken: string | null;
}

export async function readOwnClusterDevices(as?: OwnClusterReader, opts?: { tick?: boolean }): Promise<OwnClusterSnapshot> {
  if (as && !as.sessionToken) return { devices: [], self: 'unanswered' };
  // 3536i: a periodic tick may take an answer up to OWN_CLUSTER_TICK_REUSE_MS old.
  const { linked, notLinked } = await fetchOwnCluster(as, opts?.tick ? OWN_CLUSTER_TICK_REUSE_MS : 0);
  const self = as ? as.deviceId : loadIdentity()?.deviceId;
  // 2941e: Der Server hat geantwortet, und zwar über UNS: wir stehen nicht unter
  // dem Anker. Das ist `missing` — die Liste dazu ist leer, und jeder Leser
  // hängt ohnehin an `listed`. Nur der Hinweis (1131b) zählt es.
  if (notLinked && self) return { devices: [], self: 'missing' };
  // Leere Antwort ist von „Registry nicht erreichbar" nicht unterscheidbar
  // (listLinkedDevices liefert bei Netzfehler und bei non-ok ebenfalls []).
  if (!linked.length || !self) return { devices: [], self: 'unanswered' };
  const own = linked.find(d => d.deviceId === self);
  if (!own) return { devices: linked.filter(d => !d.isSeparated), self: 'missing' };
  // 3301 (F2): a separated profile is a cluster of its own (`profileRoot`), the
  // same rule as the server's listClusterForCaller. An older server sends no
  // root: then the profile is its own device only, as before.
  if (own.isSeparated) {
    return {
      devices: own.profileRoot
        ? linked.filter(d => d.isSeparated && d.profileRoot === own.profileRoot)
        : [own],
      self: 'listed',
    };
  }
  return { devices: linked.filter(d => !d.isSeparated), self: 'listed' };
}

export async function unlinkDevice(targetDeviceId: string): Promise<LinkedDevice[]> {
  const eudi = getEudiHash();
  const identity = loadIdentity();
  // 2941e: Ohne Anker oder Identität ist nichts entlinkt worden — das ist ein
  // Fehlschlag, kein „übrig bleibt niemand". Mit `[]` lief die Geräte-Liste
  // weiter, als wäre das Gerät entfernt: Vermerk „entfernt", Rotation, und beim
  // eigenen Gerät das Leeren — ohne dass der Server je davon erfuhr.
  if (!eudi || !identity) throw new Error('unlink_failed');
  const { signature, timestamp } = await signIdentityUnlink(identity, eudi, targetDeviceId);
  const resp = await fetch('/identity/unlink', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: eudi,
      device_id: identity.deviceId,
      target_device_id: targetDeviceId,
      signature,
      timestamp,
      public_key_jwk: identity.publicKeyJwk,
    }),
  });
  if (!resp.ok) throw new Error('unlink_failed');
  const data = await resp.json();
  return mapLinked(data.linked_identities);
}

// 1171: `setLinkedDeviceName` ist ERSATZLOS WEG. Sie schrieb einen Namen über den
// signaturfreien Idempotenz-Pfad von `/identity/link` — auf JEDE Zeile unter dem
// Anker, also auch auf die eines fremden Clusters. Der Server lässt das seit 1171
// nicht mehr zu (nur das Gerät selbst setzt seinen Namen), und gebraucht wird es
// auch nicht mehr: Geräte-Namen leben seit 941 im Steckbrief und reisen P2P über
// den Konto-Geräte-Topf (`renameAccountDevice` in lib/account-devices.ts) — der
// Server erfährt sie gar nicht. Seit 3409 hat die Registry auch keine
// `device_name`-Spalte mehr.

// ── Automatische Hauptgerät-Wahl (717, Welle B) ─────────────────────────────
//
// Die frühere Nutzer-Wahl (Server-Tabelle `aregoland_main_device`, Radio in der
// Geräte-Liste) und die Primär-Rolle (`is_primary`) sind ABGESCHAFFT. Das
// Hauptgerät — Träger der Sender-Keys fürs Haus und Default-`storage`-Gerät der
// Wolke — wählt die App deterministisch selbst: das ÄLTESTE nicht-abgespaltene
// Personen-Gerät (createdAt ASC, Tiebreak deviceId; Speicher-Geräte/Nest sind nie
// Kandidat). Alle Geräte rechnen dieselbe reine Funktion über dieselbe
// Registry-Liste → gleiche Wahl überall, ohne Server-Zustand. Fällt das gewählte
// Gerät weg (Entfernen/Abspalten), rückt automatisch das nächstälteste nach.
// Offline gilt die zuletzt gecachte Wahl; ohne EUDI-Verbund (Einzel-Gerät) ist
// das eigene Gerät trivially das Hauptgerät.

export const ELECTED_MAIN_DEVICE_KEY = localKey("aregoland_elected_main_device", {
  stays: "cache",
  why: "Aus der Geräte-Liste berechnete Hauptgerät-Wahl, jederzeit neu berechenbar.",
});
/** Bestehender UI-Event-Name — feuert weiter bei jedem Wahl-Wechsel. */
export const MAIN_DEVICE_CHANGED_EVENT = 'aregoland-main-device-changed';

/**
 * Reine Wahl-Funktion: ältestes nicht-abgespaltenes Personen-Gerät.
 * Deterministisch über createdAt (ASC) mit deviceId als Tiebreak.
 */
export function electMainDeviceId(devices: LinkedDevice[]): string | null {
  let best: LinkedDevice | null = null;
  for (const d of devices) {
    if (d.isSeparated || d.isStorageDevice) continue;
    if (!best) { best = d; continue; }
    const tb = Date.parse(best.createdAt) || 0;
    const td = Date.parse(d.createdAt) || 0;
    if (td < tb || (td === tb && d.deviceId < best.deviceId)) best = d;
  }
  return best?.deviceId ?? null;
}

/**
 * 3510z: the whole election order, not only its winner — every person device
 * of my cluster, oldest first (the same rule as {@link electMainDeviceId}:
 * createdAt ASC, deviceId as tiebreak, never a separated or storage device).
 * When the first one is away the next acts for a house (founder-acting.ts),
 * and every device computes the same order from the same registry list.
 */
export function ownDeviceOrder(devices: LinkedDevice[]): string[] {
  return devices
    .filter((d) => !d.isSeparated && !d.isStorageDevice)
    .sort((a, b) => {
      const ta = Date.parse(a.createdAt) || 0;
      const tb = Date.parse(b.createdAt) || 0;
      return ta !== tb ? ta - tb : (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0);
    })
    .map((d) => d.deviceId);
}

export const OWN_DEVICE_ORDER_KEY = localKey("aregoland_own_device_order", {
  stays: "cache",
  why: "Aus der Geräte-Liste berechnete Reihenfolge der eigenen Geräte, jederzeit neu berechenbar.",
});

/** 3510z: the cached order (oldest first), or `[]` when never computed. */
export function getOwnDeviceOrder(): string[] {
  try {
    const arr = JSON.parse(readLocal(OWN_DEVICE_ORDER_KEY) ?? "[]");
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Frische Registry-Liste → Wahl neu rechnen, cachen und UI benachrichtigen. */
function recordElectedMainDevice(devices: LinkedDevice[]): void {
  if (!devices.length) return; // Registry nicht erreichbar → Cache behalten
  // 1174a: Eine Antwort, in der das EIGENE Gerät fehlt, ist keine Wahrheit über
  // die eigenen Geschwister — hier so wenig wie bei `pruneUnlinked` oder
  // `isConfirmedMirrorDevice` (2.7.14). Ohne diese Prüfung schriebe eine Antwort
  // über einen FREMDEN Cluster ein fremdes Gerät in den Wahl-Cache, und daran
  // hängen Sender-Keys und der Wolke-Modus. Der Server schneidet seit 1171 schon
  // am Aufrufer zu (2.7.17); dies ist der zweite Riegel (S12) — die Wahl darf
  // nicht davon abhängen, dass der Server sich richtig verhält. Bei `missing`
  // bleibt der gecachte Wert stehen, genau wie bei einer ausgebliebenen Antwort.
  const self = loadIdentity()?.deviceId;
  const own = self ? devices.find(d => d.deviceId === self) : undefined;
  if (!self || !own) return;
  // 1174d: Die Cluster-Frage steht VOR der Wahl, nicht nur in ihrem
  // Leerlauf-Zweig. `electMainDeviceId` bleibt rein und cluster-blind — alle
  // Geräte desselben Clusters bekommen dieselbe Antwort, und genau das trägt
  // die Sender-Key-Einigkeit; WELCHE Liste sie zu sehen bekommt, entscheidet
  // der Aufrufer. Die Regel ist wörtlich dieselbe wie in
  // `readOwnClusterDevices` (2.7.17): ein abgespaltenes Profil ist sein eigener
  // Cluster aus genau einer Zeile, jedes andere Gerät sieht die
  // nicht-abgespaltenen.
  //
  // Vorher lief die Wahl über die ROHE Antwort. Kamen darin die eigene
  // abgespaltene Zeile UND Zeilen des Haupt-Kontos, ließ der Riegel oben sie
  // durch (die eigene Zeile stand ja drin), `electMainDeviceId` übersprang die
  // eigene Zeile als `isSeparated` und wählte quer über die Trennungsgrenze —
  // der Befund dieses Deckblatts durch die dritte Tür. Über unseren Server ist
  // das nicht auslösbar (1171 schneidet schon am Aufrufer zu), aber die Wahl
  // darf nicht davon abhängen, dass der Server sich richtig verhält (S12).
  const elected = own.isSeparated
    // Ein abgespaltenes Profil hat keinen anderen Kandidaten als sich selbst —
    // es ist sein eigenes Hauptgerät (2.7.8).
    ? self
    : electMainDeviceId(devices.filter(d => !d.isSeparated));
  // Kein Personen-Gerät im eigenen Cluster (nur Speicher-Geräte) → nichts zu
  // wählen, der gecachte Wert bleibt stehen.
  if (elected === null) return;
  // 3510z: the order behind the election, for who acts when the main device is away.
  writeLocal(OWN_DEVICE_ORDER_KEY, JSON.stringify(own.isSeparated ? [self] : ownDeviceOrder(devices.filter(d => !d.isSeparated))));
  const prev = readLocal(ELECTED_MAIN_DEVICE_KEY);
  if (prev === elected) return;
  writeLocal(ELECTED_MAIN_DEVICE_KEY, elected);
  try { window.dispatchEvent(new CustomEvent(MAIN_DEVICE_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
}

/**
 * Die zuletzt gerechnete Hauptgerät-Wahl (gecacht, offline-fähig).
 * null = noch nie gerechnet (kein EUDI-Verbund bekannt) — der Aufrufer
 * behandelt das eigene Gerät dann als Hauptgerät (Einzel-Gerät-Konto).
 */
export function getElectedMainDeviceId(): string | null {
  return readLocal(ELECTED_MAIN_DEVICE_KEY);
}

// 1174a: `getMyMainDevice()` ist ERSATZLOS WEG. Sie war seit 717 ohne einen
// einzigen Aufrufer — jeder Verbraucher der Hauptgerät-Rolle (Sender-Key-
// Erzeugung und -Rotation, MLS-Auto-Switch, Wolke-Index-Quelle) liest das von
// `loadIdentity()` berechnete Feld `UserIdentity.isMainDevice`. Zwei Wege zur
// selben Frage laufen irgendwann auseinander; es bleibt der eine.

// ── Wolke-Speicher-Modus pro Gerät (Aufgabe 1226a) ─────────────────────────
//
// Pro verknüpftem Gerät: 'storage' = volle Datei lokal cachen, 'mirror' = nur
// Metadaten + Vorschau. Default-Resolver siehe `resolveCloudDeviceMode`.
// Server speichert den Modus an `eudi_identity_link.cloud_device_mode` und
// broadcastet Änderungen via `cloud_device_mode_changed`-WS-Event.

/**
 * Setzt den Wolke-Modus eines verknüpften Geräts. Broadcast vom Server an
 * alle online verknüpften Geräte. Caller muss auch selbst verknüpft sein.
 */
export async function setCloudDeviceMode(
  targetDeviceId: string,
  mode: CloudDeviceMode,
): Promise<LinkedDevice[]> {
  const eudi = getEudiHash();
  const identity = loadIdentity();
  if (!eudi || !identity) return [];
  // 1171k: Eigentums-Nachweis mitschicken. Der Server nahm vorher die bloß
  // behauptete `device_id` — damit setzte jeder, der eine verknüpfte ID kannte,
  // die Wolke-Rolle fremder Geräte und bekam deren Liste zurück (S17).
  const { signature, timestamp } = await signIdentityCloudMode(identity, eudi, targetDeviceId, mode);
  const resp = await fetch('/identity/cloud-device-mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: eudi,
      device_id: identity.deviceId,
      target_device_id: targetDeviceId,
      mode,
      signature,
      timestamp,
      public_key_jwk: identity.publicKeyJwk,
    }),
  });
  if (!resp.ok) {
    let error = `http_${resp.status}`;
    try { const data = await resp.json(); if (data?.error) error = data.error; } catch {}
    throw new Error(error);
  }
  const data = await resp.json();
  return mapLinked(data.linked_identities);
}

/**
 * Default-Resolver: wenn explizit gesetzt → der Wert. Sonst 'storage' für ein
 * Speicher-Gerät (Nest — hält immer) und für das automatisch gewählte
 * Hauptgerät, 'mirror' für alle übrigen. Der Server kennt die Wahl nicht
 * (sie ist rein client-seitig) und liefert für Nicht-Nest-Geräte ohne
 * expliziten Wert 'mirror' — dieser Resolver hebt das Hauptgerät lokal an.
 */
export function resolveCloudDeviceMode(device: LinkedDevice): CloudDeviceMode {
  // Ausdrückliche Nutzer-Wahl gewinnt immer (Server liefert sonst null).
  if (device.cloudDeviceMode === 'storage' || device.cloudDeviceMode === 'mirror') {
    return device.cloudDeviceMode;
  }
  if (device.isStorageDevice) return 'storage'; // Nest hält immer
  const elected = getElectedMainDeviceId();
  const isMain = elected === null
    ? device.deviceId === loadIdentity()?.deviceId
    : device.deviceId === elected;
  return isMain ? 'storage' : 'mirror';
}

/**
 * Eigene Wolke-Modus-Sicht — liefert den Wert aus der Linked-Device-Liste
 * für die eigene Identität, oder 'mirror' wenn unklar (Server unreachable
 * o.ä.). Wer den exakten Wert braucht, ruft listLinkedDevices() ab.
 */
export async function getOwnCloudDeviceMode(): Promise<CloudDeviceMode> {
  const identity = loadIdentity();
  if (!identity) return 'mirror';
  const linked = await listLinkedDevices();
  const own = linked.find(d => d.deviceId === identity.deviceId);
  if (!own) return 'mirror';
  return resolveCloudDeviceMode(own);
}

