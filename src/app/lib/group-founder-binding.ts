/**
 * Gründer-Bindung einer Kreis-Gruppe (Aufgabe 1380, Card 11.35 im Kreis-Modul).
 *
 * PROBLEM. Eine Gruppen-Kennung waren 12 Zufalls-Bytes und an niemanden
 * gebunden — jedes Mitglied kennt sie. Wer eine Gruppe bei jemandem ankündigte,
 * der ihre Kennung noch nicht hatte, füllte dessen leeren Spiegel samt ROLLEN:
 * geprüft wurde nur, ob der Absender sich in seiner EIGENEN mitgeschickten
 * Liste als `owner` einträgt. Ein einfaches Mitglied konnte sich damit bei
 * jedem Dritten zur Gründerin ernennen, mit frei erfundener Mitglieder-Liste —
 * und der gefälschte Spiegel heilte nie: die echte Gründerin stand darin gar
 * nicht, ihre spätere Ankündigung fiel still durch.
 *
 * DER ANKER MUSS IN DER KENNUNG STEHEN. Ein bloßes Signat „ich bin Gründerin
 * von X" reicht nicht: der Angreifer signiert denselben Satz über dieselbe
 * Kennung mit seinem eigenen Schlüssel, und ein Empfänger ohne Vorwissen kann
 * die beiden nicht unterscheiden — er landet im TOFU, und dort gewinnt, wer
 * zuerst kommt. Der einzige prüfbare Bezug, den ein Empfänger ohne Vorwissen
 * hat, ist die Kennung selbst. Also trägt sie den Anker:
 *
 *     group-g<24 Hex Fingerabdruck des Gründer-Konto-Schlüssels><24 Hex Zufall>
 *
 * Das gebundene Präfix liegt bewusst INNERHALB des alten (`group-`), damit eine
 * App-Fassung von vor 1380 die Gruppe weiter als Gruppe behandelt statt eine
 * sichtbare, tote Karte anzulegen — Begründung in `room-id.ts`.
 *
 * Gebunden wird der KONTO-Schlüssel (`account-key.ts`, 635), nicht die
 * Geräte-Identität: er liegt auf ALLEN Geräten der Gründerin (E2E-Geräte-Sync,
 * server-blind) und signiert touch-frei. Am Zweitgerät bleibt sie also
 * Gründerin — dieselbe Falle, die `isSenderAccountBound` im Handler schon
 * abfängt (1039g). Der Fingerabdruck ist derselbe 96-Bit-SHA-256 wie eine
 * Arego-ID (`deriveDeviceIdFromJwk`, A13: übernommen, nicht neu erfunden) —
 * damit ist die Kennung selbst-zertifizierend, ohne Server und ohne dass die
 * Gründerin online sein muss.
 *
 * DER NACHWEIS REIST DURCH JEDE HAND. Wie der Stufen-Nachweis im Haus
 * (`space-fsk-grant.ts`) ist der Gründer-Nachweis ein weiterreichbares
 * Artefakt: jedes Mitglied legt ihn ab und hängt ihn an seine eigenen
 * Gruppen-Pakete. Nur so kann auch ein Bootstrap über die erste Gruppen-
 * NACHRICHT (nicht nur über die Einladung) geprüft werden — sonst stünde
 * neben der verschlossenen Tür eine offene (**S12**).
 *
 * WAS DER NACHWEIS SAGT — und was nicht:
 *   • „Das Konto mit diesem Schlüssel hat `gb-…` gegründet und steht in der
 *     Mitglieder-Liste unter `founder_member_id`." Daraus, und NUR daraus,
 *     entsteht im Spiegel ein `owner`.
 *   • Zusätzlich deckt er per `members_digest` die Liste ab, mit der er
 *     ausgestellt wurde. Kommt er mit GENAU dieser Liste an, ist sie
 *     beglaubigt (erste Hand) und darf einen bestehenden Spiegel HEILEN.
 *     Kommt er mit einer anderen Liste (weitergereicht, inzwischen veraltet),
 *     trägt er trotzdem noch den `owner` — aber die Liste gilt als Hörensagen
 *     und heilt nichts.
 *
 * KEIN VOLLAPPARAT WIE 6.76. Im Kreis gibt es genau eine privilegierte Person;
 * es gibt keinen Rollen-Setzer (`setGroupMemberRole` ist mit 2950h entfallen).
 * Die einzige Weitergabe ist die NACHFOLGE beim Austritt (2950n,
 * `group-owner-handover.ts`): eine signierte Kette, die an DIESEM Anker beginnt
 * und als `owner_handover` am Nachweis mitreist (siehe {@link GroupFounderProof}).
 * Die frühere zweite Rolle `admin` ist mit 1380 weg — was das
 * bestehenden Verwaltern migrierter Familien-Gruppen nimmt, steht bei
 * `GroupMemberRole` in `menschen-group-members.ts`. Vollmachten, Widerruf und Laufzeiten
 * hätten hier nichts zu regeln (**P9**). Kommt später eine echte
 * Gründer-Befugnis, setzt sie als eigenes signiertes Artefakt auf DIESEM Anker
 * auf — Blaupause dann `space-fsk-grant.ts`, ein Artefakt auf einer Kette.
 *
 * BEWUSST NICHT ABGEDECKT (steht so auch in Card 11.35): Gruppen der alten Sorte
 * (`group-`, `fg-`) tragen keinen Anker und können keinen nachrüsten, ohne ihren
 * Verlauf zu verlieren. Bei ihnen bleibt der Erst-Bootstrap in einen leeren
 * Spiegel Vertrauen-beim-ersten-Kontakt — dieselbe Eigenschaft, die das Haus
 * bewusst hat. Eine schon bekannte Gruppe ist nicht betroffen (ihr Spiegel ist
 * nicht leer). Die Restfläche läuft mit den alten Gruppen aus.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { deriveFromAccountKey, getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { absorbAccountKeySuccessions, judgeAccountKeyAgainstPin, type AccountKeySuccession } from "@/app/lib/account-key-lineage";
import { verifyOwnerHandoverChain, type GroupOwnerHandover } from "@/app/lib/group-owner-handover";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4010g: the rules run on the core (`core/src/cards/house/founder_binding.rs`,
// card 6 6.141 part 3h for card 11.35) — the anchor in the id, the members
// digest, the canonical string, the proof's check (the fingerprint, the
// signature and the stamp are the core's own), the verdict and the mirror
// role. Asked of this side: the group's own device, its account key and
// lineage, card 2's judgement of a key against an anchor, the owner handover
// chain's check, storing a lineage, the signature, random and derived bytes.

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const RULES: HouseSyncRules = {
  kreisDevice: (groupId: string) => kreisDeviceId(groupId),
  // The key and the lineage cross as JSON text: their members keep their order.
  accountKey: (as?: string | null) => {
    const jwk = getAccountPublicKeyJwk(as);
    return jwk ? JSON.stringify(jwk) : null;
  },
  lineage: (as?: string | null) => JSON.stringify(getAccountKeyLineage(as)),
  judgePin: (anchor: string, jwk: JsonWebKey, lineage?: readonly unknown[] | null) => judgeAccountKeyAgainstPin(anchor, jwk, lineage),
  handover: async (rider: unknown, ctx: Parameters<typeof verifyOwnerHandoverChain>[1]) => {
    const chain = await verifyOwnerHandoverChain(rider, ctx);
    return chain ? JSON.stringify(chain) : null;
  },
  // 1843s: stored only after the signature, under the key that made it.
  absorb: (chain: unknown, origin: string) => absorbAccountKeySuccessions(chain, origin),
  sign: (canonical: string, as: string) => signWithAccountKey(canonical, as),
  random: (n: number) => hex(crypto.getRandomValues(new Uint8Array(n))),
  derive: async (info: string, n: number) => {
    const bytes = await deriveFromAccountKey(info, n);
    return bytes && bytes.length === n ? hex(bytes) : null;
  },
};

/** Mitglieder-Form, so wie sie am Draht reist (Rolle ist Absender-Text). */
export interface WireMember {
  deviceId: string;
  displayName?: ShareableName;
  avatar?: string;
  role?: string;
}

/**
 * Die von der Gründerin unterschriebene Aussage über ihre Gruppe.
 * Selbst-tragend: jeder Empfänger prüft sie allein gegen den Anker IN DER
 * KENNUNG — ohne Server, ohne Kontakt-Vorwissen, ohne dass die Gründerin
 * gerade online ist.
 */
export interface GroupFounderProof {
  v: 1;
  group_id: string;
  /** Unter dieser Kennung steht die Gründerin in der Mitglieder-Liste. */
  founder_member_id: string;
  /** Fingerabdruck der Liste, mit der der Nachweis ausgestellt wurde. */
  members_digest: string;
  /** Ausstell-Zeitpunkt (ms) — LWW-Anker der Heilung UND Teil der Signatur. */
  issued_at: number;
  founder_account_key_jwk: JsonWebKey;
  account_signature: string;
  /**
   * 1843: Die Nachfolge-Kette des Gründer-Konto-Schlüssels, AUSSERHALB der
   * Unterschrift. Hat die Gründerin ein Gerät entfernt, lautet ihr Schlüssel
   * nicht mehr auf den Anker in der Kennung — die Kette zeigt, dass er dessen
   * einziger Nachfolger ist (`founderKeyFitsAnchor` im Kern).
   */
  founder_account_key_lineage?: AccountKeySuccession[];
  /**
   * 2950n: the owner handover chain (`group-owner-handover.ts`), OUTSIDE the
   * signature like the lineage — every link is signed on its own. It rides on
   * the proof because the proof already travels through every hand (wire meta,
   * held invitation, device sync, meta store): a member who joins after the
   * founder left learns the current owner from the same packet that proves the
   * group. Only {@link evaluateGroupFounderBinding} reads it, and it drops a
   * rider that does not check out.
   */
  owner_handover?: GroupOwnerHandover[];
}

// ── Anker ────────────────────────────────────────────────────────────────────

/**
 * Der in der Kennung stehende Anker, oder null bei einer Kennung der alten
 * Sorte bzw. einer verstümmelten neuen. Die Längen-Prüfung ist Teil der
 * Bindung: ein gebundenes Präfix mit zu kurzem Anker darf nie als „gebunden,
 * aber Anker leer" durchgehen.
 */
export function founderAnchorOf(groupId: string): string | null {
  return houseRoles("founderAnchorOf", { groupId: T(groupId) });
}

/**
 * Kennung der neuen Sorte für das eigene Konto würfeln. Null, wenn dieses Gerät
 * (noch) keinen Konto-Schlüssel hat — dann fällt der Aufrufer auf die alte
 * Sorte zurück: dort einen Wegwerf-Schlüssel zu erzeugen wäre schlimmer als
 * eine ungebundene Gruppe.
 */
export async function generateBoundGroupId(as?: string | null): Promise<string | null> {
  // 3301 (H5c): `as` = the own device id founding it (a profile's own account key).
  return houseRolesAsync("generateBoundGroupId", { as: T(as) }, RULES);
}

/**
 * Die Ziel-Kennung für den Umzug EINER BESTIMMTEN Bestandsgruppe — ABGELEITET,
 * nicht gewürfelt (1450 Schritt B, Card 11.36): alle Geräte desselben Kontos
 * rechnen dieselbe Kennung aus, ohne miteinander zu reden. Der Zufalls-Teil
 * kommt aus dem KONTO-SCHLÜSSEL (unvorhersagbar für Mitglieder, die die alte
 * Kennung kennen); ohne Konto-Schlüssel entsteht GAR NICHTS. Ein Wechsel des
 * Schlüssels (Konvergenz, 2943 Entfernen eines Geräts) ändert Anker und Zufall
 * — gewollt; die Heilung bleibt `movedFrom` über den Geräte-Abgleich.
 */
export async function deriveBoundGroupIdFor(oldGroupId: string): Promise<string | null> {
  return houseRolesAsync("deriveBoundGroupIdFor", { oldGroupId: T(oldGroupId) }, RULES);
}

/**
 * Gehört die gebundene Gruppe dem Konto DIESES Geräts? 3301 (H5c): dem Konto der
 * eigenen Identität, als die die Gruppe mich kennt (`kreisIdentity`).
 */
export async function isMyBoundGroup(groupId: string): Promise<boolean> {
  return houseRolesAsync("isMyBoundGroup", { groupId: T(groupId) }, RULES);
}

// ── Fingerabdruck der Mitglieder-Liste ───────────────────────────────────────

/** SHA-256 der kanonischen Liste, hex. */
export async function membersDigest(members: ReadonlyArray<WireMember> | undefined): Promise<string> {
  return houseRoles("membersDigest", { members: T(members) });
}

// ── Signier-String ───────────────────────────────────────────────────────────

// ── Ausstellen ───────────────────────────────────────────────────────────────

/**
 * Nachweis für die EIGENE gebundene Gruppe ausstellen. Null, wenn die Gruppe
 * nicht gebunden ist, der Anker nicht zum eigenen Konto-Schlüssel passt (dann
 * bin ich nicht die Gründerin) oder das Signieren scheitert.
 */
export async function buildGroupFounderProof(args: {
  groupId: string;
  founderMemberId: string;
  members: ReadonlyArray<WireMember>;
  issuedAt?: number;
}): Promise<GroupFounderProof | null> {
  return houseRolesAsync("buildGroupFounderProof", { args: T(args) }, RULES);
}

// ── Prüfen ───────────────────────────────────────────────────────────────────

/**
 * 2038 — GEHT AN DIESEM NACHWEIS NUR DIE UHR NICHT AUF? Jedes andere Glied
 * hält, und allein der Stempel liegt jenseits der Toleranz in seiner Zukunft.
 * Absichtlich OHNE das Ablegen der Kette: hier wird nichts gelernt, nur gefragt.
 */
export async function founderProofOnlyStampAhead(
  raw: unknown,
  groupId: string,
  now: number = Date.now(),
): Promise<boolean> {
  return houseRolesAsync("founderProofOnlyStampAhead", { raw: T(raw), groupId: T(groupId), now: T(now) }, RULES);
}

// ── Der eine Urteilsspruch für jeden Spiegel-Schreiber ────────────────────────

/**
 * Was der Empfänger mit einem eingehenden Gruppen-Stand tun darf.
 *
 * `unbound` — Gruppe der alten Sorte: alles bleibt wie vor 1380.
 * `reject`  — gebundene Gruppe ohne gültigen Nachweis: NICHTS anlegen.
 * `accept`  — Nachweis gilt. `ownerMemberId` ist die EINZIGE Kennung, die im
 *             Spiegel `owner` werden darf; `attested` sagt, ob die mitgereiste
 *             Liste die vom Nachweis gedeckte ist; `heals` sagt zusätzlich, ob
 *             sie einen bestehenden Spiegel überschreiben darf.
 */
export type GroupFounderVerdict =
  | { kind: "unbound" }
  | { kind: "reject" }
  | {
      kind: "accept";
      ownerMemberId: string;
      attested: boolean;
      heals: boolean;
      proof: GroupFounderProof;
    };

/**
 * DIE Frage, die jeder Weg stellt, auf dem ein Gruppen-Spiegel entsteht oder
 * sich ändert (Einladung, erste Gruppen-Nachricht, erste Gruppen-Datei).
 * `localProofAt` hält den Rückspul-Angriff auf: ein alter, echter Nachweis
 * heilt nichts mehr (`>`, nicht `>=` — Card 11.35, 1444). Nach einer Übergabe
 * (2950n) ist das Ende der geprüften Kette der Eigentümer, und keine Liste
 * heilt mehr.
 */
export async function evaluateGroupFounderBinding(args: {
  groupId: string;
  members: ReadonlyArray<WireMember> | undefined;
  proof: unknown;
  localProofAt?: number;
  /** 2950x: the handover chain stored here (see `verifyOwnerHandoverChain` `known`). */
  knownHandover?: ReadonlyArray<GroupOwnerHandover> | null;
}): Promise<GroupFounderVerdict> {
  return houseRolesAsync("evaluateGroupFounderBinding", { args: T(args) }, RULES);
}

