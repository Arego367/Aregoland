/**
 * Aregoland — die unterschriebene Rauswurf-Mitteilung (Card 6.99).
 *
 * PROBLEM: Wer aus einem Haus geworfen wurde, MERKTE es auf seinem Gerät gar
 * nicht. Die Entfernung reist als Grabstein im Mitglieder-Abgleich
 * (`removedMembers`), und genau der wird beim Betroffenen mit Absicht verworfen:
 * `mergeSpaceRoster` schützt die eigene Geräte-ID vor fremden Grabsteinen, „sonst
 * würfe ein Mit-Mitglied mich aus meinem eigenen Haus und mein Gerät
 * propagierte das viral weiter". Diese Schutzregel ist richtig und bleibt — ein
 * Grabstein ist unbeglaubigt.
 *
 * Was fehlte, ist also nicht „auf den Grabstein hören", sondern ein BEGLAUBIGTER
 * Rauswurf. Den stellt dieses Modul aus: dieselbe Konto-Schlüssel-Kette (834),
 * die schon Rollen-Nachweis (6.76), Rechte-Matrix (6.79) und Haus-Tod (6.87)
 * tragen.
 *
 * VON AUSSEN KOMMT KEIN LÖSCH-BEFEHL (Aras 1131q). Die Mitteilung sagt genau
 * einen Satz: „Gerät G ist ab T kein Mitglied von Haus S mehr." Sie befiehlt
 * nichts. Dass das Gerät daraufhin die Haus-Daten wegräumt, ist seine EIGENE
 * Folgerung (`space-purge.ts`) — und sie fällt nie weiter als auf dieses eine
 * Haus. Damit gibt es nichts zu missbrauchen, was nicht ohnehin schon ginge: wer
 * einen Rauswurf fälschen kann, hat den Rauswurf.
 *
 * WER UNTERSCHREIBEN DARF — genau der Kreis, der den Knopf auch drücken darf:
 *  - der GRÜNDER (Hausrecht, P11), oder
 *  - ein Mitglied mit einem vom Gründer signierten Rollen-Nachweis
 *    ({@link RoleGrant}), dessen Rollen `removeMembers` tragen (`admin` immer,
 *    sonst eine Custom-Rolle mit diesem Recht).
 * Der Nachweis reist SELBST-TRAGEND mit, damit der Betroffene ihn auch dann
 * prüfen kann, wenn er die Rollen-Änderung nie gesehen hat.
 *
 * FAIL-CLOSED an vier Stellen:
 *  - Ohne gültige Unterschrift ist eine Mitteilung kein Rauswurf.
 *  - Sie gilt nur für GENAU DIESES Haus und GENAU DIESES Gerät. Eine Mitteilung
 *    über jemand anderen räumt hier nichts.
 *  - Kennt das Gerät das Haus nicht, fehlt der lokal vertraute Gründer, gegen den
 *    zu prüfen wäre — dann fällt sie durch. Ein Fremder kann so keine Rauswürfe
 *    für Häuser pflanzen, in denen er nichts zu suchen hat.
 *  - Der Gründer kann nicht aus seinem eigenen Haus geworfen werden (auch nicht
 *    von sich selbst): dafür gibt es die Übergabe und das Schließen.
 *
 * DER RE-JOIN SCHLÄGT DEN RAUSWURF. Ein Rauswurf ist kein Tod: derselbe Mensch
 * kann später wieder aufgenommen werden. Darum trägt die Mitteilung einen
 * Zeitpunkt, und eine Mitgliedschaft, die JÜNGER ist als er, überstimmt sie
 * ({@link removalIsCurrent}) — dieselbe Regel, mit der `mergeSpaceRoster` einen
 * Grabsteine schon heute gegen einen Re-Join abwägt.
 *
 * NICHT ÜBER DEN SERVER (S11). Es gibt keinen Endpoint und kein Feld, mit dem
 * sich ein Mitglied hinauswerfen ließe — die Mitteilung ist allein diese
 * unterschriebene Aussage, und sie reist P2P (`space-removal-sync.ts`).
 *
 * Der TRANSPORT liegt bewusst nebenan, damit dieses Modul `spaces-api.ts` nicht
 * importieren muss (Import-Ring, wie bei `space-death.ts`).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import { verifyRoleGrant, type RoleGrant } from "@/app/lib/space-role-signature";
import { findSpaceMember, memberRoleList, type CustomRole, type SpaceMember } from "@/app/lib/spaces-domain";
import { founderSiblingPersona } from "@/app/lib/founder-signing";

/**
 * Vom Gründer (oder einem dazu Berechtigten) unterschriebene Mitteilung „du bist
 * kein Mitglied mehr". Selbst-tragend: der Empfänger prüft sie eigenständig gegen
 * den ihm lokal bekannten `founderId`.
 */
export interface SpaceRemoval {
  v: 1;
  space_id: string;
  /** Wessen Mitgliedschaft endet. */
  removed_device_id: string;
  /** Der Gründer des Hauses — der Autoritäts-Anker der Prüfung. */
  founder_id: string;
  /** Wer entfernt hat (Gründer oder Berechtigter). Steht im Signier-String. */
  remover_id: string;
  /** Zeitpunkt der Entfernung (ms). Unverbiegbar, weil im Signier-String. */
  removed_at: number;
  remover_identity_public_key_jwk: JsonWebKey;
  remover_account_key_jwk: JsonWebKey;
  remover_account_key_cert: string;
  account_signature: string;
  /**
   * Der vom GRÜNDER signierte Rollen-Nachweis des Unterzeichners — nur nötig,
   * wenn nicht der Gründer selbst unterschrieben hat. Reist mit, damit der
   * Betroffene die Berechtigung auch ohne eigenen Kenntnisstand prüfen kann.
   */
  remover_grant?: RoleGrant;
}

/**
 * Kanonischer Signier-String. Eigenes Präfix (`space-removal`) — verschieden von
 * allen anderen Nachweisen derselben Kette (`space-death`, `space-role-grant`,
 * `space-founder-transfer`, …), damit keine echte Unterschrift aus einem anderen
 * Verfahren als Rauswurf umgedeutet werden kann (Cross-Protocol-Schutz).
 */
export function spaceRemovalCanonical(
  r: Pick<SpaceRemoval, "space_id" | "removed_device_id" | "founder_id" | "remover_id" | "removed_at">,
): string {
  return `space-removal|${r.space_id}|${r.removed_device_id}|${r.founder_id}|${r.remover_id}|${r.removed_at}`;
}

/** Zukunfts-Grenze wie bei den Rollen-Nachweisen: 5 Minuten Uhr-Schlupf. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Trägt einer dieser Rollen-Namen das Recht, Mitglieder zu entfernen? `admin`
 * (und `founder`) immer — sonst eine Custom-Rolle mit `removeMembers`. Spiegelt
 * `memberGrantsPerm` im Haus-Bildschirm; die Rechte-Tabelle ist die LOKALE
 * (`space.customRoles`), nie eine mitgereiste.
 */
export function rolesMayRemoveMembers(
  roles: readonly string[] | undefined,
  customRoles: readonly CustomRole[] | undefined,
): boolean {
  const list = roles ?? [];
  if (list.includes("founder") || list.includes("admin")) return true;
  const crs = customRoles ?? [];
  return list.some(r => Boolean(crs.find(cr => cr.name === r)?.permissions?.removeMembers));
}

/**
 * Ausstell-Pfad. `allowTouch` ist hier angebracht: Entfernen ist eine bewusste,
 * bestätigte Bedien-Aktion, der einmalige Beglaubigungs-Touch auf einem
 * Fingerabdruck-Konto passt genau dorthin.
 *
 * Liefert null, wenn nicht unterschrieben werden kann. Der Aufrufer entfernt dann
 * trotzdem — nur bleibt es beim alten Verhalten (der Betroffene räumt nicht auf).
 * Eine Entfernung darf NIE daran scheitern, dass die Unterschrift nicht klappt;
 * anders als beim Haus-Tod, wo das Nicht-Löschen der sichere Ausgang ist, wäre
 * hier der sichere Ausgang „raus, aber ohne Aufräumen".
 */
export async function createSpaceRemoval(args: {
  spaceId: string;
  removedDeviceId: string;
  founderId: string;
  /** Mein eigener Rollen-Nachweis — nötig, wenn ich nicht der Gründer bin. */
  myGrant?: RoleGrant | null;
  allowTouch?: boolean;
  now?: number;
}): Promise<SpaceRemoval | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  if (!args.spaceId || !args.removedDeviceId || !args.founderId) return null;
  // Der Gründer wird nicht hinausgeworfen — auch nicht von sich selbst.
  if (args.removedDeviceId === args.founderId) return null;
  // 3510aw: on the founder's other device I remove AS the founder device
  // (founder-signing.ts) — no grant needed, as on the founder device.
  const viaSibling = identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  const isFounder = identity.deviceId === args.founderId || !!viaSibling;
  if (!isFounder && !args.myGrant) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? true }, identity.deviceId);
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    removed_device_id: args.removedDeviceId,
    founder_id: args.founderId,
    remover_id: viaSibling ? args.founderId : identity.deviceId,
    removed_at: typeof args.now === "number" ? args.now : Date.now(),
  };
  const account_signature = await signWithAccountKey(spaceRemovalCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    remover_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    remover_account_key_jwk: accountKeyJwk,
    remover_account_key_cert: cert,
    account_signature,
    ...(isFounder ? {} : { remover_grant: args.myGrant! }),
  };
}

/**
 * Empfänger-Prüfung gegen das ERWARTETE Haus und den lokal vertrauten Gründer.
 * `expected.founderId` und `expected.customRoles` kommen IMMER aus dem eigenen
 * Haus-Stand — nie aus etwas, das mit der Mitteilung gereist ist. Ein fehlender
 * erwarteter Gründer lässt die Prüfung fail-closed durchfallen (wir kennen das
 * Haus nicht).
 */
export async function verifySpaceRemoval(
  removal: SpaceRemoval | null | undefined,
  expected: {
    spaceId: string;
    founderId: string | undefined;
    /** Wessen Rauswurf wir erwarten — beim eigenen Gerät die eigene ID. */
    removedDeviceId: string;
    /** Die LOKALE Rechte-Tabelle des Hauses. */
    customRoles?: readonly CustomRole[];
    now?: number;
  },
): Promise<boolean> {
  const r = removal;
  if (!r || r.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId || !expected.removedDeviceId) return false;
  if (r.space_id !== expected.spaceId) return false;
  if (r.founder_id !== expected.founderId) return false;
  if (r.removed_device_id !== expected.removedDeviceId) return false;
  // Der Gründer bleibt Gründer — ein „Rauswurf" auf ihn ist keiner.
  if (r.removed_device_id === r.founder_id) return false;
  if (typeof r.remover_id !== "string" || !r.remover_id) return false;
  if (typeof r.removed_at !== "number" || !Number.isFinite(r.removed_at)) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  // Ein vorausdatierter Rauswurf überstünde sonst jeden späteren echten Re-Join.
  if (r.removed_at > now + FUTURE_TOLERANCE_MS) return false;

  // Berechtigung: Gründer selbst — oder ein vom Gründer beglaubigter Rollen-
  // Nachweis auf GENAU diesen Unterzeichner, dessen Rollen `removeMembers` tragen.
  if (r.remover_id !== r.founder_id) {
    const grant = r.remover_grant;
    if (!grant) return false;
    if (!(await verifyRoleGrant(grant, {
      spaceId: expected.spaceId,
      founderId: expected.founderId,
      targetDeviceId: r.remover_id,
      now,
    }))) {
      return false;
    }
    if (!rolesMayRemoveMembers(grant.roles, expected.customRoles)) return false;
  }

  // Krypto-Kette gegen den tatsächlichen Unterzeichner.
  return verifyStoredAccountKeyChain({
    senderDeviceId: r.remover_id,
    identityPublicKeyJwk: r.remover_identity_public_key_jwk,
    accountKeyJwk: r.remover_account_key_jwk,
    accountKeyCert: r.remover_account_key_cert,
    payload: spaceRemovalCanonical(r),
    accountSignature: r.account_signature,
  });
}

/**
 * 2945: Hält der Unterzeichner das Recht zum Entfernen JETZT — gemessen am
 * LOKALEN Haus-Stand, nicht am mitgereisten Rollen-Nachweis?
 *
 * Der Nachweis in der Mitteilung ({@link SpaceRemoval.remover_grant}) belegt nur,
 * dass der Unterzeichner das Recht irgendwann HATTE: ein Rollen-Nachweis hat
 * keinen Ablauf, und eine Herabstufung ist bloß ein neuerer Nachweis, den der
 * Herabgestufte einfach nicht vorzeigt. Ohne diesen Abgleich konnte ein
 * ehemaliger Admin — herabgestuft oder selbst schon draußen — mit seinem alten
 * Nachweis jedes Mitglied „entfernen", und dessen Gerät räumte das Haus.
 *
 * Zählt darum nur, wer HIER noch im Roster steht und eine Rolle mit
 * `removeMembers` trägt (Rechte-Tabelle ebenfalls die lokale), oder der lokal
 * bekannte Gründer. Kennt dieses Gerät eine frische Beförderung noch nicht,
 * fällt die Mitteilung durch — das ist der sichere Ausgang („raus, aber ohne
 * Aufräumen"), der nächste Sync heilt ihn.
 */
export function removerHoldsRightLocally(
  removal: Pick<SpaceRemoval, "remover_id">,
  local: {
    founderId: string | undefined;
    members: readonly SpaceMember[] | undefined;
    customRoles?: readonly CustomRole[];
  },
): boolean {
  const removerId = removal?.remover_id;
  if (!removerId || !local.founderId) return false;
  if (removerId === local.founderId) return true;
  const member = findSpaceMember(local.members, removerId);
  if (!member) return false;
  return rolesMayRemoveMembers(memberRoleList(member), local.customRoles);
}

/**
 * Gilt dieser Rauswurf noch? Ein Re-Join überstimmt ihn: ist meine Mitgliedschaft
 * JÜNGER als die Entfernung, bin ich wieder drin und es wird nichts geräumt.
 * `joinedAt`/`updatedAt` sind lokale Stände — dieselbe Abwägung wie beim
 * Grabstein im Roster-Merge.
 */
export function removalIsCurrent(
  removal: Pick<SpaceRemoval, "removed_at">,
  member: { joinedAt?: string; updatedAt?: string } | undefined,
): boolean {
  if (!member) return true;
  const stamps = [member.updatedAt, member.joinedAt]
    .map(s => (s ? Date.parse(s) : NaN))
    .filter(n => Number.isFinite(n)) as number[];
  if (stamps.length === 0) return true;
  return Math.max(...stamps) <= removal.removed_at;
}
