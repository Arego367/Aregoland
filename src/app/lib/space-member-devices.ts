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
import { narrowMemberDevices, type SpaceMember, type SpaceMemberDevice, type SpaceMemberDevices } from "@/app/lib/spaces-domain";

/**
 * Domänen-Trenner — diese Signatur darf mit keiner anderen verwechselbar sein.
 *
 * `v2` seit 1221k: jedes aufgeführte Gerät bringt seinen eigenen Schlüssel und
 * seine eigene Konto-Beglaubigung mit, und beides steckt in der signierten Form.
 * Ein `v1`-Beweis (reine ID-Liste, vom Mitglied allein behauptet) geht damit
 * nicht mehr auf — gewollt: genau das war die Lücke. Bestand fällt auf
 * „Ein-Geräte-Mitglied" zurück und wird vom Mitglieds-Gerät neu ausgestellt
 * (`space-member-devices-sync.ts` merkt am ungültigen Beweis, dass es soweit ist).
 */
const DEVICES_DOMAIN = "aregoland-space-member-devices:v2:";

/**
 * Zukunfts-Grenze für `issuedAt` (1221j). Spiegelt `FUTURE_TOLERANCE_MS` beim
 * Rollen-Nachweis, und aus demselben Grund: `issuedAt` steckt in der SIGNIERTEN
 * Form und lässt sich darum beim Empfang nicht kappen wie die Roster-Stempel
 * (`clampMemberStamps`) — eine Kappung bräche die Signatur. Ohne die Grenze
 * gewönne ein vordatierter Beweis die LWW dauerhaft, und die Entfernung eines
 * Geräts (die allein über einen FRISCHEREN Beweis wirkt) wäre nicht mehr
 * durchsetzbar. Ehrliche Geräte liegen im Sekunden-Bereich; ein verstellt-
 * schnelles heilt sich beim nächsten Abgleich selbst.
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Kanonische Form EINES aufgeführten Geräts — alles, was seine Prüfung braucht. */
function canonicalDeviceEntry(d: SpaceMemberDevice): { id: string; key: string; cert: string } {
  return {
    id: d.deviceId,
    key: JSON.stringify({ kty: d.publicKeyJwk?.kty, crv: d.publicKeyJwk?.crv, x: d.publicKeyJwk?.x, y: d.publicKeyJwk?.y }),
    cert: d.accountKeyCert,
  };
}

/**
 * Deterministische Serialisierung der Geräte-Liste fürs Signieren/Prüfen.
 * Bindet Haus UND Mitglied: eine Liste aus Haus A gilt nicht in Haus B, und die
 * Liste eines Mitglieds lässt sich nicht an ein anderes Mitglied hängen.
 * Geräte aufsteigend sortiert, damit Sender und Empfänger denselben String
 * bilden, unabhängig von der Reihenfolge.
 *
 * 1221k: Schlüssel und Beglaubigung je Gerät stehen MIT in der signierten Form.
 * Jeder Eintrag prüft sich zwar auch für sich allein (die ID ist der
 * Fingerabdruck des Schlüssels), aber so ist an der Liste überhaupt nichts mehr
 * austauschbar, ohne die Unterschrift des Mitglieds zu brechen.
 */
function canonicalMemberDevices(
  spaceId: string,
  memberId: string,
  devices: readonly SpaceMemberDevice[],
  issuedAt: string,
): string {
  const sorted = [...devices]
    .map(canonicalDeviceEntry)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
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
  now?: number,
  /** 1843s: Ketten, die im selben Abgleich mitreisen — nur für dieses Urteil. */
  extraLineage?: readonly AccountKeySuccession[],
): Promise<boolean> {
  if (!proof || !spaceId || !memberId) return false;
  // 1221j: Die ZEIT-Prüfung läuft IMMER frisch, VOR dem Merker und außerhalb von
  // ihm. Sonst hinge ein gemerktes Urteil an dem „jetzt", zu dem es gefällt
  // wurde: ein Gerät mit vorgehender Uhr merkte sich einen vordatierten Beweis
  // als gültig, und er bliebe es auch, nachdem die Uhr sich korrigiert hat. Was
  // unten gemerkt wird, ist darum reine Krypto über unveränderliche Werte —
  // zeitlos wahr oder zeitlos falsch.
  const issued = typeof proof.issuedAt === "string" ? Date.parse(proof.issuedAt) : NaN;
  if (!issued || Number.isNaN(issued)) return false;
  if (issued > (typeof now === "number" ? now : Date.now()) + FUTURE_TOLERANCE_MS) return false;
  // 1843: Die Ablösungs-Frage läuft ebenfalls VOR dem Merker. Ein gemerktes Ja
  // gilt der Krypto über unveränderliche Werte — ob der Konto-Schlüssel noch
  // gilt, ist aber KEIN unveränderlicher Wert: ein Beweis, den ein entferntes
  // Gerät mit dem alten Schlüssel ausgestellt hat, war vor dem Bekanntwerden der
  // Ablösung gültig und ist es danach nicht mehr.
  if (!proof.accountKeyJwk || await isAccountKeyRetired(proof.accountKeyJwk, extraLineage)) return false;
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
  if (verifyCache.has(cacheKey)) return true;
  const result = await verifyMemberDevicesUncached(spaceId, memberId, proof);
  // Gemerkt wird nur das Ja. Ein Nein kann aus einem noch unbekannten Grund
  // kommen (fehlendes Feld, das ein späterer Stand mitbringt); ein Ja über
  // unveränderliche Werte bleibt eines.
  if (result) {
    if (verifyCache.size >= VERIFY_CACHE_MAX) verifyCache.clear();
    verifyCache.add(cacheKey);
  }
  return result;
}

/** Deckel des Ergebnis-Merkers — bei Überlauf komplett leeren (billig, selten). */
const VERIFY_CACHE_MAX = 2000;
const verifyCache = new Set<string>();

async function verifyMemberDevicesUncached(
  spaceId: string,
  memberId: string,
  proof: SpaceMemberDevices,
): Promise<boolean> {
  // 1253: Die LEERE Liste ist ein gültiger Beweis und heißt „ich bin allein".
  // Vorher fiel sie hier durch, und ein Ein-Geräte-Mitglied hatte darum gar
  // keinen Beweis — ununterscheidbar von einem Mitglied, dessen Beweis nur noch
  // nicht angekommen ist. Genau diese Verwechslung darf es nicht geben, seit die
  // MLS-Auflösung aus dem Roster kommt statt vom Server: „noch keine Auskunft"
  // muss anders aussehen als „Auskunft: ich bin allein" (sonst wäre jedes
  // Warten unsichtbar, P14, und das Entfernen ausgetretener Geräte nie sicher).
  if (!Array.isArray(proof.devices)) return false;
  const ids = proof.devices.map(d => d?.deviceId);
  if (ids.some(id => typeof id !== "string" || !id)) return false;
  // Die Mitglieds-ID selbst gehört nicht in die Liste — sie steht ohnehin im
  // Roster. Ein Beweis, der sie mitführt, ist nicht wohlgeformt.
  if (ids.includes(memberId)) return false;
  if (new Set(ids).size !== ids.length) return false;
  if (proof.devices.length > MAX_MEMBER_DEVICES) return false;

  // Glied 1-3: das MITGLIED hat diese Liste ausgestellt.
  if (!(await verifyAccountKeyChain({
    senderDeviceId: memberId,
    identityPublicKeyJwk: proof.identityPublicKeyJwk,
    accountKeyJwk: proof.accountKeyJwk,
    accountKeyCert: proof.accountKeyCert,
    payload: canonicalMemberDevices(spaceId, memberId, proof.devices, proof.issuedAt),
    accountSignature: proof.sig,
  }))) return false;

  // 1221k, Glied 4: JEDES aufgeführte Gerät belegt seine Konto-Zugehörigkeit
  // SELBST — sein Geräte-Schlüssel hasht zu seiner ID und hat GENAU DIESEN
  // Konto-Schlüssel beglaubigt. Das kann das ausstellende Mitglied nicht für ein
  // fremdes Gerät erfinden: dafür bräuchte es dessen privaten Geräte-Schlüssel.
  // Ohne diesen Schritt war die Liste ein blosses Wort des Ausstellers, und ein
  // Mitglied konnte ein wildfremdes Gerät in Lesekreis, Sender-Key-Verteilung
  // und Anruf-Erlaubnis schreiben (S17: was ein Aufrufer über sich behauptet,
  // gilt nicht).
  for (const d of proof.devices) {
    if (!(await verifyAccountKeyCertificate({
      deviceId: d.deviceId,
      identityPublicKeyJwk: d.publicKeyJwk,
      accountKeyJwk: proof.accountKeyJwk,
      accountKeyCert: d.accountKeyCert,
    }))) return false;
  }
  return true;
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
  now?: number,
  /**
   * 1843s: Der BEGLAUBIGTE Absender dieses Abgleichs. Unter ihm werden die
   * mitgereisten Ketten abgelegt — nie unter der Mitglieds-Kennung im Beweis,
   * die steht im Paket und gilt nicht (**S17**). Ohne Absender wird nichts
   * abgelegt; die Ketten zählen dann nur für dieses Urteil.
   */
  origin?: string,
): Promise<Map<string, SpaceMemberDevices>> {
  const best = new Map<string, SpaceMemberDevices>();
  // 1843: Erst die mitgereisten Nachfolge-Ketten einbeziehen — der lokale Stand
  // und der eingehende können beide davon tragen. Danach fällt jeder Beweis, der
  // auf einen abgelösten Konto-Schlüssel lautet, in `verifyMemberDevices` durch,
  // auch wenn er neuer datiert ist als der ehrliche: ein entferntes Gerät
  // gewinnt die LWW nicht mehr, nur weil es jetzt unterschreibt.
  const batch: AccountKeySuccession[] = [];
  for (const m of [...(localMembers ?? []), ...(incomingMembers ?? [])]) {
    const chain = m?.memberDevices?.accountKeyLineage;
    if (Array.isArray(chain)) batch.push(...chain.slice(-16));
  }
  if (origin) {
    for (const m of incomingMembers ?? []) {
      const chain = m?.memberDevices?.accountKeyLineage;
      if (Array.isArray(chain) && chain.length) await absorbAccountKeySuccessions(chain, origin);
    }
  }
  const consider = async (memberId: string, proof: SpaceMemberDevices | undefined): Promise<void> => {
    if (!proof || !memberId) return;
    const cur = best.get(memberId);
    // Nur prüfen, was überhaupt gewinnen kann (spart Krypto bei Wiederholungen).
    if (cur && !(Date.parse(proof.issuedAt) > Date.parse(cur.issuedAt))) return;
    if (!(await verifyMemberDevices(spaceId, memberId, proof, now, batch))) return;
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
 * Was `buildOwnMemberDevices` sagen kann — zwei Antworten.
 *
 * `unknown` heißt „keine verlässliche Auskunft": keine Beglaubigung, kein
 * Konto-Schlüssel, oder die Cluster-Antwort taugt nicht als Maßstab
 * (`self !== 'listed'`). Wer das mit „ich bin allein" verwechselt, räumt bei
 * jedem Netz-Aussetzer die eigene Geräte-Liste ab und schneidet sich vom eigenen
 * Haus ab. Keine Antwort ist ein Nein (S10) — hier heißt Nein: nichts ändern.
 *
 * 1253: Das frühere `none` gibt es nicht mehr. „Ich bin allein" ist jetzt ein
 * `proof` mit LEERER Geräte-Liste — eine ausgesprochene, unterschriebene
 * Auskunft statt eines Schweigens. Nötig, seit der MLS-Bootstrap die Geräte
 * eines Mitglieds aus dem Roster liest: dort muss „hat geantwortet: allein" von
 * „hat noch nicht geantwortet" unterscheidbar sein.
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
  if (snapshot.self !== "listed") return { status: "unknown" };
  // WELCHE Geräte dazugehören, sagt der eigene Cluster (Schritt B: die Menge
  // kommt von dort, nicht vom Server als Auskunft über Zugehörigkeit).
  const clusterIds = new Set(
    snapshot.devices.map(d => d.deviceId).filter(id => !!id && id !== memberId),
  );
  // WOMIT sie das belegen, steht in der Konto-Geräte-Liste: Schlüssel und eigene
  // Beglaubigung, die jedes Gerät selbst dort veröffentlicht (`account-devices.ts`).
  // Ein Gerät ohne beides wird NICHT aufgeführt — lieber ein Gerät zu wenig als
  // ein Beweis, den der Empfänger ohnehin verwerfen müsste. Nachgereicht wird es
  // von selbst, sobald seine Beglaubigung im Topf ankommt (das Listen-Ereignis
  // stößt den Abgleich erneut an).
  const byId = new Map<string, { publicKeyJwk?: JsonWebKey; accountKeyCert?: string }>(further
    ? identitySiblingCerts(further).map(c => [c.deviceId, { publicKeyJwk: c.publicKeyJwk, accountKeyCert: c.cert }])
    : getAccountRoster().map(d => [d.deviceId, d]));
  const devices: SpaceMemberDevice[] = [];
  for (const id of [...clusterIds].sort()) {
    const entry = byId.get(id);
    if (!entry?.publicKeyJwk || !entry.accountKeyCert) continue;
    // Gegen den eigenen Konto-Schlüssel gegenprüfen, bevor es hinausgeht — sonst
    // stellte man einen Beweis aus, den jeder Empfänger ablehnt, und merkte es nie.
    if (!(await verifyAccountKeyCertificate({
      deviceId: id,
      identityPublicKeyJwk: entry.publicKeyJwk,
      accountKeyJwk,
      accountKeyCert: entry.accountKeyCert,
    }))) continue;
    devices.push({ deviceId: id, publicKeyJwk: entry.publicKeyJwk, accountKeyCert: entry.accountKeyCert });
    if (devices.length >= MAX_MEMBER_DEVICES) break;
  }
  // Kein Geschwister (oder keines, das sich ausweisen kann) → die Liste ist
  // leer, und genau das wird unterschrieben: „ich bin allein". 1253: Früher kam
  // hier gar nichts heraus, der Beweis wurde entfernt und das Mitglied sah aus
  // wie eines, dessen Auskunft noch fehlt. Ein abgehängtes Gerät fällt trotzdem
  // heraus — es steht in der leeren Liste eben nicht mehr drin, und der frischere
  // `issuedAt` gewinnt die LWW gegen den alten Beweis.

  const issuedAt = new Date().toISOString();
  const sig = await signWithAccountKey(canonicalMemberDevices(spaceId, memberId, devices, issuedAt), memberId);
  if (!sig) return { status: "unknown" };
  const lineage = getAccountKeyLineage(memberId);
  return {
    status: "proof",
    proof: {
      devices,
      issuedAt,
      identityPublicKeyJwk: identity.publicKeyJwk,
      accountKeyJwk,
      accountKeyCert,
      sig,
      // 1843: außerhalb der kanonischen Form — die Aussagen belegen sich selbst.
      ...(lineage.length ? { accountKeyLineage: lineage } : {}),
    },
  };
}

/**
 * Hat sich an meiner Geräte-Menge etwas geändert? Vergleicht die Mengen, nicht
 * die Stempel — sonst schriebe jeder Aufruf einen neuen Beweis und jedes Haus
 * funkte sich mit Roster-Änderungen zu.
 *
 * 1253: „gar kein Beweis" und „Beweis mit leerer Liste" sind ein Unterschied,
 * obwohl beide Mengen leer sind. Ohne diese Zeile bliebe ein Ein-Geräte-Mitglied
 * für immer ohne Beweis — es hätte ja „nichts zu ändern" — und der Gründer
 * wüsste nie, ob es allein ist oder nur noch nicht geantwortet hat.
 */
export function memberDevicesDiffer(
  a: SpaceMemberDevices | undefined,
  b: SpaceMemberDevices | undefined,
): boolean {
  if (!a !== !b) return true;
  const ids = (p: SpaceMemberDevices | undefined) =>
    [...(p?.devices ?? [])].map(d => d?.deviceId ?? "").sort().join("|");
  return ids(a) !== ids(b);
}
