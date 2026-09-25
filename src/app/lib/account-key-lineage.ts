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

import { deriveDeviceIdFromJwk, signData, verifyData } from "@/app/auth/crypto";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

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

/** Domänen-Trenner — mit keiner anderen Konto-Unterschrift verwechselbar. */
const SUCCESSION_DOMAIN = "aregoland-account-key-succession:v1:";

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

/** Obergrenze eines Wegs durch die Nachfolge — darüber gilt „mehrdeutig". */
const MAX_WALK = 64;

const STORE_KEY = localKey("aregoland_account_key_lineage", {
  stays: "device",
  why: "Welche Konto-Schlüssel dieses Gerät als abgelöst gesehen hat, samt den Unterschriften, die das belegen.",
});

/** Feuert, sobald eine neue Ablösung bekannt ist — gemerkte Urteile gelten dann nicht mehr. */
export const ACCOUNT_KEY_LINEAGE_CHANGED_EVENT = "aregoland-account-key-lineage-changed";

function canonicalPub(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

function successionCanonical(r: Pick<AccountKeySuccession, "kind" | "prev" | "next" | "at">): string {
  return SUCCESSION_DOMAIN + JSON.stringify({
    kind: r.kind, prev: canonicalPub(r.prev), next: canonicalPub(r.next), at: r.at,
  });
}

function publicOnly(jwk: JsonWebKey): JsonWebKey {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

export function wellFormedSuccession(r: unknown): r is AccountKeySuccession {
  const c = r as AccountKeySuccession | null;
  return !!c
    && c.v === 1
    && (c.kind === "rotate" || c.kind === "merge")
    && !!c.prev && typeof c.prev === "object" && typeof c.prev.x === "string" && typeof c.prev.y === "string"
    && !!c.next && typeof c.next === "object" && typeof c.next.x === "string" && typeof c.next.y === "string"
    && typeof c.at === "string"
    && typeof c.prevSig === "string" && !!c.prevSig
    && typeof c.nextSig === "string" && !!c.nextSig
    && canonicalPub(c.prev) !== canonicalPub(c.next);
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
  if (canonicalPub(base.prev) === canonicalPub(base.next)) return null;
  try {
    const canon = successionCanonical(base);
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

/** Nachgerechnete Aussagen dieser Sitzung (kanonische Form + beide Unterschriften). */
const verifiedMemo = new Set<string>();

function memoKey(r: AccountKeySuccession): string {
  return `${successionCanonical(r)}|${r.prevSig}|${r.nextSig}`;
}

/** Beide Unterschriften nachrechnen. Kein Rückfall, keine halbe Aussage. */
export async function verifyAccountKeySuccession(raw: unknown): Promise<boolean> {
  if (!wellFormedSuccession(raw)) return false;
  const key = memoKey(raw);
  if (verifiedMemo.has(key)) return true;
  const canon = successionCanonical(raw);
  const ok = await verifyData(raw.prev, raw.prevSig, canon).catch(() => false)
    && await verifyData(raw.next, raw.nextSig, canon).catch(() => false);
  if (ok) {
    if (verifiedMemo.size >= 4096) verifiedMemo.clear();
    verifiedMemo.add(key);
  }
  return ok;
}

// ── Fingerabdruck ────────────────────────────────────────────────────────────

const fingerprintMemo = new Map<string, string>();
/** Die Gegenrichtung für die synchronen Leser: Fingerabdruck → kanonischer Schlüssel. */
const canonByFingerprint = new Map<string, string>();

/**
 * Der Fingerabdruck eines Konto-Schlüssels — dieselbe Ableitung wie der
 * Gründer-Anker einer gebundenen Gruppe (`accountKeyAnchor`), damit beide
 * dieselbe Sprache sprechen. Leer bei einem unbrauchbaren Schlüssel.
 */
export async function accountKeyFingerprint(jwk: JsonWebKey | null | undefined): Promise<string> {
  const canon = canonicalPub(jwk);
  if (!canon || !jwk) return "";
  const known = fingerprintMemo.get(canon);
  if (known) return known;
  try {
    const fp = await deriveDeviceIdFromJwk(publicOnly(jwk));
    if (fingerprintMemo.size >= 8192) { fingerprintMemo.clear(); canonByFingerprint.clear(); }
    fingerprintMemo.set(canon, fp);
    canonByFingerprint.set(fp, canon);
    return fp;
  } catch {
    return "";
  }
}

// ── Der Speicher: Schlüsse je Herkunft ────────────────────────────────────────

type Edge = [prev: string, next: string];

interface OriginPart {
  /** Nachfolge-Schlüsse dieser Herkunft, älteste zuerst. */
  edges: Edge[];
  /** Letzte Lieferung (ms) — nur Auskunft. */
  at: number;
}

/** Auf der Platte gehaltene Herkünfte. */
let stored = new Map<string, OriginPart>();
/** Herkünfte über dem Deckel — nur für diese Sitzung. */
let sessionOnly = new Map<string, OriginPart>();
/**
 * Nachgerechnete Aussagen DIESER Sitzung, als Kanten. Nur sie (und die, die mit
 * einer geprüften Aussage mitreisen) tragen ein `successor` — siehe Kopf.
 */
let proven = new Map<string, Set<string>>();
/** Die Vereinigung aller Schlüsse: Fingerabdruck → Nachfolger / Vorgänger. */
let successors = new Map<string, Set<string>>();
let predecessors = new Map<string, Set<string>>();
let loading: Promise<void> | null = null;

function addTo(map: Map<string, Set<string>>, a: string, b: string): boolean {
  let set = map.get(a);
  if (!set) { set = new Set(); map.set(a, set); }
  if (set.has(b)) return false;
  set.add(b);
  return true;
}

function rebuildEdges(): void {
  successors = new Map();
  predecessors = new Map();
  for (const part of [...stored.values(), ...sessionOnly.values()]) {
    for (const [prev, next] of part.edges) {
      addTo(successors, prev, next);
      addTo(predecessors, next, prev);
    }
  }
  for (const [prev, nexts] of proven) {
    for (const next of nexts) { addTo(successors, prev, next); addTo(predecessors, next, prev); }
  }
}

async function edgeOf(rec: AccountKeySuccession): Promise<Edge | null> {
  const prev = await accountKeyFingerprint(rec.prev);
  const next = await accountKeyFingerprint(rec.next);
  return prev && next && prev !== next ? [prev, next] : null;
}

const FP_RE = /^[0-9A-Za-z_-]{8,64}$/;

/**
 * Den Speicher laden. Einmal je Sitzung; jede Abfrage wartet darauf, damit
 * kein Urteil vor dem Laden gegen einen leeren Stand fällt.
 *
 * Die erste Fassung (1843g) legte eine LISTE von Aussagen ab. Sie wird einmal
 * nachgerechnet und unter der Herkunft `legacy` übernommen — was eine Flut
 * dort schon verdrängt hatte, ist nicht wiederzuholen.
 */
function ensureLoaded(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      let parsed: unknown = null;
      try { parsed = JSON.parse(readLocal(STORE_KEY) ?? "null"); } catch { parsed = null; }
      const next = new Map<string, OriginPart>();
      if (Array.isArray(parsed)) {
        const edges: Edge[] = [];
        for (const r of parsed.slice(-256)) {
          if (!(await verifyAccountKeySuccession(r))) continue;
          const e = await edgeOf(r as AccountKeySuccession);
          if (e) edges.push(e);
        }
        if (edges.length) next.set("legacy", { edges, at: Date.now() });
      } else if (parsed && typeof parsed === "object" && (parsed as { v?: unknown }).v === 2) {
        const origins = (parsed as { origins?: unknown }).origins;
        if (origins && typeof origins === "object") {
          for (const [origin, raw] of Object.entries(origins as Record<string, unknown>).slice(0, MAX_ORIGINS)) {
            const part = raw as { edges?: unknown; at?: unknown } | null;
            if (!part || !Array.isArray(part.edges)) continue;
            const edges = (part.edges as unknown[])
              .filter((e): e is Edge => Array.isArray(e) && e.length === 2
                && typeof e[0] === "string" && typeof e[1] === "string"
                && FP_RE.test(e[0]) && FP_RE.test(e[1]) && e[0] !== e[1])
              .slice(-EDGES_PER_ORIGIN);
            if (edges.length) next.set(origin, { edges, at: typeof part.at === "number" ? part.at : 0 });
          }
        }
      }
      // Was während des Ladens schon gelernt wurde, bleibt obendrauf.
      for (const [origin, part] of stored) {
        const into = next.get(origin) ?? { edges: [], at: part.at };
        for (const e of part.edges) if (!into.edges.some((x) => x[0] === e[0] && x[1] === e[1])) into.edges.push(e);
        into.edges = into.edges.slice(-EDGES_PER_ORIGIN);
        next.set(origin, into);
      }
      stored = next;
      rebuildEdges();
    })();
  }
  return loading;
}

function persist(): void {
  const origins: Record<string, OriginPart> = {};
  for (const [origin, part] of stored) origins[origin] = part;
  try { writeLocal(STORE_KEY, JSON.stringify({ v: 2, origins })); } catch { /* Quota — gilt für diese Sitzung */ }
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
  if (!Array.isArray(raw) || raw.length === 0 || !origin) return 0;
  await ensureLoaded();
  const edges: Edge[] = [];
  for (const r of raw.slice(-MAX_CARRIED_SUCCESSIONS)) {
    if (!(await verifyAccountKeySuccession(r))) continue;
    const e = await edgeOf(r as AccountKeySuccession);
    if (e) edges.push(e);
  }
  if (!edges.length) return 0;
  let learned = 0;
  // Der Sitzungs-Beleg ist nur zum ÖFFNEN da; läuft er voll, wird er geleert —
  // das kostet höchstens ein `unproven`, nie eine Ablösung.
  if (proven.size > 8192) proven = new Map();
  for (const [prev, next] of edges) {
    if (!successors.get(prev)?.has(next)) learned++;
    addTo(proven, prev, next);
  }
  const persisted = stored.has(origin) || stored.size < MAX_ORIGINS;
  const pot = persisted ? stored : sessionOnly;
  const part = pot.get(origin) ?? { edges: [], at: 0 };
  let changed = false;
  for (const e of edges) {
    if (part.edges.some((x) => x[0] === e[0] && x[1] === e[1])) continue;
    if (part.edges.length >= EDGES_PER_ORIGIN) {
      // Voll. Weichen darf nur eine Kante, deren Ablösung dieses Gerät danach
      // NOCH hält — über eine andere Kante desselben Vorgängers, hier oder in
      // einer anderen Herkunft. Gibt es keine, wird die NEUE nicht abgelegt:
      // eine gehaltene Ablösung geht nie an eine spätere Aussage verloren.
      const idx = part.edges.findIndex(([prev, next]) => heldElsewhere(prev, next, part));
      if (idx < 0) continue;
      part.edges.splice(idx, 1);
    }
    part.edges.push(e);
    changed = true;
  }
  part.at = Date.now();
  pot.set(origin, part);
  rebuildEdges();
  if (changed && persisted) persist();
  if (learned) {
    try { window.dispatchEvent(new Event(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
  }
  return learned;
}

/** Hält dieses Gerät die Ablösung von `prev` auch ohne die Kante `prev → next` in `part`? */
function heldElsewhere(prev: string, next: string, part: OriginPart): boolean {
  if (part.edges.some(([a, b]) => a === prev && b !== next)) return true;
  for (const other of [...stored.values(), ...sessionOnly.values()]) {
    if (other === part) continue;
    if (other.edges.some(([a]) => a === prev)) return true;
  }
  return false;
}

// ── Die Urteile ──────────────────────────────────────────────────────────────

/**
 * Eine mitreisende Kette für EIN Urteil: nachgerechnet, nicht abgelegt. Sie
 * ergänzt die gehaltenen Schlüsse, sie ersetzt keinen.
 */
async function extraEdges(extra: readonly unknown[] | null | undefined): Promise<Edge[]> {
  if (!Array.isArray(extra) || extra.length === 0) return [];
  const out: Edge[] = [];
  for (const r of extra.slice(-MAX_CARRIED_SUCCESSIONS)) {
    if (!(await verifyAccountKeySuccession(r))) continue;
    const e = await edgeOf(r as AccountKeySuccession);
    if (e) out.push(e);
  }
  return out;
}

function nextsOf(fp: string, extra: readonly Edge[]): Set<string> {
  const out = new Set(successors.get(fp) ?? []);
  for (const [a, b] of extra) if (a === fp) out.add(b);
  return out;
}

function prevsOf(fp: string, extra: readonly Edge[]): Set<string> {
  const out = new Set(predecessors.get(fp) ?? []);
  for (const [a, b] of extra) if (b === fp) out.add(a);
  return out;
}

/** Ist dieser Schlüssel abgelöst — hat er mindestens einen bekannten Nachfolger? */
export async function isAccountKeyRetired(
  jwk: JsonWebKey | null | undefined,
  extra?: readonly unknown[] | null,
): Promise<boolean> {
  const fp = await accountKeyFingerprint(jwk);
  if (!fp) return false;
  await ensureLoaded();
  return nextsOf(fp, await extraEdges(extra)).size > 0;
}

/**
 * Die Enden der Nachfolge ab einem Schlüssel: Schlüssel ohne eigenen Nachfolger.
 * Leer, wenn der Weg zu lang wird oder im Kreis läuft — beides heißt
 * „mehrdeutig", nie „frei".
 */
function headsFrom(fp: string, extra: readonly Edge[]): string[] {
  const heads: string[] = [];
  const seen = new Set<string>([fp]);
  const stack = [fp];
  while (stack.length) {
    const cur = stack.pop()!;
    const next = nextsOf(cur, extra);
    if (next.size === 0) { heads.push(cur); continue; }
    for (const n of next) {
      if (seen.has(n)) continue;
      if (seen.size >= MAX_WALK) return [];
      seen.add(n);
      stack.push(n);
    }
  }
  return heads;
}

/** Führt ein Weg aus NACHGERECHNETEN Aussagen von `from` zu `to`? */
function provenPath(from: string, to: string, extra: readonly Edge[]): boolean {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === to) return true;
    const next = new Set(proven.get(cur) ?? []);
    for (const [a, b] of extra) if (a === cur) next.add(b);
    for (const n of next) {
      if (seen.has(n) || seen.size >= MAX_WALK) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return false;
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
  const cand = await accountKeyFingerprint(candidate);
  if (!pinFingerprint || !cand) return "retired";
  await ensureLoaded();
  const ex = await extraEdges(extra);
  const pinRetired = nextsOf(pinFingerprint, ex).size > 0;
  if (!pinRetired) {
    if (cand === pinFingerprint) return "same";
    return nextsOf(cand, ex).size > 0 ? "retired" : "unrelated";
  }
  const heads = headsFrom(pinFingerprint, ex);
  if (heads.length !== 1) return "ambiguous";
  if (heads[0] !== cand) return "retired";
  return provenPath(pinFingerprint, cand, ex) ? "successor" : "unproven";
}

export function pinVerdictAccepts(v: PinVerdict): boolean {
  return v === "same" || v === "successor" || v === "unrelated";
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
  const head = await accountKeyFingerprint(current);
  if (!head || !Array.isArray(carried) || carried.length === 0) return [];
  const merges: Array<{ prev: JsonWebKey; prevFp: string; nextFp: string }> = [];
  for (const r of carried.slice(-MAX_CARRIED_SUCCESSIONS)) {
    const rec = r as AccountKeySuccession;
    if (!(await verifyAccountKeySuccession(rec)) || rec.kind !== "merge") continue;
    const e = await edgeOf(rec);
    if (e) merges.push({ prev: publicOnly(rec.prev), prevFp: e[0], nextFp: e[1] });
  }
  const out: JsonWebKey[] = [];
  const reached = new Set<string>([head]);
  for (let grew = true; grew;) {
    grew = false;
    for (const m of merges) {
      if (!reached.has(m.nextFp) || reached.has(m.prevFp)) continue;
      reached.add(m.prevFp);
      grew = true;
      if (await judgeAccountKeyAgainstPin(m.prevFp, current, carried) === "successor") out.push(m.prev);
    }
  }
  return out;
}

/**
 * 1843r: Ist die Nachfolge ab diesem VERANKERTEN Schlüssel mehrdeutig — abgelöst,
 * aber mit mehr als einem Ende? Das ist der Zustand, den der Mensch sehen muss
 * (**S6**): keiner der Nachfolger zählt, und auflösen kann ihn nur ein neues
 * Koppeln. `unproven` gehört NICHT dazu — das heilt mit der nächsten Liste
 * von selbst.
 */
export async function isAccountKeyPinAmbiguous(pin: JsonWebKey | null | undefined): Promise<boolean> {
  const fp = await accountKeyFingerprint(pin);
  if (!fp) return false;
  await ensureLoaded();
  if ((successors.get(fp)?.size ?? 0) === 0) return false;
  return headsFrom(fp, []).length !== 1;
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
  const fp = await accountKeyFingerprint(jwk);
  if (!fp) return false;
  await ensureLoaded();
  const ex = await extraEdges(extra);
  const seen = new Set<string>([fp]);
  const stack = [fp];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const p of prevsOf(cur, ex)) {
      if (seen.has(p)) continue;
      if (seen.size >= MAX_WALK) return true;
      seen.add(p);
      if (headsFrom(p, ex).length !== 1) return true;
      stack.push(p);
    }
  }
  return false;
}

/**
 * Synchron: ist der Schlüssel abgelöst? Kennt dieses Gerät seinen Fingerabdruck
 * noch nicht (in dieser Sitzung nie gerechnet) oder ist der Speicher noch nicht
 * geladen, heißt die Antwort `false` — beide synchronen Leser nehmen daraus nur
 * die harmlose Richtung (kein Umbinden, keine Zusammenfassung).
 */
export function isAccountKeyRetiredSync(jwk: JsonWebKey | null | undefined): boolean {
  const fp = fingerprintMemo.get(canonicalPub(jwk));
  return !!fp && (successors.get(fp)?.size ?? 0) > 0;
}

/**
 * Synchron: das eine Ende der Nachfolge ab diesem Schlüssel, als kanonische
 * Form — oder der Schlüssel selbst, wenn es kein eindeutiges Ende gibt oder es
 * nicht bekannt ist. Nur für die ANZEIGE (zwei Kontakte derselben Person
 * zusammenfassen), nie für eine Berechtigung.
 */
export function accountKeyHeadCanonSync(jwk: JsonWebKey | null | undefined): string {
  const start = canonicalPub(jwk);
  const fp = fingerprintMemo.get(start);
  if (!start || !fp) return start;
  const heads = headsFrom(fp, []);
  if (heads.length !== 1) return start;
  return canonByFingerprint.get(heads[0]) ?? start;
}

/** Den Speicher im Hintergrund laden, damit die synchronen Leser ihn früh sehen. */
export function primeAccountKeyLineage(): void {
  void ensureLoaded();
}

/**
 * Die Kette, die an einer eigenen Aussage mitreist: die jüngsten eigenen
 * Nachfolge-Aussagen, wohlgeformt. Sie kommt vom Konto-Schlüssel-Datensatz
 * ({@link account-key}); hier wird nur gekappt.
 */
export function carriedSuccessions(chain: readonly unknown[] | null | undefined): AccountKeySuccession[] {
  if (!Array.isArray(chain)) return [];
  return chain.filter(wellFormedSuccession).slice(-MAX_CARRIED_SUCCESSIONS);
}

/** Nur für Tests: Sitzungs-Stand vergessen (die Platte bleibt). */
export function resetAccountKeyLineageForTests(): void {
  stored = new Map();
  sessionOnly = new Map();
  proven = new Map();
  successors = new Map();
  predecessors = new Map();
  loading = null;
  verifiedMemo.clear();
  fingerprintMemo.clear();
  canonByFingerprint.clear();
}
