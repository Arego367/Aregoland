/**
 * 1301b — DIE WAHRHEIT ÜBER DAS EIGENE KONTO HOLT MAN, MAN LÄSST SIE SICH NICHT
 * SAGEN.
 *
 * DER BEFUND (gemessen, 1298 Schritt C). Vier Inbox-Zweige nahmen eine Aussage
 * über das eigene Konto aus dem Rumpf einer Nachricht, die jeder in den offenen
 * Relay-Raum `inbox:<Geräte-ID>` legen kann: „dein Konto ist gelöscht"
 * (`account_deleted`, `auth_error`), „deine Stufe ist jetzt N"
 * (`account_fsk_synced`), „du bist von deinen Verwaltern gelöst"
 * (`child_detached`). Eine rohe Verbindung ohne jede Anmeldung löschte damit ein
 * Konto unwiederbringlich (**S4**), hob die Stufe eines Kindes auf 18 (**R1**)
 * und löste es von seinen Verwaltern (**R2**).
 *
 * WARUM DIE NACHRICHT SELBST NICHT ZU RETTEN IST. Alle vier sind
 * SERVER-Nachrichten — der Server sagt seinem eigenen Gerät, was er über dessen
 * Konto weiß. Auf der Leitung ist das aber nicht zu belegen: die
 * Inbox-Verbindung trägt Server-Rahmen und relayte Fremd-Rahmen ununterscheidbar
 * nebeneinander, und eine beglaubigte Absender-Kennung gibt es für einen
 * Server-Rahmen gar nicht. „Kam über die Leitung" ist damit kein Nachweis,
 * sondern eine Behauptung (**S17**).
 *
 * DER WEG, DER DEN SERVER BEWEIST, liegt schon da und ist der zweite Kanal:
 * `GET /whoami/<Geräte-ID>` über HTTPS, mit Eigentümer-Nachweis in der Adresse
 * (`buildWhoamiUrl` — Signatur über `<id>whoami<ts>`, frisch innerhalb ±5 min).
 * TLS belegt, dass die Antwort vom Server kommt; die Signatur belegt dem Server,
 * dass wir fragen dürfen. Beides zusammen ist genau das, was der Rahmen auf der
 * Leitung nicht kann. Kein neuer Endpunkt, kein neues Paket (**P2**) — App.tsx
 * fragt beim Start ohnehin dieselbe Adresse.
 *
 * DIE BAUFORM IST NICHT NEU, SIE WIRD NUR AUSGEWEITET. `device_revoked` und
 * `device_suspended` machen das seit 685/1159 genau so: der Rahmen ist ein
 * REINER WECKRUF OHNE INHALT, und die Wahrheit holt und prüft das Gerät selbst
 * (`maybeCheckRevocation`, `maybeCheckSuspension`). Ein Angreifer kann damit
 * nichts erzwingen — er kann bestenfalls einen Abgleich auslösen, den das Gerät
 * ohnehin regelmäßig macht.
 *
 * ABWESENHEIT UND UNSICHERHEIT ÄNDERN NIE ETWAS (**S10**). Netz weg, Server
 * schweigt, Antwort unlesbar, 404 → `unbekannt`, und jeder Aufrufer lässt es
 * dann beim bestehenden Zustand. Das ist dieselbe harte Bedingung wie in
 * `device-revocation.ts`: ein ausgefallener, leerer oder übernommener Server darf
 * nichts erzwingen — und ein Angreifer, der den zweiten Kanal stört, erreicht
 * damit nur, dass gar nichts passiert.
 *
 * WAS DAS NICHT IST: ein Schutz gegen einen übernommenen Server (**S9**). Wer
 * den Server hat, kann `/whoami` beantworten, wie er will. Dagegen schützen wir
 * woanders — hier geht es allein darum, dass ein FREMDER ohne jede Anmeldung
 * nicht mehr für den Server sprechen kann.
 */

import { buildWhoamiUrl, type UserIdentity } from "@/app/auth/identity";
import { isAccountDeletedAnswer } from "@/app/auth/account-ended";

export type AccountTruth =
  /** Der Server führt dieses Konto als gelöscht (410, Grabstein). */
  | { status: 'deleted' }
  /**
   * Der Server antwortet: Konto lebt, kontoweite Stufe ist `fsk`.
   *
   * `alId` steht nur dabei, wenn der Eigentümer-Nachweis in der Adresse
   * aufgegangen ist — der Server gibt die eigene AL-ID seit 1245 nur noch gegen
   * Signatur heraus. Fehlt sie (Signieren fehlgeschlagen, etwa ein abgebrochener
   * Touch), bleibt sie `undefined`, und der Aufrufer lässt den bestehenden Wert
   * stehen, statt einen unbelegten zu schreiben.
   */
  | {
      status: 'ok'; fsk: number; alId?: string;
      /** 3304i: the age the EU wallet confirmed (0 = none), owner answer only. */
      ageProven?: number;
      /**
       * 2941h: Der Grund eines Zwangstauschs (2.1.19), roh wie vom Server — nur
       * in der nachgewiesenen Antwort. Geprüft wird die Form erst beim Ablegen
       * (`noteForcedAlIdNotice`).
       */
      alIdForced?: unknown;
    }
  /** Nichts Verlässliches erfahren — der Aufrufer lässt alles, wie es ist. */
  | { status: 'unknown' };

/**
 * 3809: how long one whoami may take before it counts as `unknown` — three
 * asks with their pauses (1.5 s + 4 s) stay inside a 30 s test scenario.
 */
export const ACCOUNT_TRUTH_WAIT_MS = 7_000;

/**
 * Fragt den Server nach dem eigenen Konto — mit Eigentümer-Nachweis.
 *
 * Wirft nie. Jeder Fehlschlag ist `unknown`, nie `deleted`: eine Löschung auf
 * ein Netz-Problem hin wäre genau die Waffe, die es hier nicht geben soll.
 */
export async function askAccountTruth(identity: UserIdentity, waitMs = ACCOUNT_TRUTH_WAIT_MS): Promise<AccountTruth> {
  // 3809: a fetch on a stalled line never settles (iPhone, all HTTP stood
  // still) — and every caller waited with it. After `waitMs` it is `unknown`.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), waitMs);
  try {
    const url = await buildWhoamiUrl(identity);
    const r = await fetch(url, { signal: stop.signal });
    // 2941bj: a bare 410 (proxy, captive portal) is `unknown`, not `deleted`.
    if (await isAccountDeletedAnswer(r)) return { status: 'deleted' };
    if (!r.ok) return { status: 'unknown' };
    const data = await r.json();
    const fsk = (data as { fsk_stufe?: unknown })?.fsk_stufe;
    if (typeof fsk !== 'number' || ![0, 6, 12, 16, 18].includes(fsk)) return { status: 'unknown' };
    const alId = (data as { al_id?: unknown })?.al_id;
    const alIdForced = (data as { al_id_forced?: unknown })?.al_id_forced;
    const ageProven = (data as { age_proven?: unknown })?.age_proven;
    return {
      status: 'ok', fsk,
      ...(typeof ageProven === 'number' ? { ageProven } : {}),
      ...(typeof alId === 'string' && alId ? { alId } : {}),
      ...(alIdForced && typeof alIdForced === 'object' ? { alIdForced } : {}),
    };
  } catch {
    return { status: 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 1276: Steht dieses Kind beim Server noch unter mir? — für den Verwalter, dem
 * `child_detached` gemeldet wird.
 *
 * Gefragt wird nach dem EIGENEN Konto, mit Eigentümer-Nachweis
 * (`buildWhoamiUrl`), und gelesen wird `linked_children`. Bis 1276 fragte der
 * Verwalter nach der Stufe des KINDES, ohne Nachweis — die Stufe hinter einer
 * öffentlichen Kennung ist aber genau die Auskunft, die einem Fremden sagt, ob
 * dort ein Kind steht (**R4**), und sie kommt darum nur noch an den Eigentümer.
 * Für ein fremdes Konto kann der Verwalter keinen Nachweis führen, und im
 * Moment der Meldung ist er auch gar nicht mehr Verwalter: der Server hat die
 * Verwalter-Plätze schon geräumt.
 *
 * Was das belegt: dass die Verknüpfung beim Server weg ist — nicht, warum.
 * Mehr braucht der Verwalter nicht: das Profil vom Gerät zu nehmen ist nach
 * jedem Ende der Verknüpfung richtig. Darum sagt der Hinweis danach auch nur
 * das (**P16**).
 *
 * `true`  → steht noch in der Liste (die Meldung stimmt nicht),
 * `false` → steht nicht mehr darin (die Verknüpfung ist beendet),
 * `null`  → nichts Verlässliches erfahren: Netz, Server-Fehler, oder die
 *           Antwort kam ohne Nachweis zurück (dann fehlt die Liste ganz). Der
 *           Aufrufer lässt alles, wie es ist (**S10**).
 */
export async function askChildStillLinked(identity: UserIdentity, childId: string): Promise<boolean | null> {
  if (!childId) return null;
  const linked = await askLinkedChildren(identity);
  return linked === null ? null : linked.includes(childId);
}

/**
 * 3936: a whoami ask that hangs is a „nothing reliable" too. Unbounded, one
 * stalled fetch on the iPhone held the test scenario's „partners" step until
 * the scenario's own 60 s ran out — no error said what hung.
 */
const LINKED_CHILDREN_TIMEOUT_MS = 10_000;

/**
 * The child ids my own account carries (`linked_children` of my `/whoami`
 * with owner proof); `null` → nothing reliable learnt, as above (**S10**).
 * One ask answers for every child — the test scenario checks several partners.
 */
export async function askLinkedChildren(identity: UserIdentity): Promise<string[] | null> {
  try {
    const r = await fetch(await buildWhoamiUrl(identity), { signal: AbortSignal.timeout(LINKED_CHILDREN_TIMEOUT_MS) });
    if (!r.ok) return null;
    const list = ((await r.json()) as { linked_children?: unknown })?.linked_children;
    if (!Array.isArray(list)) return null;
    return list.map(c => (c as { child_id?: unknown })?.child_id).filter((id): id is string => typeof id === 'string');
  } catch {
    return null;
  }
}

/**
 * 2941g: Steht dieser Verwalter beim Server noch über mir? — für das KIND, dem
 * `child_linked` oder `child_unlinked` gemeldet wird.
 *
 * Beide Rahmen kommen über den offenen Inbox-Raum, und der Kind-Zweig glaubte
 * bis hierher dem Rumpf: ein gefälschtes `child_unlinked` mit der Kennung des
 * echten Verwalters warf ihn lokal heraus und setzte das Kind über
 * `relockAfterGuardianLoss` auf Stufe 0 zurück — bis zum nächsten `auth_ok`. Ein
 * gefälschtes `child_linked` mit einem einmal bezeugten (Anker ist
 * wachstums-only) Ex-Verwalter trug ihn wieder ein und senkte die Stufe auf 0.
 *
 * Gefragt wird das EIGENE Konto mit Eigentümer-Nachweis; nur dann stehen
 * `guardian_1`/`guardian_2` in der Antwort (kontoweit, `getAccountGuardians`).
 * Der Server schreibt die Verwalter-Plätze VOR dem Push, die Antwort trägt den
 * neuen Stand also schon.
 *
 * `true`  → der Verwalter steht in einem der beiden Plätze,
 * `false` → er steht in keinem (oder es gibt die Zeile beim Server nicht mehr),
 * `null`  → nichts Verlässliches erfahren (Netz, Server-Fehler, Antwort ohne
 *           Nachweis — dann fehlen beide Felder ganz). Der Aufrufer lässt alles,
 *           wie es ist (**S10**); das nächste `auth_ok` gleicht ab.
 */
export async function askGuardianStillLinked(identity: UserIdentity, guardianId: string): Promise<boolean | null> {
  try {
    if (!guardianId) return null;
    const r = await fetch(await buildWhoamiUrl(identity));
    // Keine Zeile beim Server (404) heißt: kein Konto-Eintrag, also auch kein
    // Verwalter darauf. Genau so sieht ein Gerät aus, das der Verwalter gerade
    // aus dem Konto genommen hat (`removeChildDeviceRow` löscht seine Zeile und
    // schickt ihm danach `child_unlinked`). Anders als bei `askAccountTruth`
    // folgt daraus nichts Unumkehrbares — nur die Rück-Sperre (Stufe 0).
    if (r.status === 404) return false;
    if (!r.ok) return null;
    const data = (await r.json()) as { guardian_1?: unknown; guardian_2?: unknown } | null;
    if (!data || typeof data !== 'object' || !('guardian_1' in data) || !('guardian_2' in data)) return null;
    const slots = [data.guardian_1, data.guardian_2];
    if (slots.some((g) => g !== null && typeof g !== 'string')) return null;
    return slots.includes(guardianId);
  } catch {
    return null;
  }
}

/**
 * 2943 C3: Which guardian slots does the server hold for MY account? — for the
 * child that is told `child_unlinked`. Asked with owner proof (`/whoami`), read
 * from `guardian_1`/`guardian_2`/`is_child`, which the server only sends in the
 * owner branch.
 *
 * `null` → nothing reliable learnt (network, server error, answer without proof,
 *          the fields are absent). The caller leaves everything as it is (**S10**).
 */
export async function askOwnGuardianSlots(identity: UserIdentity): Promise<{ guardians: string[]; isChild: boolean } | null> {
  try {
    const r = await fetch(await buildWhoamiUrl(identity));
    if (!r.ok) return null;
    const data = (await r.json()) as { guardian_1?: unknown; guardian_2?: unknown; is_child?: unknown };
    if (typeof data?.is_child !== 'boolean' || !('guardian_1' in data)) return null;
    const guardians = [data.guardian_1, data.guardian_2].filter((g): g is string => typeof g === 'string' && g.length > 0);
    return { guardians, isChild: data.is_child };
  } catch {
    return null;
  }
}

/**
 * 2955fa: ask again when the answer was „nothing reliable" (`null`) — a 429 of
 * the rate brake, a short network gap. Right at a guardian link both sides ask
 * their own `/whoami` in the same second, and one `null` used to drop the
 * `child_linked` frame for good: the child stayed unlinked on its device and
 * refused every approval (`not_my_guardian`) until it reconnected. A clear
 * `true`/`false` is never asked twice.
 */
export async function askUntilAnswered<T>(
  ask: () => Promise<T | null>,
  delaysMs: readonly number[] = [1500, 4000, 10000],
): Promise<T | null> {
  let answer = await ask();
  for (const delay of delaysMs) {
    if (answer !== null) return answer;
    await new Promise((resolve) => setTimeout(resolve, delay));
    answer = await ask();
  }
  return answer;
}

/**
 * 2955ec: Does my account carry a CONFIRMED guardian (1346)? — for the child
 * right after its link. `setKindStatus` drops the stored answer when a guardian
 * is added (it answered for the account before him), and only the next `auth_ok`
 * brought it back. Until then every guardian approval was refused as
 * `guardian_not_confirmed` (2943 D4): the contact the guardian inserted right
 * after linking arrived only after the child's next reconnect.
 *
 * Read from my own `/whoami` with owner proof, where the server puts
 * `guardian_confirmed` (only in the owner branch). `null` → nothing reliable
 * learnt; the caller leaves the stored value as it is (**S10**).
 */
export async function askOwnGuardianConfirmed(identity: UserIdentity): Promise<boolean | null> {
  try {
    const r = await fetch(await buildWhoamiUrl(identity));
    if (!r.ok) return null;
    const data = (await r.json()) as { guardian_confirmed?: unknown; is_child?: unknown } | null;
    if (!data || typeof data.guardian_confirmed !== 'boolean' || typeof data.is_child !== 'boolean') return null;
    return data.guardian_confirmed;
  } catch {
    return null;
  }
}

/**
 * 2943 D3: May this child of mine set its own nickname? — read from MY
 * account's `linked_children` (owner proof), where the server already folds
 * "self-determined from 12" into `nickname_self_edit` (`effectiveChildSwitches`).
 *
 * `null` → nothing reliable learnt, or the child is not in my list.
 */
export async function askChildNicknameSelfEdit(identity: UserIdentity, childId: string): Promise<boolean | null> {
  try {
    if (!childId) return null;
    const r = await fetch(await buildWhoamiUrl(identity));
    if (!r.ok) return null;
    const list = ((await r.json()) as { linked_children?: unknown })?.linked_children;
    if (!Array.isArray(list)) return null;
    const row = list.find(c => (c as { child_id?: unknown })?.child_id === childId) as { nickname_self_edit?: unknown } | undefined;
    if (!row || typeof row.nickname_self_edit !== 'boolean') return null;
    return row.nickname_self_edit;
  } catch {
    return null;
  }
}

/**
 * 3382ak: the identity's own AL-ID as the server names it to the proven owner
 * — the signed `/whoami` draws it if the identity has none yet
 * (`assignAlIdIfAbsent` in the owner branch). `null` → nothing reliable
 * learned (network, server error, an answer without proof).
 */
export async function askOwnAlId(identity: UserIdentity): Promise<string | null> {
  try {
    const r = await fetch(await buildWhoamiUrl(identity));
    if (!r.ok) return null;
    const alId = ((await r.json()) as { al_id?: unknown } | null)?.al_id;
    return typeof alId === "string" && alId.trim() ? alId : null;
  } catch {
    return null;
  }
}
