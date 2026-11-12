/**
 * Kontakt-Sender-Outbox (Aufgabe 371c).
 *
 * Reines P2P statt 24-h-Server-Puffer: Wird ein Kontakt-Envelope (Sym-Pairing,
 * Kontakt-Anfrage, Empfehlung) NICHT live an die Gegenseite zugestellt (Ziel
 * offline), merkt sich der Sender hier den Sende-AUFTRAG — NICHT den fertigen,
 * signierten Envelope. Die Eigentümer-Signatur (306) gilt nur 5 Min (Server-
 * Replay-Schutz), eine spätere Wiederholung muss neu signiert werden. Gespeichert
 * wird darum nur, was zum Neu-Signieren+Senden nötig ist: Art, Ziel-ID und der
 * jeweilige Kontext (Sym-Pairing: in-hand Empfänger-Pubkey; Empfehlung: die
 * empfohlene Karte; Kontakt-Anfrage: nichts — der Verzeichnis-Pubkey wird beim
 * Wiederholen frisch geholt).
 *
 * Wiederholung läuft über den schon vorhandenen Presence-Weckruf (kein neuer
 * Server-Push): `use-inbox-listener.ts` watcht die Outbox-Ziele mit und ruft
 * beim `presence_update: online` die Wiederholung in `contact-pairing.ts`. Die
 * Outbox selbst hängt nicht von `contact-pairing.ts` ab (reine Speicher-Schicht),
 * damit kein Import-Kreis entsteht.
 *
 * Rein lokal pro Gerät; `localStorage.clear()` beim Konto-Reset räumt mit.
 *
 * 1377f — WER EINEN AUFTRAG ABSCHLIESST. Der Server sagt einem Absender nur
 * noch, ob sein Rahmen JETZT ankam, wenn er für das Paar einen Grund kennt
 * (Verzeichnis, gemeinsames Haus, Kontakt, Familie, eigenes Konto). Ohne Grund
 * antwortet er `delivered: null` — dieselbe Antwort für online, offline und
 * unbekannt. Ein solcher Auftrag bleibt hier liegen, bis das ZIEL ihn
 * abschließt: durch seine Antwort (ein `sym_pairing` von ihm) oder dadurch,
 * dass es im Paar-Raum sitzt, also den Kontakt hat.
 *
 * 1874 — DIESELBE ZUSAGE WIE ALLES ANDERE ZWISCHEN MENSCHEN: SIEBEN TAGE, UND
 * DER EINTRAG BLEIBT LIEGEN.
 *
 * Bis dahin galten hier DREISSIG Tage, und am Ende wurde der Auftrag
 * ENTFERNT — ein Hinweis sagte es einmal, und danach war die Anfrage fort.
 * Beides ist gefallen:
 *
 *  - **Sieben Tage** ({@link SEVEN_DAYS_MS}), dieselbe Zahl wie in der
 *    Zustell-Tabelle und aus derselben Stelle geholt. Zwei Zahlen wären zwei
 *    öffentliche Zusagen (**R6**), und die dreissig waren nie entschieden,
 *    sondern nur älter.
 *  - **Gestempelt, nicht gerechnet** (`triesUntil`, wie bei einem Auftrag der
 *    Tür): eine Frist, die bei jedem Lesen vom Jetzt aus liefe, liefe nie ab.
 *    Ein erneutes Einreihen desselben Auftrags lässt sie stehen.
 *  - **Der Eintrag bleibt liegen.** Was endet, ist das VERSUCHEN: nichts geht
 *    mehr hinaus, das Ziel wird nicht mehr beobachtet und nicht mehr geweckt.
 *    Ein Toast ist weg, bevor der Mensch das nächste Mal hinsieht — war der
 *    Eintrag es auch, war die Anfrage lautlos fort (**P16**). Gesagt wird es
 *    weiterhin, aber genau EINMAL je Auftrag ({@link ContactOutboxItem.toldAt}).
 *  - **Ein Nein beendet es sofort** ({@link setContactOutboxDeadlines} mit
 *    `until`): hat die Gegenseite den Absender gesperrt, weiss das Gerät, dass
 *    nichts ankommt — dann wird nicht sieben Tage weiter angeklopft (**S2**).
 *
 * **Eine Zeile in der Zustell-Tabelle hat diese Warteschlange trotzdem nicht**,
 * und das ist entschieden statt offen (1874m): vier ihrer Spalten passen nicht
 * ehrlich auf sie, weil ihre Gegenseite der SERVER ist und nicht das Gerät
 * eines Menschen — vor dem ersten Kontakt gibt es gar kein Gerät, das man
 * adressieren könnte. Welche vier, und die Schwelle, ab der sie doch
 * hereinkommt, stehen in Card 0.57. Was sie hält, ist ohnehin nicht der
 * `Record`, sondern die Ableitung über {@link setContactOutboxDeadlines}: der
 * Prüflauf findet jede Warteschlange an ihrem Setzer und verlangt, dass das
 * Nein ihn erreicht. Genau dessen Fehlen hat sie vorher unsichtbar gemacht.
 *
 * Was der Mensch von einem liegengebliebenen Auftrag SIEHT, entscheidet 1834;
 * bis dahin liegt er ohne Anzeige. Das ist weniger, als die Tür kann, und
 * trotzdem mehr als vorher: nichts Falsches wird behauptet, und die Anfrage ist
 * nicht fort.
 *
 * 3882b: the store and its rules run in the core (card 4, `core/src/cards/
 * people/outbox.rs`: dedup per job, the stamped deadline, the cap with ended
 * jobs first, the wake gap, the told mark, a „no" pulling the deadline in);
 * this file is the adapter. The three events stay here — the core answers
 * what changed, what the cap pushed out and which jobs just ended.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { localKey } from "@/app/lib/local-store";
import { SEVEN_DAYS_MS } from "@/app/lib/delivery-pipeline";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
export type ContactOutboxKind = 'sym-pairing' | 'contact-request' | 'contact-share';

export interface ContactOutboxItem {
  kind: ContactOutboxKind;
  /** Arego-ID des Ziels (Empfänger der Zustellung). */
  targetDeviceId: string;
  /** Anzeigename des Ziels, falls lokal bekannt — nur für die Hinweis-Karte. */
  targetDisplayName?: string;
  /** Sym-Pairing: der in-hand Empfänger-Pubkey (366x: erneutes Sealen des Namens). */
  recipientPublicKeyJwk?: JsonWebKey | null;
  /** Empfehlung („Teilen", 343b): die empfohlene Karte. 1377f: samt dem
   *  öffentlichen Schlüssel der empfohlenen Person — ohne ihn kann der
   *  Empfänger seine Anfrage nicht versiegeln. */
  recommended?: { deviceId: string; displayName: ShareableName; publicKeyJwk?: JsonWebKey | null };
  /** 1377f: Kontakt-Anfrage aus einem Haus (Mitglieder-Liste) — das Haus ist
   *  der Grund, den der Server prüfen kann (beide sind darin). */
  spaceId?: string;
  /**
   * 3301 (H4d): the job is sent AS this further own identity (a profile asking
   * from its Haus) — its key signs, its name is sealed, its line hears the
   * answer. Absent = the page's identity. The same target may wait for the page
   * and for a profile at once: two jobs.
   */
  fromIdentityId?: string;
  /** Unix-ms, wann der Auftrag ZUERST eingereiht wurde. Ein erneutes Einreihen
   *  desselben Auftrags lässt ihn stehen — sonst liefe die Frist nie ab. */
  queuedAt: number;
  /** 1377f: Unix-ms des letzten Weckrufs an das Ziel (höchstens einmal je
   *  `CONTACT_OUTBOX_WAKE_GAP_MS`) — ohne Auskunft weiß der Absender nicht, ob
   *  das Ziel gerade da ist, und soll es trotzdem nicht bei jedem eigenen
   *  Verbinden anklingeln. */
  wokeAt?: number;
  /** 1377f: Unix-ms des letzten Versuchs, auf den der Server KEINE Auskunft gab
   *  (`delivered: null`). Solange er jünger ist als `CONTACT_OUTBOX_WAKE_GAP_MS`,
   *  geht der Auftrag beim eigenen Verbinden nicht wieder hinaus (`flushContactOutbox`):
   *  ohne Auskunft weiß der Absender nie, ob er schon ankam, und ein abgelehnter
   *  Auftrag käme sonst bei jedem Verbinden wieder beim Empfänger an — und bei
   *  einem Touch-Konto mit einer Fingerabdruck-Abfrage je Verbinden.
   *  A contact request from a software-key account is exempt: it goes out at
   *  every own connect (see `flushContactOutbox`). */
  ohneAuskunftAt?: number;
  /**
   * 1874: Bis wann dieser Auftrag versucht wird — gestempelt beim Einreihen,
   * nie neu gerechnet. Fehlt er, ist es ein Bestands-Eintrag von vor 1874; der
   * bekommt seinen beim nächsten Durchgang ab jetzt (**S15**,
   * {@link setContactOutboxDeadlines}).
   */
  triesUntil?: number;
  /**
   * 1874: Wann dem Menschen gesagt wurde, dass dieser Auftrag nicht mehr
   * versucht wird. Der Eintrag BLEIBT danach liegen — ohne dieses Feld ginge
   * der Hinweis bei jedem Durchgang erneut raus. Es trägt keinen GRUND, nur
   * den Zeitpunkt des Sagens (**P9**).
   */
  toldAt?: number;
}

/** 1874: Die Frist eines Auftrags — dieselben sieben Tage wie in der
 *  Zustell-Tabelle, aus deren einer Stelle geholt. Hier stand `30 * 24 * 60 *
 *  60 * 1000`, eine zweite Zahl neben der ersten; zwei Zahlen sind zwei
 *  öffentliche Zusagen (**R6**). */
export const CONTACT_OUTBOX_MAX_AGE_MS = SEVEN_DAYS_MS;
/** 1377f: Mindestabstand zwischen zwei Weckrufen für denselben Auftrag. */
export const CONTACT_OUTBOX_WAKE_GAP_MS = 24 * 60 * 60 * 1000;
/** 1377f: Ereignis, wenn Aufträge ohne Abschluss abgelaufen sind — die App
 *  zeigt dafür einen Hinweis (detail: die abgelaufenen Aufträge). */
export const CONTACT_OUTBOX_EXPIRED = 'aregoland-contact-outbox-expired';
/** 1377f: Ereignis, wenn die Obergrenze der Warteschlange Aufträge verdrängt
 *  hat (detail: die verdrängten). Vorher fielen sie still heraus (Prüf-Helfer
 *  zu 1377f) — mit Aufträgen, die sieben Tage versucht werden und danach liegen bleiben, ist das kein Randfall. */
export const CONTACT_OUTBOX_DROPPED = 'aregoland-contact-outbox-dropped';
/** Obergrenze der Warteschlange. */
export const CONTACT_OUTBOX_MAX = 50;

// 4351d: the jobs travel to the own devices (pot `contact_outbox`,
// {@link initContactOutboxSync}) — any device of mine re-signs and sends a
// waiting contact request or recommendation, not only the one that queued it.
const KEY = localKey("aregoland_contact_outbox", { travels: "pot", pot: "contact_outbox" });
export const CONTACT_OUTBOX_CHANGED = 'aregoland-contact-outbox-changed';

// Declared here for the door list (card 0.78); the core names the key itself.
void KEY;

function emitChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(CONTACT_OUTBOX_CHANGED));
  } catch {
    /* kein window (SSR/Test) */
  }
}

/** What a writer of the core answers: the change event, and the jobs the cap pushed out. */
export interface OutboxWritten {
  changed: boolean;
  dropped: string | null;
}

/** The events a write causes, in the web's order: pushed out first, then changed. */
export function outboxEvents(w: OutboxWritten): void {
  mirrorOutbox();
  if (w.dropped) {
    try {
      window.dispatchEvent(new CustomEvent(CONTACT_OUTBOX_DROPPED, { detail: JSON.parse(w.dropped) }));
    } catch {
      /* kein window (SSR/Test) */
    }
  }
  if (w.changed) emitChanged();
}

export function loadContactOutbox(): ContactOutboxItem[] {
  return JSON.parse(peopleAsk<string>("outbox", { q: "list" })) as ContactOutboxItem[];
}

/** `Object.keys` of a job: a member set to `undefined` keeps its place. */
export function jobKeys(item: object): string[] {
  return Object.keys(item);
}

/** 3301 (H4d): the key a job is planned under — its target, for a profile's job `<target>@<identity>`. */
export function contactOutboxJobKey(i: Pick<ContactOutboxItem, 'targetDeviceId' | 'fromIdentityId'>): string {
  return JSON.parse(peopleAsk<string>("outbox", { q: "jobKey", item: JSON.stringify(i) })) as string;
}

/** Auftrag einreihen. Dedup pro (kind, targetDeviceId, Identität); steht er
 *  schon da, bleiben `queuedAt`, `wokeAt`, Frist und Hinweis-Stempel stehen
 *  und es geht KEIN Änderungs-Ereignis raus (1377f: sonst liefe die
 *  Wiederholung über `update_presence` im Kreis). Die Regel ist die des Kerns. */
export function addContactOutbox(item: ContactOutboxItem): void {
  outboxEvents(peopleAct<OutboxWritten>("outbox", { op: "add", item: JSON.stringify(item), keys: jobKeys(item), now: Date.now() }));
}

/**
 * 1377f: Weckruf für diesen Auftrag fällig? Merkt sich den Zeitpunkt, wenn ja.
 * 1874: Ein Auftrag, dessen Versuchen vorbei ist, weckt NIE wieder (**S12**).
 */
export function claimContactOutboxWake(kind: ContactOutboxKind, targetDeviceId: string, now = Date.now(), fromIdentityId?: string): boolean {
  const r = peopleAct<{ wake: boolean; dropped: string | null }>("outbox", { op: "wake", kind, target: targetDeviceId, from: fromIdentityId, now });
  outboxEvents({ changed: false, dropped: r.dropped });
  return r.wake;
}

/**
 * 1874: Die Aufträge, deren Versuchen GERADE geendet hat — für den einen
 * Hinweis. Sie bleiben liegen; vermerkt wird nur, dass es gesagt wurde.
 */
export function noteEndedContactOutbox(now = Date.now()): ContactOutboxItem[] {
  const r = peopleAct<{ ended: string } & OutboxWritten>("outbox", { op: "ended", now });
  outboxEvents(r);
  return JSON.parse(r.ended) as ContactOutboxItem[];
}

/**
 * 1874: Die Frist der wartenden Aufträge setzen — dieselbe Form wie bei den
 * Warteschlangen der Zustell-Tür ({@link setOrderDeadlines}, **A13**), und
 * der Name ist es auch: `tests/delivery-frist.smoke.mjs` findet jeden Setzer
 * `set…Deadlines` im Baum und verlangt, dass das Nein ihn erreicht.
 *
 *  - **ohne `until`** — nur Bestands-Aufträge ohne Frist bekommen eine, ab jetzt
 *    (**S15**).
 *  - **mit `until`** — jeder Auftrag an dieses Ziel wird darauf heruntergezogen,
 *    nie darüber hinaus. Das ist der Weg einer Sperre (**S2**). Ohne `target`
 *    gilt es für alle.
 */
export function setContactOutboxDeadlines(target?: string, until?: number, now = Date.now()): void {
  outboxEvents(peopleAct<OutboxWritten>("outbox", { op: "deadlines", target, until: until === undefined ? undefined : Number.isFinite(until) ? until : String(until), now }));
}

/**
 * 2943 — Ein AUSDRÜCKLICHES erneutes Senden (der Mensch tippt) beginnt eine neue
 * Frist. Wiederholungen aus dem Drain rufen das NICHT — sonst liefe keine Frist
 * je ab (**P16**).
 */
export function restartContactOutboxTries(kind: ContactOutboxKind, targetDeviceId: string, now = Date.now(), fromIdentityId?: string): void {
  outboxEvents(peopleAct<OutboxWritten>("outbox", { op: "restart", kind, target: targetDeviceId, from: fromIdentityId, now }));
}

/** 1874: Die Aufträge, die noch versucht werden — alles, was nicht abgelaufen ist. */
export function laufendeContactOutbox(now = Date.now()): ContactOutboxItem[] {
  return JSON.parse(peopleAsk<string>("outbox", { q: "running", now })) as ContactOutboxItem[];
}

/** 1377f: Die Häuser, die für Outbox-Ziele als Grund genannt sind
 *  (`watchSpaces` im `auth`/`update_presence`) — nur laufende Aufträge der Seite. */
export function contactOutboxSpaces(): Record<string, string> {
  return JSON.parse(peopleAsk<string>("outbox", { q: "spaces", now: Date.now() })) as Record<string, string>;
}

export function removeContactOutbox(kind: ContactOutboxKind, targetDeviceId: string, fromIdentityId?: string): void {
  outboxEvents(peopleAct<OutboxWritten>("outbox", { op: "remove", kind, target: targetDeviceId, from: fromIdentityId, now: Date.now() }));
}

/** Alle offenen Aufträge an ein bestimmtes Ziel — 3301 (H4d): of the page, or of one further identity. */
export function getContactOutboxForTarget(targetDeviceId: string, fromIdentityId?: string): ContactOutboxItem[] {
  return JSON.parse(peopleAsk<string>("outbox", { q: "forTarget", target: targetDeviceId, from: fromIdentityId })) as ContactOutboxItem[];
}

/** Eindeutige Ziel-IDs — für die Presence-Watch-Liste (`watchIds`); nur
 *  laufende Aufträge der Seite (1874, 3301 H4d). */
export function contactOutboxTargets(): string[] {
  return peopleAsk<string[]>("outbox", { q: "targets", now: Date.now() });
}

// ── 4351d: the jobs on the own devices ─────────────────────────────────────
//
// A job holds no signature: every attempt signs anew with the sending
// device's key (`redeliverOutboxItem`, contact-pairing.ts). So a job that
// travels is simply sent by whichever device of mine runs its drain — as
// itself, a request from that device of the same person; the target's answer
// (`sym_pairing`) comes to that device, which ends the job, and the end
// travels on. Two kinds of job stay on their device, each for a reason:
//  - `sym-pairing` — the reverse leg of a short code redeemed ON this device;
//    it belongs to the pair room between this device and the code's owner.
//  - a job sent as a further identity (`fromIdentityId`, 3301) — that
//    identity's keys and line live on this device only.
// Only what a job IS travels (kind, target, the recommended card, the house,
// the first queueing and its deadline); the wake and answer stamps are this
// device's own bookkeeping.

/** One job as it travels. */
export type TravellingContactJob = Pick<ContactOutboxItem, "kind" | "targetDeviceId" | "targetDisplayName" | "recommended" | "spaceId" | "queuedAt" | "triesUntil">;

const POT_OUTBOX = definePot<TravellingContactJob>("contact_outbox");
const mirroredJobs = new Map<string, string>();
let outboxPotWired = false;
let adoptingJob = false;

/** May this job travel to my other devices? */
export function contactJobTravels(i: Pick<ContactOutboxItem, "kind" | "fromIdentityId">): boolean {
  return (i.kind === "contact-request" || i.kind === "contact-share") && !i.fromIdentityId;
}

/** The pot id of a travelling job. */
export function contactJobPotId(i: Pick<ContactOutboxItem, "kind" | "targetDeviceId">): string {
  return `${i.kind}|${i.targetDeviceId}`;
}

function travellingCopy(i: ContactOutboxItem): TravellingContactJob {
  const out: TravellingContactJob = { kind: i.kind, targetDeviceId: i.targetDeviceId, queuedAt: i.queuedAt };
  if (i.targetDisplayName !== undefined) out.targetDisplayName = i.targetDisplayName;
  if (i.recommended !== undefined) out.recommended = i.recommended;
  if (i.spaceId !== undefined) out.spaceId = i.spaceId;
  if (i.triesUntil !== undefined) out.triesUntil = i.triesUntil;
  return out;
}

/** The jobs that travel, as they travel. */
export function travellingContactJobs(): TravellingContactJob[] {
  try {
    return loadContactOutbox().filter((i) => !!i && typeof i.targetDeviceId === "string" && contactJobTravels(i)).map(travellingCopy);
  } catch {
    return [];
  }
}

function mirrorOutbox(): void {
  if (!outboxPotWired) return;
  const now = new Map(travellingContactJobs().map((i) => [contactJobPotId(i), i]));
  for (const [id, i] of now) {
    const text = JSON.stringify(i);
    if (mirroredJobs.get(id) === text) continue;
    mirroredJobs.set(id, text);
    if (!adoptingJob) syncUpsert(POT_OUTBOX, i);
  }
  for (const id of [...mirroredJobs.keys()]) {
    if (now.has(id)) continue;
    mirroredJobs.delete(id);
    if (!adoptingJob) syncRemove(POT_OUTBOX, id);
  }
}

/**
 * 4351d: a job a sister device holds. A job already here stays as it is,
 * unless the sister's carries a later deadline (it was sent again there — a
 * new round of trying, 1874): then the trying restarts here too. `true` =
 * this device's outbox changed.
 */
export function adoptSiblingContactJob(i: TravellingContactJob): boolean {
  if (!i || !contactJobTravels(i as ContactOutboxItem) || typeof i.targetDeviceId !== "string" || !i.targetDeviceId || !Number.isFinite(i.queuedAt)) return false;
  const here = getContactOutboxForTarget(i.targetDeviceId).find((x) => x.kind === i.kind);
  adoptingJob = true;
  try {
    if (!here) {
      addContactOutbox({ ...i } as ContactOutboxItem);
      return getContactOutboxForTarget(i.targetDeviceId).some((x) => x.kind === i.kind);
    }
    if (Number.isFinite(i.triesUntil) && (!Number.isFinite(here.triesUntil) || (i.triesUntil as number) > (here.triesUntil as number))) {
      restartContactOutboxTries(i.kind, i.targetDeviceId, (i.triesUntil as number) - CONTACT_OUTBOX_MAX_AGE_MS);
      return true;
    }
    return false;
  } finally {
    adoptingJob = false;
  }
}

/** 4351d: a sister device ended this job (answered, cleared). */
export function forgetSiblingContactJob(potId: string): boolean {
  const cut = String(potId ?? "").indexOf("|");
  if (cut <= 0) return false;
  const kind = potId.slice(0, cut) as ContactOutboxKind;
  const target = potId.slice(cut + 1);
  if (!getContactOutboxForTarget(target).some((x) => x.kind === kind)) return false;
  adoptingJob = true;
  try {
    removeContactOutbox(kind, target);
    return !getContactOutboxForTarget(target).some((x) => x.kind === kind);
  } finally {
    adoptingJob = false;
  }
}

/** 4351d: the jobs' pot at the device sync. Idempotent; called once at app start. */
export function initContactOutboxSync(): void {
  if (outboxPotWired) return;
  outboxPotWired = true;
  for (const i of travellingContactJobs()) mirroredJobs.set(contactJobPotId(i), JSON.stringify(i));
  registerSyncPot<TravellingContactJob>({
    pot: POT_OUTBOX,
    idOf: (i) => (i && typeof i.targetDeviceId === "string" && contactJobTravels(i as ContactOutboxItem) ? contactJobPotId(i) : ""),
    updatedAtOf: (i) => (Number.isFinite(i?.queuedAt) ? new Date(i.queuedAt).toISOString() : ""),
    readState: () => travellingContactJobs(),
    applyUpsert: (i) => adoptSiblingContactJob(i),
    applyRemove: (id) => forgetSiblingContactJob(id),
  });
}
