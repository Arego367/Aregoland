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

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import { FSK_LEVELS, fskLevelsFromFloor, normalizeFskLevels, type FskLevel } from "@/app/auth/fsk";
import { founderSiblingPersona } from "@/app/lib/founder-signing";
import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";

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
  levels: FskLevel[];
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
export function canonicalFskLevels(value: unknown): FskLevel[] | null {
  if (Array.isArray(value) && value.length > FSK_LEVELS.length) return null;
  return normalizeFskLevels(value);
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
  return `space-fsk|${g.space_id}|${g.founder_id}|${g.issued_at}|${g.levels.join(",")}`;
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
export function grantableFskLevels(space: { fsk?: unknown; fskLevels?: unknown }): FskLevel[] {
  // `canonicalFskLevels` nimmt auch die Alt-Form (Einzelwert) und macht daraus
  // die geschlossene Menge — der zweite Zweig deckt also `fsk` ohne `fskLevels`
  // ab. Ist beides unbrauchbar, gilt die strengste Stufe.
  return canonicalFskLevels(space?.fskLevels)
    ?? canonicalFskLevels(space?.fsk)
    ?? fskLevelsFromFloor(18);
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.founderId) return null;
  // Es gibt nur den Gründer-Pfad — bin ich es nicht, entstünde ein Nachweis, den
  // ohnehin jeder Empfänger verwirft (fail-closed statt wertlosem Papier).
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (identity.deviceId !== args.founderId && !viaSibling) return null;
  const levels = canonicalFskLevels(args.levels);
  if (!levels) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const now = typeof args.issuedAt === "number" ? args.issuedAt : Date.now();
  const prev = typeof args.previousIssuedAt === "number" && Number.isFinite(args.previousIssuedAt)
    ? args.previousIssuedAt
    : 0;
  const issued_at = Math.max(now, prev + 1);
  const base = { space_id: args.spaceId, levels, issued_at, founder_id: args.founderId };
  const account_signature = await signWithAccountKey(spaceFskCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
  };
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
  const g = grant;
  if (!g || g.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (g.founder_id !== expected.founderId) return false;
  const levels = canonicalFskLevels(g.levels);
  if (!levels || !Array.isArray(g.levels) || levels.join(",") !== g.levels.join(",")) return false;
  if (typeof g.issued_at !== "number" || !Number.isFinite(g.issued_at)) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (g.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: spaceFskCanonical(g),
    accountSignature: g.account_signature,
  });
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
  const g = space?.fskGrant;
  if (!g || g.v !== 1) return false;
  if (!space.id || g.space_id !== space.id) return false;
  if (!space.founderId || g.founder_id !== space.founderId) return false;
  const signed = canonicalFskLevels(g.levels);
  if (!signed) return false;
  return signed.join(",") === grantableFskLevels(space).join(",");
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
  const now = typeof args.now === "number" ? args.now : Date.now();
  const local = args.localGrant;
  // Der lokale Nachweis wird nicht neu durchgerechnet (er war beim Speichern
  // geprüft), aber er muss zum jetzt gültigen Gründer gehören.
  const localFits = !!local
    && local.v === 1
    && local.space_id === args.spaceId
    && !!args.founderId
    && local.founder_id === args.founderId
    && typeof local.issued_at === "number"
    && Number.isFinite(local.issued_at)
    && !!canonicalFskLevels(local.levels);
  const keepLocal = (): { fskGrant?: SpaceFskGrant; via: "local" } =>
    localFits ? { fskGrant: local, via: "local" } : { via: "local" };

  const incoming = args.incomingGrant;
  if (!incoming || typeof incoming.issued_at !== "number") return keepLocal();
  // Billige Vorprüfung: ein Nachweis, der nicht neuer ist als unser eigener
  // brauchbarer, kann ohnehin nichts ändern — dann sparen wir die Krypto.
  if (localFits && incoming.issued_at <= (local as SpaceFskGrant).issued_at) return keepLocal();
  // 2945: Auch ein lokaler Nachweis, der nicht mehr „passt" (vom abgelösten
  // Gründer, nach einer Übergabe), bleibt die UNTERGRENZE der Zeit. Sonst
  // verdrängte ein überholter Nachweis den Stand — etwa einer, den der neue
  // Gründer schon als einfaches Mitglied auf sich selbst ausgestellt hatte:
  // `founder_id` passt nach der Übergabe, die Unterschrift auch. Ein echter
  // Nachweis des neuen Gründers entsteht erst nach der Übergabe, ist also
  // jünger als alles, was der alte je unterschrieben hat.
  const floor = local && local.space_id === args.spaceId
    && typeof local.issued_at === "number" && Number.isFinite(local.issued_at)
    ? local.issued_at
    : null;
  if (floor !== null && incoming.issued_at <= floor) return keepLocal();
  const ok = await verifySpaceFskGrant(incoming, {
    spaceId: args.spaceId,
    founderId: args.founderId,
    now,
  });
  if (!ok) return keepLocal();
  // 3510ce: a record signed with a retired account key is not taken anew —
  // the removed device still holds that key (founder-record-currency.ts).
  if (await signedWithRetiredKey(incoming)) return keepLocal();
  return { fskGrant: incoming, via: "incoming" };
}
