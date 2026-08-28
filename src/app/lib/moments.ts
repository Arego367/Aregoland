/**
 * Momente — privater Kreis-Feed (Neubau; die Welt ist eine Filter-Werkstatt
 * über Fremd-Inhalte, kein Nutzer-Feed).
 *
 * Eiserne Regel strikt: Momente reisen NUR P2P an die Empfänger-Menge über die
 * bestehenden 1:1-E2E-Leitungen (`p2p-manager.ts` `sendMoment`, Foto chunked
 * nach der Chat-Datei-Mechanik), liegen bei jedem Empfänger LOKAL und nie am
 * Server — auch kein Index. Offline-Empfänger bekommen den Moment aus der
 * Pending-Outbox beim nächsten gemeinsamen Online-Fenster.
 */

import { isDeviceId } from "@/app/auth/crypto";
import { loadIdentity } from "@/app/auth/identity";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { isGroupRoomId } from "@/app/lib/room-id";
import type { MomentWire, MomentRevokeMessage, MomentReactMessage, MomentCommentMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountBound } from "@/app/lib/task-invitations";
import { registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";
import { writeLocal, dropLocal, localWriteFailure, type LocalWriteFailure } from "@/app/lib/local-store";

/**
 * Herz einer Person — hält den LETZTEN Stand pro Person (Union pro deviceId,
 * LWW über `at`). `on=false` bleibt als Notiz stehen, sonst ließe ein
 * Outbox-Nachzügler mit älterem `on=true` das zurückgenommene Herz wieder
 * aufleben. Die Anzeige zählt nur `on !== false`.
 */
export interface MomentHeart {
  deviceId: string;
  name: string;
  at: string;
  on?: boolean;
}

/** Aktive Herzen (Rücknahme-Notizen ausgefiltert) — für Zähler und Anzeige. */
export function activeHearts(moment: Moment): MomentHeart[] {
  return (moment.hearts ?? []).filter((h) => h.on !== false);
}

/** Kommentar (Insert-only, Union per `id`). */
export interface MomentComment {
  id: string;
  authorDeviceId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface Moment extends MomentWire {
  /** Komprimierte JPEG-DataURL (clientseitig verkleinert, reist in Chunks). */
  photo?: string;
  /** Kurzvideo-DataURL (≤ 3 MB, reist in Chunks). */
  video?: string;
  hearts?: MomentHeart[];
  comments?: MomentComment[];
  /**
   * Der Gründer/Admin der Gruppe hat den Moment entfernt (11.8, Moderation).
   * Steht NUR beim Verfasser und seinen Geräten: er behält die Stelle mit einer
   * nüchternen Zeile, damit sein Beitrag nicht wortlos verschwindet. Bei allen
   * übrigen Mitgliedern ist der Moment einfach weg — eine sichtbare Lösch-Spur
   * vor der Gruppe wäre die öffentliche Markierung eines Menschen.
   *
   * Trägt WER, nie WARUM: den Grund erklärt der Gründer selbst (P11). Inhalt
   * (Text, Medien, Herzen, Kommentare) fällt dabei weg — was bleibt, ist die
   * leere Stelle mit ihrer Zeile.
   */
  removedBy?: { name: string; at: string };
  /**
   * Die `groupId` ist BEGLAUBIGT — nur dann darf sie Autorität begründen (11.27).
   * Gesetzt wird sie an genau zwei Stellen, beide mit frischer Prüfung im Rücken:
   * beim eigenen Posten (ich habe die Gruppe selbst gewählt) und beim Empfang,
   * wenn der Autor in MEINEM Spiegel Mitglied genau dieser Gruppe ist
   * ({@link vetClaimedGroupId}).
   *
   * NICHT gesetzt wird sie vom Nachzug ({@link assignMissingMomentGroupIds}): der
   * rät die Gruppe aus der Empfänger-Menge, und das Raten ist steuerbar — wer mir
   * eine eigene Gruppe ankündigt, bestimmt deren Mitglieder-Liste selbst und damit
   * die Runde, gegen die geraten wird.
   *
   * Absichtlich NICHT Teil von `MomentWire`: eine mitgereiste Marke ist eine
   * Behauptung des Absenders. Sie wird beim Empfang IMMER weggeworfen und neu
   * vergeben — dass sie auf dem Weg nach draußen am Objekt hängt (wie `hearts`
   * und `comments` auch), erteilt darum niemandem etwas.
   */
  groupIdVetted?: true;
  /**
   * Die vom AUTOR behauptete Gruppen-Kennung, die beim Empfang (noch) nicht
   * beglaubigt werden konnte — weil ich seine Gruppe damals noch gar nicht kannte
   * (11.27, Renn-Fall). Sie wird aufgehoben, damit dieselbe Prüfung später
   * NACHGEHOLT werden kann, sobald die Gruppe da ist (`revetClaimedMomentGroups`).
   *
   * Erteilt selbst NIE etwas — `moderationGroupIdOf` liest sie nicht an. Ohne sie
   * bliebe ein brandneuer, völlig einwandfreier Moment für immer unmoderierbar,
   * nur weil ein Paket schneller war als die Gruppen-Ankündigung.
   */
  groupIdClaimed?: string;
}

/**
 * Kennung und Beglaubigung immer im DOPPEL übernehmen. Eine Marke, die an einer
 * ANDEREN Kennung hängen bliebe, wäre genau die erschlichene Beglaubigung, gegen
 * die sie gebaut ist — darum gibt es keinen Griff, der nur eine von beiden setzt.
 */
function groupOf(source: Moment): { groupId?: string; groupIdVetted?: true } {
  if (!source.groupId) return {};
  return source.groupIdVetted
    ? { groupId: source.groupId, groupIdVetted: true }
    : { groupId: source.groupId };
}

/**
 * Kennung, Beglaubigung und offene Behauptung aus ZWEI Ständen zusammenführen.
 * `primary` ist der maßgebliche Stand (LWW-Gewinner), `other` der andere.
 *
 * Warum nicht einfach der Gewinner-Stand: Die Beglaubigung ist eine Feststellung
 * über GENAU DIESE Kennung, und sie kann auf dem einen Gerät schon getroffen sein
 * und auf dem anderen noch nicht. Ein Schwestergerät, das die Gruppe noch nicht
 * kennt, schickt seinen Stand MIT Kennung, aber OHNE Marke — und nahm sie mir
 * damit weg, weil der rohe Gewinner-Stand gewann (Befund 1323r). Sie erteilt
 * dabei nichts Neues: die Marke wandert nur mit, wenn beide Seiten von DERSELBEN
 * Kennung reden.
 */
function groupOfMerge(primary: Moment, other: Moment, stored?: Moment): {
  groupId?: string; groupIdVetted?: true; groupIdClaimed?: string;
} {
  const base = primary.groupId ? groupOf(primary) : groupOf(other);
  // Die Marke der Gegenseite zählt NUR für dieselbe Kennung — nie über eine
  // fremde hinweg, sonst wäre sie die erschlichene Beglaubigung.
  const vetted = base.groupIdVetted
    || (!!base.groupId && other.groupId === base.groupId && !!other.groupIdVetted)
    || (!!base.groupId && primary.groupId === base.groupId && !!primary.groupIdVetted);
  const withMark = vetted && base.groupId
    ? { groupId: base.groupId, groupIdVetted: true as const }
    : base;
  // Die offene Behauptung wird nur weitergetragen, solange nichts beglaubigt ist —
  // und der HIER schon liegende Anspruch gewinnt (Befund 1323u). Er entscheidet,
  // WELCHE Gruppe später beglaubigt wird; ein Stand von drüben darf ihn darum
  // ebenso wenig ersetzen wie die Moderations-Liste. Heute erreicht diesen Weg nur
  // ein eigenes Gerät — die Ungleichbehandlung wäre trotzdem genau die Sorte, die
  // später zur Lücke wird.
  if ("groupIdVetted" in withMark && withMark.groupIdVetted) return withMark;
  const claimed = stored?.groupIdClaimed ?? primary.groupIdClaimed ?? other.groupIdClaimed;
  return claimed ? { ...withMark, groupIdClaimed: claimed } : withMark;
}

/**
 * Die Gruppen-Kennung, die an diesem Moment ein Lösch-Recht begründen darf — oder
 * `""`, wenn es keine gibt. Eine ABGELEITETE Kennung zählt hier nicht (11.27).
 *
 * Fail-closed, und das trifft auch den Bestand von vor dieser Änderung: dort ist
 * nicht mehr feststellbar, woher die Kennung kam, also begründet sie nichts. Ein
 * Re-Fanout des Autors beglaubigt sie beim nächsten Empfang von selbst.
 *
 * Dieselbe Regel bedient beide Seiten — die Anzeige des Knopfes und die Annahme
 * des Pakets. Zwei Fassungen liefen auseinander.
 */
export function moderationGroupIdOf(moment: Moment | null | undefined): string {
  if (!moment?.groupIdVetted) return "";
  return typeof moment.groupId === "string" ? moment.groupId : "";
}

/**
 * Form-Schranke für den aufgehobenen Anspruch. Er ist reiner Absender-Text und —
 * anders als eine beglaubigte Kennung — an nichts Vorhandenes gebunden; ohne
 * Deckel schreibt ein einziges Paket beliebig viel in den Speicher (Befund 1323u).
 * EINE Stelle für alle Wege, damit nicht wieder ein Weg daran vorbeiführt.
 */
function sanitizeClaimedGroupId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 128) return undefined;
  return isGroupRoomId(value) ? value : undefined;
}

/** Deckel für die Moderations-Liste — ein Paket von außen darf nicht wuchern. */
const MODERATORS_CAP = 32;

/** Nur Zeichenketten, entdoppelt, gedeckelt. */
function sanitizeModerators(list: unknown): string[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const clean = Array.from(new Set(
    list.filter((x): x is string => typeof x === "string" && !!x.trim()),
  )).slice(0, MODERATORS_CAP);
  return clean.length ? clean : undefined;
}

/**
 * Erkennt der AUTOR dieses Geräts Moderation an diesem Moment an? Gelesen wird
 * `moment.moderators` — die Liste, die der Autor beim Posten aus SEINEM Spiegel
 * mitgegeben hat (11.27).
 *
 * Konto-gebunden verglichen: der Eintrag trägt die Kennung eines Geräts, gehandelt
 * wird von irgendeinem Gerät derselben Person — sonst verlöre eine Gründerin ihr
 * Recht, sobald sie am Zweitgerät sitzt.
 *
 * Fail-closed: keine Liste = niemand. Das trifft den Bestand von vor dieser
 * Änderung und Momente aus einer älteren App-Fassung.
 */
function isDesignatedModerator(moment: Moment, deviceId: string): boolean {
  const list = sanitizeModerators(moment.moderators);
  if (!list) return false;
  return list.some((id) => id === deviceId || isSenderAccountBound(id, deviceId));
}

/**
 * Darf `deviceId` DIESEN Moment entfernen? Die eine Regel für Anzeige UND Annahme.
 *
 * ZWEI unabhängige Quellen müssen zustimmen, und das ist der Kern:
 *
 * 1. **Der Autor** — `deviceId` steht in der Moderations-Liste, die MIT dem Moment
 *    aus dem Paket des Autors kam (transport-gebunden an ihn).
 * 2. **Mein eigener Spiegel** — `deviceId` ist dort `owner`/`admin` genau der
 *    Gruppe, in der der Moment liegt, und diese Kennung ist beglaubigt (S17).
 *
 * Keine der beiden Quellen genügt allein. Mein Spiegel ist erschleichbar: wer eine
 * Gruppen-Kennung kennt (jedes Mitglied kennt sie) und sie mir ankündigt, BEVOR
 * ich die Gruppe habe, bestimmt deren Rollen — der Bootstrap übernimmt bei leerem
 * Spiegel die mitgeschickte Liste samt Rollen. Ein einfaches Mitglied ernannte
 * sich so zur Gründerin und löschte fremde Beiträge von meinem Gerät (Befund
 * 1323k). Die Liste des Autors ist dagegen nicht FÄLSCHBAR: sie reist in seinem
 * Paket, und das ist an ihn gebunden.
 *
 * ABER: sie ist BEEINFLUSSBAR, und das gehört hierher, weil es sonst in einem
 * halben Jahr wie eine Zusicherung gelesen wird (Befund 1323r). Der Autor baut
 * seine Liste aus SEINEM Spiegel — und der ist mit demselben Griff zu fälschen wie
 * meiner. Wer BEIDE Spiegel fälscht, bekommt von beiden Quellen ein Ja. Zwei
 * Quellen heißt hier also: derselbe Hebel muss zweimal angesetzt werden, bei zwei
 * Menschen, die die Gruppe beide noch nicht kennen. Das ist teurer, nicht
 * unmöglich — die eigentliche Reparatur ist die Bindung der Gruppen-Kennung an
 * ihre Gründerin (Deckblatt 1380), und diese Regel hier ersetzt sie nicht.
 */
export function mayModerateMoment(moment: Moment | null | undefined, deviceId: string | null | undefined): boolean {
  if (!moment || !deviceId) return false;
  const groupId = moderationGroupIdOf(moment);
  if (!groupId) return false;
  if (!isDesignatedModerator(moment, deviceId)) return false;
  return mayModerateGroup(groupId, deviceId);
}

/** Ist der Moment eine Entfernungs-Markierung (Inhalt weg, Zeile bleibt)? */
export function isMomentRemoved(moment: Moment | null | undefined): boolean {
  return !!moment?.removedBy;
}

export const MOMENTS_KEY = "aregoland_moments";
/** Deckel: die neuesten N Momente bleiben, älteste fallen raus (lokaler Feed). */
const MOMENTS_CAP = 200;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const MOMENTS_PENDING_PREFIX = "aregoland_moments_pending_";
const PENDING_PREFIX = MOMENTS_PENDING_PREFIX;
/** Deckel je Leitung — Momente tragen Fotos, die Outbox darf nicht wuchern. */
const PENDING_CAP_PER_ROOM = 20;

export const MOMENTS_EVENT = "aregoland-moments-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENTS_EVENT)); } catch { /* noop */ }
}

export function loadMoments(): Moment[] {
  // **Bewusst OHNE Nachhol-Brett** — eine der benannten Ausnahmen von der
  // Lese-Regel aus `0 App Modul.md` 0.48 (1409n).
  //
  // Die Momente sind der eine Topf, fuer den das Brett ausdruecklich NICHT
  // gedacht ist: ein Moment mit Video passt gar nicht darauf, und grosse
  // Inhalte kuerzen stattdessen ihren eigenen Bestand und sagen es. Und 1381 hat
  // hier den umgekehrten Vertrag festgelegt: was nicht abgelegt wurde, wird
  // NICHT gezeigt und nicht behauptet — der Mensch sieht die Absage
  // (`momentsStorageFailure`), nicht einen Moment, den es nirgends gibt.
  // Festgenagelt in `tests/moment-storage-full.smoke.mjs` (im Gate).
  try {
    const raw = JSON.parse(localStorage.getItem(MOMENTS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * Den Momente-Topf schreiben. **`false` heißt: es liegt nichts** — der Aufrufer
 * darf ab da nichts behaupten, was er nicht getan hat (1381).
 *
 * Vorher schluckte diese Stelle einen vollen Speicher stillschweigend, und jeder
 * Aufrufer lief weiter, als wäre geschrieben worden: die Meldung „Neuer Moment"
 * ging raus, der Moment reiste an die eigenen Geräte — und der Verteiler nahm ihn
 * dem Schwestergerät beim nächsten Delta wieder weg, weil er einen Eintrag, den er
 * hier nicht wiederfindet, als GELÖSCHT liest ({@link momentSyncState}). Aus dem
 * stillen `catch` wurde damit eine Löschung auf allen Geräten.
 *
 * Gemessen (1381a): der Fall ist nicht theoretisch. Der Deckel liegt bei ~5 MiB
 * für die ganze App; ein Moment mit einem normalen Foto kostet ~155 KB, ein
 * Kurzvideo an der 3-MB-Grenze allein ~4,2 MB. Der 200er-Deckel unten wird also
 * nie erreicht — Schluss ist bei rund 23–33 Momenten mit Foto bzw. beim ersten
 * Video.
 */
function writeMoments(moments: Moment[]): boolean {
  // Neueste zuerst halten, Deckel anwenden. Der Stempel wird defensiv gelesen:
  // ein Eintrag ohne `createdAt` (Alt-Bestand, fremder App-Stand) darf die
  // Sortierung nicht werfen — sonst bliebe der ganze Schreibvorgang liegen.
  const sorted = [...moments].sort((a, b) => (b?.createdAt ?? "").localeCompare(a?.createdAt ?? "")).slice(0, MOMENTS_CAP);
  return writeLocal(MOMENTS_KEY, JSON.stringify(sorted));
}

/**
 * Warum eine eigene Handlung am Moment nicht durchging — `null` gibt es hier
 * nicht, ein Ergebnis ohne Grund wäre keine Antwort (**P14**).
 *
 * * `gone` — der Moment ist nicht (mehr) da, oder er trägt die Entfernungs-Zeile
 *   und nimmt nichts mehr an.
 * * `storage` — der Browser-Speicher hat den Schreibvorgang abgelehnt. Nichts
 *   liegt, nichts ist rausgegangen; der Mensch kann das selbst auflösen.
 * * `empty` — es gab nichts zu tun (leeres Feld). Kein Fehler und darum auch
 *   keine Absage; steht hier nur, damit der Fall einen eigenen Namen hat statt
 *   sich als einer der anderen beiden auszugeben.
 */
export type MomentBlocked = "gone" | "storage" | "empty";

/**
 * Ergebnis einer eigenen Handlung: entweder das, was jetzt hinausgeht, oder der
 * Grund, warum nichts hinausgeht. Bewusst KEIN `| null`: wer das Ergebnis
 * benutzen will, muss den Fehlerfall erst wegnehmen — die Absage lässt sich so
 * nicht versehentlich überspringen (**S12**).
 */
export type MomentAction<T> = { done: T } | { blocked: MomentBlocked };

/**
 * Warum der Momente-Speicher gerade nichts annimmt — `null` heißt: er nimmt an.
 * Deckt den Feed UND die Leitungs-Outboxen ab; für den Menschen ist beides
 * dieselbe Auskunft: hier kommt gerade nichts an.
 *
 * Der Grund wird durchgereicht und nicht zu einem `true` eingedampft, weil an
 * ihm der Ausweg hängt (**P14**): bei `full` schafft der Mensch Platz, bei
 * `blocked` speichert sein Browser grundsätzlich nichts und Aufräumen hilft
 * nicht. Ein „schaff Platz" an den zweiten Fall schickt ihn ins Leere.
 */
export function momentsStorageFailure(): LocalWriteFailure | null {
  return localWriteFailure(MOMENTS_KEY, PENDING_PREFIX);
}

/**
 * Ein Stempel, der GARANTIERT neuer ist als `previous`. Die Entfernungs-Zeile
 * gewinnt ihren LWW nur über den Stempel: nimmt sie den mitgereisten `deletedAt`
 * (eine Absender-Behauptung) oder eine nachgehende lokale Uhr, könnte ein
 * Schwestergerät sie mit seinem alten Voll-Stand wieder überschreiben und die
 * Markierung wäre beim Verfasser weg.
 */
function stampAfter(previous: string | undefined): string {
  const now = new Date().toISOString();
  if (!previous || now > previous) return now;
  const ms = Date.parse(previous);
  return Number.isFinite(ms) ? new Date(ms + 1).toISOString() : now;
}

/**
 * Eine Entfernungs-Markierung trägt nie wieder Inhalt. Wird auf JEDES
 * Merge-Ergebnis angewandt: Union von Herzen/Kommentaren und die Nachnahme
 * fehlender Medien-Bytes (`applySyncedMoment`) füllten die leere Stelle sonst
 * aus einem Nachzügler wieder auf.
 */
function keepRemovedEmpty(moment: Moment): Moment {
  if (!moment.removedBy) return moment;
  const { photo: _photo, video: _video, hearts: _hearts, comments: _comments, ...rest } = moment;
  return { ...rest, text: "" };
}

function newMomentId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `moment-${Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Eigenen Moment lokal anlegen (der Versand läuft über das Send-Event des
 * Aufrufers).
 *
 * `blocked: "storage"` heißt: der Moment liegt NICHT, und er geht auch nicht
 * hinaus (1381). Beides gehört zusammen — ein Moment, den nur die Empfänger
 * haben, steht in keinem eigenen Feed, lässt sich nicht zurückziehen und kann
 * hier auch nichts mehr auslösen. Der Aufrufer sagt es dem Menschen als Absage
 * unter dem Knopf (`0 App Modul.md` 0.1.56) und lässt das Blatt offen, damit der
 * Entwurf nicht mit verloren geht.
 */
export function addOwnMoment(input: {
  authorDeviceId: string;
  authorName: string;
  text: string;
  photo?: string;
  video?: string;
  recipients: { deviceId: string; name: string }[];
  /** Die Gruppe, in der gepostet wird — der Zuordnungs-Anker (siehe unten). */
  groupId?: string;
  /**
   * Wen ICH als Moderation dieser Gruppe anerkenne (11.27) — Gründer und Admins
   * aus meinem Spiegel. Reist mit und ist beim Empfänger die zweite, nicht
   * erschleichbare Quelle neben seinem eigenen Spiegel.
   */
  moderators?: string[];
  /** 11.15: markiert einen Familien-Moment (Publikum = Familien-Gruppe(n) des Kindes). */
  family?: boolean;
}): MomentAction<Moment> {
  const now = new Date().toISOString();
  const moment: Moment = {
    id: newMomentId(),
    authorDeviceId: input.authorDeviceId,
    authorName: input.authorName,
    text: input.text,
    ...(input.photo ? { photo: input.photo } : {}),
    ...(input.video ? { video: input.video } : {}),
    // Beglaubigt: ich stelle den Moment SELBST in diese Gruppe, die Kennung ist
    // keine Vermutung und keine fremde Behauptung (11.27).
    ...(input.groupId ? { groupId: input.groupId, groupIdVetted: true as const } : {}),
    // Nur zusammen mit einer Gruppe sinnvoll — ohne sie gibt es keine Moderation.
    ...(input.groupId && sanitizeModerators(input.moderators)
      ? { moderators: sanitizeModerators(input.moderators) }
      : {}),
    ...(input.family ? { family: true } : {}),
    createdAt: now,
    updatedAt: now,
    recipients: input.recipients,
  };
  // Erst schreiben, dann alles Weitere. Weder die Anzeige noch der Geräte-Abgleich
  // dürfen von einem Moment ausgehen, den es hier nicht gibt: `mirrorMoment` legt
  // einen Historien-Eintrag an, und der wird beim nächsten Delta zur LÖSCH-
  // Anweisung, wenn der Eintrag hier fehlt (1381, nachgestellt).
  if (!writeMoments([moment, ...loadMoments()])) return { blocked: "storage" };
  notify();
  // Geräte-Abgleich (1060): der eigene Moment gehört auf ALLE meine Geräte.
  // Die Empfänger-Runde deckt das NICHT ab — sie enthält andere Menschen.
  mirrorMoment(moment, true);
  return { done: moment };
}

/** Union der Herzen (pro Person, LWW über `at`) — für den Voll-Stand-Merge. */
function unionHearts(a: MomentHeart[] | undefined, b: MomentHeart[] | undefined): MomentHeart[] | undefined {
  if (!a?.length && !b?.length) return a ?? b;
  const map = new Map<string, MomentHeart>();
  for (const h of [...(a ?? []), ...(b ?? [])]) {
    const prev = map.get(h.deviceId);
    if (!prev || (prev.at ?? "") < (h.at ?? "")) map.set(h.deviceId, h);
  }
  return Array.from(map.values());
}

/** Union der Kommentare (Insert-only per `id`, chronologisch). */
function unionComments(a: MomentComment[] | undefined, b: MomentComment[] | undefined): MomentComment[] | undefined {
  if (!a?.length && !b?.length) return a ?? b;
  const map = new Map<string, MomentComment>();
  for (const c of [...(a ?? []), ...(b ?? [])]) if (!map.has(c.id)) map.set(c.id, c);
  return Array.from(map.values()).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
}

/**
 * Was ein Paket von außen überhaupt beitragen darf — eine POSITIV-Liste.
 *
 * Vorher wurden die Felder, die nur ICH setzen darf, einzeln weggeworfen. Das ist
 * dreimal schiefgegangen (1323u: `groupIdClaimed`; 1323w: `removedBy`), und zwar
 * jedes Mal gleich: ein Feld kam dazu, der Strip wurde vergessen, und weil die
 * Wire-Typen zur Laufzeit nichts filtern (`p2p-manager` reicht das geparste
 * Objekt roh durch), lag es im Speicher. Eine Streich-Liste muss man pflegen; wer
 * sie vergisst, bekommt ein Loch. Diese hier muss man auch pflegen — wer sie
 * vergisst, bekommt ein FEHLENDES FELD, und das fällt im Test auf statt im Angriff.
 *
 * NICHT dabei und darum nie aus einem Paket: `groupIdVetted` (meine Feststellung),
 * `groupIdClaimed` (mein aufgehobener Anspruch), `removedBy` (die Entfernungs-Zeile,
 * die ausschließlich `markMomentRemoved` setzt).
 *
 * Der Geräte-Verteiler hat bewusst eine ANDERE Regel: von dort kommen nur meine
 * eigenen Geräte, und dorthin gehören diese drei Felder sehr wohl — die Zeile beim
 * Verfasser soll auf allen meinen Geräten stehen. Siehe `applySyncedMoment`.
 */
function momentFromWire(incoming: Moment): Moment {
  const wire: Moment = {
    id: incoming.id,
    authorDeviceId: incoming.authorDeviceId,
    authorName: incoming.authorName,
    text: incoming.text,
    createdAt: incoming.createdAt,
    updatedAt: incoming.updatedAt,
    recipients: incoming.recipients,
  };
  if (incoming.groupId !== undefined) wire.groupId = incoming.groupId;
  if (incoming.moderators !== undefined) wire.moderators = incoming.moderators;
  if (incoming.family !== undefined) wire.family = incoming.family;
  if (incoming.photo !== undefined) wire.photo = incoming.photo;
  if (incoming.video !== undefined) wire.video = incoming.video;
  // Sammel-Felder: sie reisen mit einem Re-Fanout und werden unten VEREINIGT.
  // Wer sie geschrieben hat, prüft diese Tür nicht — das ist eine eigene Frage
  // und älter als 11.27 (eigenes Deckblatt).
  if (incoming.hearts !== undefined) wire.hearts = incoming.hearts;
  if (incoming.comments !== undefined) wire.comments = incoming.comments;
  return wire;
}

/**
 * Die mitgereiste Gruppen-Kennung prüfen. Sie ist eine BEHAUPTUNG des Absenders
 * und entscheidet nur, WO der Moment angezeigt wird — sie zählt darum nur, wenn
 * der Autor in MEINER Sicht auch Mitglied dieser Gruppe ist (dieselbe Tür wie
 * Pinnwand 11.18 und Abstimmung 11.21). Sonst könnte ein Kontakt seinen Moment
 * in die Karte einer Gruppe legen, in der er gar nicht ist.
 *
 * Anders als dort wird der Moment nicht ABGEWIESEN, sondern nur die Kennung
 * abgenommen: er ist an mich adressiert (die Empfänger-Menge entscheidet das,
 * nicht die Gruppe), und ein Moment, der VOR der Bekanntmachung seiner Gruppe
 * eintrifft, ginge sonst für immer verloren. Ohne Kennung greift die
 * Alt-Ableitung über die Empfänger-Menge — die den Autor ohnehin in der
 * Mitglieder-Runde verlangt —, und der Nachzug (`assignMissingMomentGroupIds`)
 * trägt die Kennung nach, sobald die Gruppe da ist.
 */
function vetClaimedGroupId(incoming: Moment): Moment {
  // Dass hier weder eine mitgereiste Beglaubigung noch ein mitgereister Anspruch
  // ankommen kann, garantiert `momentFromWire` — EINE Tür, ein Eigentümer. Früher
  // stand der Strip hier, und genau daran ist es zweimal gescheitert: er lag im
  // späten Zweig, und ein Paket ohne `groupId` kehrte vorher um (1323u).
  const bare = incoming;
  const claimed = typeof bare.groupId === "string" ? bare.groupId : "";
  if (!claimed) return bare as Moment;
  const authorIsMember = loadGroupMembers(claimed).some(
    (m) => m.deviceId === bare.authorDeviceId || isSenderAccountBound(m.deviceId, bare.authorDeviceId),
  );
  // Genau diese Prüfung ist die Beglaubigung: sie hält den Zeitpunkt fest, zu dem
  // ich nachgesehen habe, dass der Autor in DIESER Gruppe steht.
  if (authorIsMember) return { ...bare, groupIdVetted: true } as Moment;
  // Nicht beglaubigt — die Kennung kommt aus dem Anzeige-Feld heraus. Sie wird
  // aber AUFGEHOBEN (11.27, Renn-Fall): kannte ich die Gruppe des Autors beim
  // Empfang noch nicht, holt `revetClaimedMomentGroups` genau diese Prüfung
  // später nach, sobald sie da ist. Ohne das bliebe ein einwandfreier Moment für
  // immer unmoderierbar, nur weil ein Paket schneller war als die Ankündigung.
  // Gedeckelt auf die Form einer Gruppen-Kennung: hier landet sonst beliebiger
  // Absender-Text im Speicher, denn anders als die beglaubigte Kennung ist diese
  // an nichts Vorhandenes gebunden.
  const { groupId: _drop, ...rest } = bare;
  const keep = sanitizeClaimedGroupId(claimed);
  return (keep ? { ...rest, groupIdClaimed: keep } : rest) as Moment;
}

/**
 * Empfangenen Moment übernehmen. Absender-Bindung: die behauptete
 * `authorDeviceId` muss konto-gebunden zum Transport-Peer gehören (gleiche
 * Prüfung wie geteilte Aufgaben) — niemand postet im Namen eines anderen.
 * Dedupe/LWW über `id`/`updatedAt`. True = übernommen.
 */
export function applyReceivedMoment(incoming: Moment, transportPeerId: string | null | undefined): boolean {
  if (!incoming || typeof incoming.id !== "string" || !incoming.id) return false;
  if (typeof incoming.authorDeviceId !== "string" || typeof incoming.text !== "string") return false;
  if (!Array.isArray(incoming.recipients)) return false;
  if (!isSenderAccountBound(incoming.authorDeviceId, transportPeerId)) return false;
  // ERST durch die Positiv-Liste, dann alles Weitere: alles, was nur ich setzen
  // darf, ist ab hier garantiert nicht mehr am Objekt.
  const vetted = vetClaimedGroupId(momentFromWire(incoming));
  // Die Moderations-Liste ist die Aussage des AUTORS über seinen eigenen Beitrag
  // (11.27) — sie wird nicht umgeschrieben, nur auf Form und Deckel gebracht. Sie
  // gilt, weil das Paket oben an den Autor gebunden wurde; ein Dritter kann keinen
  // Moment in seinem Namen zustellen.
  const sanitizedModerators = sanitizeModerators(vetted.moderators);
  if (sanitizedModerators) vetted.moderators = sanitizedModerators;
  else delete vetted.moderators;
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === vetted.id);
  let stored: Moment;
  if (idx >= 0) {
    if ((all[idx].updatedAt ?? "") >= (vetted.updatedAt ?? "")) return false;
    // Inhalts-Felder ersetzt der frischere Stand; die Sammel-Felder werden
    // VEREINIGT (wie SpacePosts) — ein Re-Fanout des Autors überschreibt keine
    // Reaktionen anderer.
    stored = {
      ...vetted,
      hearts: unionHearts(all[idx].hearts, vetted.hearts),
      comments: unionComments(all[idx].comments, vetted.comments),
      // Eine schon vergebene Gruppen-Kennung überlebt: ein Absender mit älterem
      // App-Stand (oder ein Paket, dem sie oben abgenommen wurde) darf den
      // Moment nicht wieder aus seiner Gruppe werfen. Kennung, Beglaubigung und
      // offene Behauptung werden dabei zusammen geführt, nie einzeln (11.27).
      ...groupOfMerge(vetted, all[idx], all[idx]),
      // Dasselbe für die Entfernungs-Markierung: sie überlebt jeden Nachzügler,
      // egal wie frisch sein Stempel ist — ein entfernter Moment darf nicht über
      // ein spätes Paket wieder auferstehen.
      ...(all[idx].removedBy ? { removedBy: all[idx].removedBy } : {}),
    };
    stored = keepRemovedEmpty(stored);
    all[idx] = stored;
  } else {
    // Auch beim FRISCHEN Einbau (Befund 1323w): eine Marke kann hier seit der
    // Positiv-Liste nicht mehr ankommen — aber „kann hier nicht auftreten" ist die
    // Sorte Annahme, die beim nächsten Umbau von allein falsch wird. Der Griff
    // kostet nichts und hält den Zustand „Marke UND voller Inhalt" unmöglich.
    stored = keepRemovedEmpty(vetted);
    all.unshift(stored);
  }
  // Liegt er nicht, ist er nicht angekommen — und dann wird auch nichts
  // gemeldet und nichts weitergereicht (1381). Der Aufrufer hängt die Meldung
  // „Neuer Moment" an genau dieses `true` (`use-p2p-handlers.ts`); und ein
  // Weiterreichen hier hieße, dem Schwestergerät den Moment beim nächsten
  // Delta wieder wegzunehmen. Der Absender erfährt davon nichts (**P9**) —
  // eine Rückmeldung „bei ihm hat es nicht gepasst" gäbe ihm etwas über das
  // Gerät eines anderen Menschen.
  if (!writeMoments(all)) return false;
  notify();
  // Auch ein FREMDER Moment wird an meine anderen Geräte weitergereicht: der
  // Absender kennt meine Zweitgeräte nur, soweit meine Geräte-Liste bei ihm
  // angekommen ist — und ein gerade offline gewesenes eigenes Gerät bekommt ihn
  // so beim nächsten Treffen (LWW, doppelte Zustellung ist ein No-Op).
  mirrorMoment(stored, true);
  return true;
}

// ── Herzen + Kommentare ───────────────────────────────────────────────────────

/**
 * Einen liegenden Moment ändern. Liefert den Grund mit, wenn nichts passiert ist
 * — „ging nicht" allein reicht der Absage nicht (**P14**).
 */
function mutateMoment(momentId: string, mutate: (m: Moment) => Moment): MomentBlocked | null {
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === momentId);
  if (idx < 0) return "gone";
  // Eine Entfernungs-Markierung nimmt nichts mehr an — weder ein Herz noch einen
  // Kommentar. Sonst füllte ein Nachzügler aus der Outbox die leere Stelle beim
  // Verfasser wieder mit Zählern auf.
  if (all[idx].removedBy) return "gone";
  all[idx] = mutate(all[idx]);
  // Auch hier gilt: nichts geschrieben, nichts gemeldet, nichts hinausgeschickt.
  // Ein Herz, das nur bei den anderen ankommt, steht bei mir beim nächsten Blick
  // nicht da — und über den Verteiler würde es dem Schwestergerät wieder genommen.
  if (!writeMoments(all)) return "storage";
  notify();
  // Herz/Kommentar an die eigenen Geräte — OHNE Medien-Bytes: für eine Reaktion
  // das ganze Foto noch einmal über die Leitung zu schicken wäre reine
  // Verschwendung. Fehlt der Moment drüben, entsteht daraus ein Eintrag ohne
  // Bild; er heilt, sobald der volle Stand nachkommt (siehe `applySyncedMoment`).
  mirrorMoment(all[idx], false);
  return null;
}

/** Eigenes Herz setzen/zurücknehmen — liefert die Wire-Reaktion für den Fanout. */
export function setOwnMomentHeart(
  momentId: string,
  me: { deviceId: string; name: string },
  on: boolean,
): MomentAction<MomentReactMessage> {
  const at = new Date().toISOString();
  const blocked = mutateMoment(momentId, (m) => ({
    ...m,
    hearts: unionHearts(m.hearts, [{ deviceId: me.deviceId, name: me.name, at, on }]),
  }));
  if (blocked) return { blocked };
  return { done: { _t: "moment_react", momentId, deviceId: me.deviceId, name: me.name, on, at } };
}

/** Fern-Reaktion übernehmen (Bindung: reagierendes Gerät ↔ Transport-Peer). */
export function applyMomentReaction(msg: MomentReactMessage, transportPeerId: string | null | undefined): boolean {
  if (!msg || typeof msg.momentId !== "string" || typeof msg.deviceId !== "string") return false;
  if (!isSenderAccountBound(msg.deviceId, transportPeerId)) return false;
  return mutateMoment(msg.momentId, (m) => ({
    ...m,
    // Union-LWW pro Person — ein stale Paket (älterer Stempel) verliert.
    hearts: unionHearts(m.hearts, [{ deviceId: msg.deviceId, name: msg.name, at: msg.at, on: msg.on }]),
  })) === null;
}

/** Eigenen Kommentar anlegen — liefert die Wire-Nachricht für den Fanout. */
export function addOwnMomentComment(
  momentId: string,
  me: { deviceId: string; name: string },
  text: string,
): MomentAction<MomentCommentMessage> {
  const trimmed = text.trim();
  // Ein leeres Feld ist keine Absage-Lage: der Knopf ist dann ohnehin aus.
  if (!trimmed) return { blocked: "empty" };
  const comment: MomentComment = {
    id: newMomentId().replace("moment-", "comment-"),
    authorDeviceId: me.deviceId,
    authorName: me.name,
    text: trimmed,
    createdAt: new Date().toISOString(),
  };
  const blocked = mutateMoment(momentId, (m) => ({ ...m, comments: unionComments(m.comments, [comment]) }));
  if (blocked) return { blocked };
  return { done: { _t: "moment_comment", momentId, comment } };
}

/** Fern-Kommentar übernehmen (Bindung auf den Kommentar-Autor, Insert-only). */
export function applyMomentComment(msg: MomentCommentMessage, transportPeerId: string | null | undefined): boolean {
  if (!msg?.comment || typeof msg.momentId !== "string") return false;
  if (typeof msg.comment.id !== "string" || typeof msg.comment.text !== "string") return false;
  if (!isSenderAccountBound(msg.comment.authorDeviceId, transportPeerId)) return false;
  return mutateMoment(msg.momentId, (m) => {
    if ((m.comments ?? []).some((c) => c.id === msg.comment.id)) return m;
    return { ...m, comments: unionComments(m.comments, [msg.comment]) };
  }) === null;
}

/** Moment lokal entfernen (eigener Rückzug bzw. angenommener Fern-Rückzug). */
export function removeMomentLocal(momentId: string): boolean {
  const all = loadMoments();
  const next = all.filter((m) => m.id !== momentId);
  if (next.length === all.length) return false;
  // Wegnehmen macht den Topf kleiner und geht darum auch bei vollem Speicher —
  // scheitert es trotzdem (gesperrter Seiten-Speicher), liegt der Moment hier
  // WEITER. Dann darf auch keine Lösch-Notiz hinaus: sie nähme ihn den anderen
  // Geräten weg, während er hier steht (1381).
  if (!writeMoments(next)) return false;
  notify();
  // Der Rückzug ist eine Konto-Entscheidung, keine des einen Geräts: die
  // Lösch-Notiz nimmt den Moment auf ALLEN meinen Geräten weg — und hält ihn
  // weg, falls ein Zweitgerät ihn später noch einmal anbietet (Auferstehung).
  if (!applyingSynced) syncRemove(POT_MOMENT, momentId);
  return true;
}

/**
 * Alle Momente EINER Gruppe lokal entfernen — das Aufräumen beim eigenen
 * Austritt (11.26). Wie {@link removeMomentLocal} mit Lösch-Notiz: der Moment
 * geht damit auf ALLEN meinen Geräten weg und kann von dort auch nicht wieder
 * auferstehen. An die anderen Mitglieder geht NICHTS — sie behalten ihre Kopie,
 * ich nehme nur meine mit. Erfasst wird allein, was die Gruppen-Kennung dieser
 * Gruppe trägt (11.8); ein Bestands-Moment ohne Kennung bleibt liegen, statt auf
 * eine Ableitung hin gelöscht zu werden, die auch danebenliegen kann.
 * Räumt zusätzlich die wartenden Pakete dieser Momente aus allen Outboxen.
 */
export function removeGroupMomentsLocal(groupId: string): number {
  if (!groupId) return 0;
  const all = loadMoments();
  const goneIds = all.filter((m) => m?.groupId === groupId).map((m) => m.id);
  if (goneIds.length === 0) return 0;
  const gone = new Set(goneIds);
  // Gleiche Regel wie beim einzelnen Rückzug: keine Lösch-Notizen für Momente,
  // die hier noch liegen.
  if (!writeMoments(all.filter((m) => !gone.has(m.id)))) return 0;
  notify();
  if (!applyingSynced) for (const id of goneIds) syncRemove(POT_MOMENT, id);
  for (const roomId of listMomentPendingRooms()) {
    const items = loadMomentPending(roomId);
    const keep = items.filter((x) => !gone.has(x.momentId));
    if (keep.length === items.length) continue;
    if (keep.length === 0) dropLocal(pendingKey(roomId));
    else writeLocal(pendingKey(roomId), JSON.stringify(keep));
  }
  return goneIds.length;
}

/**
 * Die Momente einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupMomentsLocal}: derselbe Bestand, nur unter
 * einer anderen Gruppe — der Moment behält seine Id, seinen Text und seine
 * Bytes. Liefert die Zahl der umgeschriebenen Momente.
 *
 * Die BEGLAUBIGUNG (`groupIdVetted`) reist mit. Sie sagt „diese Kennung kam aus
 * dem Gruppen-Zusammenhang des Pakets, nicht aus einer Behauptung" (11.27) —
 * und das bleibt wahr: es ist dieselbe Gruppe, nur unter neuer Kennung, und der
 * Umzug ist eine EIGENE, lokale Handlung dieses Geräts. Kein Paket kann ihn
 * auslösen, also kann über ihn auch keine Marke erschlichen werden. Ohne die
 * Mitnahme verlöre die Gründerin nach dem Umzug ihr Hausrecht an genau den
 * Momenten, die sie vorher moderieren durfte.
 *
 * Der Stempel wächst dabei ausdrücklich (`updatedAt`), und der Stand geht an
 * meine anderen Geräte: die haben denselben Moment noch unter der ALTEN Kennung
 * und würden ihn sonst per LWW zurückschreiben — ihre Fassung ist gleich alt,
 * und dann entschiede die Reihenfolge des Abgleichs, welche Gruppe gewinnt.
 */
export function moveGroupMomentsLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const all = loadMoments();
  const moved: Moment[] = [];
  const stamp = new Date().toISOString();
  const next = all.map((m) => {
    if (!m || (m.groupId !== from && m.groupIdClaimed !== from)) return m;
    const m2: Moment = {
      ...m,
      ...(m.groupId === from ? { groupId: to } : {}),
      ...(m.groupIdClaimed === from ? { groupIdClaimed: to } : {}),
      updatedAt: stamp,
    };
    moved.push(m2);
    return m2;
  });
  if (moved.length === 0) return 0;
  if (!writeMoments(next)) return 0;
  notify();
  if (!applyingSynced) for (const m of moved) syncUpsert(POT_MOMENT, m);
  // Die Warteschlangen ziehen NICHT mit um: ein dort wartender Moment ginge an
  // eine Gruppe, die der Empfänger noch gar nicht hat (die Einladung zur neuen
  // Kennung läuft in einer eigenen Kette und kommt womöglich später an), und
  // fiele dort fail-closed durch. Sie werden mit der alten Kennung geräumt —
  // `purgeGroupContentLocal` erledigt das im Anschluss an den Umzug.
  return moved.length;
}

// ── Moderation: der Gründer entfernt einen fremden Moment (11.8) ────────────
//
// Aras 1323: „Ich als Gruppen Gründer würde gerne es auch moderieren können. Ich
// meine Momente, auch löschen können wo andere angelegt haben." Hausrecht hat der
// Gründer (P11) — dieselbe Linie wie im Haus, wo der News-Tab das längst kennt
// (6.39). Das Paket ist ein `moment_revoke` mit gesetztem `removedBy`.
//
// Autorität kommt AUSSCHLIESSLICH aus dem eigenen Spiegel (S17): Rolle in genau
// der Gruppe, in der der GESPEICHERTE Moment liegt, gebunden an den Transport-
// Peer. Nichts, was im Paket steht, erteilt ein Recht — weder ein behaupteter
// Absender noch eine behauptete Gruppen-Kennung.

/**
 * Darf `deviceId` in dieser Gruppe moderieren — Gründer (`owner`) oder ein von
 * ihm ernannter `admin`? Das ist genau die Menge, die schon `member_removed`
 * senden darf: wer jemanden aus der Gruppe werfen darf, darf erst recht einen
 * Beitrag daraus entfernen.
 *
 * Konto-gebunden nachgeschlagen (wie `onGroupEvent`, 1039g): der Mitglieds-
 * Eintrag trägt die kanonische Kennung der PERSON, gehandelt wird aber von
 * irgendeinem ihrer Geräte — geräte-exakt verglichen verlöre ein Gründer seine
 * Rechte, sobald er am Zweitgerät sitzt. Eine Rolle wird NUR in der übergebenen
 * Gruppe gelesen: der Gründer einer ANDEREN Gruppe entfernt hier nichts.
 *
 * Dieselbe Regel bedient beide Seiten — die Anzeige des Knopfes und die Annahme
 * des Pakets. Zwei Fassungen liefen auseinander.
 */
export function mayModerateGroup(groupId: string | null | undefined, deviceId: string | null | undefined): boolean {
  if (!groupId || !deviceId) return false;
  const role = loadGroupMembers(groupId).find(
    (m) => m.deviceId === deviceId || isSenderAccountBound(m.deviceId, deviceId),
  )?.role;
  // 1380: nur noch die Gründerin. `admin` gab es im Kreis nie zu vergeben —
  // die Rolle war allein über die Draht-Lücke im `member_added` erreichbar.
  return role === "owner";
}

/**
 * Den Moment beim VERFASSER auf die Entfernungs-Zeile setzen (statt ihn hart zu
 * löschen). Ohne sie verschwände sein Beitrag wortlos, er stellte ihn wieder ein
 * und erführe nie, warum.
 */
function markMomentRemoved(momentId: string, byName: string): boolean {
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === momentId);
  if (idx < 0) return false;
  const at = stampAfter(all[idx].updatedAt);
  all[idx] = keepRemovedEmpty({ ...all[idx], updatedAt: at, removedBy: { name: byName, at } });
  // Steht die Zeile hier nicht, darf sie auch nicht an die eigenen Geräte reisen
  // — sonst trüge das Schwestergerät eine Markierung, die dieses Gerät nicht hat.
  if (!writeMoments(all)) return false;
  notify();
  // An meine anderen Geräte als INHALTS-Änderung, NICHT als Lösch-Notiz: eine
  // Notiz nähme dem Verfasser die Zeile drüben doch wieder weg — und mit ihr die
  // einzige Auskunft, die er über den entfernten Beitrag noch hat.
  mirrorMoment(all[idx], true);
  return true;
}

/**
 * Anzeige-Name des Entfernenden. Der Name im Paket ist eine Behauptung; maßgeblich
 * ist der eigene Spiegel. Ein leerer Name oder eine Geräte-Kennung als „Name"
 * (961) wird verworfen, sonst stünde beim Verfasser eine Kennung statt eines
 * Menschen.
 */
function removerDisplayName(groupId: string, transportPeerId: string, claimed: string | undefined): string {
  const mirrored = loadGroupMembers(groupId).find(
    (m) => m.deviceId === transportPeerId || isSenderAccountBound(m.deviceId, transportPeerId),
  )?.displayName;
  const usable = (name: string | undefined): string => {
    const trimmed = (name ?? "").trim();
    return trimmed && !isDeviceId(trimmed) ? trimmed : "";
  };
  return usable(mirrored) || usable(claimed);
}

/**
 * Fern-Rückzug übernehmen. Zwei getrennte Wege:
 *
 * 1. **Autoren-Rückzug** (ohne `removedBy`): nur der GEBUNDENE Autor des lokal
 *    gespeicherten Moments darf zurückziehen.
 * 2. **Moderation** (mit `removedBy`): der Absender muss in MEINEM Spiegel
 *    Gründer/Admin genau der Gruppe sein, in der der gespeicherte Moment liegt.
 *
 * True = angenommen (entfernt bzw. beim Verfasser markiert).
 */
export function applyRemoteMomentRevoke(msg: MomentRevokeMessage, transportPeerId: string | null | undefined): boolean {
  if (!msg || typeof msg.momentId !== "string" || !msg.momentId) return false;
  const stored = loadMoments().find((m) => m.id === msg.momentId);
  if (!stored) return false;
  if (msg.removedBy) return applyModerationRemoval(stored, msg, transportPeerId);
  if (stored.authorDeviceId !== msg.authorDeviceId) return false;
  if (!isSenderAccountBound(msg.authorDeviceId, transportPeerId)) return false;
  return removeMomentLocal(msg.momentId);
}

function applyModerationRemoval(
  stored: Moment,
  msg: MomentRevokeMessage,
  transportPeerId: string | null | undefined,
): boolean {
  if (!transportPeerId) return false;
  // Schon markiert: nichts zu tun (ein zweites Paket erneuert die Zeile nicht).
  if (stored.removedBy) return false;
  // Ohne BEGLAUBIGTE Gruppen-Kennung am gespeicherten Moment gibt es keine Gruppe,
  // in der eine Rolle gelten könnte — fail-closed. Gelesen wird `stored`, nie
  // `msg`: eine vom Absender behauptete Kennung erteilt nichts.
  //
  // Und auch die ABGELEITETE Kennung des Nachzugs (11.2) erteilt nichts. Das ist
  // keine Feinheit, sondern der Befund zu 1323: Mallory kündigt Alice eine eigene
  // Gruppe an, bestimmt dabei deren Mitglieder-Liste selbst (Bootstrap in
  // `onGroupAnnounce` übernimmt sie samt Rollen) und schreibt Bob hinein. Kommt
  // Bobs Moment bei Alice an, BEVOR sie Bobs echte Gruppe kennt, nimmt
  // `vetClaimedGroupId` ihm die Kennung ab — und der Nachzug ordnet ihn danach
  // Mallorys Gruppe zu. Ohne diese Zeile wäre Mallory ab da Gründerin „seiner"
  // Gruppe und löschte Bobs Beitrag von Alices Gerät, ohne je in seiner Gruppe
  // gewesen zu sein.
  const groupId = moderationGroupIdOf(stored);
  if (!mayModerateMoment(stored, transportPeerId)) return false;
  // Wartende Pakete zu diesem Moment fallen weg — ein Herz aus der Outbox darf
  // dem entfernten Beitrag nicht hinterherreisen.
  dropMomentFromPending(stored.id);
  // Der Verfasser (und seine Zweitgeräte) behält die Stelle; alle anderen
  // löschen hart — eine sichtbare Lösch-Spur vor der Gruppe wäre die öffentliche
  // Markierung eines Menschen.
  if (isOwnAccountDevice(stored.authorDeviceId)) {
    return markMomentRemoved(stored.id, removerDisplayName(groupId, transportPeerId, msg.removedBy?.name));
  }
  return removeMomentLocal(stored.id);
}

/** Gehört diese Geräte-Kennung zu MEINEM Konto (dieses Gerät oder ein Zweitgerät)? */
function isOwnAccountDevice(deviceId: string | null | undefined): boolean {
  const me = loadIdentity();
  if (!deviceId || !me?.deviceId) return false;
  if (deviceId === me.deviceId) return true;
  return isSenderAccountBound(deviceId, me.deviceId);
}

/**
 * Alle wartenden Pakete zu einem Moment aus ALLEN Leitungs-Outboxen nehmen.
 * Gleicher Griff wie beim Gruppen-Austritt (`removeGroupMomentsLocal`), nur für
 * einen einzelnen Moment.
 */
export function dropMomentFromPending(momentId: string): void {
  if (!momentId) return;
  for (const roomId of listMomentPendingRooms()) {
    const items = loadMomentPending(roomId);
    const keep = items.filter((x) => x.momentId !== momentId);
    if (keep.length === items.length) continue;
    if (keep.length === 0) dropLocal(pendingKey(roomId));
    else writeLocal(pendingKey(roomId), JSON.stringify(keep));
  }
}

// ── Bestand: Gruppen-Kennung nachtragen ──────────────────────────────────────
//
// Momente aus der Zeit vor der Kennung tragen keine. Sie werden weiter über die
// Empfänger-Menge zugeordnet (11.2) — also genau der Zustand, den die Kennung
// ablöst: geht ein Empfänger aus der Gruppe, fällt der Moment aus der Karte.
// Darum bekommt jeder Bestands-Moment seine Kennung EINMAL nachgetragen.
//
// Die Ableitung nutzt aus, wie die Empfänger-Menge beim Posten entsteht: sie ist
// exakt die Mitglieder-Runde OHNE mich. Gegen die HEUTIGE Runde gelesen heißt das
//   • niemand kam dazu  →  jeder Empfänger ist heute Mitglied,
//   • niemand ging weg  →  jedes heutige Mitglied steht in der Empfänger-Liste.
// Beides zusammen ist der ungestörte Fall. Nur eines davon zeigt an, dass sich
// die Runde seither geändert hat — und genau die zweite Hälfte findet die
// Momente wieder, die HEUTE schon aus ihrer Gruppe gefallen sind, weil ein
// Empfänger weg ist (die Alt-Regel allein findet sie nie).
//
// Passt keine Gruppe eindeutig, wird NICHTS zugeordnet: der Moment bleibt bei der
// Alt-Ableitung (also beim heutigen Verhalten, nie schlechter) statt in einer
// falschen Gruppe zu landen. Der Autor-Anker bleibt in jedem Fall Bedingung —
// dieselbe Schranke, die schon heute fremden Inhalt aus der Karte hält.

/** Eine Gruppe als Zuordnungs-Kandidat (die Geräte-Auflösung macht der Aufrufer). */
export interface MomentGroupCandidate {
  groupId: string;
  /** Alle Mitglieder-Geräte PLUS meine eigenen — die Autor-Runde aus 11.2. */
  roundDeviceIds: string[];
  /** Je heutigem Mitglied OHNE mich seine Geräte-Kennungen. */
  memberDeviceIds: string[][];
}

/**
 * Die Gruppe eines Moments ohne Kennung ableiten — `null`, wenn keine oder
 * mehrere passen. Rein rechnend (kein Speicher-Zugriff), damit sie prüfbar ist.
 */
export function matchMomentGroup(moment: Moment, candidates: MomentGroupCandidate[]): string | null {
  const recipientIds = (moment?.recipients ?? []).map((r) => r?.deviceId).filter((id): id is string => !!id);
  if (!recipientIds.length) return null;
  const recipientSet = new Set(recipientIds);
  const exact: string[] = [];
  const shifted: string[] = [];
  for (const candidate of candidates) {
    if (!candidate?.groupId || !candidate.memberDeviceIds?.length) continue;
    const round = new Set(candidate.roundDeviceIds ?? []);
    if (!round.has(moment.authorDeviceId)) continue;
    const nobodyJoined = recipientIds.every((id) => round.has(id));
    const nobodyLeft = candidate.memberDeviceIds.every((devices) => devices.some((d) => recipientSet.has(d)));
    if (nobodyJoined && nobodyLeft) exact.push(candidate.groupId);
    else if (nobodyJoined || nobodyLeft) shifted.push(candidate.groupId);
  }
  // Der ungestörte Fall schlägt den verschobenen; innerhalb einer Stufe zählt nur
  // ein einziger Treffer. Zwei gleich gute Gruppen sind nicht unterscheidbar.
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  return shifted.length === 1 ? shifted[0] : null;
}

/**
 * Allen Momenten ohne Kennung ihre Gruppe nachtragen. Idempotent und beliebig oft
 * aufrufbar: ein Moment mit Kennung wird übersprungen, ein nicht zuordenbarer
 * bleibt liegen und wird beim nächsten Lauf erneut versucht — so bekommt auch ein
 * Moment seine Kennung, der VOR der Bekanntmachung seiner Gruppe eintraf.
 * Familien-Momente (11.15) bleiben außen vor, sie haben ihre eigene Regel.
 * Liefert die Zahl der neu zugeordneten Momente.
 */
export function assignMissingMomentGroupIds(candidates: MomentGroupCandidate[]): number {
  if (!candidates?.length) return 0;
  const all = loadMoments();
  let assigned = 0;
  for (let i = 0; i < all.length; i++) {
    const moment = all[i];
    if (!moment || moment.groupId || moment.family) continue;
    const groupId = matchMomentGroup(moment, candidates);
    if (!groupId) continue;
    // Kein neuer `updatedAt`: die Zuordnung ist eine lokale Einordnung, keine
    // Änderung am Inhalt — ein Stempel-Sprung würde den LWW gegen den Autor
    // verschieben.
    //
    // Und KEINE Beglaubigung (11.27): geraten ist nicht geprüft. Der Moment steht
    // damit in seiner Gruppe und wird dort angezeigt — ein Lösch-Recht begründet
    // die Kennung aber nicht. Die Marke wird ausdrücklich abgeräumt statt nur
    // weggelassen: „hier kann keine liegen" ist die Sorte Annahme, die beim
    // nächsten Umbau von allein falsch wird.
    const { groupIdVetted: _ungeprueft, ...ohneMarke } = moment;
    all[i] = { ...ohneMarke, groupId };
    assigned += 1;
  }
  if (!assigned) return 0;
  // Nicht geschrieben heißt: nichts zugeordnet. Der Lauf ist idempotent und
  // versucht es beim nächsten Mal erneut.
  if (!writeMoments(all)) return 0;
  notify();
  return assigned;
}

/**
 * Die aufgehobene Behauptung nachträglich beglaubigen (11.27, Renn-Fall).
 *
 * Ein Moment kann ankommen, BEVOR ich die Gruppe seines Autors kenne — die
 * Ankündigung der Gruppe und das Moment-Paket laufen über verschiedene Leitungen
 * und überholen sich. `vetClaimedGroupId` nahm ihm die Kennung dann ab und hob
 * sie als `groupIdClaimed` auf; hier wird GENAU DIESELBE Prüfung nachgeholt: ist
 * der Autor in MEINEM Spiegel Mitglied genau dieser Gruppe?
 *
 * Nichts daran ist neu oder schwächer als beim Empfang:
 * * Es wird nur die vom AUTOR behauptete Kennung geprüft, nie die GERATENE aus
 *   `assignMissingMomentGroupIds` — die begründet weiterhin nichts (Befund 1323b).
 *   Darum liest die Prüfung `groupIdClaimed`, nie `groupId`.
 * * Die Behauptung war beim Empfang schon an den Autor gebunden (der Transport-
 *   Peer musste konto-gebunden zu ihm gehören), sie ist also nicht nachträglich
 *   von einem Dritten hereingereicht.
 * * Eine beglaubigte Kennung schlägt eine geratene: der Nachzug ist eine
 *   Vermutung, das hier eine Feststellung.
 *
 * Kein neuer `updatedAt` — wie beim Nachzug ist das eine lokale Einordnung, kein
 * Inhalts-Wechsel. Idempotent; liefert die Anzahl der neu beglaubigten Momente.
 */
export function revetClaimedMomentGroups(): number {
  const all = loadMoments();
  let vetted = 0;
  for (let i = 0; i < all.length; i++) {
    const moment = all[i];
    const claimed = moment?.groupIdClaimed;
    if (!moment || !claimed || moment.groupIdVetted) continue;
    const authorIsMember = loadGroupMembers(claimed).some(
      (m) => m.deviceId === moment.authorDeviceId || isSenderAccountBound(m.deviceId, moment.authorDeviceId),
    );
    if (!authorIsMember) continue;
    const { groupIdClaimed: _done, ...rest } = moment;
    all[i] = { ...rest, groupId: claimed, groupIdVetted: true };
    vetted += 1;
  }
  if (!vetted) return 0;
  if (!writeMoments(all)) return 0;
  notify();
  return vetted;
}

// ── Geräte-Abgleich: ein Moment liegt auf ALLEN meinen Geräten ──────────────
//
// Aras 1060: „Ich sehe jetzt die Gruppe drin aber leider nicht alle Fotos die ich
// da in Momente gepostet habe. Eines ist zu sehen, was Mia gepostet hat aber nicht
// das was ich gemacht habe." Ursache: die Fanout-Ziele beim Posten sind die
// MITGLIEDER-Geräte der Gruppe — und meine eigenen Zweitgeräte stehen dort nie
// drin. Ein Mitglied ist die Kennung einer PERSON; aufgelöst wird sie über die von
// KONTAKTEN geteilten Geräte-Listen (`buildPersonIndex`), und die eigene Konto-
// Geräte-Liste ist dort nicht dabei. Der FREMDE Moment kam an, weil die Absenderin
// meine beiden Geräte kennt und beide beliefert; mein EIGENER blieb auf dem Gerät
// liegen, an dem er entstand — genau die Asymmetrie aus Aras' Befund.
//
// Über die 1:1-Kontakt-Leitungen ist das nicht zu heilen: eigene Geräte sind keine
// Kontakte (`contacts.ts` weist sie ab), es entsteht also nie ein Pair-Room
// zwischen ihnen. Der Weg ist derselbe wie bei den Gruppen (1039g): der Daten-
// Verteiler zwischen den eigenen Geräten (LWW, kein Server).
//
// MEDIEN-BYTES: eine Änderung mit Foto/Video ist `volatileItem` — sie läuft live,
// aber NICHT über die persistente Outbox (eine Base64-Datei würde das
// localStorage-Kontingent sprengen, gleiche Regel wie beim Chat-Spiegel). Verloren
// geht sie trotzdem nicht: die Änderung steht in der Historie des Verteilers, und
// das Zweitgerät zieht sie beim nächsten Treffen über seine Delta-Anfrage nach —
// der Voll-/Delta-Stand liest die Momente frisch aus dem lokalen Speicher, SAMT
// Bytes.

const POT_MOMENT = "moment";

/**
 * Medien-Budget eines Voll-/Delta-Standes (Zeichen der Data-URLs, neueste zuerst).
 * Was darüber hinausgeht, reist OHNE Bytes: der Moment bleibt drüben als Eintrag
 * stehen (Text/Zeit/Autor stimmen) statt ganz zu fehlen, und holt seine Bytes
 * nach, sobald der volle Stand ihn erreicht. Ohne Budget trüge ein Voll-Stand im
 * Extremfall 200 Fotos auf einmal.
 */
const SYNC_MEDIA_BUDGET = 6_000_000;

/** Erster Start nach dem Einbau: so viele Momente (neueste zuerst) nachreichen. */
const SYNC_BACKFILL_CAP = 30;
const SYNC_BACKFILL_KEY = "aregoland_moments_sync_backfill";

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

function withoutMedia(moment: Moment): Moment {
  if (!moment.photo && !moment.video) return moment;
  const { photo: _photo, video: _video, ...rest } = moment;
  return rest as Moment;
}

/** Den Stand eines Moments an meine anderen Geräte geben. */
function mirrorMoment(moment: Moment, withMedia: boolean): void {
  if (applyingSynced) return;
  syncUpsert(POT_MOMENT, withMedia ? moment : withoutMedia(moment));
}

/**
 * Was dieses Gerät zu den Momenten hinausgibt. ALLE Momente — ein Eintrag, den
 * `readState` wegließe, läse der Verteiler beim Delta als GELÖSCHT (er sucht die
 * Historien-Einträge hier nach) und nähme ihn dem Schwestergerät weg. Gedeckelt
 * wird darum nur, wie viele Medien-Bytes mitreisen, nie die Menge der Einträge.
 */
export function momentSyncState(): Moment[] {
  let budget = SYNC_MEDIA_BUDGET;
  return loadMoments().map((m) => {
    const bytes = (m.photo?.length ?? 0) + (m.video?.length ?? 0);
    if (!bytes) return m;
    if (bytes > budget) return withoutMedia(m);
    budget -= bytes;
    return m;
  });
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. Keine Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt (Umschlag aus
 * dem Konto-Geheimnis), sein Absender ist per Konstruktion ein eigenes Gerät — und
 * gespiegelt wird auch, was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 * LWW über `updatedAt`; ist der Stand nicht neuer, werden nur Herzen/Kommentare
 * vereinigt und fehlende Medien-Bytes angenommen.
 */
export function applySyncedMoment(raw: Moment): boolean {
  // Was von einem eigenen Gerät hereinkommt, wird EINMAL auf Form gebracht, bevor
  // irgendein Zweig es anfasst (Befund 1323u): der `newer`-Zweig nahm `...incoming`
  // roh und legte dabei `["CARLA",{"boese":1},"CARLA","",123]` ab, während der
  // andere Zweig säuberte. Kein Recht entstand daraus — beim Lesen wird ohnehin
  // sanitisiert —, aber im Speicher lag je nach Weg etwas anderes, und zwei Zweige
  // sagten Verschiedenes. Der Anspruch bekommt dieselbe Form-Schranke wie beim
  // Empfang; er ist auch hier nichts, was ein anderer setzen dürfte.
  const incoming: Moment = raw && typeof raw === "object"
    ? { ...raw, moderators: sanitizeModerators(raw.moderators), groupIdClaimed: sanitizeClaimedGroupId(raw.groupIdClaimed) }
    : raw;
  if (!incoming || typeof incoming.id !== "string" || !incoming.id) return false;
  if (typeof incoming.authorDeviceId !== "string" || typeof incoming.text !== "string") return false;
  if (typeof incoming.createdAt !== "string" || typeof incoming.updatedAt !== "string") return false;
  if (!Array.isArray(incoming.recipients)) return false;
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === incoming.id);
  if (idx < 0) {
    // `false` heißt für den Verteiler: nicht übernommen — er merkt sich diesen
    // Stand darum NICHT als gesehen (`applyIncomingUpsert` schreibt Historie und
    // Lösch-Notiz nur bei `true`) und bietet ihn beim nächsten Zustands-Austausch
    // erneut an. Genau die Wiederholung, die wir wollen: eine, die auf das
    // nächste Treffen wartet, statt den vollen Speicher im Takt anzurennen.
    if (!writeMoments([keepRemovedEmpty(incoming), ...all])) return false;
    notify();
    return true;
  }
  const local = all[idx];
  const newer = (local.updatedAt ?? "") < (incoming.updatedAt ?? "");
  const hearts = unionHearts(local.hearts, incoming.hearts);
  const comments = unionComments(local.comments, incoming.comments);
  const merged: Moment = keepRemovedEmpty(newer
    ? {
        ...incoming,
        hearts,
        comments,
        // Die Gruppen-Kennung geht nie verloren — und ihre Beglaubigung auch
        // nicht: ein Schwestergerät, das die Gruppe noch nicht kennt, schickt
        // seinen Stand MIT Kennung, aber OHNE Marke und nahm sie mir damit weg
        // (Befund 1323r). `groupOfMerge` führt beide zusammen, nie einzeln.
        ...groupOfMerge(incoming, local, local),
        // Die Entfernungs-Markierung (11.8) genauso: hat dieses Gerät das
        // Moderations-Paket schon bekommen und das Schwestergerät noch nicht,
        // dürfte dessen frischerer Voll-Stand die Zeile nicht wieder überschreiben.
        ...(local.removedBy ? { removedBy: local.removedBy } : {}),
        // Die Moderations-Liste ist eine Aussage des AUTORS über seinen Beitrag,
        // kein Inhalt, der sich später ändert. Über diesen Kanal kommt sie darum
        // NIE dazu: der Verteiler prüft keine Absender-Bindung (er kann es nicht,
        // er ist konto-verschlüsselt), also dürfte ein Stand von drüben sonst eine
        // Liste hereinreichen, die der Autor nie geschrieben hat. Liegt hier schon
        // eine, bleibt sie stehen — geändert wird sie nur vom Autor selbst über
        // `applyReceivedMoment`. Fiel beim Prüfen der Fremd-Probe auf, nachdem der
        // Marken-Erhalt oben die Stelle überhaupt erst erreichbar machte.
        ...(local.moderators ? { moderators: local.moderators } : {}),
      }
    : {
        ...local,
        hearts,
        comments,
        // Ein Reaktions-Spiegel reist ohne Bytes; fehlen sie hier, sind seine
        // (falls doch welche dabei sind) besser als gar keine.
        ...(!local.photo && incoming.photo ? { photo: incoming.photo } : {}),
        ...(!local.video && incoming.video ? { video: incoming.video } : {}),
        // Dasselbe für die Gruppen-Kennung: hat ein Schwestergerät sie schon
        // nachgetragen oder BEGLAUBIGT und dieses noch nicht, wird beides hier
        // übernommen — dieselbe Zusammenführung wie oben, nur mit gedrehten Rollen.
        ...groupOfMerge(local, incoming, local),
        // … und für die Entfernungs-Markierung: sie reist auch ohne neueren
        // Stempel herüber, damit sie auf allen meinen Geräten an derselben
        // Stelle steht.
        ...(!local.removedBy && incoming.removedBy ? { removedBy: incoming.removedBy } : {}),
        // Die Moderations-Liste kommt nur herüber, wenn hier noch GAR KEINE liegt
        // — dann ist das Schwestergerät die einzige Quelle, die ich habe (so
        // erreicht mich ein Moment, den nur es bekommen hat). Eine vorhandene wird
        // nie ersetzt: erweitern könnte sie sonst jemand, verengen nie.
        ...(!local.moderators && incoming.moderators
          ? { moderators: sanitizeModerators(incoming.moderators) }
          : {}),
      });
  if (JSON.stringify(merged) === JSON.stringify(local)) return false;
  all[idx] = merged;
  if (!writeMoments(all)) return false;
  notify();
  return true;
}

/**
 * Bestand nachreichen (Aras' zwei Fotos lagen schon da, als der Abgleich noch
 * fehlte). Ein einmaliger Lauf trägt die vorhandenen Momente in die Historie des
 * Verteilers ein und bietet sie live an; was live nicht ankommt, holt das
 * Zweitgerät über sein nächstes Delta. Ohne diesen Lauf blieben sie für immer
 * unsichtbar: der Verteiler kennt nur, was seit seiner Anmeldung passiert ist.
 */
function backfillMomentsToOwnDevices(): void {
  // Bewusst direkt am `localStorage`, nicht ueber `readLocal` (1409n): ein
  // Merker, der nur auf dem Nachhol-Brett liegt, soll hier NICHT als gesetzt
  // gelten — dann laeuft der Nachreiche-Lauf lieber noch einmal (der Verteiler
  // entdoppelt ueber die Id). Siehe der Kommentar unten.
  try {
    if (localStorage.getItem(SYNC_BACKFILL_KEY)) return;
  } catch {
    return;
  }
  for (const moment of loadMoments().slice(0, SYNC_BACKFILL_CAP)) syncUpsert(POT_MOMENT, moment);
  // Klappt der Merker nicht, läuft der Nachreiche-Lauf beim nächsten Start noch
  // einmal. Das ist der harmlose Ausgang (der Verteiler entdoppelt über die Id) —
  // „erledigt" zu vermerken, obwohl er es nicht ist, wäre der schädliche.
  writeLocal(SYNC_BACKFILL_KEY, new Date().toISOString());
}

let momentSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initMomentSync(): void {
  if (momentSyncWired) return;
  momentSyncWired = true;
  registerSyncPot<Moment>({
    pot: POT_MOMENT,
    idOf: (m) => m?.id ?? "",
    updatedAtOf: (m) => m?.updatedAt ?? m?.createdAt ?? "",
    // Mit Bytes nur live (siehe Kopf) — die Outbox bleibt für die kleinen Stände.
    volatileItem: (m) => !!(m?.photo || m?.video),
    applyUpsert: (m) => applySyncedMoment(m),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return removeMomentLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => momentSyncState(),
  });
  backfillMomentsToOwnDevices();
}

// ── Pending-Outbox pro Leitung (Muster task-invitations) ─────────────────────

export type PendingMomentItem =
  | { kind: "post"; momentId: string; moment: Moment }
  | { kind: "revoke"; momentId: string; msg: MomentRevokeMessage }
  | { kind: "react"; momentId: string; msg: MomentReactMessage }
  | { kind: "comment"; momentId: string; msg: MomentCommentMessage };

/** Dedupe-Slot: Post/Rückzug teilen einen Slot pro Moment; die EIGENE Reaktion
 *  hält nur den letzten Stand; Kommentare sind je Id eigenständig. */
function pendingSlot(item: PendingMomentItem): string {
  if (item.kind === "react") return `r:${item.momentId}`;
  if (item.kind === "comment") return `c:${item.msg.comment.id}`;
  return `p:${item.momentId}`;
}

function pendingKey(roomId: string): string {
  return `${PENDING_PREFIX}${roomId}`;
}

export function loadMomentPending(roomId: string): PendingMomentItem[] {
  // Ebenfalls ohne Brett, aus demselben Grund wie {@link loadMoments}: hier
  // warten ganze Momente samt Bild-Daten, und `addMomentPending` meldet ehrlich
  // `false`, wenn das Einreihen scheitert. Eine Warteschlange, die ein Paket
  // fuehrt, das nirgends liegt, wuerde es beim Zustellen aus dem Nichts senden.
  try {
    const raw = JSON.parse(localStorage.getItem(pendingKey(roomId)) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * Paket in die Leitungs-Outbox legen. Dedupe pro Slot (frischer Stand ersetzt);
 * ein Rückzug räumt ALLES Wartende zum Moment (Post/Reaktion/Kommentar dürfen
 * ihn nicht überholen) — war der Post nie zugestellt, entfällt der Rückzug.
 * Deckel je Leitung, älteste fallen raus.
 *
 * `false` = das Paket wartet NICHT; der Empfänger bekommt es nie. Der Absender
 * erfährt daraus nur, dass sein eigener Speicher dicht ist ({@link
 * momentsStorageBlocked}) — nie, wer es bekommen hat und wer nicht (**P9**).
 *
 * Gemessen (1381a): hier liegt der eigentliche Verbrauch. Ein Post reist mit
 * seinen Medien-Bytes in JEDE Leitung, deren Gegenstelle gerade offline ist —
 * bei sechs offline Empfängern füllen fünf Posts mit normalem Foto den gesamten
 * 5-MiB-Speicher der App, lange bevor der 20er-Deckel je Leitung greift.
 */
export function addMomentPending(roomId: string, item: PendingMomentItem): boolean {
  const before = loadMomentPending(roomId);
  if (item.kind === "revoke") {
    const hadPost = before.some((x) => x.momentId === item.momentId && x.kind === "post");
    const items = before.filter((x) => x.momentId !== item.momentId);
    if (!hadPost) items.push(item);
    if (items.length === 0) { dropLocal(pendingKey(roomId)); return true; }
    return writeLocal(pendingKey(roomId), JSON.stringify(items.slice(-PENDING_CAP_PER_ROOM)));
  }
  const slot = pendingSlot(item);
  const items = [...before.filter((x) => pendingSlot(x) !== slot), item].slice(-PENDING_CAP_PER_ROOM);
  return writeLocal(pendingKey(roomId), JSON.stringify(items));
}

export function removeMomentPending(roomId: string, item: PendingMomentItem): void {
  const slot = pendingSlot(item);
  const items = loadMomentPending(roomId).filter((x) => pendingSlot(x) !== slot);
  if (items.length === 0) dropLocal(pendingKey(roomId));
  else writeLocal(pendingKey(roomId), JSON.stringify(items));
}

export function listMomentPendingRooms(): string[] {
  // Passend zu {@link loadMomentPending} nur der echte Speicher: ein Raum, der
  // nur auf dem Brett stuende, haette hier ohnehin nichts zu senden.
  const rooms: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
    }
  } catch { /* noop */ }
  return rooms;
}

// ── Foto-Kompression (Standard-Web-APIs, kein Roh-Upload) ────────────────────

/**
 * Längste Kante eines aufgenommenen/verkleinerten Fotos. Reicht für jeden
 * Bildschirm, den wir bedienen — die volle Kamera-Auflösung ist ein Vielfaches
 * an Bytes für Pixel, die nie jemand sieht. Auch der Kamera-Pfad des Chats
 * rechnet damit, damit es EINE Zahl bleibt.
 */
export const PHOTO_MAX_EDGE = 1280;

/**
 * Verkleinert ein Bild auf max. `maxEdge` px Kantenlänge und komprimiert als
 * JPEG-DataURL — kleine Pakete für den Chunk-Transport. Fällt die erste Stufe
 * zu groß aus (> ~350 KB), wird eine kleinere Stufe versucht.
 */
export async function compressPhotoToDataUrl(file: File, maxEdge = PHOTO_MAX_EDGE): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const render = (edge: number, quality: number): string => {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", quality);
  };
  let out = render(maxEdge, 0.8);
  if (out.length > 350_000) out = render(960, 0.7);
  if (out.length > 350_000) out = render(720, 0.6);
  bitmap.close();
  return out;
}
