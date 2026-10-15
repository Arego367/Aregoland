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
import { deriveDeviceIdFromJwk, verifyData } from "@/app/auth/crypto";
import { deriveFromAccountKey, getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import {
  absorbAccountKeySuccessions,
  judgeAccountKeyAgainstPin,
  type AccountKeySuccession,
} from "@/app/lib/account-key-lineage";
import { BOUND_GROUP_ROOM_PREFIX, boundGroupBody, isBoundGroupId } from "@/app/lib/room-id";
import { handoverTip, verifyOwnerHandoverChain, type GroupOwnerHandover } from "@/app/lib/group-owner-handover";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";

/** Länge des Anker-Teils in der Kennung (24 Hex = 96 Bit, wie eine Arego-ID). */
export const FOUNDER_ANCHOR_HEX = 24;

/** Länge des Zufalls-Teils dahinter (24 Hex = 12 Bytes, wie die alte Sorte). */
const GROUP_RANDOM_HEX = 24;

/**
 * Toleranz gegen Uhren-Versatz für Stempel aus der ZUKUNFT — wörtlich wie beim
 * Stufen-Nachweis (`space-fsk-grant.ts`) und aus demselben Grund: ein signiertes
 * `issued_at` lässt sich nicht kappen, ein zu weit vorausdatierter Nachweis
 * überstimmte sonst per LWW jede spätere echte Beglaubigung dauerhaft.
 */
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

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
   * einziger Nachfolger ist ({@link founderKeyFitsAnchor}).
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
 * Der Anker eines Konto-Schlüssels: sein 96-Bit-SHA-256-Fingerabdruck, gebildet
 * mit derselben Ableitung wie eine Arego-ID (`deriveDeviceIdFromJwk`). Leer,
 * wenn der Schlüssel unbrauchbar ist.
 */
export async function accountKeyAnchor(jwk: JsonWebKey | null | undefined): Promise<string> {
  if (!jwk) return "";
  try {
    return await deriveDeviceIdFromJwk(jwk);
  } catch {
    return "";
  }
}

/**
 * Der in der Kennung stehende Anker, oder null bei einer Kennung der alten
 * Sorte bzw. einer verstümmelten neuen. Die Längen-Prüfung ist Teil der
 * Bindung: ein gebundenes Präfix mit zu kurzem Anker darf nie als „gebunden,
 * aber Anker leer" durchgehen.
 */
export function founderAnchorOf(groupId: string): string | null {
  const rest = boundGroupBody(groupId);
  if (rest === null) return null;
  if (rest.length < FOUNDER_ANCHOR_HEX + GROUP_RANDOM_HEX) return null;
  const anchor = rest.slice(0, FOUNDER_ANCHOR_HEX);
  return /^[0-9a-f]{24}$/.test(anchor) ? anchor : null;
}

/**
 * Kennung der neuen Sorte für das eigene Konto würfeln. Null, wenn dieses Gerät
 * (noch) keinen Konto-Schlüssel hat — dann fällt der Aufrufer auf die alte
 * Sorte zurück. Das ist genau das Fenster eines frisch verknüpften Geräts, das
 * seinen Erst-Schnappschuss noch erwartet (`account-key.ts`): dort einen
 * Wegwerf-Schlüssel zu erzeugen wäre schlimmer als eine ungebundene Gruppe.
 */
export async function generateBoundGroupId(as?: string | null): Promise<string | null> {
  // 3301 (H5c): `as` = the own device id founding it (a profile's own account key).
  const anchor = await accountKeyAnchor(getAccountPublicKeyJwk(as));
  if (anchor.length !== FOUNDER_ANCHOR_HEX) return null;
  const random = crypto.getRandomValues(new Uint8Array(GROUP_RANDOM_HEX / 2));
  const hex = Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${BOUND_GROUP_ROOM_PREFIX}${anchor}${hex}`;
}

/**
 * Domäne der Umzugs-Ableitung unten. Eigen, damit derselbe Konto-Schlüssel
 * anderswo nie denselben Wert liefert.
 */
const MOVE_DERIVE_INFO = "group-move/target/v1";

/**
 * Die Ziel-Kennung für den Umzug EINER BESTIMMTEN Bestandsgruppe — ABGELEITET,
 * nicht gewürfelt (1450 Schritt B, Card 11.36).
 *
 * WARUM NICHT {@link generateBoundGroupId}. Der Umzug lief bis hierher nur am
 * Gründer-GERÄT: fragte er konto-weit, käme jedes Gerät der Gründerin auf eine
 * EIGENE gewürfelte Kennung, und danach stünden zwei gebundene Gruppen da, wo
 * eine sein soll — das Umzugs-Buch ist lokal und reist nicht. Die Enge war also
 * ein Riegel gegen den Doppel-Umzug, kein Ziel; und sie kostete: wer sein Handy
 * ersetzt, behielt den Phantom-Bootstrap seiner Gruppe für immer.
 *
 * Abgeleitet fällt der Konflikt weg. Alle Geräte desselben Kontos rechnen
 * dieselbe Kennung aus, ohne miteinander zu reden — ob sie gleichzeitig umziehen
 * oder Wochen auseinander, ist gleichgültig.
 *
 * DIE ZWEI BEDINGUNGEN, DIE DABEI HALTEN MÜSSEN:
 *
 *  • **Unvorhersagbar für Mitglieder.** Die alte Kennung kennt jedes Mitglied;
 *    ein blanker Hash über sie wäre geraten, bevor er gewürfelt ist — und wer
 *    die künftige Kennung vorher kennt, legt sie beim Dritten selbst an und
 *    besetzt den leeren Spiegel, also genau den Bootstrap, den der Umzug
 *    schließen soll. Der Zufalls-Teil kommt darum aus dem KONTO-SCHLÜSSEL
 *    ({@link deriveFromAccountKey}); die alte Kennung geht nur als Domäne mit
 *    ein, damit zwei Gruppen desselben Kontos verschiedene Ziele bekommen.
 *  • **Ohne Konto-Schlüssel entsteht GAR NICHTS.** Dieselbe Zusage wie beim
 *    Würfeln: Anker und Zufall kommen beide aus dem Konto-Schlüssel, fehlt er,
 *    ist die Antwort null — kein halber Umzug, keine Kennung mit Wegwerf-Anker.
 *
 * WAS SIE NICHT LEISTET (Restfläche, **P14**): Wechselt der Konto-Schlüssel
 * durch die Konvergenz (`account-key.ts`, ältester gewinnt), ändern sich Anker
 * UND Zufall. Ein Gerät, das VOR der Konvergenz umgezogen ist, hat seine Gruppe
 * dann an einem toten Anker — dieselbe Lage, die schon beim Würfeln entstand,
 * und dieselbe Heilung: das andere Gerät erfährt den Umzug über den
 * Geräte-Abgleich (`movedFrom`) und folgt ihm, statt selbst zu rechnen. Das
 * Fenster ist das eines frisch verknüpften Geräts vor seinem Erst-Schnappschuss,
 * und in dem erzeugt `ensureAccountKey` bewusst gar keinen Schlüssel.
 *
 * 2943 — DERSELBE FALL BEIM ENTFERNEN EINES GERÄTS: `rotateAccountKeyForRemoval`
 * wechselt den Schlüssel, und damit ändern sich Anker und Zufall genauso. Das
 * ist hier gewollt und wird NICHT wegabgeleitet: eine über die Rotation stabile
 * Ableitung müsste aus etwas kommen, das das entfernte Gerät kennt (der alte
 * Schlüssel) — es könnte die künftigen Ziel-Kennungen dann vorausrechnen und
 * besetzen, genau den Angriff, den der Zufalls-Teil verhindert. Die Heilung
 * bleibt `movedFrom` über den Geräte-Abgleich: ein Gerät, das nach der Rotation
 * umziehen will, folgt einem schon gemeldeten Umzug, statt neu zu rechnen.
 */
export async function deriveBoundGroupIdFor(oldGroupId: string): Promise<string | null> {
  if (!oldGroupId) return null;
  const anchor = await accountKeyAnchor(getAccountPublicKeyJwk());
  if (anchor.length !== FOUNDER_ANCHOR_HEX) return null;
  const bytes = await deriveFromAccountKey(`${MOVE_DERIVE_INFO}|${oldGroupId}`, GROUP_RANDOM_HEX / 2);
  if (!bytes || bytes.length !== GROUP_RANDOM_HEX / 2) return null;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${BOUND_GROUP_ROOM_PREFIX}${anchor}${hex}`;
}

/**
 * Gehört die gebundene Gruppe dem Konto DIESES Geräts? 3301 (H5c): dem Konto der
 * eigenen Identität, als die die Gruppe mich kennt (`kreisIdentity`).
 */
export async function isMyBoundGroup(groupId: string): Promise<boolean> {
  const anchor = founderAnchorOf(groupId);
  if (!anchor) return false;
  const as = kreisDeviceId(groupId);
  if (!as) return false;
  return isOwnAnchor(anchor, as);
}

/**
 * 1843: Ist dieser Anker der eigene Konto-Schlüssel — oder einer seiner
 * Vorgänger? Gefragt wird die EIGENE Kette, nicht der Speicher der bekannten
 * Ablösungen: dort kann ein Gegen-Wechsel des entfernten Geräts stehen, der den
 * Anker mehrdeutig macht, und die eigene Gruppe bliebe trotzdem die eigene.
 */
export async function isOwnAnchor(anchor: string, as?: string | null): Promise<boolean> {
  if (!anchor) return false;
  // 3301 (H5c): `as` = the own device id asking (a profile's own account key).
  if (anchor === await accountKeyAnchor(getAccountPublicKeyJwk(as))) return true;
  for (const r of getAccountKeyLineage(as)) {
    if (anchor === await accountKeyAnchor(r.prev)) return true;
  }
  return false;
}

/**
 * 1843: Darf dieser Konto-Schlüssel für den Anker einer gebundenen Gruppe
 * stehen? Nur derselbe (und nicht abgelöst) oder sein EINZIGER Nachfolger.
 * Ein anderer Schlüssel zählt hier nie — anders als bei der Kontakt-Bindung gibt
 * es keinen Bestand, der ohne Nachfolge-Aussage gewechselt hätte: der Anker IST
 * der Fingerabdruck. Hat der Anker zwei Nachfolger (Gegen-Wechsel eines
 * entfernten Geräts), zählt keiner.
 */
export async function founderKeyFitsAnchor(
  anchor: string,
  accountKeyJwk: JsonWebKey | null | undefined,
  lineage?: readonly unknown[] | null,
): Promise<boolean> {
  if (!anchor || !accountKeyJwk) return false;
  const verdict = await judgeAccountKeyAgainstPin(anchor, accountKeyJwk, lineage);
  return verdict === "same" || verdict === "successor";
}

// ── Fingerabdruck der Mitglieder-Liste ───────────────────────────────────────

/**
 * Kanonische Form der Liste für den Fingerabdruck: nach Kennung sortiert,
 * je Eintrag Kennung + Rolle + Anzeigename. JSON statt Trennzeichen, damit kein
 * Name eine Feld-Grenze verschieben kann.
 *
 * Das Bild ist bewusst NICHT gedeckt: ein Avatar ist kosmetisch und würde den
 * Fingerabdruck bei jedem Bild-Nachzug brechen.
 */
export function membersDigestInput(members: ReadonlyArray<WireMember> | undefined): string {
  const rows = (members ?? [])
    .filter((m) => m && typeof m.deviceId === "string" && !!m.deviceId)
    .map((m) => [m.deviceId, typeof m.role === "string" ? m.role : "member", m.displayName ?? ""])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(rows);
}

/** SHA-256 der kanonischen Liste, hex. */
export async function membersDigest(members: ReadonlyArray<WireMember> | undefined): Promise<string> {
  const bytes = new TextEncoder().encode(membersDigestInput(members));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Signier-String ───────────────────────────────────────────────────────────

/**
 * Kanonischer Signier-String. Eigenes Präfix (`group-founder`) — verschieden von
 * allen anderen Nachweisen auf dem Konto-Schlüssel (`space-fsk`, `space-role-*`,
 * `space-al-id`, `space-death`), damit keine echte Unterschrift aus einem anderen
 * Verfahren hier als Gründer-Nachweis umgedeutet werden kann
 * (Cross-Protocol-Schutz). Alle Felder haben ein festes Format (Kennungen, Hex,
 * Zahl) — es gibt keine verschiebbare Feld-Grenze.
 */
export function groupFounderCanonical(
  p: Pick<GroupFounderProof, "group_id" | "founder_member_id" | "members_digest" | "issued_at">,
): string {
  return `group-founder|v1|${p.group_id}|${p.founder_member_id}|${p.issued_at}|${p.members_digest}`;
}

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
  const anchor = founderAnchorOf(args.groupId);
  if (!anchor || !args.founderMemberId) return null;
  // 3301 (H5c): signed as the group's own identity (a profile's group by its key).
  const as = kreisDeviceId(args.groupId);
  if (!as) return null;
  const publicKeyJwk = getAccountPublicKeyJwk(as);
  if (!publicKeyJwk) return null;
  if (!(await isOwnAnchor(anchor, as))) return null;
  const core = {
    group_id: args.groupId,
    founder_member_id: args.founderMemberId,
    members_digest: await membersDigest(args.members),
    issued_at: args.issuedAt ?? Date.now(),
  };
  const signature = await signWithAccountKey(groupFounderCanonical(core), as);
  if (!signature) return null;
  const lineage = getAccountKeyLineage(as);
  return {
    v: 1,
    ...core,
    founder_account_key_jwk: publicKeyJwk,
    account_signature: signature,
    ...(lineage.length ? { founder_account_key_lineage: lineage } : {}),
  };
}

// ── Prüfen ───────────────────────────────────────────────────────────────────

function looksLikeProof(raw: unknown): raw is GroupFounderProof {
  const p = raw as GroupFounderProof | null;
  return !!p
    && p.v === 1
    && typeof p.group_id === "string"
    && typeof p.founder_member_id === "string" && !!p.founder_member_id
    && typeof p.members_digest === "string"
    && typeof p.issued_at === "number" && Number.isFinite(p.issued_at)
    && !!p.founder_account_key_jwk && typeof p.founder_account_key_jwk === "object"
    && typeof p.account_signature === "string" && !!p.account_signature;
}

/**
 * Nachweis gegen den Anker der Kennung prüfen. Liefert den Nachweis zurück,
 * wenn ALLE Glieder aufgehen, sonst null (fail-closed, kein Rückfall):
 *   1. die Kennung ist gebunden und trägt einen wohlgeformten Anker,
 *   2. der Nachweis spricht über GENAU diese Kennung,
 *   3. der mitgeschickte Konto-Schlüssel hasht auf den Anker,
 *   4. seine Unterschrift deckt den kanonischen Satz,
 *   5. der Stempel liegt nicht in der Zukunft.
 */
export async function verifyGroupFounderProof(
  raw: unknown,
  groupId: string,
): Promise<GroupFounderProof | null> {
  const anchor = founderAnchorOf(groupId);
  if (!anchor) return null;
  if (!looksLikeProof(raw)) return null;
  const proof = raw;
  if (proof.group_id !== groupId) return null;
  if (proof.issued_at > Date.now() + FUTURE_TOLERANCE_MS) return null;
  // 1843: fragen, ob der Schlüssel für den Anker stehen darf (derselbe und nicht
  // abgelöst, oder sein einziger Nachfolger) — mit der mitgereisten Kette als
  // Beleg. Vorher reichte „hasht auf den Anker", und das bestand auch, wer den
  // alten Gründer-Schlüssel behalten hat.
  if (!(await founderKeyFitsAnchor(anchor, proof.founder_account_key_jwk, proof.founder_account_key_lineage))) return null;
  const ok = await verifyData(
    proof.founder_account_key_jwk,
    proof.account_signature,
    groupFounderCanonical(proof),
  );
  if (!ok) return null;
  // 1843s: Abgelegt wird die Kette erst NACH der Unterschrift — und unter dem
  // Schlüssel, der sie geleistet hat. Fluten kann darunter nur, wer ihn hält.
  await absorbAccountKeySuccessions(
    proof.founder_account_key_lineage,
    `founder-key:${await accountKeyAnchor(proof.founder_account_key_jwk)}`,
  );
  return proof;
}

/**
 * 2038 — GEHT AN DIESEM NACHWEIS NUR DIE UHR NICHT AUF?
 *
 * `verifyGroupFounderProof` sagt nur ja oder nein; für den Empfänger, der dem
 * Menschen einen GRUND hinstellen soll, ist das zu wenig. Diese Frage ist die
 * einzige, die er dabei stellen darf: **jedes andere Glied hält, und allein der
 * Stempel liegt jenseits der Toleranz in seiner Zukunft.**
 *
 * WARUM SO ENG. Aus dem Uhren-Fall wird ein Satz auf einem fremden Schirm
 * („auf einem der beiden Geräte stimmt die Uhrzeit nicht"). Sagte diese Frage
 * schon ja, wenn bloß der Stempel voraus liegt, käme derselbe Satz auch über
 * einen Nachweis heraus, dessen Unterschrift gar nicht deckt — eine Aussage
 * über eine Uhr, die niemand gemessen hat (**A17**). Die Unterschrift wird
 * darum hier NOCH EINMAL geprüft, obwohl `verifyGroupFounderProof` gerade
 * abgelehnt hat: dort steht der Stempel-Riegel VOR der Unterschrift und steigt
 * aus, ehe sie geprüft ist.
 *
 * Sie beantwortet NICHT, WESSEN Uhr falsch geht — das kann sie nicht und darf
 * sie nicht (**P9**): der Versatz ist symmetrisch, und auf das andere Gerät zu
 * zeigen wäre geraten.
 *
 * Absichtlich OHNE `absorbAccountKeySuccessions`: hier wird nichts gelernt,
 * nur gefragt. Was ein abgelehntes Paket mitbringt, legt dieses Gerät nicht ab.
 */
export async function founderProofOnlyStampAhead(
  raw: unknown,
  groupId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const anchor = founderAnchorOf(groupId);
  if (!anchor) return false;
  if (!looksLikeProof(raw)) return false;
  const proof = raw;
  if (proof.group_id !== groupId) return false;
  // Nicht die Uhr → nicht diese Antwort. Fail-closed in die stille Richtung.
  if (!(proof.issued_at > now + FUTURE_TOLERANCE_MS)) return false;
  if (!(await founderKeyFitsAnchor(anchor, proof.founder_account_key_jwk, proof.founder_account_key_lineage))) return false;
  return verifyData(
    proof.founder_account_key_jwk,
    proof.account_signature,
    groupFounderCanonical(proof),
  );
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
 * sich ändert (Einladung, erste Gruppen-Nachricht, erste Gruppen-Datei). Eine
 * Stelle für alle — ein neuer Weg, der sie nicht stellt, fiele beim Lesen auf.
 *
 * `localProofAt` ist der Stempel des zuletzt hier angenommenen, BEGLAUBIGTEN
 * Nachweises (0, wenn noch keiner). Er hält den Rückspul-Angriff auf: ein
 * alter, echter Nachweis heilt nichts mehr.
 *
 * WARUM `>` UND NICHT `>=` — das ist ausprobiert und wieder zurückgebaut.
 * Mit `>` heilt ein bei mir zurückgespulter Spiegel erst, wenn die Gründerin
 * das nächste Mal ihre Mitglieder ändert; das steht als getragene Grenze in
 * Card 11.35. Der Versuch, das mit `>=` aufzulösen, hat ein größeres Loch
 * aufgemacht (Befunde des Testers 1380ab/1380ac): `>=` ist nur sicher, wenn
 * JEDE Spiegel-Änderung der Gründerin den Stempel hebt — und eine Gründerin an
 * einem Gerät ohne Konto-Schlüssel (frisch verknüpft) oder auf einer Fassung
 * von vor 1380 kann gar nicht unterschreiben. Sie ändert den Spiegel, ohne eine
 * Aussage zu erzeugen, hinter der ein Stempel herwandern könnte. Danach genügte
 * es, den aktuellen echten Nachweis samt seiner Liste einzuspielen, um ihre
 * Änderung rückgängig zu machen — eine von ihr Entfernte holte sich damit
 * SELBST zurück.
 *
 * Die Wurzel liegt tiefer und hat ein eigenes Deckblatt (1444): der Stempel
 * wird gelesen als „Stand der Mitgliederliste", ist aber nur „Stand der zuletzt
 * gesehenen Unterschrift". Solange der Mitglieder-Spiegel keinen eigenen Stand
 * hat, laufen die beiden auseinander, und jeder Riegel auf dieser Gleichsetzung
 * heilt einmal zu viel oder blockt einmal zu viel. Bis dahin gilt hier die
 * strengere Fassung: lieber später heilen als eine Entfernte zurücklassen
 * (**P16**).
 */
export async function evaluateGroupFounderBinding(args: {
  groupId: string;
  members: ReadonlyArray<WireMember> | undefined;
  proof: unknown;
  localProofAt?: number;
  /** 2950x: the handover chain stored here (see `verifyOwnerHandoverChain` `known`). */
  knownHandover?: ReadonlyArray<GroupOwnerHandover> | null;
}): Promise<GroupFounderVerdict> {
  if (!isBoundGroupId(args.groupId)) return { kind: "unbound" };
  const checked = await verifyGroupFounderProof(args.proof, args.groupId);
  if (!checked) return { kind: "reject" };
  // 2950n: the SECOND accepted source of the owner — a handover chain that
  // starts at this anchor (founder) and is signed link by link. With it the
  // founder is no longer the owner: whoever the chain ends at is. A rider that
  // does not check out is dropped here, so it is never stored or passed on.
  const { owner_handover: rider, ...bare } = checked;
  const chain = rider === undefined ? null : await verifyOwnerHandoverChain(rider, {
    groupId: args.groupId, anchor: founderAnchorOf(args.groupId), root: checked.founder_member_id,
    known: args.knownHandover,
  });
  const proof: GroupFounderProof = chain ? { ...bare, owner_handover: chain } : bare;
  const attested = await membersDigest(args.members) === proof.members_digest;
  return {
    kind: "accept",
    ownerMemberId: handoverTip(chain) ?? proof.founder_member_id,
    attested,
    // 2950n: after a handover the founder's list heals nothing any more — she
    // left; a fresh proof from her would otherwise rewrite the members of a
    // group that is no longer hers. The price: no list heals after a handover
    // (only a founder can attest one), stated on card 11.41.
    heals: !chain && attested && proof.issued_at > (args.localProofAt ?? 0),
    proof,
  };
}

/**
 * Die Rolle, mit der ein Mitglied in den Spiegel geschrieben wird.
 *
 * Bei einer gebundenen Gruppe kommt sie AUSSCHLIESSLICH aus dem Nachweis: genau
 * die beglaubigte Gründer-Kennung wird `owner`, alle anderen `member`. Die
 * Rolle am Draht ist damit dort vollständig entwertet. (2950n: nach einer
 * Übergabe ist `ownerMemberId` das Ende der geprüften Nachfolge-Kette.)
 *
 * Bei der alten Sorte bleibt es beim bisherigen Verhalten (Rolle aus der
 * Bootstrap-Liste) — sonst hätte eine Bestandsgruppe nach dem ersten Bootstrap
 * keinen Eigentümer mehr und ihre Gründerin könnte niemanden mehr aufnehmen
 * oder die Gruppe umbenennen.
 */
export function mirrorRoleFor(
  verdict: GroupFounderVerdict,
  member: WireMember,
): "owner" | "member" {
  if (verdict.kind === "accept") {
    return member.deviceId === verdict.ownerMemberId ? "owner" : "member";
  }
  return member.role === "owner" ? "owner" : "member";
}
