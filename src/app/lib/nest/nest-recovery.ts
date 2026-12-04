/**
 * Konto-Rettung über das Nest (867) — hinterlegen und zurückholen.
 *
 * ZWEI RICHTUNGEN, ZWEI VERSCHIEDENE SCHLÜSSEL — das ist der Kern:
 *
 *  1. HINTERLEGEN (`depositRecoveryVault`) läuft auf einem Gerät, das alles hat.
 *     Es verschließt Konto-Anker + Konto-Geheimnis mit dem aus dem EUDI-Nachweis
 *     abgeleiteten Schlüssel (`auth/eudi-recovery.ts`) und schiebt den Umschlag
 *     über den normalen gekoppelten Kanal (Konto-Bearer) aufs Nest.
 *
 *  2. ZURÜCKHOLEN (`recoverAccountFromNest`) läuft auf einem NACKTEN Gerät — es
 *     hat kein Konto-Geheimnis, also auch nicht den Konto-Bearer. Darum weist es
 *     sich mit der Marke aus dem EUDI-Nachweis aus (`recoveryId`) und braucht
 *     KEINEN der Transport-Wege. Reines `fetch` + `openSealedRecoveryVault`.
 *
 * WAS DAS NEST DAVON SIEHT: die Marke und einen verschlossenen Umschlag. Öffnen
 * kann es ihn nicht — der Schlüssel dazu entsteht nur auf dem Gerät des
 * Besitzers aus seinem Nachweis. Der Aregoland-Server sieht gar nichts: die
 * Verbindung geht direkt ans Konto-eigene Speicher-Gerät, wie die Datei-Bytes.
 *
 * ADRESSE DES NESTS: Die kennt ein frisch aufgesetztes Gerät nicht mehr (sie lag
 * in `aregoland_nest_endpoints` auf dem verlorenen Gerät). Sie kann NICHT vom
 * Server kommen — er speichert nichts und soll auch nicht wissen, wo die Nester
 * stehen. Der Mensch tippt sie beim Zurückholen ein; es ist dieselbe Adresse, die
 * er beim Einrichten des Nests eingetippt hat.
 */

import { activeSignalIdentityId } from "@/app/lib/signal/identity-scope";
import { accountRecoveryKeyForVault, identitiesForVault } from "@/app/lib/identities/identity-recovery";
import { getEudiHash, getVerwalter } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { getAccountSecret } from "@/app/auth/account-secret";
import {
  deriveEudiRecoveryMaterial, ensureLocalEudiProof, eudiProofFingerprint,
  generateSelfEudiProofValue, getLocalEudiProof, openSealedRecoveryVault,
  recoveryVaultFingerprint, sealRecoveryVault, setLocalEudiProof,
  type EudiProof, type RecoveryVault,
} from "@/app/auth/eudi-recovery";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { localKey } from "@/app/lib/local-store";
import { actCard, cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { getAccountProofRecord } from "@/app/auth/account-proof-fp";

// 3835l: the vault, the deposit memo and the health verdict are the core's
// (`core/src/cards/cloud/nest_pieces.rs`); the network and the sealing stay here.
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestPieces: q });
/** 5200h: the recovery's flow is the core's (`nest_recovery.rs`, part `nestRecovery`). */
const flow = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestRecovery: { q, ...args } });
const flowJson = <T>(q: string, args: Record<string, unknown> = {}): T => JSON.parse(flow<string>(q, args)) as T;
const fj = (v: unknown): string => JSON.stringify(v === undefined ? null : v);

/** Merker: welcher Stand liegt auf welchen Nestern? (nur lokal, reine Anzeige) */
localKey("aregoland_eudi_recovery_deposited", {
  stays: "cache",
  why: "Anzeige-Merker, welcher Rettungs-Stand auf welchen Nestern liegt.",
});

/** Wie lange wir beim Abholen auf ein Nest warten (es antwortet direkt, kein Server). */
// 5200h: the recovery request's wait (15 s) is the core's (`flow("limits")`).

export interface RecoveryDepositState {
  /** Fingerabdruck des zuletzt hinterlegten Tresor-Inhalts. */
  fingerprint: string;
  /**
   * Fingerabdruck des NACHWEISES, unter dem er verschlossen wurde. Ohne den
   * würde ein Nachweis-Wechsel unbemerkt bleiben: der Tresor sähe „aktuell" aus,
   * ließe sich mit dem aufgeschriebenen Nachweis aber nicht mehr öffnen.
   */
  proofFingerprint: string;
  /**
   * Die Marke, unter der er auf den Nestern liegt. Damit lässt sich der echte
   * Stand am Nest prüfen, OHNE den Nachweis erneut durch PBKDF2 zu schicken.
   * Liegt neben dem Nachweis selbst — also kein zusätzliches Geheimnis.
   */
  recoveryId: string;
  /** Adressen, auf denen er liegt. */
  urls: string[];
  /** ISO-Zeit der letzten Hinterlegung. */
  at: string;
}

export interface RecoveryDepositResult {
  /** Auf mindestens einem Nest abgelegt? */
  ok: boolean;
  /** Adressen, die den Tresor angenommen haben. */
  stored: string[];
  /** Adressen, die nicht erreichbar waren. */
  failed: string[];
  /**
   * Adressen, auf denen schon eine Rettung mit einem ANDEREN Nachweis liegt.
   * Nicht überschrieben — das muss der Mensch ausdrücklich sagen (`replace`),
   * sonst wäre sein aufgeschriebener Nachweis still wertlos.
   */
  conflicts: string[];
}

/** Warum das Zurückholen nicht ging — jede Ursache hat eine eigene Klartext-Antwort. */
export type RecoveryFetchStatus =
  | "ok"
  /** Adresse antwortet nicht (falsch getippt, Nest aus, kein Netz). */
  | "unreachable"
  /** Nest erreichbar, aber dort liegt keine Rettung. */
  | "no_vault"
  /** Marke passt nicht bzw. Umschlag lässt sich nicht öffnen → falscher Nachweis. */
  | "denied";

export interface RecoveryFetchResult {
  status: RecoveryFetchStatus;
  vault?: RecoveryVault;
  /** Die abgeleitete Marke (nur bei `ok`) — der Aufrufer merkt sie sich, damit er
   *  den Stand später prüfen kann, ohne erneut abzuleiten. */
  recoveryId?: string;
  /** ISO-Zeit der Hinterlegung (nur bei `ok`). */
  storedAt?: string;
}

// ── Hinterlegen ──────────────────────────────────────────────────────────────

/**
 * Baut den Tresor aus dem aktuellen Stand DIESES Geräts. `null`, wenn dem Gerät
 * etwas fehlt, ohne das die Rettung wertlos wäre (kein Konto-Anker / kein
 * Konto-Geheimnis) — dann ist es selbst noch kein vollwertiges Konto-Gerät.
 *
 * Bewusst `getAccountSecret` statt `ensureAccountSecret`: Wir wollen hier NIE ein
 * Geheimnis erzeugen. Ein Gerät ohne Geheimnis hätte sonst eines gewürfelt und
 * einen Tresor hinterlegt, mit dem sich später nichts entschlüsseln lässt.
 */
export function buildRecoveryVault(): RecoveryVault | null {
  // 3301 (F4): the vault is the ACCOUNT's — built only while the main identity
  // runs here. With a separated profile active, the plain keys hold that
  // profile's secret, which must never stand in the account's place.
  // 876: guardians only for a child account; 3301 (F4): the person's
  // identities, so a lost phone takes none of them (the core builds it).
  const main = activeSignalIdentityId() === null;
  const eudiHash = main ? getEudiHash() : null;
  const accountSecret = main ? getAccountSecret() : null;
  const child = main && !!eudiHash && !!accountSecret && isChildAccount();
  const text = rules<string | null>({
    q: "vault", main, eudiHash, secret: accountSecret, child,
    guardians: child ? JSON.stringify(getVerwalter()) : undefined,
    createdAt: new Date().toISOString(),
    identities: main && eudiHash && accountSecret ? JSON.stringify(identitiesForVault()) : undefined,
  });
  if (text === null) return null;
  const vault = JSON.parse(text) as RecoveryVault;
  // 5713: this device's account recovery key rides along (the core's vault
  // does not know it; a vault without one stays what it was).
  const key = accountRecoveryKeyForVault();
  return key ? { ...vault, account_recovery_jwk: key } : vault;
}

/**
 * Verschließt den aktuellen Stand und legt ihn auf ALLEN eingetragenen Nestern ab.
 * Mehrere Nester sind gewollt: je mehr Orte, desto sicherer der Weg zurück — der
 * Umschlag ist überall derselbe und überall verschlossen.
 */
export async function depositRecoveryVault(opts: {
  proof?: EudiProof;
  /** Eine fremde Rettung auf dem Nest ausdrücklich ersetzen (nach Rückfrage). */
  replace?: boolean;
} = {}): Promise<RecoveryDepositResult> {
  if (!cardsReady()) await whenCards();
  const vault = buildRecoveryVault();
  const transport = getNestByteTransport();
  const urls = transport.getEndpoints().map((e) => e.url);
  if (flow<boolean>("depositEmpty", { vault: !!vault, urls: urls.length })) return { ok: false, stored: [], failed: urls, conflicts: [] };

  const proof = opts.proof ?? ensureLocalEudiProof();
  const mat = await deriveEudiRecoveryMaterial(proof);
  const sealed = await sealRecoveryVault(mat, vault!);

  const answers: Array<[string, string]> = [];
  for (const url of urls) {
    const res = await transport.pushRecoveryVault(url, {
      recoveryId: mat.recoveryId, sealed, replace: opts.replace,
    });
    answers.push([url, res]);
  }
  // 5200h: taken, another proof there, not reachable — and the memo only when one took it.
  const sorted = flowJson<RecoveryDepositResult & { save: boolean }>("depositSort", { answers: fj(answers) });
  const { stored, failed, conflicts } = sorted;
  if (sorted.save) {
    saveDepositState({
      fingerprint: await recoveryVaultFingerprint(vault!),
      proofFingerprint: await eudiProofFingerprint(proof),
      recoveryId: mat.recoveryId,
      urls: stored,
      at: new Date().toISOString(),
    });
  }
  return { ok: sorted.ok, stored, failed, conflicts };
}

/**
 * Wirft den hinterlegten Tresor von allen eingetragenen Nestern weg.
 *
 * Den Merker löschen wir NUR, wenn wirklich jedes Nest bestätigt hat. Sonst
 * hieße „gelöscht" in der Oberfläche, dass auf einem gerade nicht erreichbaren
 * Nest weiter ein Tresor mit dem Konto-Geheimnis liegt — und die App wüsste
 * nichts mehr davon. Wer löscht, weil sein Nachweis in falsche Hände geraten ist,
 * bliebe damit angreifbar und würde es nicht einmal merken.
 */
export async function dropRecoveryVault(): Promise<{ ok: boolean; failed: string[] }> {
  if (!cardsReady()) await whenCards();
  const transport = getNestByteTransport();
  const urls = transport.getEndpoints().map((e) => e.url);
  const failed: string[] = [];
  for (const url of urls) {
    if (!await transport.dropRecoveryVault(url)) failed.push(url);
  }
  const done = flow<boolean>("dropDone", { failed: failed.length });
  if (done) clearDepositState();
  return { ok: done, failed };
}

// ── Merker: passt das Hinterlegte noch zum aktuellen Stand? ───────────────────

export function getDepositState(): RecoveryDepositState | null {
  const text = rules<string | null>({ q: "depositState" });
  if (text === null) return null;
  const s = JSON.parse(text) as RecoveryDepositState;
  return { fingerprint: s.fingerprint, proofFingerprint: s.proofFingerprint, recoveryId: s.recoveryId, urls: s.urls, at: s.at };
}

function saveDepositState(state: RecoveryDepositState): void {
  actCard(CoreCard.Cloud, { nestPieces: { op: "saveDeposit", state: JSON.stringify(state) } });
}

/**
 * Merkt nach einer geglückten WIEDERHERSTELLUNG, dass auf diesem Nest schon eine
 * passende Rettung liegt — das Gerät hat sie ja gerade selbst von dort geöffnet.
 *
 * Ohne das stünde auf dem frisch geretteten Gerät „Kein Weg zurück hinterlegt",
 * obwohl genau dieser Weg es gerade gerettet hat. Also eine falsche Warnung.
 */
export async function recordRecoveredDeposit(
  vault: RecoveryVault, proof: EudiProof, url: string, recoveryId: string,
): Promise<void> {
  if (!cardsReady()) await whenCards();
  saveDepositState({
    fingerprint: await recoveryVaultFingerprint(vault),
    proofFingerprint: await eudiProofFingerprint(proof),
    recoveryId,
    urls: [url],
    at: vault.created_at || new Date().toISOString(),
  });
}

function clearDepositState(): void {
  actCard(CoreCard.Cloud, { nestPieces: { op: "clearDeposit" } });
}

/**
 * Ist der hinterlegte Tresor noch aktuell? `false` heißt: auffrischen.
 *
 * Der wichtige Fall ist die Konto-Geheimnis-Rotation (685, nach einer
 * Geräte-Entfernung): danach öffnet der alte Tresor zwar noch, liefert aber ein
 * Geheimnis, mit dem sich nichts Neues mehr lesen lässt. Ebenso, wenn ein Nest
 * dazugekommen ist, das den Tresor noch gar nicht hat.
 */
/** Wie es um den Weg zurück WIRKLICH steht (Merker + Nachfrage beim Nest). */
export type RecoveryHealth =
  /** Noch nie hinterlegt. */
  | "none"
  /** Der Stand passt nicht mehr (Konto-Geheimnis rotiert oder Nachweis gewechselt). */
  | "stale"
  /** Auf JEDEM erreichbaren Nest fehlt der Tresor oder liegt eine fremde Marke. */
  | "missing"
  /** Auf mindestens einem Nest liegt er richtig, auf einem anderen nicht. */
  | "partial"
  /** Kein Nest erreichbar — der letzte bekannte Stand ist alles, was wir wissen. */
  | "unknown"
  /** Geprüft und in Ordnung. */
  | "ok";

export interface RecoveryHealthResult {
  health: RecoveryHealth;
  /** Nester, auf denen der erwartete Tresor liegt. */
  goodUrls: string[];
  /** Erreichbare Nester ohne den erwarteten Tresor (fehlt oder fremde Marke). */
  badUrls: string[];
}

/**
 * Prüft den Weg zurück — und zwar am ECHTEN Stand, nicht nur am eigenen Merker.
 *
 * Warum die Nachfrage sein muss: Der Merker sagt nur, was dieses Gerät zuletzt
 * getan hat. Wurde das Nest neu aufgesetzt, hat ein anderes Gerät die Rettung
 * ersetzt oder gelöscht — die Karte leuchtete weiter grün, und der Mensch
 * erführe es erst in dem Moment, in dem er die Rettung braucht. Genau dann ist es
 * zu spät. Die Nachfrage kostet einen kleinen HTTP-Aufruf ans eigene Gerät und
 * KEINE erneute Ableitung (die Marke liegt im Merker).
 */
export async function checkRecoveryHealth(): Promise<RecoveryHealthResult> {
  if (!cardsReady()) await whenCards();
  // 5200h: the order none → stale → missing → the Nests' answers is the core's (`healthPre`).
  const state = getDepositState();
  type Pre = "none" | "askCurrent" | "stale" | "askUrls" | "missing" | "ask";
  if (flow<Pre>("healthPre", { state: !!state }) === "none" || !state) return { health: "none", goodUrls: [], badUrls: [] };
  const current = await isDepositContentCurrent();
  if (flow<Pre>("healthPre", { state: true, current }) === "stale") return { health: "stale", goodUrls: [], badUrls: [] };

  const transport = getNestByteTransport();
  const urls = transport.getEndpoints().map((e) => e.url);
  if (flow<Pre>("healthPre", { state: true, current, urls: urls.length }) === "missing") return { health: "missing", goodUrls: [], badUrls: [] };

  // Nicht erreichbar sagt nichts über den Tresor aus; ohne gemerkte Marke
  // (Merker aus einer früheren Fassung) reicht „liegt was da" (the core decides).
  const answers: Array<[string, string | null]> = [];
  for (const url of urls) {
    const res = await transport.fetchRecoveryState(url);
    answers.push([url, res ? JSON.stringify(res) : null]);
  }
  const v = rules<RecoveryHealthResult>({ q: "health", recoveryId: state.recoveryId, answers });
  return { health: v.health, goodUrls: v.goodUrls, badUrls: v.badUrls };
}

/**
 * Nur der INHALT (Tresor-Stand + Nachweis) — ohne die Frage, ob jede eingetragene
 * Adresse ihn hat.
 *
 * Getrennt, weil der stille Auffrisch-Lauf beim Start ausschließlich hieran
 * hängen darf: Liegt auf einem zweiten Nest eine fremde Rettung (409, wird nicht
 * überschrieben), bliebe die Adress-Prüfung für immer „nicht abgedeckt" — und der
 * Start würde bei JEDEM Start erneut ableiten (200k PBKDF2) und erneut ins 409
 * laufen. Das Abdecken einer weiteren Adresse ist Sache der Karte, nicht des
 * stillen Laufs.
 */
async function isDepositContentCurrent(): Promise<boolean> {
  const state = getDepositState();
  if (!state) return false;
  const vault = buildRecoveryVault();
  // Auch der Nachweis muss noch derselbe sein — sonst öffnet der aufgeschriebene
  // den Tresor nicht mehr. Fehlt der Fingerabdruck im Merker, gilt das als NICHT
  // aktuell (5200h: the core's `current`, over the vault's and the proof's fingerprints).
  const proof = getLocalEudiProof();
  return flow<boolean>("current", {
    vault: !!vault, vaultFp: fj(vault ? await recoveryVaultFingerprint(vault) : null), stateFp: fj(state.fingerprint),
    proof: !!proof, proofFp: fj(proof ? await eudiProofFingerprint(proof) : null), stateProofFp: fj(state.proofFingerprint),
  });
}

/**
 * Vergibt einen FRISCHEN Nachweis und legt die Rettung damit neu ab — ersetzt
 * dabei ausdrücklich, was auf den Nestern liegt.
 *
 * Wofür: nach dem Entfernen eines Geräts. Das Konto-Geheimnis rotiert dann (685),
 * die Rettung wird aufgefrischt — aber unter dem BISHERIGEN Nachweis. Wer diesen
 * Nachweis kennt (z.B. das entfernte Gerät), käme also weiter an das frische
 * Geheimnis. Ein neuer Nachweis schneidet das ab. Der Mensch muss ihn allerdings
 * neu aufschreiben; darum passiert das NIE von selbst.
 *
 * ACHTUNG bei `failed`: Ein gerade nicht erreichbares Nest hält weiter den alten
 * Tresor unter der alten Marke — der alte Nachweis öffnet ihn dort also noch. Der
 * Aufrufer MUSS das sichtbar machen (die Karte tut es), sonst hält der Mensch den
 * alten Nachweis für tot, obwohl er es nicht ist. Der Merker führt das Nest nicht
 * als abgedeckt, die Karte bleibt darum auf „bitte auffrischen" stehen.
 */
export async function renewRecoveryProof(): Promise<RecoveryDepositResult & { proof: EudiProof | null }> {
  const fresh: EudiProof = { source: "self", value: generateSelfEudiProofValue() };
  const res = await depositRecoveryVault({ proof: fresh, replace: true });
  // Erst festschreiben, wenn er wirklich irgendwo liegt — sonst zeigte die App
  // einen Nachweis an, zu dem es keinen Tresor gibt.
  if (flow<boolean>("renewKeep", { ok: res.ok })) setLocalEudiProof(fresh);
  // Den frischen Nachweis MITGEBEN, nicht die Karte ihn aus dem Speicher
  // zurücklesen lassen: schlägt das Schreiben still fehl (voller Speicher), läse
  // sie den ALTEN zurück und forderte zum Aufschreiben auf — der Mensch notierte
  // einen Nachweis, der den neuen Tresor nicht öffnet.
  return { ...res, proof: res.ok ? fresh : null };
}

/**
 * Frischt eine veraltete Hinterlegung still auf. Wird beim App-Start gerufen —
 * ohne das bliebe nach jeder Geheimnis-Rotation ein Tresor liegen, der zwar
 * aufgeht, aber nichts mehr aufsperrt. Keine Rückmeldung, kein Lärm: hat der
 * Nutzer nie hinterlegt (kein Merker), passiert hier NICHTS — die Rettung ist
 * eine bewusste Entscheidung, die niemand ungefragt für ihn trifft.
 */
export async function refreshRecoveryDepositIfStale(): Promise<void> {
  // 3835l: the memo is the core's (cards module) — this runs at the start.
  if (!cardsReady()) await whenCards();
  // 5356bx (CEO option A): with a recovery key (record v:2) the rescue is the
  // sealed copy at Aregoland (`recovery-copy-deposit.ts`). The vault on the
  // Nest, sealed with the written-down proof, is no longer refreshed and goes
  // once; its memo clears only when every Nest confirmed, so an unreachable
  // one is tried again at the next start. Accounts without a key keep it.
  if (getAccountProofRecord()?.v === 2) {
    if (getDepositState()) await dropRecoveryVault();
    return;
  }
  // 5200h: only with a memo and a proof, and only when the deposit is not current (the core's `refreshDue`).
  // NIE `ensureLocalEudiProof` im stillen Lauf: fehlt der Nachweis lokal (Speicher
  // voll beim Schreiben, teilweise gelöschter Speicher), würfelte der App-Start
  // ungefragt einen neuen, den der Mensch nie zu sehen bekommt — und die Karte
  // zeigte ab da einen Nachweis an, der nichts öffnet.
  const state = !!getDepositState();
  const proof = getLocalEudiProof();
  if (flow<string>("refreshDue", { state, proof: !!proof }) === "no") return;
  if (flow<string>("refreshDue", { state, proof: !!proof, current: await isDepositContentCurrent() }) !== "deposit") return;
  await depositRecoveryVault({ proof: proof! });
}

// ── Zurückholen (auf dem nackten Gerät) ──────────────────────────────────────

/**
 * Holt den Tresor von EINEM Nest und öffnet ihn mit dem Nachweis.
 *
 * Läuft OHNE Konto-Geheimnis und ohne Transport — genau darum geht es. Die
 * einzige Berechtigung ist die aus dem Nachweis abgeleitete Marke; passt sie
 * nicht, gibt das Nest nichts heraus (401), und selbst der Umschlag allein
 * brächte nichts.
 */
export async function recoverAccountFromNest(url: string, proof: EudiProof): Promise<RecoveryFetchResult> {
  if (!cardsReady()) await whenCards();
  // 5200h: an http(s) address, the answers' mapping and the vault's opening are the core's.
  const base = flow<string | null>("recoverBase", { url });
  if (base === null) return { status: "unreachable" };

  const mat = await deriveEudiRecoveryMaterial(proof);

  let res: Response;
  try {
    res = await fetch(base + "/nest/recovery", {
      headers: { "Authorization": `Bearer ${mat.recoveryId}` },
      signal: AbortSignal.timeout(flowJson<{ recoverMs: number }>("limits").recoverMs),
    });
  } catch {
    return { status: "unreachable" };
  }
  // 404 deckt zwei Fälle ab, die für den Nutzer derselbe sind: hier liegt keine
  // Rettung — entweder nie hinterlegt oder ein Nest-Stand vor 867 (kennt die
  // Adresse gar nicht).
  const read = flow<RecoveryFetchStatus | "read">("recoverAnswer", { status: res.status, ok: res.ok });
  if (read !== "read") return { status: read };

  let payload: { sealed?: unknown; storedAt?: unknown };
  try { payload = await res.json(); } catch { return { status: "unreachable" }; }
  const found = flowJson<{ sealed?: string; status?: RecoveryFetchStatus }>("recoverPayload", { payload: fj(payload) });
  if (found.status) return { status: found.status };
  const sealed = found.sealed!;

  const vault = await openSealedRecoveryVault(mat, sealed);
  // Marke passte, Umschlag geht nicht auf → der Nachweis gehört zu einem anderen
  // Konto oder der Tresor ist beschädigt. Für den Nutzer dasselbe: kommt nicht rein.
  const opened = flowJson<{ status: RecoveryFetchStatus; storedAt?: string }>("recoverOpened", { opened: !!vault, storedAt: fj(payload?.storedAt) });
  if (opened.status !== "ok") return { status: opened.status };
  return {
    status: "ok",
    vault: vault!,
    recoveryId: mat.recoveryId,
    storedAt: opened.storedAt,
  };
}
