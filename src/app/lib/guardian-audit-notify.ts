/**
 * DIE eine Stelle, an der eine Verwalter-Handlung im Verlauf landet (1375h/i).
 *
 * Sie tut beides in einem Zug:
 *  1. **Eigener Verlauf** — Art, Kategorie, Zeit, Kind und (wo es einen gibt)
 *     der Klartext-Name in `guardian-audit-local.ts`.
 *  2. **Verlauf des Kindes** — für die drei Handlungen, die bis 1375h gar kein
 *     Paket ans Kind schickten, eine Notiz über die Hold-und-Pull-Outbox
 *     (`guardian-delivery-outbox.ts`).
 *
 * WARUM EINE STELLE UND NICHT ZWEI AUFRUFE JE HANDLUNG: Zwei Verläufe, die von
 * zwei Aufrufen leben, laufen auseinander, sobald jemand einen davon vergisst —
 * und das fiele niemandem auf, weil beide für sich plausibel aussehen. Wer eine
 * neue Verwalter-Handlung baut, ruft hier einmal auf und ist fertig
 * (**S12**: unmöglich machen statt verlangen).
 *
 * ── Hier wird NICHT unterschrieben ──────────────────────────────────────────
 *
 * Die Notiz reist mit der Unterschrift, die die HANDLUNG ohnehin trägt — der
 * Aufrufer reicht sie herein (`signature` + `timestamp`, genau die Werte, die er
 * an den Server geschickt hat). Zwei Gründe:
 *
 *  - Bei einem schlüssel-gebundenen Konto (Passkey / Android-Keystore) ist jedes
 *    `signData` ein Fingerabdruck-Dialog. Eine eigene Notiz-Unterschrift hieße
 *    ein zweiter Dialog je Verwalter-Handlung.
 *  - Sie wäre schwächer. Eine Notiz-Unterschrift belegte nur, dass jemand eine
 *    Notiz geschrieben hat; die Handlungs-Unterschrift belegt, dass er die
 *    Handlung autorisiert hat — dieselbe, die der Server annehmen musste.
 *
 * Deshalb steht der `timestamp` NICHT frei: Er muss der sein, über den
 * unterschrieben wurde, sonst prüft die Notiz beim Kind nicht. Wer hier einen
 * frischen Zeitpunkt einsetzt, baut eine Notiz, die immer verworfen wird.
 *
 * ── Wo KEINE Notiz nötig ist ────────────────────────────────────────────────
 *
 * Die drei Freigaben (Kontakt, Kalender-Abo, Haus-Beitritt) und die
 * Einstellungen haben längst ein eigenes, unterschriebenes Paket ans Kind. Dort
 * schreibt die EMPFANGSSEITE ihren Verlaufs-Eintrag, direkt nach der
 * bestandenen Prüfung (`recordVerifiedGuardianAction`) — ein zweites Paket
 * daneben wäre doppelte Zustellung für dieselbe Sache. Diese Aufrufe lassen
 * `signature` weg und schreiben nur den eigenen Verlauf.
 *
 * ── Fehler werden nicht verschluckt, aber sie halten nichts auf ─────────────
 *
 * Die Handlung selbst ist schon geschehen, wenn hier aufgerufen wird. Ein
 * misslungener Verlaufs-Eintrag darf sie nicht nachträglich scheitern lassen —
 * gemeldet wird er trotzdem, still Verlorenes ist das Gegenteil eines Verlaufs.
 */

import { signData, type SigningKey } from "@/app/auth/crypto";
import { requiresTouchToSign } from "@/app/auth/identity";
import { isDeviceLockedSignError, retryAfterUnlock } from "@/app/auth/sign-unlock";
import { recordGuardianAudit, type GuardianAuditEntry } from "@/app/lib/guardian-audit-local";
import {
  sendGuardianDelivery,
  loadGuardianDeliveries,
  clearGuardianDeliveriesForChild,
  removeGuardianDelivery,
} from "@/app/lib/guardian-delivery-outbox";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900al: which devices a note goes to, every rule of the rebind — the pending
// marks, the devices served, the orphans of a removed device and what tells
// their child later, which notes a device lacks, the farewell's collection,
// the signed strings and the packages — are the core's (card 2, part
// `auditNotes`, which reads the outbox and the child persons itself). Signing,
// the outbox's ways out (they relay and log), the guardian's own log write and
// the console lines stay here.
function notesAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { auditNotes: question });
}
function notesAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { auditNotes: action });
}

type Package = { child: string; key: string; message: string };

/**
 * Dedupe-Schlüssel der Zustellung in der Outbox: Art und Zeitpunkt — jede
 * Verwalter-Handlung ist ein eigenes Ereignis, keine neue Fassung des vorigen.
 * Derselbe Schlüssel, den das Kind für seinen Verlaufs-Eintrag rechnet.
 */
export function auditNoteDeliveryKey(aktion: string, timestamp: string): string {
  return notesAsk<string>({ q: "deliveryKey", aktion: String(aktion), timestamp: String(timestamp) });
}

/**
 * Wer gehandelt hat — nur die zwei Felder, die hier gebraucht werden. Der
 * Schlüssel reist nur bei den Arten mit eigener Notiz mit.
 */
export interface GuardianActor {
  deviceId: string;
  publicKeyJwk?: JsonWebKey;
}

export interface GuardianActionNoteOptions {
  /** Klartext-Name zur Handlung („Lena", „Fußball-AG"). Bleibt beim Verwalter. */
  detail?: string;
  /**
   * Die Unterschrift der Handlung und der Zeitpunkt, über den sie geht — genau
   * die Werte aus dem Server-Aufruf. Fehlen sie, wird nur der eigene Verlauf
   * geschrieben und nichts zugestellt (die Wege mit eigenem Paket).
   */
  signature?: string;
  signedTimestamp?: string;
  /**
   * Geräte des Kindes, die die Notiz bekommen sollen. **Ohne Angabe werden sie
   * aufgelöst** — alle Geräte desselben Kind-Menschen (1375o: an der EINEN
   * Stelle, durch die alles muss; drei von drei Aufrufern hatten sie vergessen).
   * Findet sich das Kind nicht, bleibt die übergebene Kennung.
   */
  childDeviceIds?: string[];
}

function jwkText(jwk: JsonWebKey | undefined): string | undefined {
  return jwk === undefined ? undefined : JSON.stringify(jwk);
}

/**
 * Hält eine Verwalter-Handlung in beiden Verläufen fest.
 *
 * `childAccountId` ist das Kind, um das es geht (für den eigenen Verlauf);
 * `childDeviceIds` sind die Geräte, an die die Notiz geht. Der Zeitpunkt ist
 * der, über den unterschrieben wurde. Erst der eigene Verlauf (er kommt ohne
 * Netz aus), dann die Notizen; ein Fehler hält nichts auf, wird aber gemeldet.
 */
/** A note goes out only with a guardian, a child, a category and an action. */
export function noteAdmits(hasIdentity: boolean, child: string, kategorie: string, aktion: string): boolean {
  // 4456bv: the guard, the farewell's drops and the rebind's step are the core's (card 2, part `auditNotes`).
  return notesAsk<boolean>({ q: "noteAdmits", has: !!hasIdentity, child: String(child ?? ""), kategorie: String(kategorie ?? ""), aktion: String(aktion ?? "") });
}

/** A farewell that cannot be signed without a touch: the child's held packages that go, all but its history notes. */
export function farewellDrops(child: string, items: ReadonlyArray<{ childId: string; key: string; type: unknown }>): string[] {
  return notesAsk<string[]>({ q: "farewellDrops", child: String(child), items: [...items] });
}

/** What one rebind step comes to: wait, done, nothing to serve, or sign. */
export function rebindStep(next: { entries: string | null; anyOpen?: boolean; data?: string }): "wait" | "done" | "nothing" | "sign" {
  return notesAsk<"wait" | "done" | "nothing" | "sign">({ q: "rebindStep", next });
}

export function noteGuardianAction(
  identity: GuardianActor,
  childAccountId: string,
  kategorie: string,
  aktion: string,
  opts: GuardianActionNoteOptions = {},
): void {
  if (!noteAdmits(!!identity, childAccountId, kategorie, aktion)) return;
  const plan = notesAct<{ entry: string; deliveries: Package[] } | null>({
    op: "notePlan", guardian: identity.deviceId, jwk: jwkText(identity.publicKeyJwk),
    child: childAccountId, kategorie, aktion, detail: opts.detail,
    signature: opts.signature, signedTimestamp: opts.signedTimestamp,
    devices: opts.childDeviceIds,
  });
  if (!plan) return;
  try {
    recordGuardianAudit(JSON.parse(plan.entry) as GuardianAuditEntry);
  } catch (err) {
    console.error("[1375i] Eigener Verlaufs-Eintrag fehlgeschlagen:", err);
  }
  for (const d of plan.deliveries) {
    try {
      sendGuardianDelivery(d.child, d.key, JSON.parse(d.message) as Record<string, unknown>);
    } catch (err) {
      console.error("[1375h] Verlaufs-Notiz ans Kind fehlgeschlagen:", err);
    }
  }
}

// ── 1375r: Notizen an ein Ersatzgerät neu binden ─────────────────────────────
//
// Eine Notiz erreicht nur das Gerät, für das sie unterschrieben wurde. Der
// Auslöser fürs Umhängen ist das KOPPELN eines neuen Geräts, nicht die
// Ersatz-Karte (1375o/1375r).

/** Vorgemerkte Umhäng-Aufträge: Kennung des neu gekoppelten Kind-Geräts. */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const REBIND_PENDING_KEY = localKey("aregoland_audit_rebind_pending", {
  stays: "transport",
  why: "Vorgemerkte Umhäng-Aufträge je neu gekoppeltem Kind-Gerät.",
});

/**
 * Geräte, für die das Umhängen erledigt ist.
 *
 * Ohne dieses Gedächtnis würde der Zustands-Abgleich unten bei JEDEM `auth_ok`
 * erneut vormerken: Die Notizen des toten Geräts bleiben ja liegen (sie werden
 * nie quittiert), die Bedingung wäre also für immer wahr — und bei einem
 * schlüssel-gebundenen Konto hieße das ein Fingerabdruck-Dialog nach jedem
 * Verbindungsaufbau.
 *
 * Einmal je Gerät genügt, weil der Rückstand endlich ist: Sobald das neue Gerät
 * in der Geräte-Liste des Kindes steht, bekommt es jede WEITERE Handlung von
 * `noteGuardianAction` ohnehin direkt (1375o). Umzuhängen ist nur, was vor
 * seinem Beitritt entstand.
 */
export const REBIND_DONE_KEY = localKey("aregoland_audit_rebind_done", {
  stays: "transport",
  why: "Kind-Geräte, auf die offene Verlaufs-Notizen schon umgehängt wurden.",
});

/**
 * Verwaiste Verlaufs-Notizen eines ENTFERNTEN Kind-Geräts.
 *
 * **Warum es diesen Zwischenspeicher braucht** (1375aa): Die App rät dem
 * Verwalter selbst, nach dem Koppeln das alte Gerät zu entfernen
 * (`childDeviceReplaceOldHint`), und der Knopf liegt im selben Bild. Das
 * Entfernen räumt die gehaltene Outbox dieses Geräts
 * (`clearGuardianDeliveriesForChild`, 483h) — richtig für Einstellungen und
 * Freigaben, die auf eine Kennung zeigen, die zum Kind nicht mehr gehört. Für
 * eine Verlaufs-Notiz ist es falsch: die gehört dem **Kind**, nicht dem Gerät.
 *
 * ── Warum NICHT nach Gruppen-Kennung (der Fehler aus 1375aa) ─────────────────
 *
 * Der erste Anlauf legte die Waisen unter die `group_id` des entfernten Geräts.
 * Das trug nicht: **die `group_id` liegt nirgends**, der Server rechnet sie bei
 * jedem `auth_ok` neu als das ÄLTESTE noch vorhandene Gerät des Ankers
 * (`repByHash`). Beim Geräte-Ersatz ist das alte Gerät das ältere, also der
 * Repräsentant — nach dem Entfernen wandert die Gruppen-Kennung auf das
 * Ersatzgerät, und die Waisen lagen unter einer Kennung, die es nicht mehr gibt.
 * Gemessen (1375ad): liegt zwischen Entfernen und Umhängen ein `auth_ok`, kommt
 * nichts an.
 *
 * ── Was das Entfernen wirklich überlebt: die AL-ID ───────────────────────────
 *
 * Die AL-ID hängt am Konto-Anker, nicht am Gerät: `resolveAccountAlId(eudiHash)`
 * liest sie aus `al_id_account_anchor` (Schlüssel `eudi_hash`) und schreibt sie
 * dort fest. Alle Geräte eines Kind-Kontos lösen damit dieselbe AL-ID auf, und
 * ein Ersatzgerät bekommt genau sie (siehe 2.5.20). Sie ist also der Schlüssel,
 * der einen Geräte-Wechsel übersteht.
 *
 * Zwei Rückfälle stehen daneben, weil die AL-ID fehlen kann und weil der Cache
 * beim Entfernen oft noch nicht aufgeholt hat. Keiner kann ein FALSCHES Kind
 * treffen — Geräte-Kennungen sind eindeutig:
 *  - das Ziel stand beim Entfernen als Geschwister im Cache, oder
 *  - der Cache führt das entfernte Gerät noch in derselben Person (der Zustand
 *    vor dem nächsten `auth_ok`).
 *
 * Dass überhaupt ein Gerät übrig bleibt, sichert der Server: das **letzte**
 * weist er ab (`last_device`, 409).
 */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const REBIND_ORPHANS_KEY = localKey("aregoland_audit_rebind_orphans", {
  stays: "transport",
  why: "Zwischenlager nicht zugestellter Verlaufs-Notizen eines entfernten Kind-Geräts.",
});

/**
 * 1375ao — Waisen-Sätze wegwerfen, zu denen es kein verknüpftes Kind mehr gibt.
 *
 * **Der Fall.** Ein Waisen-Satz wurde bis hierher nur beim Abschied verworfen
 * (`farewellAuditAndClear`), und der hängt am `child_unlinked`-Push. Der ist
 * live-only und wird nicht gepuffert — geht er verloren, läuft der Abschied nie,
 * und der Satz bleibt bis zur Konto-Löschung des Verwalters liegen. Erreichbar
 * ist er dann nicht mehr: Jeder Weg, der Waisen anfasst, braucht eine Person aus
 * `loadLinkedChildPersons()`, und das Kind steht dort nicht mehr. Ein Rest ohne
 * Abholer — genau das, was **R6** nicht will und was der CEO in 1375al
 * ausgeschlossen hat („nicht in eine Ecke gelegt, in der ein späterer Prüfer sie
 * wiederfindet und für einen Fehler hält").
 *
 * **Dieselbe Kur wie 1375w**: nicht dem Ereignis nachlaufen, sondern den Zustand
 * lesen. Wer keinen Abholer mehr hat, hat auch keinen mehr, wenn niemand es
 * ausgesprochen hat.
 *
 * ── WANN DAS LAUFEN DARF, UND WARUM NUR DORT ────────────────────────────────
 *
 * **Nur unmittelbar nach `saveLinkedChildrenFromServer`** im `auth_ok`-Zweig.
 * Das ist die einzige Stelle, an der die Kinder-Liste gerade frisch und
 * server-autoritativ ist. Drei Riegel liegen davor, und alle drei sind nötig:
 *
 *  - **Fehlt das Feld `linked_children` ganz, läuft hier nichts.** Der Server
 *    liefert es NUR an den nachgewiesenen Eigentümer (`authOwner`, Aufgabe 287);
 *    ohne Nachweis fehlt es, und der Aufrufer lässt den ganzen Zweig aus. Eine
 *    unbewiesene Sitzung darf keine Waisen abräumen.
 *  - **Eine leere Liste ist eine Aussage, kein Fehlen.** Sie kommt aus derselben
 *    geprüften Quelle wie eine gefüllte und heißt: dieses Konto hat kein
 *    verknüpftes Kind mehr. Das ist der echte Löse-Fall.
 *  - **Der Hintergrund-Takt ruft hier NICHT.** Er sieht denselben Cache, aber
 *    ohne die Gewähr, dass er gerade nachgezogen wurde — vor dem ersten
 *    `auth_ok` einer Sitzung ist er nur das, was die letzte hinterlassen hat.
 *
 * ── UND WAS ES NICHT KANN, AUSGESPROCHEN ──────────────────────────────────
 *
 * Verworfen wird über {@link waisenPassenZu} — dieselbe Frage, die auch das
 * ZUSTELLEN entscheidet. Daraus folgt beides:
 *
 *  - Ein bloß ENTFERNTES Gerät kostet nichts. Das Kind wird über seine AL-ID
 *    (bzw. ein beim Retten bekanntes Geschwister) weiter erkannt, der Satz
 *    überlebt den Geräte-Ersatz und kommt danach gewöhnlich an.
 *  - Es GIBT eine Verfassung, in der hier verworfen wird, obwohl das Kind noch
 *    verknüpft ist: beim Retten war weder eine AL-ID noch ein Geschwister
 *    bekannt. Dann fehlt lokal jede Klammer zwischen altem und neuem Gerät — der
 *    Server liefert keine, die den Wechsel überstünde (die Gruppen-Kennung
 *    wandert, 1375ad). Dabei geht aber nichts VERLOREN: In genau dieser
 *    Verfassung findet der Zustellweg das Kind schon vorher nicht mehr, der Satz
 *    war also bereits unzustellbar. Der Prüflauf misst das in dieser Reihenfolge
 *    (erst zustellen versuchen, dann verwerfen), damit die Behauptung nicht
 *    geglaubt werden muss.
 *
 * In der Praxis ist die AL-ID da: sie hängt am Konto-Anker, reist im `auth_ok`
 * mit und bleibt einmal bekannt im Cache stehen.
 *
 * ── FAIL-SAFE: EIN LEERER CACHE IST NICHT DASSELBE WIE KEINE KINDER ─────────
 *
 * `loadLinkedChildren()` gibt bei jedem Lesefehler `[]` zurück — ein gesperrter
 * oder voller Speicher sieht damit aus wie „kein Kind mehr verknüpft", und das
 * ist ausgerechnet für einen WEGWERF-Weg die gefährliche Richtung. Der Fall ist
 * nicht ausgedacht: Bei vollem Speicher landet der frische Stand auf dem
 * Nachhol-Brett (`local-store.ts`), während `loadLinkedChildren` den
 * `localStorage` direkt liest und darum leer ausgeht.
 *
 * Deshalb bekommt die Funktion die Zahl, die der SERVER gerade gemeldet hat.
 * Widersprechen sich beide — der Server nennt Kinder, der Cache liest keine —,
 * wird nichts verworfen. Nur wenn der Server selbst keine mehr nennt, ist die
 * leere Liste eine Aussage und kein Lesefehler.
 *
 * Und ist der Cache gar nicht lesbar (Ausnahme), wird ebenfalls nichts verworfen.
 */
export function dropUnreachableAuditOrphans(serverChildCount: number): void {
  notesAct({ op: "dropOrphans", serverChildren: serverChildCount });
}

export function hasAuditRebindPending(): boolean {
  return notesAsk<boolean>({ q: "hasPending" });
}

/**
 * Ein neu gekoppeltes Kind-Gerät vormerken. Aufgerufen aus dem
 * `child_linked`-Zweig des Verwalters.
 *
 * Nur VORMERKEN, nicht sofort erledigen: Das Umhängen braucht eine Unterschrift,
 * und die kann gerade scheitern (Fingerabdruck abgelehnt, Schlüssel nicht
 * greifbar). Ein Merker, der einen Neustart überlebt, ist der Unterschied
 * zwischen „kommt später an" und „ist weg" (**P16**).
 */
export function markDeviceForAuditRebind(newChildDeviceId: string): void {
  if (!newChildDeviceId) return;
  notesAct({ op: "mark", device: String(newChildDeviceId) });
}

/**
 * Umhäng-Aufträge aus dem ZUSTAND ableiten, statt auf ein Ereignis zu warten
 * (1375w).
 *
 * **Warum das nötig ist.** Der Merker hing an genau einem Ereignis: dem
 * `child_linked`-Push. Der ist live-only — kommt er nicht an, sendet der Server
 * nur einen inhaltslosen Weck-Ruf (gedrosselt, ohne Push-Token gar nichts) und
 * puffert nichts. Verpasste ihn das Verwalter-Gerät, entstand nie ein Merker,
 * und einen nächsten Anlass gab es nicht: Der Verwalter wusste alles, was er
 * zum Umhängen braucht — Cache kennt beide Geräte, Notiz liegt vor ihm —, und
 * tat trotzdem nichts.
 *
 * Verschärft dadurch, dass die Outbox rein GERÄTE-lokal ist, der Push aber an
 * ALLE Geräte des Verwalter-Menschen geht: Hat er den Anker am Handy geholt und
 * ist nur das Tablet online, merkt das Tablet vor, findet in seiner eigenen
 * Outbox nichts — und das Handy, das die Notiz hält, erfährt nie davon.
 *
 * Dieselbe Kur wie 448ax eine Person weiter: nicht dem Ereignis nachlaufen,
 * sondern den Zustand lesen. Wird nach `auth_ok` (Cache frisch) und beim
 * Kind-Pull gerufen — letzterer stößt das KIND an, kommt also ganz ohne Push aus.
 *
 * Die Bedingung ist genau „Y kam nach dem Vorgang dazu": ein Geschwister hält
 * eine offene Notiz, die Y NICHT auch hat. Bei zwei lebenden Geräten hat Y seine
 * eigene Notiz aus dem Fan-out — dann entsteht hier nichts, und niemand
 * unterschreibt umsonst.
 */
export function syncAuditRebindFromState(): void {
  notesAct({ op: "syncFromState" });
}

/**
 * 1375aa — Vor dem Entfernen eines Kind-Geräts seine Verlaufs-Notizen retten.
 *
 * **Muss VOR `clearGuardianDeliveriesForChild` laufen**, sonst ist nichts mehr
 * da: Das Räumen wirft alles für diese Kennung weg, und ein Verlaufs-Eintrag
 * gehört dem Kind, nicht dem Gerät. Der Rest — Einstellungen, Freigaben — wird
 * zu Recht geräumt und bleibt unangetastet.
 *
 * Gerettet wird nur die **Beschreibung** (Art, Kategorie, Zeitpunkt); die
 * Unterschrift des alten Geräts ist für ein anderes Gerät ohnehin wertlos, das
 * Umhängen unterschreibt neu (`guardian_audit_rebind`).
 */
export function rescueAuditNotesBeforeDeviceRemoval(childDeviceId: string): void {
  if (!childDeviceId) return;
  notesAct({ op: "rescue", device: String(childDeviceId) });
}

function send(packages: Package[]): void {
  for (const p of packages) sendGuardianDelivery(p.child, p.key, JSON.parse(p.message) as Record<string, unknown>);
}

/**
 * 1375af — Beim LÖSEN der Verknüpfung: erst zustellen, dann räumen.
 *
 * **Warum das nötig ist.** Beim Lösen wirft `clearGuardianDeliveriesForChild`
 * die gehaltene Outbox weg. Für Einstellungen und Freigaben ist das richtig —
 * die Beziehung ist vorbei. Eine noch nicht zugestellte Verlaufs-Notiz ist aber
 * kein Rest der Beziehung, sondern das, was das Kind über sie erfahren sollte;
 * und der Augenblick des Lösens ist genau der, in dem die letzten Handlungen
 * zählen (der Anker-Abruf ist der Eintrag, den 1375h den wichtigsten nennt).
 * Danach erreicht sie niemand mehr: Der Weg zum Umhängen geht allein über
 * `loadLinkedChildPersons()`, und ist das Kind dort weg, sucht nie wieder jemand
 * (gemessen 1375ae). Es wäre also nicht „unzugestellt, wird weiter versucht",
 * sondern unzustellbar — darauf passt **P16** nicht mehr, und **R6** trifft voll.
 *
 * **Die Reihenfolge ist der ganze Punkt** (die Lehre aus 1375aa, und dieselbe,
 * die der `removed_by_guardian`-Eintrag schon befolgt): Erst einsammeln, DANN
 * räumen, DANN einreihen. Vorher eingereiht wäre das Paket im selben Atemzug
 * wieder draußen.
 *
 * **Alles vor dem ersten `await` läuft synchron** — Einsammeln, Räumen und das
 * Verwerfen der Waisen. Das ist Absicht: Die Aufrufer bauen unmittelbar danach
 * ihren Cache ab (`removeLinkedChildFromCache`), und ohne ihn ließen sich weder
 * die Geräte des Kindes noch seine AL-ID noch auflösen.
 *
 * Gilt ausdrücklich auch, wenn das KIND den Verwalter entfernt hat — dort zählt
 * es am meisten. Ein Kanal für etwas anderes entsteht daraus nicht: Der Inhalt
 * ist fest (Art, Kategorie, Zeitpunkt einer bereits geschehenen eigenen
 * Handlung), und neue Handlungen kann ein Ex-Verwalter nicht erzeugen.
 *
 * Was danach übrig bleibt, ist wieder der gewöhnliche Fall: zugestellt, sobald
 * das Kind zieht; kommt es nie, liegt es weiter — dafür gilt 1375v unverändert.
 */
export async function farewellAuditAndClear(
  identity: GuardianActor & { publicKeyJwk?: JsonWebKey; keyType?: string },
  signer: SigningKey,
  childDeviceId: string,
): Promise<void> {
  if (!childDeviceId) return;

  // ── synchroner Teil: einsammeln, solange der Cache noch steht ──────────────
  const c = notesAct<{ entries: string; targets: string[]; affected: string; data: string | null }>({
    op: "farewellCollect", device: String(childDeviceId), guardian: identity.deviceId,
  });
  const waisenVerwerfen = (): void => { notesAct({ op: "dropOrphansFor", affected: c.affected }); };
  const raeumen = (): void => {
    clearGuardianDeliveriesForChild(childDeviceId);
    waisenVerwerfen();
  };

  // 1375al: KEIN Fingerabdruck-Dialog auf einen eingehenden Push — die
  // gehaltenen Notizen bleiben (sie tragen ihre Unterschrift), alles andere für
  // dieses Gerät wird geräumt, die Waisen fallen.
  if (requiresTouchToSign(identity)) {
    const items = loadGuardianDeliveries().map((i) => ({ childId: i.childId, key: i.key, type: (i.message as { type?: unknown }).type }));
    for (const key of farewellDrops(childDeviceId, items)) removeGuardianDelivery(childDeviceId, key);
    waisenVerwerfen();
    return;
  }
  if (c.data === null) {
    raeumen();
    return;
  }
  const data = c.data;

  // 1375aj: UNTERSCHREIBEN, BEVOR GERÄUMT WIRD — scheitert es, ist nichts angefasst.
  const abschied = async (): Promise<void> => {
    let signature: string;
    try {
      signature = await signData(signer, data);
    } catch (err) {
      // 3712: a Keystore key on a locked phone — the same farewell is signed once it is unlocked.
      if (isDeviceLockedSignError(err)) {
        retryAfterUnlock(`audit-farewell:${childDeviceId}`, abschied);
        return;
      }
      console.error("[1375aj] Abschied nicht unterschrieben — nichts geräumt:", err);
      return;
    }
    // Ab hier ohne `await`: Räumen und Senden liegen direkt nebeneinander.
    raeumen();
    send(notesAct<Package[]>({ op: "rebindMessages", targets: c.targets, guardian: identity.deviceId, entries: c.entries, signature, jwk: jwkText(identity.publicKeyJwk) }));
  };
  await abschied();
}

/**
 * Die vorgemerkten Umhäng-Aufträge abarbeiten.
 *
 * **Eine Unterschrift für die ganze Liste** — bei einem schlüssel-gebundenen
 * Konto ist jedes `signData` ein Fingerabdruck-Dialog, und ein Dialog je offener
 * Notiz wäre unzumutbar.
 *
 * Die alten Einträge bleiben stehen. Sie gehören dem Gerät, für das sie
 * unterschrieben sind; lebt es doch noch (war nur lange offline), soll es sie
 * bekommen. Umgehängt wird eine KOPIE — und weil beide dieselbe Vorgangs-Kennung
 * ergeben, steht der Eintrag beim Kind trotzdem nur einmal.
 *
 * Schlägt das Unterschreiben fehl, bleibt der Merker liegen und der nächste
 * Anlauf versucht es erneut (**P16**). Nichts wird still verworfen.
 */
// 2943 D14: one run at a time (same lost-update class as the
// child-settings-resend fix, D12): a second caller during a run asks for one
// more run after it instead of signing and sending everything twice.
let rebindRun: Promise<void> | null = null;
let rebindAgain = false;

export function flushAuditRebind(identity: GuardianActor & { publicKeyJwk?: JsonWebKey }, signer: SigningKey): Promise<void> {
  if (rebindRun) { rebindAgain = true; return rebindRun; }
  rebindRun = (async () => {
    try {
      do { rebindAgain = false; await runAuditRebind(identity, signer); } while (rebindAgain);
    } finally {
      rebindRun = null;
    }
  })();
  return rebindRun;
}

async function runAuditRebind(identity: GuardianActor & { publicKeyJwk?: JsonWebKey }, signer: SigningKey): Promise<void> {
  const offen = JSON.parse(notesAsk<string>({ q: "pending" })) as string[];
  if (!offen.length) return;
  const erledigt: string[] = [];
  for (const childId of offen) {
    const next = notesAsk<{ entries: string | null; anyOpen?: boolean; data?: string }>({ q: "rebindNext", child: childId, guardian: identity.deviceId });
    const step = rebindStep(next);
    // „wait": the cache does not know the device yet — the mark STAYS (**P16**),
    // unless provably no note is open any more („done"). „nothing": known,
    // nothing open — the normal case; into the memory (1375w).
    if (step === "wait") continue;
    if (step === "done") {
      erledigt.push(childId);
      continue;
    }
    if (step === "nothing") {
      notesAct({ op: "rebindNothing", child: childId });
      erledigt.push(childId);
      continue;
    }
    try {
      const signature = await signData(signer, next.data as string);
      send(notesAct<Package[]>({ op: "rebindMessages", targets: [childId], guardian: identity.deviceId, entries: next.entries, signature, jwk: jwkText(identity.publicKeyJwk) }));
      // Erst NACH dem erfolgreichen Einreihen ins Gedächtnis (**P16**); die
      // Waisen bleiben, bis JEDES bekannte Gerät des Kindes bedient ist (1375ad).
      notesAct({ op: "rebindServed", child: childId });
      erledigt.push(childId);
    } catch (err) {
      console.error("[1375r] Umhängen der Verlaufs-Notizen fehlgeschlagen:", err);
    }
  }
  // 2943 D14: against the list AS IT STANDS NOW — a marker set meanwhile stays.
  if (erledigt.length) notesAct({ op: "pendingDrop", ids: erledigt });
}
