/**
 * Welche Verwalter eines Kindes kann DIESES Verwalter-Gerät selbst bezeugen?
 * (1752 — „Anker über das Ersatzgerät")
 *
 * **Der Weg, den das schließt** (gefahren vom Tester, 1628m): Beim Ersetzen
 * eines Kind-Handys holt der Verwalter den Konto-Anker beim Server
 * (`fetchChildAccountAnchor`) und reicht dem neuen Handy die Verwalter-Kennungen
 * mit (`sendChildAccountAnchorToNewDevice`). Das neue Handy hat keinen
 * Anker-Satz und kein Geschwister-Gerät — es macht GENAU diese Liste zu seinem
 * Anker-Satz (`OnboardingScreen`, Weg „device"). Kam die Liste roh vom Server,
 * lieferte der Server beide Seiten der Schnittmenge: er ließ den echten
 * Verwalter stehen, setzte eine fremde Kennung in den zweiten Platz, und das
 * Zweitgerät des Fremden war danach Empfänger der Kinderschutz-Meldung (**S17**,
 * **R1**).
 *
 * **Die Bauform:** {@link sendChildAccountAnchorToNewDevice} nimmt keine
 * `string[]` mehr, sondern nur {@link WitnessedGuardianIds} — und die gibt es
 * allein hier. Eine Server-Liste kommt nicht mehr in den Umschlag, sie übersetzt
 * nicht (**S12**).
 *
 * **Bezeugt ist eine Kennung, die der Server nennt UND die dieses Gerät aus
 * einer eigenen Quelle kennt.** Drei Quellen, keine davon vom Server:
 *  1. **Die eigenen Geräte** — die eigene Kennung und die P2P entdeckten eigenen
 *     Geräte (`loadOwnLinkedDeviceIds`, gefüllt über den mit dem
 *     Konto-Geheimnis verschlüsselten Geräte-Abgleich). Der Verwalter selbst,
 *     auch wenn der Server sein anderes Gerät als Verwalter führt.
 *  2. **Die Familien-Runde des Kindes** (`family-round.ts`) — die Verwalter-Liste,
 *     die das KIND selbst über die 1:1-Leitung geschickt hat; angenommen nur vom
 *     Kind (`use-p2p-handlers.ts`, `onFamilyRound`), und die Liste des Kindes ist
 *     selbst nur aus seinem Anker-Satz gebildet. Sie deckt beide Verwalter.
 *  3. **Die eigene Zustimmung** zu einem Mit-Verwalter (`co-guardian-consents.ts`,
 *     Zustimmungs-Weg 1586) — dort hat dieses Gerät den anderen wirklich gesehen.
 *
 * Runde und Zustimmung werden unter der Kennung des Kindes gelesen, und unter
 * einem Alias NUR, wenn der beweisbar dasselbe Kind ist
 * ({@link isSenderAccountProven}). Die Aliasse selbst stammen aus dem
 * `linked_children`-Zwischenspeicher, also vom Server — ungeprüft würde über sie
 * die Runde eines fremden Geräts zur Runde des Kindes.
 *
 * **Ein fehlendes Zeugnis sperrt, es entsperrt nicht.** Was hier herausfällt,
 * wird auf dem neuen Handy kein Anker und damit kein Verwalter; `is_child` bleibt
 * davon unberührt (der Server meldet es, und es sperrt bedingungslos).
 *
 * RESTFLÄCHE (**P14**) — ein ehrlicher Verwalter fällt heraus, wenn dieses Gerät
 * ihn aus keiner der drei Quellen kennt. Die Karte sagt es, bevor verbunden wird
 * (`ReplaceChildDeviceCard`); einen Weg, ihn danach auf dem neuen Handy
 * nachzutragen, gibt es nicht. Wann das eintritt, steht in Card 2.5.19.
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { getFamilyRoundExact } from "@/app/lib/family-round";
import { consentedCoGuardianIds } from "@/app/lib/co-guardian-consents";
import { childDeviceAliases } from "@/app/lib/child-device-aliases";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

declare const witnessedBrand: unique symbol;

/**
 * Verwalter-Kennungen, die dieses Gerät selbst bezeugt hat — die einzige Form,
 * in der sie an ein Ersatz-Handy reisen. Erzeugt nur von
 * {@link splitWitnessedGuardians}.
 */
export type WitnessedGuardianIds = readonly string[] & { readonly [witnessedBrand]: true };

export interface GuardianWitnessSplit {
  /** Vom Server genannt UND hier bezeugt — reist mit. */
  witnessed: WitnessedGuardianIds;
  /** Nur vom Server genannt — reist nicht mit. */
  unwitnessed: string[];
}

/** Alle Kennungen, die dieses Gerät für das Kind `childId` selbst bezeugen kann. */
/** What this device read about who witnessed a child's guardians. */
export interface WitnessFacts {
  child: string;
  me: string | null;
  own: string[];
  /** The child's own family round and consents first, then each alias with „proven the same account". */
  keys: Array<{ id: string; proven: boolean; round: string[]; consents: string[] }>;
}

function witnessFacts(childId: string): WitnessFacts {
  const at = (key: string, proven: boolean) => ({ id: key, proven, round: [...(getFamilyRoundExact(key)?.guardianIds ?? [])], consents: [...consentedCoGuardianIds(key)] });
  if (!childId) return { child: "", me: null, own: [], keys: [] };
  return {
    child: childId,
    me: loadIdentity()?.deviceId ?? null,
    own: [...loadOwnLinkedDeviceIds()],
    keys: [at(childId, true), ...childDeviceAliases(childId).map((a) => at(a, !!a && a !== childId && isSenderAccountProven(a, childId)))],
  };
}

/** The guardian ids this device witnessed for a child: itself, its own devices, the family round's and the consented ones under the child and its proven aliases. */
export function witnessedIdsOf(f: WitnessFacts): string[] {
  // 4456bt: which of them count is the core's (card 2, part `guardianNotes`).
  return queryCard<string[]>(CoreCard.Account, { guardianNotes: { q: "witnessed", f } });
}

/**
 * Die Verwalter-Kennungen, die der Server für `childId` nennt, aufteilen in
 * bezeugt und nicht bezeugt. Reihenfolge und Dubletten wie in der Server-Liste,
 * nur ohne Leerstellen.
 */
export function splitWitnessedGuardians(childId: string, serverGuardianIds: readonly string[]): GuardianWitnessSplit {
  // 3900t: the split runs in the core (card 2, part `guardianNotes`); who is witnessed is read here.
  const known = witnessedIdsOf(witnessFacts(childId));
  const out = queryCard<{ witnessed: string[]; unwitnessed: string[] }>(CoreCard.Account, {
    guardianNotes: { q: "split", known: [...known], server: serverGuardianIds },
  });
  return { witnessed: out.witnessed as unknown as WitnessedGuardianIds, unwitnessed: out.unwitnessed };
}
