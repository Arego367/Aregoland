/**
 * Konto-Schlüssel — der stabile Identitäts-Anker einer PERSON, gerätübergreifend
 * (Schicht 2 von Aufgabe 635, der Dauerfix).
 *
 * Problem (Wurzel hinter #24/#25/#26/611): Ein Kontakt fror bisher GENAU EINE
 * Geräte-Kennung ein. Wanderte die lebende Identität der Person auf ein anderes
 * Gerät (oder wurde das alte zum toten Husk), war die Person still unerreichbar.
 * Die stabile Identität MUSS das Konto sein, nicht ein einzelnes Gerät.
 *
 * Lösung: Jedes Konto hat EIN eigenes ECDSA-P-256-Schlüsselpaar (Eigenbau über die
 * Plattform-WebCrypto, KEINE Fremd-Abhängigkeit — dieselben Primitive wie die
 * Geräte-Identität, {@link crypto}). Der Kontakt wird an den ÖFFENTLICHEN
 * Konto-Schlüssel gebunden (Trust-on-first-use beim Erst-Koppeln, im QR/Koppel-Code);
 * ab dann legt die Gegenseite bei JEDEM P2P-Treffen ihre aktuelle, mit dem
 * Konto-Schlüssel signierte Geräte-Liste vor ({@link device-roster-share}). Der
 * Empfänger prüft die Signatur gegen den gespeicherten Konto-Schlüssel und
 * aktualisiert die Geräte lokal → der Kontakt friert nie wieder ein.
 *
 * EISERNE REGEL: Der Server bleibt BLIND. Der Konto-Schlüssel (privat + öffentlich)
 * reist NUR P2P E2E über den aus dem EUDI-Hash abgeleiteten, server-blinden
 * Geräte-Sync-Kanal zu den EIGENEN weiteren Geräten ({@link device-sync}) — wie die
 * Cloud-Zugangsdaten (486k). Der öffentliche Schlüssel reist zusätzlich authentisch
 * im Koppel-Payload zur Gegenseite. Nichts davon liegt auf dem Server.
 *
 * Konvergenz: Erzeugen mehrere eigene Geräte je einen Schlüssel, bevor sie sich das
 * erste Mal treffen, gewinnt der ÄLTESTE (`createdAt`, bei Gleichstand der
 * lexikografisch kleinere öffentliche Schlüssel) — alle Geräte konvergieren
 * deterministisch auf EINEN stabilen Konto-Schlüssel.
 */

import { generateIdentityKeyPair, exportKeyPairAsJWK, signData, verifyData } from "@/app/auth/crypto";
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { furtherIdentityOfDevice, listIdentityKeyIds, readIdentityKeys } from "@/app/lib/identities/keys";
import { identityAccountPublicKey, signWithIdentityAccountKey } from "@/app/lib/identities/identity-account-key";
import {
  absorbAccountKeySuccessions,
  accountKeyFingerprint,
  carriedSuccessions,
  createAccountKeySuccession,
  isAccountKeyRetired,
  primeAccountKeyLineage,
  verifyAccountKeySuccession,
  type AccountKeySuccession,
} from "@/app/lib/account-key-lineage";

/**
 * Konto-Schlüssel (Aufgabe 635, Schicht 2) — der stabile, gerätübergreifende
 * Identitäts-Anker einer Person. ECDSA-P-256-Schlüsselpaar (privat + öffentlich als
 * JWK); der private Teil reist NUR über den E2E-Geräte-Sync zu den eigenen
 * weiteren Geräten. `createdAt` (ISO) trägt die Konvergenz (ältester gewinnt).
 */
export interface AccountKeyRecord {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
  /**
   * 1843: Die eigene Nachfolge-Kette — wie dieser Schlüssel aus seinen Vorgängern
   * wurde, jüngste Aussage zuletzt ({@link account-key-lineage}). Sie reist an
   * jeder Liste, jedem Beweis und jedem Beleg mit, damit jeder Prüfende die
   * Vorgänger als abgelöst kennt. Fehlt sie, gab es noch keinen Wechsel.
   */
  lineage?: AccountKeySuccession[];
}

// 3906e: the record and its rules live in the core's account card (part
// `accountKey`, start module, `core/src/cards/account/account_key.rs`); the
// keys are declared here, where the doors read them.
localKey("aregoland_account_key", { travels: "pot", pot: "account_key" });

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { accountKey: question });
}

function act<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { accountKey: action });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/**
 * 1843: Die privaten Teile ABGELÖSTER eigener Konto-Schlüssel — ausschließlich,
 * um Download-Freigaben zu öffnen, die noch auf sie ausgestellt wurden
 * (`space-download-entitlements.ts`). Unterschrieben wird damit nie: jede
 * Unterschrift liest den aktuellen Datensatz ({@link signWithAccountKey}).
 *
 * Ohne sie verlöre, wer ein Gerät entfernt, jeden gekauften Download bis zur
 * nächsten Ausstellung (**P15**, **S15**). Ein Geheimnis, das das entfernte
 * Gerät nicht ohnehin hätte, liegt hier nicht: es hielt genau diese Schlüssel.
 */
localKey("aregoland_account_key_retired", {
  stays: "secret",
  why: "Private Teile abgelöster eigener Konto-Schlüssel — nur zum Öffnen alter Freigaben, nie zum Unterschreiben.",
});
interface RetiredAccountKey { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }

/** One per public key, the last 16 (core). */
function keepRetiredPrivate(rec: AccountKeyRecord | null): void {
  act({ op: "keepRetired", rec: wire(rec) });
}

/**
 * 1843: Ein EIGENER Konto-Schlüssel mit diesem Fingerabdruck — der aktuelle oder
 * ein abgelöster. Null, wenn keiner passt. Nur für das Öffnen von Freigaben.
 */
export async function findOwnAccountKeyByFingerprint(fp: string): Promise<RetiredAccountKey | null> {
  if (!fp) return null;
  const current = loadStored();
  if (current && (await accountKeyFingerprint(current.publicKeyJwk)) === fp) {
    return { publicKeyJwk: current.publicKeyJwk, privateKeyJwk: current.privateKeyJwk };
  }
  // 3301 (H2b): a grant to a further identity of this device names its own account key.
  for (const id of listIdentityKeyIds()) {
    const key = readIdentityKeys(id)?.accountKey;
    if (key && (await accountKeyFingerprint(key.publicKeyJwk)) === fp) {
      return { publicKeyJwk: key.publicKeyJwk, privateKeyJwk: key.privateKeyJwk };
    }
  }
  const retired = ask<string | null>({ q: "retired" });
  if (retired === null) return null;
  const all = JSON.parse(retired) as RetiredAccountKey[];
  for (const k of all) {
    if (k?.publicKeyJwk && k.privateKeyJwk && (await accountKeyFingerprint(k.publicKeyJwk)) === fp) return k;
  }
  return null;
}
/** Topf-Name am gemeinsamen Daten-Verteiler (Singleton mit fester ID). */
const POT_ACCOUNT_KEY = definePot<AccountKeyRecord>("account_key");
const ACCOUNT_KEY_ID = "v";

/**
 * Marker des Geräte-Sync: „dieses Gerät wurde gerade frisch verknüpft und hat noch
 * KEINEN Erst-Schnappschuss bekommen" (gesetzt vom Pairing-Flow, gelöscht beim ersten
 * empfangenen Voll-Stand — device-sync.ts `NEEDS_INITIAL_SNAPSHOT_KEY`). Solange er
 * steht, erzeugen wir KEINEN eigenen Konto-Schlüssel: der echte, schon vorhandene
 * Konto-Schlüssel kommt gleich mit dem Voll-Stand vom Geschwistergerät. Würde
 * das frische Gerät vorher einen eigenen (Wegwerf-)Schlüssel erzeugen, könnte ein in
 * genau diesem Fenster gekoppelter Kontakt an den später konvergenz-verdrängten
 * Schlüssel gebunden werden.
 */
function isAwaitingInitialSync(): boolean {
  return ask<boolean>({ q: "awaiting" });
}

function nowIso(): string {
  return new Date().toISOString();
}

/** The stored record with only its well-formed successions (the last 16; core). */
function loadStored(): AccountKeyRecord | null {
  const text = ask<string | null>({ q: "record" });
  return text === null ? null : (JSON.parse(text) as AccountKeyRecord);
}

/**
 * Ablegen — und ehrlich zurueckgeben, ob es geklappt hat (1409m).
 *
 * Hier haengt mehr dran als ein verlorener Eintrag: Der Konto-Schluessel hat
 * eine PRIVATE Haelfte. Was nicht abgelegt wurde, lebt nur im Arbeitsspeicher
 * und ist beim naechsten Start weg — angekuendigt haben wir ihn dann trotzdem,
 * ein Geschwistergeraet uebernimmt ihn per Konvergenz, und dieses Geraet
 * erzeugt beim Neustart einen ZWEITEN. Darum liest jeder Aufrufer das Ergebnis.
 */
function saveStored(rec: AccountKeyRecord, lineage?: readonly AccountKeySuccession[]): boolean {
  return act<boolean>({ op: "save", rec: JSON.stringify(rec), lineage: wire(lineage) });
}

/**
 * Ob zwei öffentliche Konto-Schlüssel dieselbe Identität sind (TOFU-Abgleich):
 * ihr kanonischer Vergleichs-String (nur die fachlichen Kurven-Felder, feste
 * Reihenfolge) ist derselbe (core).
 */
export function accountPublicKeyMatches(
  a: JsonWebKey | null | undefined,
  b: JsonWebKey | null | undefined,
): boolean {
  return ask<boolean>({ q: "matches", a: wire(a), b: wire(b) });
}

/**
 * Stellt sicher, dass ein Konto-Schlüssel existiert. Fehlt er, wird einer erzeugt,
 * lokal abgelegt UND an die eigenen weiteren Geräte angekündigt. Idempotent — ein
 * bereits vorhandener Schlüssel bleibt unangetastet. Wird einmal beim App-Start
 * gerufen ({@link initAccountKeySync}), damit der synchrone Lese-Pfad
 * ({@link getAccountPublicKeyJwk}, genutzt im sync `createSharePayload`) gefüllt ist.
 */
export async function ensureAccountKey(): Promise<AccountKeyRecord | null> {
  const existing = loadStored();
  if (existing) return existing;
  // 2943 (E MED 3): creating is a WRITE of the stored record like merge, adopt
  // and rotate — it runs in the same queue, so a merge that lands while the key
  // pair is generated is not saved over.
  return serialisedKeyWrite(ensureAccountKeyNow);
}

async function ensureAccountKeyNow(): Promise<AccountKeyRecord | null> {
  const existing = loadStored();
  if (existing) return existing;
  // Frisch verknüpftes Gerät: NICHT erzeugen — der echte Konto-Schlüssel kommt per
  // Erst-Schnappschuss vom Geschwistergerät (kein Wegwerf-Schlüssel, kein falsch
  // gebundener Kontakt im Sync-Fenster). Bis dahin reisen Koppel-Payload + Geräte-
  // Liste ohne Konto-Bindung (graceful: TOFU lernt den Schlüssel später nach).
  if (isAwaitingInitialSync()) return null;
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const rec: AccountKeyRecord = { publicKeyJwk, privateKeyJwk, createdAt: nowIso() };
  // Erneut prüfen — ein Schreiber außerhalb der Schlange (oder ein anderer Tab)
  // könnte zwischenzeitlich einen Schlüssel eingespielt haben; dann den behalten.
  if (!storedStillIs(null)) return loadStored();
  // Nichts abgelegt ⇒ nichts angekuendigt (1409m). Der Rueckgabewert `null` ist
  // ein Zustand, den die Aufrufer schon kennen — genau derselbe wie beim frisch
  // gekoppelten Geraet oben: Koppel-Payload und Geraete-Liste reisen bis auf
  // Weiteres ohne Konto-Bindung, TOFU lernt den Schluessel spaeter nach. Das
  // Erzeugte liegt auf dem Nachhol-Brett; geht spaeter wieder etwas hinein,
  // landet es dort und reist beim naechsten Zustands-Austausch von selbst mit
  // (`readState`).
  if (!saveStored(rec)) return null;
  announceAccountKey(rec);
  return rec;
}

/**
 * Der ÖFFENTLICHE Konto-Schlüssel (synchron). Null, solange keiner existiert.
 *
 * 3301 (H2b): `as` = the own device id the caller acts as. A further identity
 * of this device (a profile in a Haus) has its own account key
 * (`identities/identity-account-key.ts`); without `as`, or for the page's own
 * id, it is the page's key as always.
 */
export function getAccountPublicKeyJwk(as?: string | null): JsonWebKey | null {
  const further = furtherIdentityOfDevice(as);
  if (further) return identityAccountPublicKey(further);
  const text = ask<string | null>({ q: "publicJwk" });
  return text === null ? null : (JSON.parse(text) as JsonWebKey);
}

/**
 * Signiert Daten mit dem PRIVATEN Konto-Schlüssel (rohe ECDSA-Signatur, Base64).
 * Null, wenn kein Schlüssel existiert oder das Signieren scheitert (graceful: der
 * Aufrufer sendet dann ohne Konto-Bindung, der bereits authentifizierte 1:1-Kanal
 * trägt wie bisher).
 */
export async function signWithAccountKey(data: string, as?: string | null): Promise<string | null> {
  // 3301 (H2b): as a further identity, with its own account key.
  const further = furtherIdentityOfDevice(as);
  if (further) return signWithIdentityAccountKey(further, data);
  const rec = loadStored();
  if (!rec) return null;
  try {
    return await signData({ keyType: "jwk", privateKeyJwk: rec.privateKeyJwk }, data);
  } catch {
    return null;
  }
}

/*
 * Salz der Ableitung unten: `aregoland/account-key/derive/v1`, fest und eigen —
 * es trennt diese Familie von jeder anderen HKDF-Kette in der App
 * (`eudi-recovery.ts`, `short-code-crypto.ts`). Es steht im Kern.
 */

/**
 * Ein STABILER, GEHEIMER Wert, abgeleitet aus dem Konto-Schlüssel — HKDF-SHA-256,
 * je `info` eine eigene Domäne. Null, wenn dieses Gerät (noch) keinen
 * Konto-Schlüssel hat.
 *
 * WOFÜR ES DAS GIBT (1450, Card 11.36). Der Gruppen-Umzug brauchte eine
 * Ziel-Kennung, auf die ALLE Geräte eines Kontos unabhängig voneinander kommen —
 * sonst zöge jedes Gerät dieselbe Gruppe auf eine eigene neue Kennung. Gewürfelt
 * geht das nicht, und aus etwas Öffentlichem abgeleitet auch nicht: die alte
 * Gruppen-Kennung kennt jedes Mitglied, ein Hash darüber wäre vorhersagbar. Der
 * Konto-Schlüssel ist genau das Richtige dafür — auf jedem eigenen Gerät
 * derselbe (E2E-Geräte-Sync), und außerhalb des Kontos hat ihn niemand.
 *
 * WARUM ES HIER STEHT UND NICHT BEIM AUFRUFER. Der private Teil verlässt dieses
 * Modul nicht (**S3**): der Aufrufer bekommt Bytes, nie den Schlüssel. Eine
 * Ableitung, für die man erst den privaten Teil herausreichen muss, wäre eine
 * Tür, die beim nächsten Aufrufer offen stehen bleibt.
 *
 * WARUM DAS DEN SCHLÜSSEL NICHT SCHWÄCHT. HKDF-Extract ist eine
 * Pseudozufalls-Funktion: aus dem Ergebnis lässt sich der Eingang nicht
 * zurückrechnen, und ein Ergebnis sagt nichts über ein anderes (getrennte
 * `info`). Der abgeleitete Wert darf darum öffentlich werden — er steht im
 * Gruppen-Umzug sogar in einer Kennung, die jedes Mitglied sieht.
 *
 * ALS EINGANG DIENT DIE BASE64URL-FORM des privaten Skalars, nicht der dekodierte
 * Wert. Für HKDF ist beides gleich gut (es zählt der Zufall im Eingang, nicht
 * seine Kodierung), und es spart eine weitere Base64url-Dekodierung in einem
 * Modul, das heute nichts dergleichen importiert — die vierte Kopie derselben
 * sechs Zeilen wäre teurer als der Verzicht.
 */
export async function deriveFromAccountKey(
  info: string,
  byteLength: number,
): Promise<Uint8Array | null> {
  // 3906e: HKDF-SHA-256 over the stored `d` text, in the core
  // (`formats::account::derive_from_account_key`, the same salt).
  if (typeof info !== "string" || typeof byteLength !== "number") return null;
  const bytes = ask<number[] | null>({ q: "derive", info, len: byteLength });
  return bytes ? Uint8Array.from(bytes) : null;
}

/** Kündigt den eigenen Konto-Schlüssel an alle verknüpften Geräte an (E2E, server-blind). */
function announceAccountKey(rec: AccountKeyRecord): void {
  syncUpsert(POT_ACCOUNT_KEY, rec);
}

/*
 * 1843: So lange nach seinem Entstehen darf ein Schlüssel noch in einen fremden,
 * älteren zusammenlaufen. Das Zusammenlaufen hat genau einen Anlass: ein Gerät,
 * das seinen Schlüssel verloren und einen neuen erzeugt hat, bevor es sein
 * Geschwister wieder traf (1409m). Ein solcher Schlüssel ist jung.
 *
 * Ein ALTER Schlüssel, dem ein fremder, noch älterer angeboten wird, ist dagegen
 * genau das, was ein entferntes Gerät versuchen würde: in der Übergangszeit nach
 * dem Entfernen lesen die übrigen Geräte noch Umschläge mit dem alten
 * Konto-Geheimnis (`account-secret-rotation.ts`), und das kennt es. Die Grenze
 * ist darum dieselbe wie deren Lese-Gnadenfrist (`PREV_GRACE_MS`, 14 Tage).
 * Sie steht im Kern (`CONVERGE_WINDOW_MS`).
 */

/** 1843s: Herkunft der EIGENEN Nachfolge im Nachfolge-Speicher. */
const OWN_ORIGIN = "self";

/**
 * 2943: Does the private half really belong to the public half? A pot writer
 * (or a removed device during the grace window) could otherwise hand us a real
 * public key with junk private bytes — every later signature would be invalid.
 * Sign a fresh probe with the private part and verify it with the public part.
 */
async function privateMatchesPublic(rec: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }): Promise<boolean> {
  try {
    const probe = `aregoland-account-key-probe:${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
    const sig = await signData({ keyType: "jwk", privateKeyJwk: rec.privateKeyJwk }, probe);
    return await verifyData(rec.publicKeyJwk, sig, probe);
  } catch {
    return false;
  }
}

/**
 * 2943: All writers of the stored record (merge, adopt, rotate) run one after
 * the other. Each reads `loadStored()`, awaits crypto, then saves — two of them
 * overlapping would otherwise save over the newer record with a stale one.
 */
let keyWriteChain: Promise<unknown> = Promise.resolve();
function serialisedKeyWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = keyWriteChain.then(fn, fn);
  keyWriteChain = run.catch(() => {});
  return run;
}

/**
 * Same stored record as when we started? (guards the save after awaits)
 * 2943 (E MED 3): compare the public key AND createdAt AND lineage (its
 * signature pairs, in order) — a lineage-only change written meanwhile
 * outside the write queue (e.g. the same-key branch on another code path)
 * must not be overwritten by our stale copy. (core)
 */
function storedStillIs(local: AccountKeyRecord | null): boolean {
  return ask<boolean>({ q: "stillIs", local: wire(local) });
}

/**
 * 2943: Only those successions from `offered` that chain back to `head` — the
 * walk starts at our own key and follows `next === current` backwards. Unrelated
 * entries (self-made pairs that never touch our key) are dropped. The own chain
 * is never evicted: new entries only fill the room the cap leaves; older
 * (further back) entries go first, the ones closest to our key stay. (core)
 */
function chainedLineage(
  head: JsonWebKey,
  own: readonly AccountKeySuccession[] | undefined,
  offered: readonly AccountKeySuccession[],
): AccountKeySuccession[] {
  return JSON.parse(ask<string>({ q: "chained", head: JSON.stringify(head), own: wire(own), offered: JSON.stringify(offered) }));
}

/** Zwei Ketten vereinigen, Reihenfolge erhalten, Doppelte fallen weg, jüngste zuletzt (core). */
function unionLineage(a: readonly AccountKeySuccession[] | undefined, b: readonly AccountKeySuccession[] | undefined): AccountKeySuccession[] {
  return JSON.parse(ask<string>({ q: "union", a: wire(a), b: wire(b) }));
}

/** Nur Aussagen, deren beide Unterschriften aufgehen. */
async function verifiedLineage(chain: unknown): Promise<AccountKeySuccession[]> {
  const out: AccountKeySuccession[] = [];
  for (const r of carriedSuccessions(Array.isArray(chain) ? chain : [])) {
    if (await verifyAccountKeySuccession(r)) out.push(r);
  }
  return out;
}

/** Nach jedem Wechsel des lokalen Schlüssels: Listen neu teilen, Nachweise neu bilden. */
function afterLocalKeyChanged(): void {
  // Geteilte Geräte-Listen mit dem (neuen) Konto-Schlüssel neu signieren + teilen.
  try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Tests */ }
  // 1559: Die alten Nachweise sind mit dem Wechsel wertlos — sie gelten für den
  // Schlüssel, der eben abgelöst wurde ({@link getAccountKeyCertSig} und
  // {@link getAccountDeviceBindingSig} melden sie darum als fehlend). Ohne neue
  // reist der Koppel-Payload ab jetzt ohne Anker, und niemand sähe das.
  ensureAccountAnchorProofsSoon();
}

/**
 * Übernimmt einen über den Geräte-Sync empfangenen Konto-Schlüssel per Konvergenz
 * (ältester gewinnt — bewusst NICHT Last-Write-Wins). True = übernommen.
 *
 * 1843 — WAS ÜBER DEN TOPF NICHT MEHR GEHT, und warum:
 *  • **Ein abgelöster Schlüssel kommt nie zurück**, auch wenn er älter ist. Das
 *    ist genau der Weg, auf dem ein entferntes Gerät seinen alten Schlüssel
 *    wieder anbieten würde.
 *  • **Ein Nachfolger wird hier nicht übernommen.** Er kommt allein über den
 *    Rotations-Handschlag ({@link adoptAccountKeyFromIssuer}), dessen Aussteller
 *    noch in der Geräte-Registry stehen muss. Über den Topf käme sonst auch der
 *    Gegen-Wechsel eines entfernten Geräts herein, solange ein übriges Gerät noch
 *    Umschläge mit dem alten Konto-Geheimnis liest.
 *  • **Ein Gerät, das schon einmal gewechselt hat, läuft in keinen fremden
 *    Schlüssel mehr zusammen** — und ein Schlüssel, der älter ist als
 *    {@link CONVERGE_WINDOW_MS}, auch nicht.
 * Läuft dieses Gerät doch zusammen, schreibt es darüber eine Nachfolge-Aussage
 * (`merge`): ein Kontakt, der am unterlegenen Schlüssel hängt, folgt damit dem
 * siegreichen.
 */
function mergeAccountKey(incoming: AccountKeyRecord | null | undefined): Promise<boolean> {
  return serialisedKeyWrite(() => mergeAccountKeyNow(incoming));
}

/** The shape a received record needs before anything else is asked of it. */
function wellShaped(incoming: AccountKeyRecord | null | undefined): incoming is AccountKeyRecord {
  return ask<boolean>({ q: "shape", incoming: wire(incoming) });
}

/**
 * 1843: whether a foreign key converges into the stored one — `"announce"`:
 * ours stays and is offered again; `"refuse"`: nothing happens; `"take"`.
 * A device that ever changed its key converges into no foreign key; one whose
 * key the incoming chain names as a predecessor gets a successor only by the
 * handshake; the older key wins; a key older than the window stays.
 */
function convergeVerdict(incoming: AccountKeyRecord, local: AccountKeyRecord, localRetired: boolean): "announce" | "refuse" | "take" {
  // „announce": unser Schlüssel ist der stabilere → das andere Gerät übernimmt
  // UNSEREN beim nächsten Treffen; unseren Stand erneut ankündigen, damit die
  // Konvergenz auch ohne weiteren Auslöser greift. (core: ältester gewinnt,
  // bei Gleichstand der kleinere öffentliche Schlüssel)
  return ask<"announce" | "refuse" | "take">({ q: "converge", incoming: JSON.stringify(incoming), local: JSON.stringify(local), localRetired });
}

async function mergeAccountKeyNow(incoming: AccountKeyRecord | null | undefined): Promise<boolean> {
  if (!wellShaped(incoming)) return false;
  const incomingLineage = await verifiedLineage(incoming.lineage);
  // 1843s: Über den Topf wird NICHTS abgelegt — in der Übergangszeit nach dem
  // Entfernen kann hier auch das entfernte Gerät schreiben. Die Kette zählt nur
  // für die Urteile unten.
  const local = loadStored();
  if (local && accountPublicKeyMatches(local.publicKeyJwk, incoming.publicKeyJwk)) {
    // Derselbe Schlüssel — höchstens die Kette ist länger geworden. 2943: nur
    // Aussagen, die auf UNSEREN Schlüssel zulaufen; die eigene Kette wird nie
    // verdrängt (16 selbstgemachte Paare könnten sonst K1→K2 hinausschieben).
    const merged = chainedLineage(local.publicKeyJwk, local.lineage, incomingLineage);
    if (merged.length !== (local.lineage?.length ?? 0) && storedStillIs(local)) {
      // 2943 (E LOW 13): the save result counts — a failed write leaves the
      // longer chain unstored; say so instead of silently pretending. The next
      // exchange offers the chain again (nothing was announced from it).
      if (!saveStored(local, merged)) {
        console.warn("[account-key] lineage not stored (storage full?) — retried on next sync");
      }
    }
    return false;
  }
  // 2943: Der private Teil muss zum öffentlichen passen — sonst ersetzte ein
  // Paar mit Müll-Bytes unseren Schlüssel, und jede Unterschrift wäre ungültig.
  if (!(await privateMatchesPublic(incoming))) return false;
  if (await isAccountKeyRetired(incoming.publicKeyJwk, incomingLineage)) {
    if (local) announceAccountKey(local);
    return false;
  }
  if (local) {
    // Die mitreisende Kette zählt hier mit: benennt sie UNSEREN Schlüssel als
    // Vorgänger, ist der eingehende ein Nachfolger — und der kommt nur über den
    // Handschlag (siehe oben), nie über den Topf.
    const verdict = convergeVerdict(incoming, local, await isAccountKeyRetired(local.publicKeyJwk, incomingLineage));
    if (verdict === "announce") announceAccountKey(local);
    if (verdict !== "take") return false;
  }
  const merge = local
    ? await createAccountKeySuccession("merge", local, incoming)
    : null;
  // 2943: Ohne Nachfolge-Aussage kein Wechsel — Kontakte am alten Schlüssel
  // könnten dem neuen sonst nicht folgen.
  if (local && !merge) return false;
  const rec: AccountKeyRecord = {
    publicKeyJwk: incoming.publicKeyJwk,
    privateKeyJwk: incoming.privateKeyJwk,
    createdAt: incoming.createdAt,
    lineage: unionLineage(incomingLineage, merge ? [merge] : []),
  };
  // 2943: Hat sich der Datensatz während der Prüfungen geändert (paralleler
  // Erzeuger), lieber diesmal nichts tun — der nächste Abgleich kommt wieder.
  if (!storedStillIs(local)) return false;
  // Nicht abgelegt heisst NICHT uebernommen: sonst signierte dieses Geraet seine
  // Geraete-Listen mit einem Schluessel, der nach dem naechsten Start weg ist.
  // `false` ist hier die harmlose Richtung — der Schluessel kommt beim naechsten
  // Abgleich wieder (1409m).
  keepRetiredPrivate(local);
  if (!saveStored(rec)) return false;
  if (merge) await absorbAccountKeySuccessions([merge], OWN_ORIGIN);
  afterLocalKeyChanged();
  return true;
}

/**
 * 1843: Der Konto-Schlüssel, den das ENTFERNENDE Gerät beim Rotations-Handschlag
 * mitschickt — übernommen nur hier, und nur, nachdem der Handschlag den
 * Aussteller geprüft hat (Unterschrift gegen die Konto-Geräte-Liste UND noch in
 * der Geräte-Registry, `account-secret-rotation.ts`). Das entfernte Gerät steht
 * dort nicht mehr; es kann darum keinen eigenen Wechsel unterschieben.
 *
 * Der Datensatz muss seine Kette mitbringen, und sie muss auf genau diesen
 * Schlüssel enden. Ein abgelöster Schlüssel wird nie übernommen.
 *
 * Haben zwei übrige Geräte GLEICHZEITIG je ein Gerät entfernt, gibt es zwei
 * ehrliche Nachfolger. Beide Geräte kommen dann auf denselben: den mit dem
 * kleineren Fingerabdruck. Der unterlegene läuft über eine `merge`-Aussage in
 * ihn hinein — so hat der gemeinsame Vorgänger bei jedem Kontakt wieder genau
 * EIN Ende und bleibt nicht mehrdeutig.
 */
export function adoptAccountKeyFromIssuer(incoming: AccountKeyRecord | null | undefined): Promise<boolean> {
  return serialisedKeyWrite(() => adoptAccountKeyFromIssuerNow(incoming));
}

async function adoptAccountKeyFromIssuerNow(incoming: AccountKeyRecord | null | undefined): Promise<boolean> {
  if (!wellShaped(incoming)) return false;
  const lineage = await verifiedLineage(incoming.lineage);
  const last = lineage[lineage.length - 1];
  if (!last || !accountPublicKeyMatches(last.next, incoming.publicKeyJwk)) return false;
  // 2943: auch vom geprüften Aussteller nur ein Paar, das zusammenpasst.
  if (!(await privateMatchesPublic(incoming))) return false;
  // Der Aussteller ist geprüft (Handschlag) — die Kette ist die eigene.
  await absorbAccountKeySuccessions(lineage, OWN_ORIGIN);
  const local = loadStored();
  if (local && accountPublicKeyMatches(local.publicKeyJwk, incoming.publicKeyJwk)) {
    const merged = unionLineage(local.lineage, lineage);
    if (merged.length !== (local.lineage?.length ?? 0) && !saveStored(local, merged)) return false;
    return true;
  }
  let winner: AccountKeyRecord = { ...incoming, lineage };
  let loser: AccountKeyRecord | null = local;
  if (local && (local.lineage?.length ?? 0) > 0 && !(await isAccountKeyRetired(local.publicKeyJwk))) {
    // Zwei ehrliche Nachfolger — deterministisch EINEN wählen.
    const fpLocal = await accountKeyFingerprint(local.publicKeyJwk);
    const fpIncoming = await accountKeyFingerprint(incoming.publicKeyJwk);
    if (fpLocal && fpLocal < fpIncoming) { winner = local; loser = { ...incoming, lineage }; }
  }
  if (await isAccountKeyRetired(winner.publicKeyJwk)) return false;
  const loserLive = !!loser && !(await isAccountKeyRetired(loser.publicKeyJwk));
  const merge = loser && loserLive
    ? await createAccountKeySuccession("merge", loser, winner)
    : null;
  // 2943: Ein lebender Verlierer ohne Nachfolge-Aussage hieße: seine Kontakte
  // verlören den Anschluss. Dann nicht wechseln.
  if (loserLive && !merge) return false;
  if (!storedStillIs(local)) return false;
  const rec: AccountKeyRecord = {
    publicKeyJwk: winner.publicKeyJwk,
    privateKeyJwk: winner.privateKeyJwk,
    createdAt: winner.createdAt,
    lineage: unionLineage(unionLineage(loser?.lineage, winner.lineage), merge ? [merge] : []),
  };
  const changed = !local || !accountPublicKeyMatches(local.publicKeyJwk, rec.publicKeyJwk);
  if (changed) keepRetiredPrivate(local);
  if (loser && !accountPublicKeyMatches(loser.publicKeyJwk, rec.publicKeyJwk)) keepRetiredPrivate(loser);
  if (!saveStored(rec)) return false;
  if (merge) await absorbAccountKeySuccessions([merge], OWN_ORIGIN);
  if (changed || merge) afterLocalKeyChanged();
  return true;
}

/**
 * 1843: Den Konto-Schlüssel beim Entfernen eines Geräts WECHSELN.
 *
 * Ein neues Paar entsteht, beide Schlüssel unterschreiben „alt → neu", und der
 * alte private Teil verlässt den Datensatz, mit dem unterschrieben wird — das
 * entfernte Gerät hat ihn ja, er soll nichts mehr ausweisen. Nur zum Öffnen
 * alter Download-Freigaben bleibt er auf DIESEM Gerät liegen
 * ({@link findOwnAccountKeyByFingerprint}). Was vorher mit ihm unterschrieben wurde, bleibt
 * nachrechenbar: dafür genügt der öffentliche Teil, und der steht in der Kette.
 *
 * ⚠️ REIHENFOLGE. Der neue private Teil darf nie mit dem ALTEN Konto-Geheimnis
 * verschlüsselt hinausgehen — genau das liest das entfernte Gerät noch. Darum
 * kündigt diese Funktion NICHTS an; der Aufrufer
 * (`beginAccountSecretRotation`) ruft sie, während der Geräte-Abgleich steht
 * und nachdem das neue Geheimnis gilt. Die übrigen Geräte bekommen den Schlüssel
 * über den Handschlag und danach über den normalen Abgleich — beides schon mit
 * dem neuen Geheimnis.
 *
 * Null, wenn kein Schlüssel da ist oder etwas scheitert — dann bleibt der alte.
 */
export function rotateAccountKeyForRemoval(): Promise<AccountKeyRecord | null> {
  return serialisedKeyWrite(rotateAccountKeyForRemovalNow);
}

async function rotateAccountKeyForRemovalNow(): Promise<AccountKeyRecord | null> {
  const local = loadStored();
  if (!local) return null;
  try {
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const at = nowIso();
    const succession = await createAccountKeySuccession("rotate", local, { publicKeyJwk, privateKeyJwk }, at);
    if (!succession) return null;
    const rec: AccountKeyRecord = {
      publicKeyJwk,
      privateKeyJwk,
      createdAt: at,
      lineage: unionLineage(local.lineage, [succession]),
    };
    if (!storedStillIs(local)) return null;
    keepRetiredPrivate(local);
    if (!saveStored(rec)) return null;
    await absorbAccountKeySuccessions([succession], OWN_ORIGIN);
    afterLocalKeyChanged();
    return rec;
  } catch {
    return null;
  }
}

/** 1843: Die eigene Nachfolge-Kette zum Mitschicken (leer, solange nie gewechselt wurde). */
export function getAccountKeyLineage(as?: string | null): AccountKeySuccession[] {
  // 3301 (H2b): a further identity's key has never been replaced — no lineage.
  if (furtherIdentityOfDevice(as)) return [];
  return JSON.parse(ask<string>({ q: "lineage" }));
}

/** 1843: Der eigene Datensatz für den Rotations-Handschlag — privat, nur für den versiegelten Umschlag. */
export function getAccountKeyRecordForRotation(): AccountKeyRecord | null {
  return loadStored();
}

/**
 * 1559: Die zwei Nachweise touch-frei sicherstellen, mit denen der eigene
 * Konto-Schlüssel im Koppel-Payload reist — die Beglaubigung durch den
 * Geräte-Schlüssel (834) und die Geräte-Bindung durch den Konto-Schlüssel
 * selbst. Nur die erste braucht auf einem Fingerabdruck-Konto einen Touch und
 * bleibt hier darum ggf. aus; die zweite geht immer.
 *
 * Dynamisch geladen, weil `account-key-cert.ts` seinerseits von hier den
 * öffentlichen Konto-Schlüssel holt — statisch wäre das ein Ring. Fehler werden
 * geschluckt: ohne Nachweise koppelt alles weiter, es fehlt nur der Anker
 * (benannte Restfläche, siehe `provenAccountAnchor`).
 */
function ensureAccountAnchorProofsSoon(): void {
  void import("@/app/lib/account-key-cert")
    .then(async ({ ensureAccountKeyCert, ensureAccountDeviceBinding }) => {
      await ensureAccountKeyCert({ allowTouch: false });
      await ensureAccountDeviceBinding();
    })
    .catch(() => {});
}

// ── Registrierung am Verteiler (idempotent) ───────────────────────────────────
//
// Singleton-Topf mit EIGENER Konvergenz-Regel (ältester gewinnt statt LWW) —
// darum ein voller Topf-Eintrag mit eigenem applyUpsert statt registerSyncedValue.

let accountKeyWired = false;

export function initAccountKeySync(): void {
  if (accountKeyWired) return;
  accountKeyWired = true;
  // 1843: die bekannten Ablösungen früh laden — zwei synchrone Leser (Kontakt-
  // Ablage, Personen-Index) sehen sie erst danach.
  primeAccountKeyLineage();

  registerSyncPot<AccountKeyRecord>({
    pot: POT_ACCOUNT_KEY,
    idOf: () => ACCOUNT_KEY_ID,
    updatedAtOf: (rec) => rec.createdAt ?? "",
    applyUpsert: (rec) => mergeAccountKey(rec),
    applyRemove: () => false, // der Anker wird nie per Sync gelöscht
    /**
     * Hier reist auch ein Schluessel mit, der nur auf dem Nachhol-Brett liegt —
     * `loadStored` liest mit dem Nachhol-Brett (wie `readLocal`). Das ist Absicht (gepruefte
     * Beobachtung des Testers in 1409z), und es ist NICHT derselbe Fall wie
     * beim Anker-Satz oder der Geraete-Liste:
     *
     * Der Konto-Schluessel ist keine ERLAUBNIS, die jemandem etwas zugesteht,
     * sondern ein Anker, der ueber die Konvergenz „aeltester gewinnt" ohnehin
     * auf allen Geraeten derselbe wird. Und das Brett ueberlebt seit 1445t den
     * Neustart. Geht es doch verloren (kein IndexedDB), erzeugt dieses Geraet
     * einen zweiten — der ist JUENGER und verliert gegen den, den das
     * Geschwistergeraet noch hat; der Erste kommt also zurueck. In beide
     * Richtungen laeuft nichts auseinander.
     *
     * Die LIVE-Ankuendigung geht trotzdem nicht hinaus, wenn nichts liegt
     * ({@link ensureAccountKey} meldet dann `null`) — das war der gemessene
     * Schaden aus 1409l, und der ist zu.
     */
    readState: () => {
      const rec = loadStored();
      return rec ? [rec] : [];
    },
  });

  // Eigenen Schlüssel sicherstellen (erzeugt + kündigt an, falls noch keiner da ist).
  //
  // 1559: und ihn im selben Zug belegen. `createSharePayload` ist synchron und
  // liest die zwei Nachweise aus dem localStorage — sie müssen also schon
  // daliegen, wenn jemand seinen QR öffnet oder ein Sym-Pairing hinausgeht.
  // Genau dieselbe Vorsorge wie beim Signal-Bundle-Spiegel (454k). Ohne sie
  // trüge der erste Koppel-Payload nach jeder Neu-Einrichtung keinen Anker, und
  // die Gegenseite bände ihn nicht mehr — der ehrliche Weg verlöre still, was
  // 693 an Anzeige beiträgt.
  void ensureAccountKey().then((rec) => { if (rec) ensureAccountAnchorProofsSoon(); }).catch(() => {});
}

/**
 * The rules inside this module, for the vectors only
 * (`scripts/native-shared/vectors/account-key.ts`, 3906e).
 */
export const accountKeyRulesForVectors = {
  loadStored, saveStored, keepRetiredPrivate, isAwaitingInitialSync, wellShaped, convergeVerdict,
  storedStillIs, chainedLineage, unionLineage, mergeAccountKey,
};
