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
 * BESTAND (S15): Das Feld ist optional. Ein Mitglied ohne Liste ist ein
 * Ein-Geräte-Mitglied — kein Formatwechsel, kein Stichtag. Alt-Geräte überlesen
 * es und verhalten sich exakt wie vorher.
 */

import { loadIdentity } from "@/app/auth/identity";
import { readOwnClusterDevices } from "@/app/auth/identity";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import { narrowMemberDevices, type SpaceMember, type SpaceMemberDevices } from "@/app/lib/spaces-domain";

/** Domänen-Trenner — diese Signatur darf mit keiner anderen verwechselbar sein. */
const DEVICES_DOMAIN = "aregoland-space-member-devices:v1:";

/**
 * Deterministische Serialisierung der Geräte-Liste fürs Signieren/Prüfen.
 * Bindet Haus UND Mitglied: eine Liste aus Haus A gilt nicht in Haus B, und die
 * Liste eines Mitglieds lässt sich nicht an ein anderes Mitglied hängen.
 * Geräte aufsteigend sortiert, damit Sender und Empfänger denselben String
 * bilden, unabhängig von der Reihenfolge.
 */
function canonicalMemberDevices(spaceId: string, memberId: string, devices: readonly string[], issuedAt: string): string {
  const sorted = [...devices].filter(Boolean).sort();
  return DEVICES_DOMAIN + JSON.stringify({ spaceId, memberId, devices: sorted, issuedAt });
}

/**
 * Prüft einen eingehenden Geräte-Beweis gegen die Mitglieds-ID als Anker.
 * `true` nur, wenn die ganze Kette aufgeht und die Liste zum Haus + Mitglied
 * gehört. Kein Rückfall, keine Teil-Übernahme (fail-closed).
 */
export async function verifyMemberDevices(
  spaceId: string,
  memberId: string,
  proof: SpaceMemberDevices | undefined,
): Promise<boolean> {
  if (!proof || !spaceId || !memberId) return false;
  // Ergebnis-Merker: ein Haus-Sync prüft die Beweise ALLER Mitglieder, und die
  // meisten sind bei jedem Sync dieselben. Ohne den Merker liefe bei jedem
  // eingehenden Paket die volle Kette (drei Krypto-Schritte) je Mitglied neu —
  // in einem großen Haus die teuerste Stelle des Empfangs.
  //
  // Der Schlüssel deckt ALLES ab, wovon die Prüfung abhängt: die kanonische Form
  // (Haus, Mitglied, Geräte, Stempel) UND jedes mitgereiste Schlüssel-Material.
  // Nur die Signatur zu nehmen wäre eine Lücke — ein zweiter Beweis mit
  // derselben Signatur, aber anderer Geräte-Liste, bekäme sonst das gemerkte
  // „gültig", ohne je geprüft worden zu sein.
  const cacheKey = [
    canonicalMemberDevices(spaceId, memberId, Array.isArray(proof.devices) ? proof.devices : [], String(proof.issuedAt)),
    proof.sig,
    JSON.stringify(proof.identityPublicKeyJwk ?? null),
    JSON.stringify(proof.accountKeyJwk ?? null),
    proof.accountKeyCert,
  ].join("\u0000");
  const cached = verifyCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const result = await verifyMemberDevicesUncached(spaceId, memberId, proof);
  if (verifyCache.size >= VERIFY_CACHE_MAX) verifyCache.clear();
  verifyCache.set(cacheKey, result);
  return result;
}

/** Deckel des Ergebnis-Merkers — bei Überlauf komplett leeren (billig, selten). */
const VERIFY_CACHE_MAX = 2000;
const verifyCache = new Map<string, boolean>();

/** Nur für Tests: den Merker leeren. */
export function resetMemberDevicesVerifyCacheForTests(): void {
  verifyCache.clear();
}

async function verifyMemberDevicesUncached(
  spaceId: string,
  memberId: string,
  proof: SpaceMemberDevices,
): Promise<boolean> {
  if (!Array.isArray(proof.devices) || !proof.devices.length) return false;
  if (typeof proof.issuedAt !== "string" || !Date.parse(proof.issuedAt)) return false;
  if (proof.devices.some(id => typeof id !== "string" || !id)) return false;
  // Die Mitglieds-ID selbst gehört nicht in die Liste — sie steht ohnehin im
  // Roster. Ein Beweis, der sie mitführt, ist nicht wohlgeformt.
  if (proof.devices.includes(memberId)) return false;
  if (new Set(proof.devices).size !== proof.devices.length) return false;
  if (proof.devices.length > MAX_MEMBER_DEVICES) return false;
  return verifyAccountKeyChain({
    senderDeviceId: memberId,
    identityPublicKeyJwk: proof.identityPublicKeyJwk,
    accountKeyJwk: proof.accountKeyJwk,
    accountKeyCert: proof.accountKeyCert,
    payload: canonicalMemberDevices(spaceId, memberId, proof.devices, proof.issuedAt),
    accountSignature: proof.sig,
  });
}

/**
 * Obergrenze der Geräte je Mitglied — Schutz vor Flutung durch einen
 * manipulierten (aber korrekt signierten) Beweis: jedes Gerät darin bekommt
 * Sync-Pakete und Sender-Key-Shares. Großzügig über jedem echten Haushalt.
 */
export const MAX_MEMBER_DEVICES = 32;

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
): Promise<Map<string, SpaceMemberDevices>> {
  const best = new Map<string, SpaceMemberDevices>();
  const consider = async (memberId: string, proof: SpaceMemberDevices | undefined): Promise<void> => {
    if (!proof || !memberId) return;
    const cur = best.get(memberId);
    // Nur prüfen, was überhaupt gewinnen kann (spart Krypto bei Wiederholungen).
    if (cur && !(Date.parse(proof.issuedAt) > Date.parse(cur.issuedAt))) return;
    if (!(await verifyMemberDevices(spaceId, memberId, proof))) return;
    best.set(memberId, proof);
  };
  for (const m of localMembers ?? []) await consider(m.deviceId, m.memberDevices);
  for (const m of incomingMembers ?? []) await consider(m.deviceId, m.memberDevices);
  return best;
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
  const removed = removedDeviceIds ?? new Set<string>();
  return mergedMembers.map((m) => {
    const proof = best.get(m.deviceId);
    const next = proof ? { ...m, memberDevices: proof } : (m.memberDevices ? { ...m, memberDevices: undefined } : m);
    return narrowMemberDevices(next, removed);
  });
}

/**
 * Was `buildOwnMemberDevices` sagen kann — bewusst DREI Antworten, nicht zwei.
 *
 * `unknown` heißt „keine verlässliche Auskunft": keine Beglaubigung, kein
 * Konto-Schlüssel, oder die Cluster-Antwort taugt nicht als Maßstab
 * (`self !== 'listed'`). Wer das mit `none` verwechselt, räumt bei jedem
 * Netz-Aussetzer die eigene Geräte-Liste ab und schneidet sich vom eigenen Haus
 * ab. Keine Antwort ist ein Nein (S10) — hier heißt Nein: nichts ändern.
 */
export type OwnMemberDevicesResult =
  | { status: "proof"; proof: SpaceMemberDevices }
  | { status: "none" }
  | { status: "unknown" };

/**
 * Baut den EIGENEN Geräte-Beweis für ein Haus — die Geschwister aus dem eigenen
 * Cluster, unterschrieben mit dem Konto-Schlüssel.
 *
 * NUR das Mitglieds-Gerät selbst kann das: die Kette verlangt die Beglaubigung
 * des Geräte-Schlüssels, der zur Mitglieds-ID hasht, und die liegt nur auf
 * diesem einen Gerät. Für ein Haus, in dem ich als GESCHWISTER hänge (Mitglied
 * ist ein anderes meiner Geräte), frischt darum jenes Gerät den Beweis auf, nicht
 * dieses. Das ist gewollt — die Autorität bleibt beim beigetretenen Gerät.
 *
 * `allowTouch` nur aus einer Nutzer-Geste heraus — ein Hintergrund-Lauf soll kein
 * Fingerabdruck-Fenster aufmachen.
 */
export async function buildOwnMemberDevices(
  spaceId: string,
  opts?: { allowTouch?: boolean },
): Promise<OwnMemberDevicesResult> {
  const identity = loadIdentity();
  if (!identity || !spaceId) return { status: "unknown" };
  const memberId = identity.deviceId;
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!accountKeyJwk) return { status: "unknown" };
  const accountKeyCert = getAccountKeyCertSig() ?? await ensureAccountKeyCert({ allowTouch: opts?.allowTouch });
  if (!accountKeyCert) return { status: "unknown" };

  const snapshot = await readOwnClusterDevices();
  if (snapshot.self !== "listed") return { status: "unknown" };
  const devices = snapshot.devices
    .map(d => d.deviceId)
    .filter(id => !!id && id !== memberId)
    .sort()
    .slice(0, MAX_MEMBER_DEVICES);
  // Verlässliche Auskunft, und sie sagt: ich bin allein. Ein vorhandener Beweis
  // gehört dann WEG (ein abgehängtes Gerät soll nicht im Haus bleiben).
  if (!devices.length) return { status: "none" };

  const issuedAt = new Date().toISOString();
  const sig = await signWithAccountKey(canonicalMemberDevices(spaceId, memberId, devices, issuedAt));
  if (!sig) return { status: "unknown" };
  return {
    status: "proof",
    proof: {
      devices,
      issuedAt,
      identityPublicKeyJwk: identity.publicKeyJwk,
      accountKeyJwk,
      accountKeyCert,
      sig,
    },
  };
}

/**
 * Hat sich an meiner Geräte-Menge etwas geändert? Vergleicht die Mengen, nicht
 * die Stempel — sonst schriebe jeder Aufruf einen neuen Beweis und jedes Haus
 * funkte sich mit Roster-Änderungen zu.
 */
export function memberDevicesDiffer(
  a: SpaceMemberDevices | undefined,
  b: SpaceMemberDevices | undefined,
): boolean {
  const listA = [...(a?.devices ?? [])].sort().join("|");
  const listB = [...(b?.devices ?? [])].sort().join("|");
  return listA !== listB;
}
