/**
 * Aregoland — die vom Gründer beglaubigte FSK-Stufen-Menge eines Hauses (Card 6.49).
 *
 * PROBLEM: Die Stufe eines Hauses reiste im Voll-Sync als blankes Feld (`fsk`,
 * seit 1140 zusätzlich die Menge `fskLevels`) und wurde beim Empfänger roh
 * übernommen — `fsk: msg.fsk ?? existing[idx]?.fsk ?? 18`. Zwei Dinge fehlten:
 *
 *  - **Wert-Check.** Der Konto-Pfad nimmt nur die Positiv-Liste `[0,6,12,16,18]`
 *    (`App.tsx`); der Haus-Pfad nahm, was kam — auch eine Zeichenkette oder ein
 *    Objekt, das dann in der Haus-Einstellung gerendert wurde.
 *  - **Autorität.** Rollen (863), Rechte-Matrix (925) und Kennung (1107) haben an
 *    genau dieser Stelle eigene Gates; für die Stufe entschied allein das
 *    Versions-LWW. Jedes Mitglied konnte also allen anderen eine beliebige Stufe
 *    unterschieben. Eine Stufe ist eine Kinderschutz-Angabe (R1) und darf nicht
 *    schwächer stehen als die Rechte-Matrix.
 *
 * WER DARF SIE SETZEN: nur der GRÜNDER — kein Vollmacht-Pfad, wie bei der
 * Kennung (1107) und der Todesnachricht (6.87), und aus demselben Grund: die
 * Stufe kommt vom SERVER (Hand-Freigabe bzw. die Stufe des Gründers bei der
 * Gründung), und die Server-Antworten, die sie tragen, holt allein der Gründer
 * (`initSpaceSubscription`, `fetchFskStatus`, `registerPublicSpace`). Ein
 * Bevollmächtigter kennt die echte Stufe gar nicht; ein Nachweis von ihm könnte
 * nur eine erfundene tragen. Rollen verwalten zu dürfen heißt nicht, das Haus
 * für Kinder öffnen zu dürfen.
 *
 * VERFAHREN — kein neues, nur ein weiteres Artefakt auf der bestehenden
 * Konto-Schlüssel-Kette aus 834 (`verifyAccountKeyChain`, A13), die im Haus schon
 * den Rollen-Nachweis (6.76), die Rechte-Matrix (6.79), die Kennung (6.15) und
 * die Todesnachricht (6.87) trägt. Die Arego-ID IST der SHA-256-Fingerabdruck des
 * öffentlichen Schlüssels: jedes Gerät prüft den Nachweis allein gegen den ihm
 * lokal bekannten Gründer — ohne Server, ohne dass der Gründer online ist. Genau
 * das ist der Grund für die Unterschrift statt eines „nur vom Gründer
 * annehmen"-Gates: ein Voll-Sync kommt von JEDEM Mitglied (auch legitim — wer
 * einen neuen Beitritt versorgt, ist selten der Gründer), der Empfänger kann den
 * Absender also nicht als Autorität nehmen. Der Nachweis reist durch jede Hand.
 *
 * FAIL-CLOSED: Ohne gültigen Nachweis bleibt der LOKALE Stand stehen
 * (Bestandsschutz — ein stilles Zurücksetzen wäre selbst ein Hebel), und ein Haus,
 * das dieses Gerät noch gar nicht kennt, startet auf der strengsten Stufe 18. Ein
 * Mitglied wird davon nicht ausgesperrt: die Stufe eines Hauses filtert nur
 * Nicht-Mitglieder (`passesFsk` in SpacesScreen), und die echte Durchsetzung
 * steht ohnehin am Server (die ans Verzeichnis gemeldete Stufe hebt er auf den
 * per Hand geprüften Boden an).
 */

import type { SpaceFskLevel } from "@/app/auth/fsk";
import { ownRecord, roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

// 4016g: the decisions below run on the core (`core/src/cards/house/space_fsk.rs`,
// card 6 6.141 part 9g) — the signer, the certificate, the signature and the
// retired-key book are asked of the web (`roleRules`); card 2's chain is the core's.

/**
 * Toleranz gegen Uhren-Versatz für Stempel aus der ZUKUNFT — wörtlich wie beim
 * Kennungs-Nachweis (1107), der Rechte-Matrix (925) und den Raum-Rechten (898).
 * Ein signiertes `issued_at` lässt sich nicht kappen (das bräche die Signatur),
 * darum wird ein zu weit vorausdatierter Nachweis VERWORFEN: sonst könnte ein
 * Gründer mit verstellter Uhr jede spätere echte Beglaubigung per LWW dauerhaft
 * überstimmen.
 */
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Vom GRÜNDER unterschriebene Aussage „Haus S trägt die Stufen-Menge {…}".
 * Selbst-tragend: jeder Empfänger prüft sie eigenständig gegen den ihm lokal
 * bekannten `founderId`.
 */
export interface SpaceFskGrant {
  v: 1;
  space_id: string;
  /** Die freigegebene MENGE (1140) in kanonischer Form: aufsteigend, doppelfrei. */
  levels: SpaceFskLevel[];
  /** Ausstell-Zeitpunkt (ms) — LWW-Anker UND Teil der Signatur. */
  issued_at: number;
  /** Der Gründer, der beglaubigt hat — der Autoritäts-Anker der Prüfung. */
  founder_id: string;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

/**
 * Kanonische Form einer Stufen-Menge: nur die gültigen Stufen `[0,6,12,16,18]`,
 * aufsteigend und doppelfrei. `null`, wenn nichts Gültiges übrig bleibt.
 *
 * Das IST der Wert-Check: was hier durchfällt, wird nie gespeichert und nie
 * gerendert. `normalizeFskLevels` nimmt auch eine einzelne Zahl (die Alt-Form
 * „ab v aufwärts"), gibt aber immer die Menge zurück.
 */
export function canonicalFskLevels(value: unknown): SpaceFskLevel[] | null {
  return houseRoles("canonicalFskLevels", { value: T(value) });
}

/**
 * Kanonischer Signier-String. Eigenes Präfix (`space-fsk`) — verschieden von
 * allen anderen Nachweisen derselben Kette (`space-role-grant`,
 * `space-founder-transfer`, `space-role-delegation`, `space-role-matrix`,
 * `space-room-rights`, `space-al-id`, `space-death`), damit keine echte
 * Unterschrift aus einem anderen Verfahren als Stufen-Nachweis umgedeutet werden
 * kann (Cross-Protocol-Schutz). Die Menge steht als LETZTES Feld, alle davor
 * haben ein festes Format (IDs, Zahl) — es gibt also keine verschiebbare
 * Feld-Grenze.
 */
export function spaceFskCanonical(
  g: Pick<SpaceFskGrant, "space_id" | "founder_id" | "issued_at" | "levels">,
): string {
  return houseRoles("spaceFskCanonical", { g: T(g) });
}

/**
 * Die Menge, die ein Haus-Stand lokal trägt — dieselbe Ableitung wie
 * `spaceFskLevels` in `spaces-domain.ts`, hier nachgebaut statt importiert:
 * `spaces-domain` zieht den Typ dieses Moduls, ein Wert-Import zurück wäre ein
 * Zyklus. Fehlt die Menge, gilt die nach oben geschlossene Menge zu `fsk`.
 *
 * Der Unterschied zu `spaceFskLevels`: ein UNBRAUCHBARER lokaler Wert fällt hier
 * auf die strengste Stufe statt auf die leere Menge. Ein Gerät, auf dem noch ein
 * solcher Rest liegt (aus der Zeit, in der der Sync ihn roh übernahm), könnte
 * sonst nie wieder beglaubigt werden — eine leere Menge unterschreibt niemand.
 * Darum ist diese Ableitung auch die, mit der der Gründer signiert.
 */
export function grantableFskLevels(space: { fsk?: unknown; fskLevels?: unknown }): SpaceFskLevel[] {
  return houseRoles("grantableFskLevels", { space: T(space) });
}

/**
 * Gründer-Pfad: „Haus S trägt die Stufen-Menge {…}" unterschreiben.
 *
 * `previousIssuedAt` ist der Stempel des Nachweises, den dieser ablösen soll.
 * Der neue Stempel liegt IMMER darüber (monoton) — sonst könnte eine
 * zurückgestellte Uhr des Gründers eine frische Freigabe dauerhaft aussperren:
 * der neue Nachweis verlöre den LWW-Vergleich gegen den alten, und die
 * freigegebene Stufe käme nie bei den Mitgliedern an.
 *
 * `allowTouch` bleibt standardmäßig aus: das Beglaubigen läuft still im
 * Hintergrund, ein Fingerabdruck-Dialog ohne Anlass wäre dort falsch. Fehlt das
 * Konto-Zertifikat noch, liefert die Funktion `null` und der nächste Lauf
 * versucht es erneut.
 */
export async function createSpaceFskGrant(args: {
  spaceId: string;
  levels: unknown;
  founderId: string;
  previousIssuedAt?: number;
  issuedAt?: number;
  allowTouch?: boolean;
}): Promise<SpaceFskGrant | null> {
  return houseRolesAsync("createSpaceFskGrant", { args: T(args) }, roleRules);
}

/**
 * Empfänger-Prüfung gegen das ERWARTETE Haus und den lokal vertrauten Gründer.
 * `expected.founderId` ist immer der Gründer aus dem eigenen Haus-Stand — nie
 * einer, der mit dem Nachweis mitreist. Ein leerer/fehlender erwarteter Gründer
 * lässt die Prüfung fail-closed durchfallen (wir kennen das Haus nicht).
 *
 * Die Menge muss schon KANONISCH ankommen (`[0,6,12,16,18]`, aufsteigend,
 * doppelfrei) — sonst wäre der signierte String nicht eindeutig, und vor allem
 * landete ein nicht normalisierter Wert im Speicher und in der Anzeige.
 *
 * Kein Ablauf: eine Stufe gilt, bis eine neuere sie ablöst (LWW über
 * `issued_at`). Das Altern einer Hand-Freigabe entscheidet der Server über sein
 * Lebenszeichen, nicht dieses Gerät.
 */
export async function verifySpaceFskGrant(
  grant: SpaceFskGrant | null | undefined,
  expected: { spaceId: string; founderId: string | undefined; now?: number },
): Promise<boolean> {
  return houseRolesAsync("verifySpaceFskGrant", { grant: T(grant), expected: T(expected) }, roleRules);
}

/**
 * Passt der gespeicherte Nachweis noch zu Haus, Gründer und Stufen-Menge? Reine
 * Zeichenketten-Prüfung, KEINE Krypto — billig genug, um bei jeder
 * Haus-Änderung zu laufen (die eigene Unterschrift muss man sich nicht
 * beweisen; eingehende prüft der Empfangs-Pfad).
 *
 * `false` heißt für den Gründer „neu unterschreiben": kein Nachweis
 * (Bestands-Haus), Nachweis vom alten Gründer (nach Übergabe/Nachfolge) oder der
 * Server hat eine andere Stufe geliefert (Freigabe erteilt, verschärft, entzogen).
 */
export function spaceFskGrantIsCurrent(
  space: { id?: string; founderId?: string; fsk?: unknown; fskLevels?: unknown; fskGrant?: SpaceFskGrant },
): boolean {
  return houseRoles("spaceFskGrantIsCurrent", { space: T(space) });
}

/**
 * EMPFANGS-GATE: Welcher Stufen-Nachweis gilt nach diesem Sync?
 *
 *  1. Eingehender Nachweis gültig UND echt neuer als der lokale (bzw. lokal gibt
 *     es keinen brauchbaren) → der EINGEHENDE gilt, seine Menge wird gespeichert.
 *  2. Sonst bleibt der LOKALE stehen — und auch der nur, wenn er noch zum
 *     aufgelösten Gründer gehört. Nach einer Gründer-Übergabe fällt der alte
 *     Nachweis weg; die zuletzt bekannte Stufe bleibt trotzdem stehen
 *     (Bestandsschutz, siehe Modul-Kopf), bis der neue Gründer beglaubigt.
 *
 * `>` statt `>=` beim Stempel-Vergleich: ein Nachweis mit demselben `issued_at`
 * kann nichts Neues sagen, und ein Replay soll den lokalen Stand nicht anrühren.
 */
export async function resolveIncomingSpaceFskGrant(args: {
  spaceId: string;
  /** Der bereits AUFGELÖSTE (berechtigte) Gründer — nie der roh eingehende. */
  founderId: string | undefined;
  localGrant: SpaceFskGrant | undefined;
  incomingGrant: SpaceFskGrant | undefined;
  now?: number;
}): Promise<{ fskGrant?: SpaceFskGrant; via: "incoming" | "local" }> {
  const out = await houseRolesAsync<{ fskGrant?: SpaceFskGrant; via: "incoming" | "local" }>("resolveIncomingSpaceFskGrant", { args: T(args) }, roleRules);
  if (out.fskGrant) out.fskGrant = ownRecord(out.fskGrant, [args.localGrant, args.incomingGrant]);
  return out;
}
