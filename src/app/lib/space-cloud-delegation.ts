/**
 * Aregoland — Delegations-Nachweis für Haus-Wolke-Verwalter-Aktionen
 * (Aufgabe 418v, Delegation Teil 2 / Schritt 1 von 4, Card 6.74 / 10.7).
 *
 * Die zerstörerischen/Verwalter-Aktionen der Haus-Wolke (Datei/Ordner/Version
 * löschen, Papierkorb leeren, Wiederherstellen, Provider-Kette, Aufbewahrung,
 * Markierungen) waren bisher fail-closed nur dem Gründer erlaubt — der Server
 * führt KEIN Mitglieder-Roster, also konnte er „darf dieses Mitglied löschen?"
 * nicht beantworten (266k/266n-Whitelist verworfen). Aras-Entscheidung (418u):
 * Der Gründer bestimmt allein, wer verwalten darf — auch delegiert an Rollen.
 *
 * KERN-IDEE: Der Gründer stellt einen signierten, SELBST-TRAGENDEN
 * Berechtigungs-Nachweis aus — „Gerät G darf in Haus S verwalten, gültig bis T".
 * Geprüft wird er auf dem EMPFÄNGER-Gerät ({@link verifyDelegationGrant}), OHNE
 * den Gründer online zu brauchen: die Aregoland-ID ist der SHA-256-Fingerabdruck
 * des Public-Keys, der Grant liefert `founder_public_key_jwk` inline mit, und
 * geprüft wird, dass dieser Schlüssel zur `founder_id` hasht, dass diese ID der
 * LOKAL bekannte Gründer des Hauses ist, und dass die Signatur darüber trägt.
 * (Die frühere Server-Prüfung ist mit 418x ausgebaut — der Server sieht keinen
 * Grant mehr, 1320.)
 *
 * WAS DER GRANT HEUTE FREISCHALTET (1320a): nur die Verwalter-Knöpfe auf dem
 * eigenen Gerät. Kein anderes Gerät und kein Server glaubt ihm. Das echte Tor
 * für Index-Änderungen ist `mayDeviceWriteIndexRecord` beim Empfänger, für die
 * Anbieter-Geheimnisse `isEligibleBridgeRequester` beim Gründer — beide fragen
 * den Grant nicht.
 *
 * ENTZUG über Ablauf (Aras-Entscheidung 418u): der Grant gilt befristet
 * (`defaultTtlDays()`) und wird automatisch erneuert, solange das Recht besteht;
 * „entziehen" = nicht mehr erneuern (wirkt mit Verzögerung bis zum Ablauf). Es
 * gibt keinen aktiven Widerruf am Server (der bräuchte sonst eine Liste). Der
 * EUDI-Bann bleibt daneben die grobe Voll-Sperre.
 *
 * ABGRENZUNG (Schritt 1 von 4): NUR die Krypto-/Verifikations-Primitive. Die
 * Verteilung über die Haus-Sync ist Schritt 2 (`space-cloud-delegation-sync.ts`),
 * die Anbindung an die Endpunkte Schritt 3, die Gründer-Oberfläche Schritt 4.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import { askHouseProofs, houseProofText } from '@/app/lib/space-cloud-index-write-signature';

// 3835cp: the canonical form, the grant's body (ttl, caps), its check and the
// usable window run in the core (`core/src/cards/cloud/house_proofs.rs`, card
// 10 10.52). The founder's device key signs here.

/**
 * Capability-Konstante. `manage` ist v1 ein Superset: deckt Löschen
 * Datei/Ordner/Version, Papierkorb leeren, Wiederherstellen, Provider-Kette,
 * Aufbewahrung/deletable-after und Markierungen/Tags. `capabilities` bleibt ein
 * Array, damit später feinere Rechte ohne Format-Bruch dazukommen können.
 */
export const CAP_MANAGE = 'manage';

/**
 * Standard-Gültigkeitsdauer eines Grants in Tagen (Aras-Vorgabe 418u): 30 —
 * lang genug, dass nicht ständig erneuert werden muss, kurz genug, dass ein
 * Entzug (nicht mehr erneuern) binnen eines Monats greift. Since 5201i the
 * number is the core's (`DEFAULT_TTL_DAYS`, `house_proofs.rs`); ask it once
 * the cards module stands.
 */
export function defaultTtlDays(): number {
  return askHouseProofs<{ defaultTtlDays: number }>({ q: 'constants' }).defaultTtlDays;
}


/**
 * Selbst-tragender, vom Gründer signierter Berechtigungs-Nachweis. Der Empfänger
 * prüft ihn mit {@link verifyDelegationGrant} (kein Schlüssel-Speicher, keine
 * Liste). `founder_public_key_jwk` ist die ECDSA-P-256-Identität des Gründers —
 * sie hasht selbst-zertifizierend zur `founder_id`.
 */
export interface DelegationGrant {
  v: 1;
  space_id: string;
  grantee_device_id: string;
  capabilities: string[];
  issued_at: number;
  expires_at: number;
  founder_id: string;
  founder_public_key_jwk: JsonWebKey;
  signature: string;
}

/**
 * Kanonischer String, über den der Gründer signiert. An EINER Stelle definiert
 * (Ausstellen und {@link verifyDelegationGrant}), damit die Signatur nie
 * auseinanderläuft.
 * `capsCsv` = Capabilities sortiert, komma-getrennt — die Reihenfolge im Array
 * darf die Signatur nicht beeinflussen.
 *
 * Format: `space-cloud-delegation|<space_id>|<grantee_device_id>|<capsCsv>|<issued_at>|<expires_at>`
 */
export function grantCanonical(
  grant: Pick<DelegationGrant, 'space_id' | 'grantee_device_id' | 'capabilities' | 'issued_at' | 'expires_at'>,
): string {
  return askHouseProofs({ q: 'grantCanonical', grant: houseProofText(grant) });
}

/**
 * Gründer-Pfad. Baut einen Grant für genau einen Empfänger (`granteeDeviceId`),
 * setzt `issued_at`/`expires_at` aus `now` + `ttlDays` und signiert den Canonical
 * mit dem Gründer-Schlüssel. Der `founderPublicKeyJwk` reist inline mit, damit der
 * Empfänger self-zertifizierend prüfen kann (kein Verzeichnis-Lookup nötig).
 */
export async function createDelegationGrant(args: {
  spaceId: string;
  granteeDeviceId: string;
  capabilities: string[];
  ttlDays?: number;
  signingKey: SigningKey;
  founderDeviceId: string;
  founderPublicKeyJwk: JsonWebKey;
  now?: number;
}): Promise<DelegationGrant> {
  if (!cardsReady()) await whenCards();
  const { spaceId, granteeDeviceId, capabilities, signingKey, founderDeviceId, founderPublicKeyJwk } = args;
  const draft = askHouseProofs<{ body: string; canonical: string }>({
    q: 'grantDraft', spaceId, grantee: granteeDeviceId, caps: capabilities,
    ttlDays: typeof args.ttlDays === 'number' ? args.ttlDays : null,
    now: typeof args.now === 'number' ? args.now : Date.now(),
  });
  const base = JSON.parse(draft.body) as Pick<DelegationGrant, 'space_id' | 'grantee_device_id' | 'capabilities' | 'issued_at' | 'expires_at'>;
  const signature = await signData(signingKey, draft.canonical);
  return {
    v: 1,
    ...base,
    founder_id: founderDeviceId,
    founder_public_key_jwk: founderPublicKeyJwk,
    signature,
  };
}

/**
 * Echtheitsprüfung (1320, S17): ein Grant zählt nur, wenn ihn der Gründer des
 * Hauses ausgestellt hat — und WER der Gründer ist, liest der Aufrufer aus dem
 * lokalen Haus (`expectedFounderId`), nicht aus dem Grant. Geprüft wird die
 * Kette: `founder_id` ist der erwartete Gründer, `founder_public_key_jwk` hasht
 * zu dieser ID (`isKeySelfCertifying`), und die Signatur über den Canonical
 * trägt unter diesem Schlüssel (alle drei Identitäts-Formate). Ein selbst
 * gebauter Grant scheitert am ersten oder zweiten Glied, ein nachträglich
 * verlängerter am dritten.
 */
export async function verifyDelegationGrant(
  grant: DelegationGrant | null | undefined,
  /**
   * The founder this device knows for the house — its id, or (3510ab) a check
   * that takes any device of the founder (`isFounderSender`): a grant issued
   * on the founder's second device carries that device's id and key.
   */
  expectedFounder: string | null | undefined | ((deviceId: string) => boolean),
): Promise<boolean> {
  if (!cardsReady()) await whenCards();
  // 5201i: a grant at all, of version 1, is the core's question (`grantShape`) — before the founder check.
  if (!grant || !expectedFounder || !askHouseProofs<boolean>({ q: 'grantShape', grant: houseProofText(grant) })) return false;
  // The expected founder is this device's knowledge (an id, or a check over
  // the founder's devices, 3510ab): asked here, the rest in the core.
  const founderFits = typeof expectedFounder === 'function'
    ? expectedFounder(grant.founder_id)
    : grant.founder_id === expectedFounder;
  return askHouseProofs<boolean>({ q: 'verifyGrant', grant: houseProofText(grant), founderFits: !!founderFits });
}

/**
 * Lokale Vorprüfung OHNE Echtheit — die prüft {@link verifyDelegationGrant}.
 * Sagt, ob ein Grant für die geplante Aktion passt: richtiges Haus, richtiges
 * eigenes Gerät, deckt die Capability ab und ist nicht abgelaufen.
 */
export function isGrantUsable(
  grant: DelegationGrant | null | undefined,
  spaceId: string,
  granteeDeviceId: string,
  requiredCap: string,
  now: number = Date.now(),
): boolean {
  return askHouseProofs<boolean>({ q: 'grantUsable', grant: houseProofText(grant), spaceId, grantee: granteeDeviceId, cap: requiredCap, now });
}
