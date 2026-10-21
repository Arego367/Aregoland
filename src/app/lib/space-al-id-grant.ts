/**
 * Aregoland — die vom Gründer beglaubigte AL-H-ID eines Hauses (Card 6.15).
 *
 * PROBLEM: Seit 1101c hat jedes Haus seine Kennung `AL-H-…`, aber sie lag nur
 * auf dem Gerät des GRÜNDERS (`Space.alId`, aus der Anker-Antwort). Ein Mitglied
 * sah sie nur bei einem Haus, das im Verzeichnis steht — dort liefert
 * `GET /spaces` sie je Treffer mit. Damit fehlte die Grundlage für den Zweck der
 * Kennung: wer ein Haus bei uns melden will, muss es benennen können.
 *
 * WARUM NICHT EINFACH MITSCHICKEN: Ein space-weites `alId` im UNSIGNIERTEN Sync
 * ließe jedes Mitglied allen anderen eine fremde Haus-Kennung unterschieben —
 * gemeldet würde dann ein Haus, das nichts getan hat. Genau deshalb blieb es in
 * 1101c liegen.
 *
 * WARUM NICHT BEIM SERVER FRAGEN: „Welche Kennung hat dieses Haus?" von jedem
 * Gerät verriete ihm, wer in welchem Haus ist (S2) — die Beziehung, die er nicht
 * haben darf. Die Kennung reist darum P2P im verschlüsselten Haus-Sync.
 *
 * VERFAHREN — kein drittes Verfahren, nur ein weiteres Artefakt auf der
 * bestehenden Kette (A13): dieselbe Konto-Schlüssel-Kette aus 834
 * (`verifyAccountKeyChain`), die im Haus schon den Rollen-Nachweis (6.76), die
 * Rechte-Matrix (6.79) und die Todesnachricht (6.87) trägt. Die Arego-ID IST der
 * SHA-256-Fingerabdruck des öffentlichen Schlüssels, `founder_id` bindet also
 * selbst-zertifizierend an einen Schlüssel: jedes Gerät prüft den Nachweis allein
 * gegen den ihm lokal bekannten Gründer — ohne Verzeichnis, ohne Server, ohne
 * dass der Gründer online ist.
 *
 * NUR DER GRÜNDER, KEIN VOLLMACHT-PFAD — wie bei der Todesnachricht (6.87) und
 * aus demselben Grund: die Kennung kommt aus der ANKER-Antwort, und den Anker
 * ruft allein der Gründer (`initSpaceSubscription`). Ein Bevollmächtigter kennt
 * die echte Kennung gar nicht; ein Nachweis von ihm könnte nur eine erfundene
 * tragen. Rollen verwalten zu dürfen heißt nicht, dem Haus einen Namen geben zu
 * dürfen.
 *
 * FAIL-CLOSED: Fehlt der Nachweis oder trägt er nicht, zeigt das Gerät KEINE
 * Kennung ({@link spaceAlIdForDisplay}) — nie einen Wert, der ungedeckt
 * mitgereist ist. Ein Haus ohne sichtbare Kennung ist der richtige Zustand,
 * solange niemand sie beglaubigt hat; eine falsche wäre schlechter als keine.
 *
 * DER ZWANGSTAUSCH MUSS DURCHKOMMEN. Landet eine AL-H-ID auf einer Sperrliste,
 * tauschen wir sie (2.1.19, 1099d) — der Gründer erfährt es in der Anker-Antwort
 * (`al_id_forced`) und unterschreibt dort neu. Damit der neue Nachweis den alten
 * sticht und ein aufgehobener alter die getauschte Nummer nicht per Replay
 * zurückholt, ist `issued_at` LWW-Anker UND Teil des Signier-Strings: „neuer
 * machen" bricht die Unterschrift, und nur der jüngere Nachweis gewinnt
 * ({@link resolveIncomingSpaceAlIdGrant}). Der Gründer stempelt zusätzlich
 * MONOTON ({@link createSpaceAlIdGrant}), damit eine zurückgestellte Uhr den
 * Tausch nicht dauerhaft aussperrt.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { normalizeAlId } from "@/app/auth/identity";
import { founderSiblingPersona } from "@/app/lib/founder-signing";
import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";

/**
 * Toleranz gegen Uhren-Versatz für Stempel aus der ZUKUNFT — wie bei der
 * Rechte-Matrix (925) und den Raum-Rechten (898). Ein signiertes `issued_at`
 * lässt sich nicht kappen (das bräche die Signatur), darum wird ein zu weit
 * vorausdatierter Nachweis VERWORFEN: sonst könnte ein Gründer mit verstellter
 * Uhr (oder ein Angreifer, der einen echten alten Nachweis eines abgelösten
 * Gründers weiterreicht) jede spätere echte Beglaubigung per LWW dauerhaft
 * überstimmen. Ein verstellt-schnelles Gerät heilt sich selbst — derselbe
 * Nachweis kommt beim nächsten Sync erneut, dann liegt er nicht mehr vorn.
 */
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * 2943 (E LOW 13): A grant was replayable forever — anybody holding an old,
 * genuinely signed grant (e.g. for an AL-H-ID that was force-swapped since)
 * could hand it to a device that never saw the newer one. An INCOMING grant
 * older than {@link SPACE_AL_ID_GRANT_MAX_AGE_MS} is therefore refused.
 * The founder re-signs once his own grant is older than
 * {@link SPACE_AL_ID_GRANT_RENEW_AFTER_MS} ({@link spaceAlIdGrantIsCurrent} says
 * "not current"), so an active house always carries a fresh one.
 *
 * Deliberately NOT applied to the grant a member already stored: that one was
 * checked when it arrived, and expiring it would make the house id vanish for
 * every member whose founder was simply not online for a while (fail-closed
 * would turn into "house loses its name"). The window closes for new arrivals.
 */
export const SPACE_AL_ID_GRANT_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
export const SPACE_AL_ID_GRANT_RENEW_AFTER_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Taugt der Wert als AL-ID? Getrimmt geprüft, getrimmt zurückgegeben.
 *
 * Ein Haus trägt immer die `AL-H-`-Form; die Personen-Form bleibt zugelassen,
 * damit die beiden Prüfungen nicht auseinanderlaufen. Die Form selbst steht
 * seit 1187f an EINER Stelle ({@link normalizeAlId} in `auth/identity.ts`) —
 * dieselbe Prüfung greift für das geteilte Kontakt-Profil.
 */
export function normalizeSpaceAlId(raw: unknown): string | null {
  return normalizeAlId(raw);
}

/**
 * Vom GRÜNDER unterschriebene Aussage „Haus S trägt die Kennung AL-H-…".
 * Selbst-tragend: jeder Empfänger prüft sie eigenständig gegen den ihm lokal
 * bekannten `founderId`.
 */
export interface SpaceAlIdGrant {
  v: 1;
  space_id: string;
  /** Die Kennung, die der Nachweis deckt (Form: {@link AL_ID_SHAPE}). */
  al_id: string;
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
 * Kanonischer Signier-String. Eigenes Präfix (`space-al-id`) — verschieden von
 * allen anderen Nachweisen derselben Kette (`space-role-grant`,
 * `space-founder-transfer`, `space-role-delegation`, `space-role-matrix`,
 * `space-room-rights`, `space-death`), damit keine echte Unterschrift aus einem
 * anderen Verfahren als Kennungs-Nachweis umgedeutet werden kann
 * (Cross-Protocol-Schutz). Die Kennung steht als LETZTES Feld, alle davor haben
 * ein festes Format (IDs, Zahl) — es gibt also keine verschiebbare Feld-Grenze.
 */
export function spaceAlIdCanonical(
  g: Pick<SpaceAlIdGrant, "space_id" | "founder_id" | "issued_at" | "al_id">,
): string {
  return `space-al-id|${g.space_id}|${g.founder_id}|${g.issued_at}|${g.al_id}`;
}

/**
 * Gründer-Pfad: „Haus S trägt die Kennung AL-H-…" unterschreiben.
 *
 * `previousIssuedAt` ist der Stempel des Nachweises, den dieser ablösen soll.
 * Der neue Stempel liegt IMMER darüber (monoton) — sonst könnte eine
 * zurückgestellte Uhr des Gründers die Beglaubigung eines Zwangstauschs
 * dauerhaft aussperren: der neue Nachweis verlöre den LWW-Vergleich gegen den
 * alten, und die getauschte Nummer käme nie bei den Mitgliedern an.
 *
 * `allowTouch` bleibt standardmäßig aus: das Beglaubigen läuft still im
 * Hintergrund, ein Fingerabdruck-Dialog ohne Anlass wäre dort falsch. Fehlt das
 * Konto-Zertifikat noch, liefert die Funktion `null` und der nächste Lauf
 * versucht es erneut.
 */
export async function createSpaceAlIdGrant(args: {
  spaceId: string;
  alId: string;
  founderId: string;
  previousIssuedAt?: number;
  issuedAt?: number;
  allowTouch?: boolean;
}): Promise<SpaceAlIdGrant | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.founderId) return null;
  // Es gibt nur den Gründer-Pfad — bin ich es nicht, entstünde ein Nachweis, den
  // ohnehin jeder Empfänger verwirft (fail-closed statt wertlosem Papier).
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (identity.deviceId !== args.founderId && !viaSibling) return null;
  const al_id = normalizeSpaceAlId(args.alId);
  if (!al_id) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const now = typeof args.issuedAt === "number" ? args.issuedAt : Date.now();
  const prev = typeof args.previousIssuedAt === "number" && Number.isFinite(args.previousIssuedAt)
    ? args.previousIssuedAt
    : 0;
  const issued_at = Math.max(now, prev + 1);
  const base = { space_id: args.spaceId, al_id, issued_at, founder_id: args.founderId };
  const account_signature = await signWithAccountKey(spaceAlIdCanonical(base), identity.deviceId);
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
 * Eine Kennung ist unveränderlich, ein Tausch ist ein NEUERER Nachweis (LWW
 * über `issued_at`). 2943: ein EINGEHENDER Nachweis hat dennoch ein Höchstalter
 * ({@link SPACE_AL_ID_GRANT_MAX_AGE_MS}) — gegen das Weiterreichen alter Nachweise.
 */
export async function verifySpaceAlIdGrant(
  grant: SpaceAlIdGrant | null | undefined,
  expected: { spaceId: string; founderId: string | undefined; now?: number },
): Promise<boolean> {
  const g = grant;
  if (!g || g.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (g.founder_id !== expected.founderId) return false;
  if (normalizeSpaceAlId(g.al_id) !== g.al_id) return false;
  if (typeof g.issued_at !== "number" || !Number.isFinite(g.issued_at)) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (g.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  // 2943 (E LOW 13): too old to be accepted fresh — see SPACE_AL_ID_GRANT_MAX_AGE_MS.
  if (now - g.issued_at > SPACE_AL_ID_GRANT_MAX_AGE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: spaceAlIdCanonical(g),
    accountSignature: g.account_signature,
  });
}

/**
 * Passt der gespeicherte Nachweis noch zu Haus, Gründer und Kennung? Reine
 * Zeichenketten-Prüfung, KEINE Krypto — billig genug, um bei jeder
 * Haus-Änderung zu laufen (die eigene Unterschrift muss man sich nicht
 * beweisen; eingehende prüft der Empfangs-Pfad).
 *
 * `false` heißt für den Gründer „neu unterschreiben": kein Nachweis
 * (Bestands-Haus), Nachweis vom alten Gründer (nach Übergabe/Nachfolge) oder
 * die Kennung wurde getauscht.
 */
export function spaceAlIdGrantIsCurrent(
  space: { id?: string; founderId?: string; alId?: string | null; alIdGrant?: SpaceAlIdGrant },
  now: number = Date.now(),
): boolean {
  const g = space?.alIdGrant;
  if (!g || g.v !== 1) return false;
  if (!space.id || g.space_id !== space.id) return false;
  if (!space.founderId || g.founder_id !== space.founderId) return false;
  // 2943 (E LOW 13): past the renew age the founder signs anew, so receivers
  // never have to accept a grant near SPACE_AL_ID_GRANT_MAX_AGE_MS.
  if (typeof g.issued_at !== "number" || now - g.issued_at > SPACE_AL_ID_GRANT_RENEW_AFTER_MS) return false;
  const alId = normalizeSpaceAlId(space.alId);
  return !!alId && g.al_id === alId;
}

/**
 * DIE EINE STELLE, an der eine Haus-Kennung zur Anzeige kommt — fail-closed.
 *
 *  - Auf dem GRÜNDER-Gerät gilt `space.alId`: die Kennung stammt aus seiner
 *    eigenen, signierten Anker-Antwort und ist damit belegt. Er sieht sie also
 *    auch in dem Moment, in dem er sie gerade erst geholt und noch nicht
 *    beglaubigt hat.
 *  - Auf jedem ANDEREN Gerät gilt allein der Nachweis. `space.alId` wird dort
 *    bewusst NICHT gelesen: es gibt keinen Weg, auf dem ein Mitglied zu einem
 *    belegten Wert käme, ein vorgefundener wäre also entweder Rest oder
 *    untergeschoben.
 *
 * Der eingehende Nachweis ist beim Speichern kryptografisch geprüft worden
 * ({@link resolveIncomingSpaceAlIdGrant}); hier läuft nur noch die billige
 * Form-Prüfung — wie beim Nachweis der Rechte-Matrix (`roleMatrixIsCurrent`).
 */
export function spaceAlIdForDisplay(
  space: { id?: string; founderId?: string; alId?: string | null; alIdGrant?: SpaceAlIdGrant } | null | undefined,
  myDeviceId: string | undefined,
): string | null {
  if (!space) return null;
  if (myDeviceId && space.founderId === myDeviceId) {
    // Fällt sein eigener Wert einmal aus (frisch aufgesetztes Gerät, das den
    // Anker noch nicht gerufen hat), zählt sein eigener Nachweis unten weiter —
    // der ist ja seine eigene Unterschrift.
    const own = normalizeSpaceAlId(space.alId);
    if (own) return own;
  }
  const g = space.alIdGrant;
  if (!g || g.v !== 1) return null;
  if (!space.id || g.space_id !== space.id) return null;
  if (!space.founderId || g.founder_id !== space.founderId) return null;
  return normalizeSpaceAlId(g.al_id);
}

/**
 * EMPFANGS-GATE: Welcher Kennungs-Nachweis gilt nach diesem Sync?
 *
 *  1. Eingehender Nachweis gültig UND echt neuer als der lokale (bzw. lokal gibt
 *     es keinen brauchbaren) → der EINGEHENDE gilt.
 *  2. Sonst bleibt der LOKALE stehen — und auch der nur, wenn er noch zum
 *     aufgelösten Gründer gehört. Nach einer Gründer-Übergabe fällt der alte
 *     Nachweis damit weg und die Kennung verschwindet, bis der neue Gründer sie
 *     beglaubigt; das ist der fail-closed-Fall, kein Fehler.
 *
 * `>` statt `>=` beim Stempel-Vergleich: ein Nachweis mit demselben `issued_at`
 * kann nichts Neues sagen, und ein Replay soll den lokalen Stand nicht anrühren.
 */
export async function resolveIncomingSpaceAlIdGrant(args: {
  spaceId: string;
  /** Der bereits AUFGELÖSTE (berechtigte) Gründer — nie der roh eingehende. */
  founderId: string | undefined;
  localGrant: SpaceAlIdGrant | undefined;
  incomingGrant: SpaceAlIdGrant | undefined;
  now?: number;
}): Promise<{ alIdGrant?: SpaceAlIdGrant; via: "incoming" | "local" }> {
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
    && normalizeSpaceAlId(local.al_id) === local.al_id;
  const keepLocal = (): { alIdGrant?: SpaceAlIdGrant; via: "local" } =>
    localFits ? { alIdGrant: local, via: "local" } : { via: "local" };

  const incoming = args.incomingGrant;
  if (!incoming || typeof incoming.issued_at !== "number") return keepLocal();
  // Billige Vorprüfung: ein Nachweis, der nicht neuer ist als unser eigener
  // brauchbarer, kann ohnehin nichts ändern — dann sparen wir die Krypto.
  if (localFits && incoming.issued_at <= (local as SpaceAlIdGrant).issued_at) return keepLocal();
  const ok = await verifySpaceAlIdGrant(incoming, {
    spaceId: args.spaceId,
    founderId: args.founderId,
    now,
  });
  if (!ok) return keepLocal();
  // 3510ce: a record signed with a retired account key is not taken anew —
  // the removed device still holds that key (founder-record-currency.ts).
  if (await signedWithRetiredKey(incoming)) return keepLocal();
  return { alIdGrant: incoming, via: "incoming" };
}
