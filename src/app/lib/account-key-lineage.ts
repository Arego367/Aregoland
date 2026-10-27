/**
 * Konto-Schlüssel-Nachfolge (1843) — der Wechsel des Konto-Schlüsselpaars.
 *
 * PROBLEM (gemessen 1843b). Der Konto-Schlüssel ({@link account-key}) liegt auf
 * JEDEM Gerät eines Kontos, der private Teil eingeschlossen. Ein entferntes
 * Gerät behält ihn. Jede Kette, die fragt „gehört das zum Konto?", besteht es
 * damit weiter: es stellt einen JETZT datierten Haus-Geräte-Beweis aus, der es
 * wieder aufführt, und eine Kontakt-Geräte-Liste, in der es wieder steht. Eine
 * Alters-Regel hilft dagegen nicht — wer den Schlüssel hält, datiert neu.
 *
 * FORM. Beim Entfernen erzeugt das entfernende Gerät einen NEUEN Konto-Schlüssel,
 * und beide Schlüssel unterschreiben dieselbe Aussage „K1 → K2":
 *   • K1 unterschreibt: der alte Schlüssel gibt ab. Das kann nur, wer K1 hält.
 *   • K2 unterschreibt: der neue nimmt an. Ohne diese Hälfte könnte jeder mit K1
 *     einen FREMDEN öffentlichen Schlüssel zum Nachfolger erklären — eine
 *     Unterschrift über einen öffentlichen Wert beweist nichts
 *     (`4 People Module.md`, „Der Schnelltest für diese ganze Klasse").
 * Wer eine solche Aussage gesehen hat, führt K1 als ABGELÖST: keine
 * Geräte-Liste, kein Haus-Geräte-Beweis und kein Beleg unter K1 zählt mehr —
 * unabhängig davon, welches Datum darin steht. Genau darum hilft das Neu-Datieren
 * nicht mehr: die Regel fragt keine Zeit.
 *
 * DIE GABELUNG. Alles, was K1 allein beglaubigt, kann das entfernte Gerät auch.
 * Es kann darum selbst „K1 → K3" ausstellen. Ob das zählt, hängt daran, woran
 * der Prüfende verankert ist:
 *   • An einem GERÄT (Haus-Beweis, Gruppen-Beleg): K3 nützt nichts — das
 *     verankerte Gerät müsste K3 mit SEINEM Geräte-Schlüssel beglaubigt haben,
 *     und den hält das entfernte Gerät nicht. Dort reicht „K1 ist abgelöst".
 *   • An einem SCHLÜSSEL (Kontakt-Bindung, Gründer-Anker einer gebundenen
 *     Gruppe): dort sind echter Wechsel und Gegen-Wechsel nicht zu
 *     unterscheiden. Hat ein Schlüssel zwei verschiedene Nachfolger, gilt KEINER
 *     ({@link judgeAccountKeyAgainstPin} → `ambiguous`). Das entfernte Gerät kann
 *     diesen Zustand erzwingen, aber nicht über ihn zurückkommen (**P16**,
 *     **S10**).
 *
 * ZUSAMMENLAUFEN („ältester gewinnt", {@link account-key}) schreibt dieselbe
 * Aussage mit `kind: "merge"`. So folgt ein Kontakt, der am unterlegenen
 * Schlüssel hängt, dem siegreichen, und der unterlegene gilt als abgelöst.
 *
 * WAS HIER LIEGT — und warum es diesmal ein SCHLUSS ist (1843s). Zuerst lagen
 * hier die Aussagen selbst, in EINEM Topf mit Deckel, und der älteste Beleg
 * flog bei Überlauf heraus. Wer den alten Schlüssel hielt, erzeugte sich 260
 * eigene Aussagen und schob damit die echte Ablösung hinaus (gemessen 1843s):
 * ein Deckel, den ein Fremder bedient, ist ein Schalter. Seitdem gilt:
 *  • **Nach Herkunft getrennt.** Jede Aussage wird unter der BELEGTEN Herkunft
 *    abgelegt, über die sie kam — die Leitung, der Haus-Absender, das Gerät,
 *    das einen Beleg unterschrieben hat. Jede Herkunft hat ihren eigenen
 *    kleinen Teil ({@link EDGES_PER_ORIGIN}); wer flutet, verdrängt nur, was er
 *    selbst geliefert hat. Über ein Konto, mit dem er nichts zu tun hat, kann er
 *    nichts vergessen machen.
 *  • **Abgelegt wird der Schluss „K1 hat einen Nachfolger K2", nicht die
 *    Aussage.** Die Regel aus `4 People Module.md` 4.106 („Beleg, nicht
 *    Schluss") richtet sich gegen einen Schluss, der eine TÜR ÖFFNET — wer den
 *    Speicher-Schlüssel beschreibt, soll sich keine Berechtigung hinschreiben
 *    können. Dieser Schluss öffnet nichts: ein abgelegter Nachfolger macht einen
 *    Schlüssel nur ABGELÖST oder eine Nachfolge MEHRDEUTIG, beides schließt.
 *    Was öffnet — einem Nachfolger folgen ({@link judgeAccountKeyAgainstPin},
 *    `successor`) —, verlangt weiter die nachgerechneten Aussagen selbst: die,
 *    die mit der geprüften Aussage mitreisen, oder die, die in dieser Sitzung
 *    nachgerechnet wurden. Hinschreiben kann man sich damit nur ein Nein.
 *  • **Was nicht gehalten werden kann, fällt in den sicheren Zustand.** Ist der
 *    Nachfolger nicht (mehr) nachweisbar, heißt das `unproven`, nie
 *    „nicht abgelöst".
 */

import { signData } from "@/app/auth/crypto";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3906ae: the graph, its store and its verdicts live in the core's account
// card (part `lineage`, start module, `core/src/cards/account/lineage.rs`);
// here stay making a succession (both private halves sign), the page's
// event and the key's declaration, where the doors read it.

export type AccountKeySuccessionKind = "rotate" | "merge";

/** „Der Schlüssel `prev` ist abgelöst, sein Nachfolger ist `next`." */
export interface AccountKeySuccession {
  v: 1;
  /** `rotate` beim Entfernen, `merge` beim Zusammenlaufen zweier Schlüssel. */
  kind: AccountKeySuccessionKind;
  /** Öffentlicher Teil des abgelösten Schlüssels. */
  prev: JsonWebKey;
  /** Öffentlicher Teil des Nachfolgers. */
  next: JsonWebKey;
  /** Ausstell-Zeitpunkt (ISO). Nur Auskunft — keine Regel hier liest ihn. */
  at: string;
  /** Unterschrift von `prev` über die kanonische Form. */
  prevSig: string;
  /** Unterschrift von `next` über dieselbe Form. */
  nextSig: string;
}

/**
 * So viele Aussagen reisen höchstens an EINER Nachricht mit — die jüngsten. Ein
 * Konto sammelt eine je Entfernen; mehr als eine Handvoll ist im Alltag nicht zu
 * erwarten, und der Deckel hält eine einzelne Nachricht klein.
 */
export const MAX_CARRIED_SUCCESSIONS = 16;

/**
 * So viele Nachfolge-Schlüsse hält EINE Herkunft. Ein ehrliches Gerät bringt
 * seine eigene Kette mit ({@link MAX_CARRIED_SUCCESSIONS}); das Doppelte lässt
 * Luft. Ist der Teil voll, weicht nur ein Schluss, dessen Ablösung anderswo
 * gehalten wird — sonst wird der neue nicht abgelegt. Eine Herkunft, die mehr
 * liefert, sperrt damit nur ihren eigenen Teil.
 */
export const EDGES_PER_ORIGIN = 32;

/**
 * So viele Herkünfte werden auf der Platte gehalten. Jede ist ein Gerät, das
 * mit diesem hier eine Beziehung hat (Kontakt, Haus-Mitglied, Gruppe) UND
 * schon einmal eine Nachfolge geliefert hat — im Alltag eine Handvoll. Eine
 * NEUE Herkunft über dem Deckel wird nur für diese Sitzung gehalten, nie wird
 * eine vorhandene verdrängt: sonst wäre der Deckel wieder ein Schalter.
 */
export const MAX_ORIGINS = 1024;

localKey("aregoland_account_key_lineage", {
  stays: "device",
  why: "Welche Konto-Schlüssel dieses Gerät als abgelöst gesehen hat, samt den Unterschriften, die das belegen.",
});

/** Feuert, sobald eine neue Ablösung bekannt ist — gemerkte Urteile gelten dann nicht mehr. */
export const ACCOUNT_KEY_LINEAGE_CHANGED_EVENT = "aregoland-account-key-lineage-changed";

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { lineage: question });
}

function act<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { lineage: action });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

function publicOnly(jwk: JsonWebKey): JsonWebKey {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

export function wellFormedSuccession(r: unknown): r is AccountKeySuccession {
  return ask<boolean>({ q: "wellFormed", r: wire(r) });
}

/**
 * Eine Nachfolge-Aussage ausstellen. Beide privaten Teile müssen vorliegen —
 * und das ist der ganze Punkt: der alte, weil nur er abgeben kann, der neue,
 * weil nur er annehmen kann. Null, wenn eine Unterschrift scheitert oder die
 * Gegenprobe nicht aufgeht.
 */
export async function createAccountKeySuccession(
  kind: AccountKeySuccessionKind,
  prev: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey },
  next: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey },
  at: string = new Date().toISOString(),
): Promise<AccountKeySuccession | null> {
  const base = { kind, prev: publicOnly(prev.publicKeyJwk), next: publicOnly(next.publicKeyJwk), at };
  if (JSON.stringify(base.prev) === JSON.stringify(base.next)) return null;
  try {
    const canon = ask<string>({ q: "canonical", kind: wire(base.kind), prev: wire(base.prev), next: wire(base.next), at: wire(base.at) });
    const prevSig = await signData({ keyType: "jwk", privateKeyJwk: prev.privateKeyJwk }, canon);
    const nextSig = await signData({ keyType: "jwk", privateKeyJwk: next.privateKeyJwk }, canon);
    const rec: AccountKeySuccession = { v: 1, ...base, prevSig, nextSig };
    // Gegenprüfen, bevor es irgendwo hingeht — sonst reiste eine Aussage, die
    // jeder Empfänger verwirft, und niemand merkte es.
    return (await verifyAccountKeySuccession(rec)) ? rec : null;
  } catch {
    return null;
  }
}

/** Beide Unterschriften nachrechnen. Kein Rückfall, keine halbe Aussage. */
export async function verifyAccountKeySuccession(raw: unknown): Promise<boolean> {
  return ask<boolean>({ q: "verify", raw: wire(raw) });
}

/**
 * Der Fingerabdruck eines Konto-Schlüssels — dieselbe Ableitung wie der
 * Gründer-Anker einer gebundenen Gruppe (`accountKeyAnchor`), damit beide
 * dieselbe Sprache sprechen. Leer bei einem unbrauchbaren Schlüssel.
 */
export async function accountKeyFingerprint(jwk: JsonWebKey | null | undefined): Promise<string> {
  return ask<string>({ q: "fingerprint", jwk: wire(jwk) });
}

/**
 * Mitgereiste Nachfolge-Aussagen aufnehmen — unter ihrer BELEGTEN Herkunft.
 *
 * `origin` ist, wer sie geliefert hat, und zwar so, wie DIESES Gerät es weiß:
 * die Gegenstelle einer authentifizierten Leitung, der beglaubigte Absender
 * eines Haus-Abgleichs, das Gerät, dessen Unterschrift unter dem mitreisenden
 * Beleg aufging. Nie ein Feld, das der Absender frei setzt (**S17**) — dann
 * könnte er in fremdem Namen fluten. Ohne Herkunft wird nichts abgelegt; wer
 * eine Kette nur für EINE Prüfung braucht, reicht sie dort als `extra` herein.
 *
 * Jede Aussage wird nachgerechnet. Liefert die Zahl der Schlüsse, die dieses
 * Gerät vorher gar nicht kannte (unter keiner Herkunft).
 */
export async function absorbAccountKeySuccessions(raw: unknown, origin: string): Promise<number> {
  if (typeof origin !== "string") return 0;
  const learned = act<number>({ op: "absorb", raw: wire(raw), origin });
  if (learned) {
    try { window.dispatchEvent(new Event(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
  }
  return learned;
}

/** Ist dieser Schlüssel abgelöst — hat er mindestens einen bekannten Nachfolger? */
export async function isAccountKeyRetired(
  jwk: JsonWebKey | null | undefined,
  extra?: readonly unknown[] | null,
): Promise<boolean> {
  return ask<boolean>({ q: "retired", jwk: wire(jwk), extra: wire(extra) });
}

/**
 * Wie ein vorgelegter Schlüssel zu einem VERANKERTEN steht (Kontakt-Bindung,
 * Gründer-Anker):
 *
 *  - `same`       — derselbe, und er ist nicht abgelöst.
 *  - `successor`  — der verankerte ist abgelöst, der vorgelegte ist das EINZIGE
 *                   Ende seiner Nachfolge, UND der Weg dorthin ist mit
 *                   nachgerechneten Aussagen belegt (mitgereist oder in dieser
 *                   Sitzung geprüft). Ein abgelegter Schluss allein öffnet nie.
 *  - `unrelated`  — der verankerte ist nicht abgelöst, der vorgelegte ist ein
 *                   anderer, ebenfalls nicht abgelöster. Das war vor 1843 der
 *                   Normalfall (ein Zusammenlaufen ohne Aussage); es bleibt so,
 *                   damit ein Bestand nicht bricht (**S15**).
 *  - `retired`    — der vorgelegte ist abgelöst, oder der verankerte ist es und
 *                   der vorgelegte ist nicht sein Nachfolger.
 *  - `ambiguous`  — der verankerte hat mehr als ein Ende: echter Wechsel und
 *                   Gegen-Wechsel sind nicht zu unterscheiden, also zählt keiner.
 *  - `unproven`   — das eine Ende stimmt, aber der Weg dorthin liegt hier nicht
 *                   als Beleg vor. Der sichere Zustand; er heilt mit der nächsten
 *                   Aussage, die ihre Kette mitbringt.
 *
 * Angenommen werden darf nur `same`, `successor` und `unrelated`
 * ({@link pinVerdictAccepts}).
 */
export type PinVerdict = "same" | "successor" | "unrelated" | "retired" | "ambiguous" | "unproven";

export async function judgeAccountKeyAgainstPin(
  pinFingerprint: string,
  candidate: JsonWebKey | null | undefined,
  extra?: readonly unknown[] | null,
): Promise<PinVerdict> {
  if (typeof pinFingerprint !== "string") return "retired";
  return ask<PinVerdict>({ q: "judge", pin: pinFingerprint, candidate: wire(candidate), extra: wire(extra) });
}

export function pinVerdictAccepts(v: PinVerdict): boolean {
  return typeof v === "string" && ask<boolean>({ q: "accepts", verdict: v });
}

/**
 * 1622: Die Schlüssel, in die `current` durch ZUSAMMENLAUFEN übergegangen ist —
 * die Vorgänger, über die eine alt-gebundene Beglaubigung noch für `current`
 * sprechen darf.
 *
 * Die Kette, die das trägt:
 *
 *     Gerät --alte Beglaubigung--> Vorgänger --merge-Aussage--> current
 *
 * Die `merge`-Aussage hat `current` SELBST unterschrieben (`nextSig`): „dieser
 * Schlüssel war meiner". Fälschen hieße, den privaten Teil von `current` zu
 * halten — die Gegenrichtung (nur der Vorgänger spricht über `current`) wäre
 * wertlos, jeder kann über einen fremden öffentlichen Schlüssel unterschreiben.
 *
 * Ein Vorgänger zählt nur, wenn BEIDES gilt:
 *  • Der Weg zu `current` besteht AUSSCHLIESSLICH aus mitgereisten,
 *    nachgerechneten `merge`-Aussagen. Eine `rotate`-Aussage auf dem Weg heißt:
 *    ein entferntes Gerät hält den Vorgänger — dessen Wort zählt dann nicht
 *    mehr, und genau dafür wurde gewechselt.
 *  • {@link judgeAccountKeyAgainstPin} sagt `successor`: `current` ist das
 *    EINZIGE Ende der Nachfolge ab dem Vorgänger, mit allem, was dieses Gerät
 *    sonst weiß. Hat der Vorgänger ein zweites Ende, zählt keines (**P16**).
 *
 * Die Länge ist doppelt begrenzt: mitgereist wird höchstens
 * {@link MAX_CARRIED_SUCCESSIONS}, und über den Topf läuft ein Gerät nur
 * zusammen, solange es selbst noch keine Kette führt. Was darüber hinausgeht,
 * fällt in den sicheren Zustand — keine Beglaubigung, der Hinweis bleibt.
 */
export async function convergedPredecessors(
  current: JsonWebKey | null | undefined,
  carried: readonly unknown[] | null | undefined,
): Promise<JsonWebKey[]> {
  return JSON.parse(ask<string>({ q: "converged", current: wire(current), carried: wire(carried) })) as JsonWebKey[];
}

/**
 * 1843r: Ist die Nachfolge ab diesem VERANKERTEN Schlüssel mehrdeutig — abgelöst,
 * aber mit mehr als einem Ende? Das ist der Zustand, den der Mensch sehen muss
 * (**S6**): keiner der Nachfolger zählt, und auflösen kann ihn nur ein neues
 * Koppeln. `unproven` gehört NICHT dazu — das heilt mit der nächsten Liste
 * von selbst.
 */
export async function isAccountKeyPinAmbiguous(pin: JsonWebKey | null | undefined): Promise<boolean> {
  return ask<boolean>({ q: "ambiguous", pin: wire(pin) });
}

/**
 * Steht dieser Schlüssel in einer MEHRDEUTIGEN Nachfolge — hat irgendein
 * Vorgänger mehr als ein Ende? Für Prüfungen OHNE verankerten Schlüssel
 * (Kontakt noch nicht gebunden, Verwalter-Linie): dort lässt sich nicht fragen,
 * wem der Schlüssel folgt, wohl aber, ob über ihn gestritten wird. Ein
 * Schlüssel, um den gestritten wird, zählt dort nicht (**P16**).
 */
export async function isAccountKeyContested(
  jwk: JsonWebKey | null | undefined,
  extra?: readonly unknown[] | null,
): Promise<boolean> {
  return ask<boolean>({ q: "contested", jwk: wire(jwk), extra: wire(extra) });
}

/**
 * Synchron: ist der Schlüssel abgelöst? Kennt dieses Gerät seinen Fingerabdruck
 * noch nicht (in dieser Sitzung nie gerechnet) oder ist der Speicher noch nicht
 * geladen, heißt die Antwort `false` — beide synchronen Leser nehmen daraus nur
 * die harmlose Richtung (kein Umbinden, keine Zusammenfassung).
 */
export function isAccountKeyRetiredSync(jwk: JsonWebKey | null | undefined): boolean {
  return ask<boolean>({ q: "retiredSync", jwk: wire(jwk) });
}

/**
 * Synchron: das eine Ende der Nachfolge ab diesem Schlüssel, als kanonische
 * Form — oder der Schlüssel selbst, wenn es kein eindeutiges Ende gibt oder es
 * nicht bekannt ist. Nur für die ANZEIGE (zwei Kontakte derselben Person
 * zusammenfassen), nie für eine Berechtigung.
 */
export function accountKeyHeadCanonSync(jwk: JsonWebKey | null | undefined): string {
  return ask<string>({ q: "headCanonSync", jwk: wire(jwk) });
}

/** Den Speicher laden, damit die synchronen Leser ihn früh sehen. */
export function primeAccountKeyLineage(): void {
  act({ op: "prime" });
}

/**
 * Die Kette, die an einer eigenen Aussage mitreist: die jüngsten eigenen
 * Nachfolge-Aussagen, wohlgeformt. Sie kommt vom Konto-Schlüssel-Datensatz
 * ({@link account-key}); hier wird nur gekappt.
 */
export function carriedSuccessions(chain: readonly unknown[] | null | undefined): AccountKeySuccession[] {
  return JSON.parse(ask<string>({ q: "carried", chain: wire(chain) })) as AccountKeySuccession[];
}

/** Nur für Tests: Sitzungs-Stand vergessen (die Platte bleibt). */
export function resetAccountKeyLineageForTests(): void {
  act({ op: "reset" });
}
