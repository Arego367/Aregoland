/**
 * Konto-Geräte eines Haus-Mitglieds (Aufgabe 1221) — der Grund, warum ein Haus
 * auf allen eigenen Geräten liegt.
 *
 * PROBLEM: Ein Haus war reine Gerätesache. `loadSpaces()` liest nur den lokalen
 * Speicher, und der Haus-Sync geht an `space.members[].deviceId` — ein
 * Geschwister-Gerät desselben Kontos steht dort nicht und bekam deshalb nichts:
 * auf dem PC gegründet, auf dem Handy unsichtbar (und umgekehrt).
 *
 * FORM: Das Mitglied bleibt EINS. Seine Identität ist weiter die `deviceId` des
 * Geräts, das beigetreten ist — daran hängen Rollen-Nachweis, Entfernung,
 * Mitgliederzahl, MLS-Schwelle und die Gründer-Verankerung, und das bleibt so.
 * Neu ist nur eine konto-signierte GERÄTE-LISTE am Mitglied: „unter diesen IDs
 * bin ich außerdem erreichbar". Sie fächert die Zustellung auf (Haus-Sync,
 * Sender-Keys, Kanal-ACL), ohne die Mitgliedschaft zu vervielfachen. Dieselbe
 * Form, die {@link contact-device-rosters} eine Ebene weiter oben für Kontakte
 * schon benutzt.
 *
 * VERTRAUEN (S17): Geglaubt wird nichts, geprüft wird alles — und zwar LOKAL.
 * Der Anker ist die Mitglieds-`deviceId`, die ohnehin im Roster steht; von dort
 * läuft die bekannte dreigliedrige Kette ({@link verifyAccountKeyChain}):
 *   1. Mitglieds-ID hasht self-zertifizierend zum mitgeschickten Geräte-Schlüssel,
 *   2. der Geräte-Schlüssel beglaubigt den Konto-Schlüssel,
 *   3. der Konto-Schlüssel unterschreibt die Geräte-Liste.
 * Der Server sagt dazu nichts, speichert nichts und erfährt nichts (S2/S11) —
 * er sieht wie bisher nur den opaken Sync-Umschlag. Ein Sync-Partner kann die
 * Liste weder erfinden noch für ein anderes Haus wiederverwenden (die kanonische
 * Form bindet `spaceId` UND `memberId`).
 *
 * ABGESPALTENE PROFILE bleiben draußen: die eigene Liste kommt aus
 * `readOwnClusterDevices` (2.7.17) und NUR, wenn das eigene Gerät in der Antwort
 * steht (`self === 'listed'`). Der Cluster-Leser filtert abgespaltene Zeilen
 * bereits richtig — für ein abgespaltenes Profil ist es selbst der ganze
 * Cluster. `collectDeviceIdsForDeletion` (Server) ist hier AUSDRÜCKLICH NICHT
 * die Quelle: das ist ein Sperr-Werkzeug und löst absichtlich über die
 * Abspaltungs-Grenze hinweg auf.
 *
 * BESTAND (S15): Das Feld ist optional. Kein Formatwechsel, kein Stichtag —
 * Alt-Geräte überlesen es und verhalten sich exakt wie vorher.
 *
 * 1253: Ein Mitglied OHNE Liste heißt seitdem „hat noch nicht geantwortet", nicht
 * mehr „ist allein". Wer allein ist, sagt das ausdrücklich: mit einem
 * unterschriebenen Beweis über die LEERE Geräte-Liste. Nötig, seit der
 * MLS-Bootstrap die Geräte eines Mitglieds hier liest statt sie beim Server zu
 * erfragen — dort muss ein Schweigen sichtbar bleiben und darf nicht wie eine
 * Antwort aussehen (P14). Ein Alt-Gerät, das den leeren Beweis noch verwirft,
 * landet beim alten Verhalten (Ein-Geräte-Mitglied) und verliert nichts.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { identitySiblingCerts } from '@/app/lib/identities/identity-account-key';
import { getIdentitySessionToken } from '@/app/lib/identities/inbox-identities';

import { readOwnClusterDevices } from "@/app/auth/identity";
import { getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { absorbAccountKeySuccessions, isAccountKeyRetired, type AccountKeySuccession } from "@/app/lib/account-key-lineage";
import { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyCertificate, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import { getAccountRoster } from "@/app/lib/account-devices";
import type { SpaceMember, SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4010f: the rules run on the core (`core/src/cards/house/member_devices.rs`,
// card 6 6.141 part 3f) — the canonical form (domain `v2`, house and member
// bound, the devices sorted, 1221k), the check with its remembered verdicts,
// the newest valid proof per member, the write-back after the merge and the
// own proof's selection and signature. Card 2's checks are asked of this side,
// and the own proof's reads (the cluster, the roster, the certificate) stay
// here.

/** Card 2's answers for the device proofs (also the sync's, `space-member-devices-sync.ts`). */
export const memberDevicesRules: HouseSyncRules = {
  fullChain: (sender: string, identity: JsonWebKey, account: JsonWebKey, cert: string, payload: string, sig: string) =>
    verifyAccountKeyChain({ senderDeviceId: sender, identityPublicKeyJwk: identity, accountKeyJwk: account, accountKeyCert: cert, payload, accountSignature: sig }),
  deviceCert: (deviceId: string, identity: JsonWebKey, account: JsonWebKey, cert: string) =>
    verifyAccountKeyCertificate({ deviceId, identityPublicKeyJwk: identity, accountKeyJwk: account, accountKeyCert: cert }),
  retiredKey: (jwk: JsonWebKey, extra?: readonly AccountKeySuccession[]) => isAccountKeyRetired(jwk, extra),
  // 1843s: the lineage that came along is stored under the AUTHENTICATED sender only.
  absorb: (chain: unknown, origin: string) => absorbAccountKeySuccessions(chain, origin),
  sign: (canonical: string, deviceId: string) => signWithAccountKey(canonical, deviceId),
};

/**
 * Prüft einen eingehenden Geräte-Beweis gegen die Mitglieds-ID als Anker.
 * `true` nur, wenn die ganze Kette aufgeht und die Liste zum Haus + Mitglied
 * gehört. Kein Rückfall, keine Teil-Übernahme (fail-closed). Zeit und
 * Ablösung werden IMMER frisch geprüft (1221j, 1843), vor dem Merker; gemerkt
 * wird nur ein Ja über unveränderliche Werte.
 */
export async function verifyMemberDevices(
  spaceId: string,
  memberId: string,
  proof: SpaceMemberDevices | undefined,
  now?: number,
  /** 1843s: Ketten, die im selben Abgleich mitreisen — nur für dieses Urteil. */
  extraLineage?: readonly AccountKeySuccession[],
): Promise<boolean> {
  return houseRolesAsync("verifyMemberDevices", { spaceId: T(spaceId), memberId: T(memberId), proof: T(proof), now: T(now), extraLineage: T(extraLineage) }, memberDevicesRules);
}

// Die Obergrenze der Geräte je Mitglied (32, gegen die Flutung durch einen
// manipulierten, aber korrekt signierten Beweis) ist die des Kerns
// (`MAX_MEMBER_DEVICES`, `member_devices.rs`); 5202av dropped the unused copy here.

/**
 * Bildet je Mitglied den maßgeblichen (neuesten GÜLTIGEN) Geräte-Beweis aus
 * lokalem und eingehendem Stand — Spiegel von `computeBestGrants` (863).
 * LWW über `issuedAt`, damit ein Replay eines alten Beweises ein inzwischen
 * entferntes Gerät nicht wiederbelebt.
 *
 * Läuft VOR dem Roster-Merge (asynchron, Krypto) und liefert die Karte, die
 * {@link applyMemberDevices} danach anwendet. Der Merge selbst schneidet jeden
 * ungeprüften Beweis ab (`sanitizeIncomingMember`) — hier kommt er wieder rein,
 * aber nur geprüft.
 */
export async function computeBestMemberDevices(
  spaceId: string,
  localMembers: readonly Pick<SpaceMember, "deviceId" | "memberDevices">[] | undefined,
  incomingMembers: readonly { deviceId: string; memberDevices?: SpaceMemberDevices }[] | undefined,
  now?: number,
  /**
   * 1843s: Der BEGLAUBIGTE Absender dieses Abgleichs. Unter ihm werden die
   * mitgereisten Ketten abgelegt — nie unter der Mitglieds-Kennung im Beweis,
   * die steht im Paket und gilt nicht (**S17**). Ohne Absender wird nichts
   * abgelegt; die Ketten zählen dann nur für dieses Urteil.
   */
  origin?: string,
): Promise<Map<string, SpaceMemberDevices>> {
  const entries = await houseRolesAsync<Array<[string, SpaceMemberDevices]>>("computeBestMemberDevices",
    { spaceId: T(spaceId), localMembers: T(localMembers), incomingMembers: T(incomingMembers), now: T(now), origin: T(origin) }, memberDevicesRules);
  return new Map(entries);
}

/**
 * POST-MERGE-Anwendung der geprüften Geräte-Beweise (läuft NACH `mergeSpaceRoster`,
 * Spiegel von `applyRosterRoles`). Ein Mitglied ohne gültigen Beweis behält keinen —
 * fail-closed, es ist dann ein Ein-Geräte-Mitglied wie vor dem Umbau.
 *
 * `removedDeviceIds` sind die Entfernungs-Tombstones des Hauses: ein
 * rausgeworfenes Gerät kommt nicht als Geschwister eines anderen Mitglieds
 * zurück (`narrowMemberDevices`).
 */
export function applyMemberDevices(
  mergedMembers: SpaceMember[],
  best: Map<string, SpaceMemberDevices>,
  removedDeviceIds?: ReadonlySet<string>,
): SpaceMember[] {
  return houseRoles("applyMemberDevices", { mergedMembers: T(mergedMembers), best: T([...best]), removedDeviceIds: removedDeviceIds ? T([...removedDeviceIds]) : undefined });
}

/**
 * Was `buildOwnMemberDevices` sagen kann — zwei Antworten.
 *
 * `unknown` heißt „keine verlässliche Auskunft": keine Beglaubigung, kein
 * Konto-Schlüssel, oder die Cluster-Antwort taugt nicht als Maßstab
 * (`self !== 'listed'`). Wer das mit „ich bin allein" verwechselt, räumt bei
 * jedem Netz-Aussetzer die eigene Geräte-Liste ab und schneidet sich vom eigenen
 * Haus ab. Keine Antwort ist ein Nein (S10) — hier heißt Nein: nichts ändern.
 *
 * 1253: „Ich bin allein" ist ein `proof` mit LEERER Geräte-Liste — eine
 * ausgesprochene, unterschriebene Auskunft statt eines Schweigens.
 */
export type OwnMemberDevicesResult =
  | { status: "proof"; proof: SpaceMemberDevices }
  | { status: "unknown" };

/**
 * Baut den EIGENEN Geräte-Beweis für ein Haus — die Geschwister aus dem eigenen
 * Cluster, unterschrieben mit dem Konto-Schlüssel.
 *
 * NUR das Mitglieds-Gerät selbst kann das: die Kette verlangt die Beglaubigung
 * des Geräte-Schlüssels, der zur Mitglieds-ID hasht, und die liegt nur auf
 * diesem einen Gerät. Für ein Haus, in dem ich als GESCHWISTER hänge, frischt
 * darum jenes Gerät den Beweis auf, nicht dieses.
 *
 * WELCHE Geräte dazugehören, sagt der eigene Cluster; WOMIT sie das belegen,
 * steht in der Konto-Geräte-Liste (Schlüssel und eigene Beglaubigung). Ein
 * Gerät ohne beides, oder dessen Beglaubigung nicht zum eigenen Konto-Schlüssel
 * passt, wird nicht aufgeführt. Kein Geschwister → die leere Liste wird
 * unterschrieben: „ich bin allein" (1253).
 *
 * `allowTouch` nur aus einer Nutzer-Geste heraus — ein Hintergrund-Lauf soll kein
 * Fingerabdruck-Fenster aufmachen.
 */
export async function buildOwnMemberDevices(
  spaceId: string,
  opts?: { allowTouch?: boolean },
): Promise<OwnMemberDevicesResult> {
  const identity = hausIdentity(spaceId);
  if (!identity || !spaceId) return { status: "unknown" };
  const memberId = identity.deviceId;
  // 3301 (H2b): in a Haus that knows me under a profile, everything here is the
  // profile's — its account key and cert, its cluster (read with its own token),
  // its siblings' certs. The main account and its devices never stand here.
  const further = furtherIdentityOfDevice(memberId);
  const accountKeyJwk = getAccountPublicKeyJwk(memberId);
  if (!accountKeyJwk) return { status: "unknown" };
  const accountKeyCert = getAccountKeyCertSig(memberId) ?? await ensureAccountKeyCert({ allowTouch: opts?.allowTouch }, memberId);
  if (!accountKeyCert) return { status: "unknown" };

  const snapshot = further
    ? await readOwnClusterDevices({ deviceId: memberId, sessionToken: getIdentitySessionToken(further) })
    : await readOwnClusterDevices();
  // 5202az: whose cluster counts and which of its ids are siblings is the core's (`ownClusterIds`, rigged_rules.rs).
  const clusterIds = houseRoles<string[] | null>("ownClusterIds", { snapshot: T(snapshot), memberId: T(memberId) });
  if (clusterIds === null) return { status: "unknown" };
  const entries = further
    ? identitySiblingCerts(further).map(c => [c.deviceId, { publicKeyJwk: c.publicKeyJwk, accountKeyCert: c.cert }])
    : getAccountRoster().map(d => [d.deviceId, { publicKeyJwk: d.publicKeyJwk, accountKeyCert: d.accountKeyCert }]);
  return houseRolesAsync("ownMemberDevices", {
    spaceId: T(spaceId), memberId: T(memberId), identityPublicKeyJwk: T(identity.publicKeyJwk), accountKeyJwk: T(accountKeyJwk),
    accountKeyCert: T(accountKeyCert), clusterIds: T(clusterIds), entries: T(entries),
    // 1843: outside the canonical form — the statements prove themselves.
    lineage: T(getAccountKeyLineage(memberId)),
  }, memberDevicesRules);
}

/**
 * Hat sich an meiner Geräte-Menge etwas geändert? Vergleicht die Mengen, nicht
 * die Stempel — sonst schriebe jeder Aufruf einen neuen Beweis und jedes Haus
 * funkte sich mit Roster-Änderungen zu. 1253: „gar kein Beweis" und „Beweis mit
 * leerer Liste" sind ein Unterschied.
 */
export function memberDevicesDiffer(
  a: SpaceMemberDevices | undefined,
  b: SpaceMemberDevices | undefined,
): boolean {
  return houseRoles("memberDevicesDiffer", { a: T(a), b: T(b) });
}
